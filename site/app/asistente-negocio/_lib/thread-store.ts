/**
 * Local conversation history for the business assistant.
 *
 * Why local: the chat is a convenience view over the owner's own, already-authenticated
 * account. Nothing here grants access to data (every action still needs the owner's
 * session + a confirm token), so keeping the history on the device costs the server nothing
 * and survives link expiry, reloads and re-opening the app.
 *
 * Design for speed: a tiny index (id/title/preview/date) is read to list conversations; each
 * conversation lives under its own key and is only parsed when opened.
 * Namespaced per user so a shared device never mixes two owners; wiped on sign-out.
 */

export type StoredProposal = {
  action: string;
  summary: string;
  confirmToken: string;
  expiresAt: number;
  followUpText?: string;
};

export type StoredPhotoTarget = {
  productId: string;
  productName: string;
  imageUrl?: string | null;
};

export type StoredMsg = {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  createdAt: number;
  imageUrl?: string | null;
  proposal?: StoredProposal | null;
  proposalStatus?: 'pending' | 'applied' | 'cancelled' | null;
  awaitPhoto?: StoredPhotoTarget | null;
};

export type ThreadMeta = {
  id: string;
  comercioId: string | null;
  title: string;
  updatedAt: number;
  count: number;
  /** Short snippet of the latest message for WhatsApp-style chat list rows. */
  preview?: string;
  /** Who sent the latest message (renders WhatsApp checkmarks when 'user'). */
  lastRole?: 'assistant' | 'user';
  /** Optional WhatsApp handoff code that originated this thread. */
  handoffCode?: string | null;
};

export type SaveThreadOptions = {
  /** Preferred topic title (e.g. from a WhatsApp handoff hint). */
  titleHint?: string | null;
  /** WhatsApp handoff code that started this thread. */
  handoffCode?: string | null;
  /** Allow persisting a fresh handoff thread before the owner sends a reply. */
  allowAssistantOnly?: boolean;
};

const PREFIX = 'elmenuxfa:ba:v1';
const MAX_THREADS = 30;
const MAX_MESSAGES = 60;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function ls(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Validate a conversation ID coming from a URL segment or query param. */
export function normalizeThreadId(raw: string | null | undefined): string | null {
  const v = String(raw || '').trim();
  if (!v || v.length < 3 || v.length > 64) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(v)) return null;
  return v;
}

/** Namespace from the JWT `sub` (unverified: used only to separate local data per user). */
export function threadScopeFromToken(token: string | null | undefined): string {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return 'anon';
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: string };
    return String(json.sub || 'anon').slice(0, 64);
  } catch {
    return 'anon';
  }
}

const idxKey = (scope: string) => `${PREFIX}:${scope}:index`;
const threadKey = (scope: string, id: string) => `${PREFIX}:${scope}:t:${id}`;
const activeKey = (scope: string) => `${PREFIX}:${scope}:active`;

function readIndex(scope: string): ThreadMeta[] {
  try {
    const raw = ls()?.getItem(idxKey(scope));
    const list = raw ? (JSON.parse(raw) as ThreadMeta[]) : [];
    const now = Date.now();
    return Array.isArray(list) ? list.filter((m) => m && m.id && now - m.updatedAt < MAX_AGE_MS) : [];
  } catch {
    return [];
  }
}

function writeIndex(scope: string, list: ThreadMeta[]) {
  try {
    ls()?.setItem(idxKey(scope), JSON.stringify(list));
  } catch {
    /* quota / private mode: history is best-effort */
  }
}

export function newThreadId(): string {
  return `th_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function listThreads(scope: string): ThreadMeta[] {
  return readIndex(scope).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function findThreadByHandoffCode(scope: string, handoffCode: string): ThreadMeta | null {
  const code = String(handoffCode || '').trim();
  if (!code) return null;
  return readIndex(scope).find((m) => m.handoffCode === code) ?? null;
}

export function getActiveThreadId(scope: string): string | null {
  try {
    return ls()?.getItem(activeKey(scope)) || null;
  } catch {
    return null;
  }
}

export function setActiveThreadId(scope: string, id: string | null) {
  try {
    if (id) ls()?.setItem(activeKey(scope), id);
    else ls()?.removeItem(activeKey(scope));
  } catch {
    /* ignore */
  }
}

export function loadThread(scope: string, id: string): { meta: ThreadMeta; messages: StoredMsg[] } | null {
  try {
    const meta = readIndex(scope).find((m) => m.id === id);
    const raw = ls()?.getItem(threadKey(scope, id));
    if (!meta || !raw) return null;
    const messages = JSON.parse(raw) as StoredMsg[];
    return Array.isArray(messages) && messages.length ? { meta, messages } : null;
  } catch {
    return null;
  }
}

function cleanSnippet(raw: string, maxLen: number): string {
  const t = raw
    .replace(/[*_`~]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return '';
  return t.length > maxLen ? `${t.slice(0, maxLen - 1)}…` : t;
}

function titleFrom(messages: StoredMsg[], titleHint?: string | null, existingTitle?: string | null): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.text.trim());
  const hint = titleHint ? cleanSnippet(titleHint, 48) : '';
  if (hint) return hint;
  const isPlaceholder = !existingTitle || existingTitle === 'Conversación' || existingTitle === 'Nuevo chat';
  if (!isPlaceholder) return existingTitle;
  if (firstUser) return cleanSnippet(firstUser.text, 48) || 'Conversación';
  return 'Nuevo chat';
}

export function saveThread(
  scope: string,
  id: string,
  comercioId: string | null,
  messages: Array<StoredMsg & Record<string, unknown>>,
  opts?: SaveThreadOptions,
) {
  const clean: StoredMsg[] = messages
    .filter((m) => m.text && String(m.text).trim())
    .slice(-MAX_MESSAGES)
    .map((m) => {
      const row: StoredMsg = {
        id: m.id,
        role: m.role,
        text: String(m.text).slice(0, 1500),
        createdAt: m.createdAt,
        imageUrl: m.imageUrl && /^https?:/i.test(String(m.imageUrl)) ? String(m.imageUrl) : null,
      };
      const proposal = m.proposal as StoredProposal | null | undefined;
      if (
        proposal &&
        typeof proposal.confirmToken === 'string' &&
        proposal.confirmToken.length >= 10 &&
        typeof proposal.action === 'string' &&
        typeof proposal.summary === 'string'
      ) {
        row.proposal = {
          action: String(proposal.action).slice(0, 80),
          summary: String(proposal.summary).slice(0, 240),
          confirmToken: String(proposal.confirmToken).slice(0, 4000),
          expiresAt: Number(proposal.expiresAt) || 0,
          ...(typeof proposal.followUpText === 'string' && proposal.followUpText.trim()
            ? { followUpText: proposal.followUpText.trim().slice(0, 160) }
            : {}),
        };
        const st = m.proposalStatus;
        if (st === 'pending' || st === 'applied' || st === 'cancelled') {
          row.proposalStatus = st;
        } else if (row.proposal) {
          row.proposalStatus = 'pending';
        }
      }
      const awaitPhoto = m.awaitPhoto as StoredPhotoTarget | null | undefined;
      if (
        awaitPhoto &&
        typeof awaitPhoto.productId === 'string' &&
        typeof awaitPhoto.productName === 'string'
      ) {
        const img =
          awaitPhoto.imageUrl && /^https?:/i.test(String(awaitPhoto.imageUrl))
            ? String(awaitPhoto.imageUrl)
            : null;
        row.awaitPhoto = {
          productId: String(awaitPhoto.productId).slice(0, 120),
          productName: String(awaitPhoto.productName).slice(0, 120),
          imageUrl: img,
        };
      }
      return row;
    });
  if (!clean.length) return;
  // Nothing worth keeping until the owner actually says something, unless a fresh WhatsApp handoff started it.
  if (!opts?.allowAssistantOnly && !clean.some((m) => m.role === 'user')) return;
  try {
    ls()?.setItem(threadKey(scope, id), JSON.stringify(clean));
    const all = readIndex(scope);
    const existing = all.find((m) => m.id === id);
    const index = all.filter((m) => m.id !== id);
    const last = clean[clean.length - 1]!;
    index.push({
      id,
      comercioId,
      title: titleFrom(clean, opts?.titleHint, existing?.title),
      updatedAt: Date.now(),
      count: clean.length,
      preview: cleanSnippet(last.text, 72) || undefined,
      lastRole: last.role,
      handoffCode: opts?.handoffCode !== undefined ? opts.handoffCode : (existing?.handoffCode ?? null),
    });
    index.sort((a, b) => b.updatedAt - a.updatedAt);
    const keep = index.slice(0, MAX_THREADS);
    for (const dropped of index.slice(MAX_THREADS)) ls()?.removeItem(threadKey(scope, dropped.id));
    writeIndex(scope, keep);
  } catch {
    /* ignore */
  }
}

export function deleteThread(scope: string, id: string) {
  try {
    ls()?.removeItem(threadKey(scope, id));
    writeIndex(
      scope,
      readIndex(scope).filter((m) => m.id !== id),
    );
  } catch {
    /* ignore */
  }
}

/** Sign-out: remove every conversation stored for this user. */
export function clearAllThreads(scope: string) {
  try {
    for (const m of readIndex(scope)) ls()?.removeItem(threadKey(scope, m.id));
    ls()?.removeItem(idxKey(scope));
    ls()?.removeItem(activeKey(scope));
  } catch {
    /* ignore */
  }
}
