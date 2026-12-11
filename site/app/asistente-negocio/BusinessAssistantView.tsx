'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
} from 'react';

import { getBrowserSupabase } from '../_lib/supabase-browser';
import { BUSINESS_ASSISTANT_APP_HOME } from '../_lib/business-assistant';
import {
  loadBusinessHandoffContext,
  saveBusinessHandoffContext,
} from '../_lib/conversation-handoff-client';
import { chatDayKey, chatDayLabel } from '../_lib/conversation-continuity';
import { formatChatText } from '../v/[id]/_components/chat/chat-format';
import { ChatDayChip } from '../v/[id]/_components/chat/ChatDayChip';
import {
  isChatSoundsEnabled,
  playChatSound,
  prefetchChatSounds,
  setChatSoundsEnabled,
  unlockChatSounds,
} from '../v/[id]/_components/chat/chat-sound-manager';
import {
  chatThemeVars,
  loadStoredChatTheme,
  resolvePreferredChatTheme,
  saveChatTheme,
  type ChatThemeMode,
} from '../v/[id]/_components/chat/chat-theme';
import {
  ChatComposer,
  type ChatVoicePayload,
} from '../v/[id]/_components/chat/ChatComposer';
import {
  ChatBubbleInteractionShell,
  toggleChatReaction,
} from '../v/[id]/_components/chat/ChatBubbleInteractionShell';
import { ChatMediaPendingOverlay } from '../v/[id]/_components/chat/ChatMediaPendingOverlay';
import {
  CHAT_VOICE_TRANSCRIPT_CLASS,
  ChatVoiceNote,
  formatVoiceTranscriptQuote,
} from '../v/[id]/_components/chat/ChatVoiceNote';
import { ChatHeader } from '../v/[id]/_components/chat/ChatHeader';
import { buildReplyContextLine } from '../v/[id]/_components/chat/chat-gestures';
import type {
  ChatReaction,
  ChatReplyRef,
} from '../v/[id]/_components/chat/chat-types';
import { isUnusableTranscript } from '../v/[id]/_components/chat/chat-voice-transcript';
import {
  ChatBubbleMetaRow,
  ChatBubbleTail,
  ChatBubbleTextWithMeta,
  ChatJumpToLatest,
  ChatTypingBubble,
  chatBubbleRadius,
  formatChatClock,
} from '../v/[id]/_components/chat/chat-bubble-parts';
import {
  ChatSuggestedReplies,
  type ChatSuggestedChip,
} from '../v/[id]/_components/chat/ChatSuggestedReplies';
import {
  BusinessAccountCard,
  type AccountCardMode,
} from './BusinessAccountCard';
import { BusinessAuthCard } from './BusinessAuthCard';
import { BusinessSetupCard, type CreatedShop } from './onboarding/BusinessSetupCard';
import { MenuReadyCard } from './onboarding/MenuReadyCard';
import { MenuStarterCard, type MenuBuildResult } from './onboarding/MenuStarterCard';
import { PlanPaymentCard } from './onboarding/PlanPaymentCard';
import {
  BusinessCustomersCard,
  type CustomersCardData,
} from './BusinessCustomersCard';
import {
  BusinessPaymentMethodsCard,
  type PaymentMethodsCardData,
} from './BusinessPaymentMethodsCard';
import { BusinessCardView } from './cards/BusinessCardView';
import type { BusinessCard, BusinessCardAction } from '../api/asistente-negocio/_lib/cards';
import {
  BusinessMetricsCard,
  type MetricsCardData,
} from './BusinessMetricsCard';
import {
  BusinessAnalyticsCard,
  type AnalyticsCardData,
} from './BusinessAnalyticsCard';
import {
  BusinessMenuView,
  type BusinessMenuViewData,
} from './BusinessMenuView';
import {
  BusinessOrdersListCard,
  type OrdersListData,
} from './BusinessOrdersListCard';
import { BusinessPhotoPickerCard, type PhotoTarget } from './BusinessPhotoPickerCard';
import { prepareProductPhoto } from './prepare-product-photo';
import { BusinessThreadsSidebar } from './BusinessThreadsSidebar';
import {
  deleteThread,
  findThreadByHandoffCode,
  getActiveThreadId,
  listThreads,
  loadThread,
  newThreadId,
  normalizeThreadId,
  saveThread,
  setActiveThreadId,
  threadScopeFromToken,
  type ThreadMeta,
} from './_lib/thread-store';

const CHAT_DOODLE_URL = '/chat/doodle-pattern.png';
const BRAND_AVATAR = '/branding/elmenuxfa-avatar.png';
const TOKEN_KEY = 'elmenuxfa:business-assistant-bearer';
const SHOP_KEY = 'elmenuxfa:business-assistant-comercio';

type Proposal = {
  action: string;
  confirmToken: string;
  expiresAt: number;
  summary: string;
  followUpText?: string;
};

type ProposalStatus = 'pending' | 'applied' | 'cancelled';

type Msg = {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  createdAt: number;
  proposal?: Proposal | null;
  /** Terminal state for the confirm card (buttons only when pending). */
  proposalStatus?: ProposalStatus;
  showAuthCard?: boolean;
  showAccountCard?: AccountCardMode | null;
  showBusinessSetup?: boolean;
  showNewBusiness?: boolean;
  menuStarter?: CreatedShop | null;
  menuReady?: { shop: CreatedShop; result: MenuBuildResult | null } | null;
  planPayment?: (CreatedShop & { purpose?: 'activate' | 'renew' }) | null;
  menuView?: BusinessMenuViewData | null;
  ordersView?: OrdersListData | null;
  metricsView?: MetricsCardData | null;
  analyticsView?: AnalyticsCardData | null;
  customersView?: CustomersCardData | null;
  paymentsView?: PaymentMethodsCardData | null;
  card?: BusinessCard | null;
  fileAttachment?: { url: string; name: string; mime: string; label?: string } | null;
  awaitPhoto?: PhotoTarget | null;
  voiceUrl?: string | null;
  voiceDurationMs?: number;
  voicePending?: boolean;
  voiceBytes?: number;
  mediaPending?: boolean;
  uploadProgress?: number;
  deliveryStatus?: 'pending' | 'sent' | 'read';
  imageUrl?: string | null;
  replyTo?: ChatReplyRef | null;
  reactions?: ChatReaction[];
};

type MediaAnalysis = {
  tipo: 'plato' | 'menu' | 'comprobante' | 'logo' | 'captura' | 'otro';
  resumen: string;
  texto: string;
  busqueda: string;
};

type MediaResponse =
  | { ok: true; kind: 'audio'; transcript: string }
  | { ok: true; kind: 'image'; analysis: MediaAnalysis }
  | { ok: false; error?: string };

type ApiJson = {
  ok?: boolean;
  text?: string;
  error?: string;
  authenticated?: boolean;
  needsAuth?: boolean;
  showAuthCard?: boolean;
  showAccountCard?: AccountCardMode | null;
  showBusinessSetup?: boolean;
  showNewBusiness?: boolean;
  showMenuStarter?: CreatedShop | null;
  showPlanPayment?: (CreatedShop & { purpose?: 'activate' | 'renew' }) | null;
  proposal?: Proposal | null;
  /** Server hint after structured confirm/cancel or cancel_confirm intent. */
  proposalResolved?: 'cancelled' | 'applied' | null;
  menuView?: BusinessMenuViewData | null;
  ordersView?: OrdersListData | null;
  metricsView?: MetricsCardData | null;
  analyticsView?: AnalyticsCardData | null;
  customersView?: CustomersCardData | null;
  paymentsView?: PaymentMethodsCardData | null;
  card?: BusinessCard | null;
  imageUrl?: string | null;
  fileAttachment?: { url: string; name: string; mime: string; label?: string } | null;
  awaitPhoto?: PhotoTarget | null;
  pendingImageUrl?: string | null;
  selectedComercioId?: string | null;
  needsComercioSelect?: boolean;
  handoffValid?: boolean;
  membership?: Array<{ comercioId?: string; nombre?: string; logoUrl?: string | null }>;
  chips?: Array<{ id: string; label: string; text?: string; comercioId?: string }>;
};

type AssistantChip = ChatSuggestedChip & { comercioId?: string };

function newId(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function isProposalPending(msg: Msg): boolean {
  return Boolean(
    msg.proposal?.confirmToken &&
      (msg.proposalStatus == null || msg.proposalStatus === 'pending'),
  );
}

/** Mark open proposal cards as terminal (optionally only matching confirmToken). */
function resolveOpenProposals(
  messages: Msg[],
  status: 'cancelled' | 'applied',
  token?: string | null,
): Msg[] {
  return messages.map((msg) => {
    if (!isProposalPending(msg)) return msg;
    if (token && msg.proposal?.confirmToken !== token) return msg;
    return { ...msg, proposalStatus: status };
  });
}

function clearBusinessHandoffPending() {
  try {
    const stored = loadBusinessHandoffContext();
    if (!stored?.pendingOperation) return;
    saveBusinessHandoffContext({ ...stored, pendingOperation: null });
  } catch {
    /* ignore */
  }
}

function msgsFromStored(
  rows: Array<{
    id: string;
    role: 'assistant' | 'user';
    text: string;
    createdAt: number;
    imageUrl?: string | null;
    proposal?: Proposal | null;
    proposalStatus?: 'pending' | 'applied' | 'cancelled' | null;
    awaitPhoto?: PhotoTarget | null;
  }>,
): Msg[] {
  return rows.map((m) => ({
    id: m.id,
    role: m.role,
    text: m.text,
    createdAt: m.createdAt,
    imageUrl: m.imageUrl || undefined,
    proposal: m.proposal
      ? {
          action: m.proposal.action,
          summary: m.proposal.summary,
          confirmToken: m.proposal.confirmToken,
          expiresAt: m.proposal.expiresAt,
          followUpText: m.proposal.followUpText,
        }
      : undefined,
    proposalStatus: m.proposalStatus || undefined,
    awaitPhoto: m.awaitPhoto
      ? {
          productId: m.awaitPhoto.productId,
          productName: m.awaitPhoto.productName,
          imageUrl: m.awaitPhoto.imageUrl,
        }
      : undefined,
  }));
}

function lastAwaitPhoto(messages: Msg[]): PhotoTarget | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const t = messages[i]?.awaitPhoto;
    if (t?.productId) return t;
  }
  return null;
}

/** Origins allowed to embed this view and hand it the merchant session. */
const EMBED_PARENT_ORIGINS = [
  'https://app.elmenuxfa.com',
  'http://localhost:3000',
  'http://localhost:5000',
  'http://localhost:8080',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5000',
  'http://127.0.0.1:8080',
];

function isEmbedded(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top && new URLSearchParams(window.location.search).get('embed') === '1';
  } catch {
    return true;
  }
}

function postToParent(message: Record<string, unknown>) {
  try {
    for (const origin of EMBED_PARENT_ORIGINS) {
      // Only the allowed app origin will actually receive it.
      window.parent.postMessage(message, origin);
    }
  } catch {
    /* ignore */
  }
}

function readHashHandoff(): string | null {
  if (typeof window === 'undefined') return null;
  const frag = window.location.hash.replace(/^#/, '');
  if (frag.startsWith('h=')) return decodeURIComponent(frag.slice(2));
  const params = new URLSearchParams(frag);
  return params.get('h')?.trim() || null;
}

function readBearer(): string | null {
  try {
    // Prefer sessionStorage (tab-scoped); fall back to localStorage so a refresh
    // outside the Flutter embed does not look "logged out" for a beat.
    return (
      sessionStorage.getItem(TOKEN_KEY)?.trim() ||
      localStorage.getItem(TOKEN_KEY)?.trim() ||
      null
    );
  } catch {
    return null;
  }
}

function writeBearer(token: string | null) {
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    /* ignore */
  }
}

function readStoredShop(): string | null {
  try {
    return sessionStorage.getItem(SHOP_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

function writeStoredShop(id: string | null) {
  try {
    if (id) sessionStorage.setItem(SHOP_KEY, id);
    else sessionStorage.removeItem(SHOP_KEY);
  } catch {
    /* ignore */
  }
}

function readThreadIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const m = /^\/asistente-negocio\/c\/([^/?#]+)/.exec(window.location.pathname);
    if (m?.[1]) return normalizeThreadId(decodeURIComponent(m[1]));
    const q = new URLSearchParams(window.location.search).get('c');
    return normalizeThreadId(q);
  } catch {
    return null;
  }
}

function syncThreadUrl(threadId: string | null, mode: 'push' | 'replace' = 'replace') {
  if (typeof window === 'undefined') return;
  if (isEmbedded()) {
    postToParent({ type: 'elmenuxfa:thread', threadId });
    return;
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('h');
    url.searchParams.delete('c');
    url.hash = '';
    url.pathname = threadId
      ? `/asistente-negocio/c/${encodeURIComponent(threadId)}`
      : '/asistente-negocio';
    const next = `${url.pathname}${url.search}`;
    const current = `${window.location.pathname}${window.location.search}`;
    if (next === current && !window.location.hash) return;
    if (mode === 'push') window.history.pushState({ threadId }, '', next);
    else window.history.replaceState({ threadId }, '', next);
  } catch {
    /* ignore */
  }
}

export function BusinessAssistantView(props: {
  initialHandoffCode: string | null;
  initialThreadId?: string | null;
}) {
  const listId = useId();
  const [mounted, setMounted] = useState(false);
  const [theme, setTheme] = useState<ChatThemeMode>('light');
  const [soundsEnabled, setSoundsEnabled] = useState(true);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [replyTo, setReplyTo] = useState<ChatReplyRef | null>(null);
  const replyToRef = useRef<ChatReplyRef | null>(null);
  replyToRef.current = replyTo;
  const [code, setCode] = useState<string | null>(props.initialHandoffCode);
  const initialThreadIdRef = useRef<string | null>(
    normalizeThreadId(props.initialThreadId) ?? null,
  );
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const busyRef = useRef(false);
  const mediaBusyRef = useRef(false);
  const voiceQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [needsAuth, setNeedsAuth] = useState(false);
  const [showAuthCard, setShowAuthCard] = useState(false);
  const [authModeHint, setAuthModeHint] = useState<'login' | 'register' | null>(null);
  const [chips, setChips] = useState<AssistantChip[]>([]);
  const [selectedComercioId, setSelectedComercioId] = useState<string | null>(null);
  const [bootKey, setBootKey] = useState(0);
  const [sessionReady, setSessionReady] = useState(false);
  const selectedComercioIdRef = useRef<string | null>(null);
  const [frameStyle, setFrameStyle] = useState<CSSProperties>({
    position: 'fixed',
    inset: 0,
    width: '100%',
    height: '100dvh',
    maxHeight: '100dvh',
  });
  const consumedRef = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const playedReceiveIdsRef = useRef(new Set<string>());
  const bootedOnceRef = useRef(false);
  const messagesRef = useRef<Msg[]>([]);
  const threadIdRef = useRef<string | null>(null);
  const [activeThreadId, setActiveThreadState] = useState<string | null>(null);
  const threadScopeRef = useRef<string>('anon');
  const skipRestoreRef = useRef(false);
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [threadList, setThreadList] = useState<ThreadMeta[]>([]);
  const [shopNames, setShopNames] = useState<Record<string, string>>({});
  const [shopLogos, setShopLogos] = useState<Record<string, string>>({});
  /** Product whose photo we are waiting for (set by the assistant, cleared on the next answer). */
  const photoTargetRef = useRef<PhotoTarget | null>(null);
  /** Uploaded photo waiting for the owner to say which product it is. */
  const pendingImageRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const lastAutoScrollRef = useRef(0);

  const unlockAudio = useCallback(() => {
    unlockChatSounds();
    prefetchChatSounds();
  }, []);

  const apiPost = useCallback(async (body: Record<string, unknown>) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const token = readBearer();
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch('/api/asistente-negocio', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as ApiJson;
    return { res, json };
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useEffect(() => {
    mediaBusyRef.current = mediaBusy;
  }, [mediaBusy]);

  useEffect(() => {
    selectedComercioIdRef.current = selectedComercioId;
  }, [selectedComercioId]);

  const applySelectedShop = useCallback((id: string | null | undefined) => {
    const next = id?.trim() || null;
    selectedComercioIdRef.current = next;
    setSelectedComercioId(next);
    writeStoredShop(next);
  }, []);

  const mapChips = useCallback((raw: ApiJson['chips']): AssistantChip[] => {
    return (raw || [])
      .filter((c) => c.id !== 'login' && c.id !== 'register')
      .map((c) => {
        const fromId =
          c.id.startsWith('shop:') && c.id.length > 5 ? c.id.slice(5) : undefined;
        const comercioId = c.comercioId || fromId;
        const send =
          (c.text || '').trim() ||
          c.label.replace(/^[^\wÁÉÍÓÚÜÑáéíóúüñ0-9]+/u, '').trim() ||
          c.label;
        return {
          id: c.id,
          label: c.label,
          comercioId,
          action: { type: 'text' as const, text: send },
        };
      });
  }, []);

  useEffect(() => {
    setMounted(true);
    setTheme(resolvePreferredChatTheme(loadStoredChatTheme()));
    setSoundsEnabled(isChatSoundsEnabled());
    const storedShop = readStoredShop();
    if (storedShop) applySelectedShop(storedShop);
    const fromHash = readHashHandoff();
    if (fromHash) setCode(fromHash);

    const sb = getBrowserSupabase();
    let cancelled = false;
    const embedded = isEmbedded();
    let embedTimer: ReturnType<typeof setTimeout> | null = null;
    let onEmbedMessage: ((ev: MessageEvent) => void) | null = null;
    if (embedded) {
      // Hosted inside app.elmenuxfa.com: the Flutter shell owns the login and hands us the
      // session, so the merchant never leaves the chat nor signs in twice.
      let gotToken = false;
      onEmbedMessage = (ev: MessageEvent) => {
        if (!EMBED_PARENT_ORIGINS.includes(ev.origin)) return;
        const msg = ev.data as { type?: string; accessToken?: string; comercioId?: string } | null;
        if (!msg || msg.type !== 'elmenuxfa:auth') return;
        const token = String(msg.accessToken || '').trim();
        if (!token) return;
        writeBearer(token);
        if (msg.comercioId) {
          selectedComercioIdRef.current = msg.comercioId;
          setSelectedComercioId(msg.comercioId);
          writeStoredShop(msg.comercioId);
        }
        if (!gotToken) {
          gotToken = true;
          if (embedTimer) clearTimeout(embedTimer);
          setNeedsAuth(false);
          setShowAuthCard(false);
          setSessionReady(true);
        }
      };
      window.addEventListener('message', onEmbedMessage);
      postToParent({ type: 'elmenuxfa:ready' });
      embedTimer = setTimeout(() => {
        void (async () => {
          if (gotToken || cancelled) return;
          // Password/Google login inside the iframe persists on this origin — reuse it
          // when Flutter did not post a token (e.g. after a remount).
          try {
            const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
            const token = data.session?.access_token;
            if (token) {
              writeBearer(token);
              gotToken = true;
              setNeedsAuth(false);
              setShowAuthCard(false);
              setSessionReady(true);
              return;
            }
          } catch {
            /* fall through to auth card */
          }
          setNeedsAuth(true);
          setShowAuthCard(true);
          // Flutter ignores need-auth when logged out (keeps the inline card).
          // If the parent already has a session but postMessage lagged, it can fall back to native.
          postToParent({ type: 'elmenuxfa:need-auth' });
          setSessionReady(true);
        })();
      }, 4000);
    } else {
      void (async () => {
        try {
          const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
          const token = data.session?.access_token;
          if (token) writeBearer(token);
        } finally {
          if (!cancelled) setSessionReady(true);
        }
      })();
    }

    // Never wipe the thread on TOKEN_REFRESHED / INITIAL_SESSION — that felt like a "reset".
    // Embedded: still honor SIGNED_IN from the inline BusinessAuthCard (password/Google).
    const { data: sub } = sb?.auth.onAuthStateChange((event, session) => {
      if (embedded) {
        if (event === 'SIGNED_IN' && session?.access_token) {
          writeBearer(session.access_token);
          setNeedsAuth(false);
          setShowAuthCard(false);
        }
        return;
      }
      // Never wipe the bearer on TOKEN_REFRESHED / INITIAL_SESSION with a null session —
      // that flicker made /asistente-negocio outside the Flutter embed feel logged out.
      if (event === 'SIGNED_OUT') {
        writeBearer(null);
        setNeedsAuth(true);
        setShowAuthCard(true);
        return;
      }
      if (session?.access_token) {
        writeBearer(session.access_token);
        if (event === 'SIGNED_IN') {
          setNeedsAuth(false);
          setShowAuthCard(false);
          const onlyGreeting = messagesRef.current.length <= 1;
          if (onlyGreeting) setBootKey((k) => k + 1);
        }
      }
    }) ?? { data: { subscription: null } };
    return () => {
      cancelled = true;
      if (embedTimer) clearTimeout(embedTimer);
      if (onEmbedMessage) window.removeEventListener('message', onEmbedMessage);
      sub.subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const embedded = isEmbedded();
    const sync = () => {
      // Inside an iframe (app.elmenuxfa.com/asistente), the parent container already
      // resizes with the mobile keyboard. Using visualViewport.height inside an iframe
      // double-shrinks on Android Chrome and leaves an empty band below the composer.
      if (embedded) {
        setFrameStyle({
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100%',
          maxHeight: '100%',
        });
        return;
      }
      const vv = window.visualViewport;
      if (!vv) {
        setFrameStyle({
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100dvh',
          maxHeight: '100dvh',
        });
        return;
      }
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      setFrameStyle({
        position: 'fixed',
        left: 0,
        right: 0,
        top: 0,
        width: '100%',
        height: `${vv.height}px`,
        maxHeight: `${vv.height}px`,
      });
    };
    sync();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    return () => {
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
    };
  }, []);

  // Paint html/body with the chat background so mobile keyboard animations never flash purple/white.
  useEffect(() => {
    const bg = theme === 'dark' ? '#0b0b0b' : '#efeae2';
    const prevHtml = document.documentElement.style.backgroundColor;
    const prevBody = document.body.style.backgroundColor;
    document.documentElement.style.backgroundColor = bg;
    document.body.style.backgroundColor = bg;
    return () => {
      document.documentElement.style.backgroundColor = prevHtml;
      document.body.style.backgroundColor = prevBody;
    };
  }, [theme]);

  useEffect(() => {
    stickRef.current = true;
    setShowJump(false);
    lastAutoScrollRef.current = Date.now();
    // Scroll only the message list (scrollIntoView can also shift the outer frame on mobile).
    const list = listRef.current;
    if (list) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
    else bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy, showAuthCard]);

  // Cards, images and sheets grow after the message renders: keep the newest content in view
  // unless the owner deliberately scrolled up.
  useEffect(() => {
    const list = listRef.current;
    const content = contentRef.current;
    if (!list || !content || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (!stickRef.current) return;
      lastAutoScrollRef.current = Date.now();
      list.scrollTop = list.scrollHeight;
    });
    ro.observe(content);
    return () => ro.disconnect();
  }, [mounted]);

  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant') return;
    if (playedReceiveIdsRef.current.has(last.id)) return;
    playedReceiveIdsRef.current.add(last.id);
    playChatSound('messageReceived');
  }, [messages]);

  useEffect(() => {
    if (!sessionReady) return;
    let cancelled = false;
    async function boot() {
      setBusy(true);
      try {
        const { res, json } = await apiPost({
          handoffCode: code || undefined,
          handoffAction: 'peek',
          comercioId: selectedComercioIdRef.current || undefined,
        });
        if (!res.ok || json.ok === false) throw new Error(json.error || 'boot_failed');
        if (cancelled) return;
        if (json.selectedComercioId) applySelectedShop(json.selectedComercioId);
        // A shop remembered from another account on this device must not hide the setup card.
        else if (json.needsComercioSelect || json.showBusinessSetup) applySelectedShop(null);
        const id = newId('a');
        playedReceiveIdsRef.current.add(id);
        const wantAuth = Boolean(json.needsAuth || json.showAuthCard || json.authenticated === false);
        // Persist handoff continuity for reload / post-login (never put secrets in URL).
        const stored = loadBusinessHandoffContext();
        const hint =
          (json as { handoffHint?: string }).handoffHint ||
          stored?.pendingOperation ||
          stored?.summary ||
          stored?.conversationHint ||
          null;
        if (code || stored || hint) {
          saveBusinessHandoffContext({
            ...(stored || {}),
            profile: 'business',
            source: stored?.source || 'wa_platform',
            pendingOperation: stored?.pendingOperation || null,
            summary: stored?.summary || hint,
            conversationHint: stored?.conversationHint || hint,
            candidateComercioId:
              json.selectedComercioId || stored?.candidateComercioId || null,
          });
        }
        // Preserve an in-progress thread unless this is first boot or an intentional reboot.
        const preserve =
          bootedOnceRef.current &&
          messagesRef.current.length > 1 &&
          !wantAuth;
        if (Array.isArray(json.membership)) {
          const names: Record<string, string> = {};
          const logos: Record<string, string> = {};
          for (const m of json.membership) {
            if (!m?.comercioId) continue;
            names[m.comercioId] = m.nombre || '';
            if (typeof m.logoUrl === 'string' && m.logoUrl.trim()) {
              logos[m.comercioId] = m.logoUrl.trim();
            }
          }
          setShopNames(names);
          setShopLogos(logos);
        }
        const scope = threadScopeFromToken(readBearer());
        threadScopeRef.current = scope;
        if (scope !== 'anon') setThreadList(listThreads(scope));
        const shopNow = json.selectedComercioId || selectedComercioIdRef.current || null;
        const onboardingStep = Boolean(json.showBusinessSetup || json.showMenuStarter || json.showNewBusiness);
        const requestedThreadId = initialThreadIdRef.current || readThreadIdFromLocation();
        initialThreadIdRef.current = null;
        let restored: ReturnType<typeof loadThread> = null;
        // Entering from a WhatsApp link (?h=...) ALWAYS starts a clean conversation for that topic
        // (unless the exact same link already created a thread on this device, in which case we
        // reopen only that thread — never mixing unrelated past chats).
        const comingFromWaLink = Boolean(code);
        if (!preserve && !wantAuth && !onboardingStep && !skipRestoreRef.current && scope !== 'anon') {
          if (comingFromWaLink) {
            const byCode = code ? findThreadByHandoffCode(scope, code) : null;
            if (byCode) restored = loadThread(scope, byCode.id);
          } else if (requestedThreadId) {
            restored = loadThread(scope, requestedThreadId);
          } else {
            const activeId = getActiveThreadId(scope);
            const candidate = activeId ? loadThread(scope, activeId) : null;
            if (candidate && (!candidate.meta.comercioId || !shopNow || candidate.meta.comercioId === shopNow)) {
              restored = candidate;
            }
          }
        }
        skipRestoreRef.current = false;
        if (restored) {
          const back = msgsFromStored(restored.messages);
          threadIdRef.current = restored.meta.id;
          setActiveThreadState(restored.meta.id);
          setActiveThreadId(scope, restored.meta.id);
          syncThreadUrl(restored.meta.id, 'replace');
          photoTargetRef.current = lastAwaitPhoto(back);
          setMessages(back);
        } else if (!preserve) {
          const nextId = newThreadId();
          threadIdRef.current = nextId;
          setActiveThreadState(nextId);
          // The server text already says "Seguimos con …" / "Retomamos …"; never repeat it.
          const alreadyContinues = /\b(seguimos con|retomamos)\b/i.test(json.text || '');
          const continuity =
            !wantAuth && Boolean(json.handoffValid) && hint && !alreadyContinues
              ? `\n\nSigo con tu solicitud: *${hint}*. ¿La aplicamos?`
              : '';
          const firstMsg: Msg = {
            id,
            role: 'assistant',
            text: `${json.text || '¡Hola! 👋'}${continuity}`,
            createdAt: Date.now(),
            proposal: json.proposal ?? null,
            showAuthCard: wantAuth,
            showBusinessSetup: Boolean(json.showBusinessSetup),
            showNewBusiness: Boolean(json.showNewBusiness),
            menuStarter: json.showMenuStarter ?? null,
            menuView: json.menuView ?? null,
          };
          setMessages([firstMsg]);
          if (!wantAuth && !onboardingStep && scope !== 'anon' && comingFromWaLink) {
            saveThread(scope, nextId, shopNow, [firstMsg], {
              titleHint: hint || null,
              handoffCode: code,
              allowAssistantOnly: true,
            });
            setActiveThreadId(scope, nextId);
            setThreadList(listThreads(scope));
            syncThreadUrl(nextId, 'replace');
          } else if (!wantAuth && !onboardingStep && requestedThreadId) {
            // Requested thread ID does not exist locally → reset URL to clean new chat.
            syncThreadUrl(null, 'replace');
          }
          // The WhatsApp context lives in the first message; the input always starts empty
          // so the owner can simply continue the conversation.
        }
        bootedOnceRef.current = true;
        setNeedsAuth(wantAuth);
        setShowAuthCard(wantAuth);
        setChips(mapChips(json.chips));
      } catch {
        if (cancelled) return;
        if (!bootedOnceRef.current || messagesRef.current.length <= 1) {
          setMessages([
            {
              id: newId('a'),
              role: 'assistant',
              text: 'Uy, no pude cargar 😅 Recarga un momentito y seguimos aquí mismo.',
              createdAt: Date.now(),
              showAuthCard: true,
            },
          ]);
          setShowAuthCard(true);
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [apiPost, applySelectedShop, code, bootKey, mapChips, sessionReady]);

  // Debounced autosave of the conversation (text only; tiny writes, never blocks typing).
  useEffect(() => {
    if (!sessionReady || needsAuth || !threadIdRef.current) return;
    const scope = threadScopeRef.current;
    if (scope === 'anon' || messages.length < 2) return;
    const t = window.setTimeout(() => {
      const id = threadIdRef.current;
      if (!id) return;
      saveThread(scope, id, selectedComercioIdRef.current, messagesRef.current);
      setActiveThreadId(scope, id);
      setActiveThreadState(id);
      setThreadList(listThreads(scope));
      syncThreadUrl(id, 'replace');
    }, 600);
    return () => window.clearTimeout(t);
  }, [messages, needsAuth, sessionReady]);

  const startNewConversation = useCallback(() => {
    const scope = threadScopeRef.current;
    if (threadIdRef.current && scope !== 'anon') {
      saveThread(scope, threadIdRef.current, selectedComercioIdRef.current, messagesRef.current);
    }
    const freshId = newThreadId();
    threadIdRef.current = freshId;
    setActiveThreadState(freshId);
    setActiveThreadId(scope, null);
    if (scope !== 'anon') setThreadList(listThreads(scope));
    syncThreadUrl(null, 'push');
    skipRestoreRef.current = true;
    bootedOnceRef.current = false;
    photoTargetRef.current = null;
    pendingImageRef.current = null;
    setCode(null);
    setThreadsOpen(false);
    setMessages([]);
    setBootKey((k) => k + 1);
  }, []);

  const openThreads = useCallback(() => {
    const scope = threadScopeRef.current;
    if (threadIdRef.current && scope !== 'anon') {
      saveThread(scope, threadIdRef.current, selectedComercioIdRef.current, messagesRef.current);
    }
    setThreadList(listThreads(scope));
    setThreadsOpen(true);
  }, []);

  const openThread = useCallback(
    (id: string, opts?: { fromHistory?: boolean }) => {
      const scope = threadScopeRef.current;
      if (threadIdRef.current && threadIdRef.current !== id) {
        saveThread(scope, threadIdRef.current, selectedComercioIdRef.current, messagesRef.current);
      }
      const found = loadThread(scope, id);
      if (!found) {
        setThreadList(listThreads(scope));
        return;
      }
      threadIdRef.current = id;
      setActiveThreadState(id);
      setActiveThreadId(scope, id);
      setCode(null);
      if (found.meta.comercioId) applySelectedShop(found.meta.comercioId);
      pendingImageRef.current = null;
      const restoredMsgs = msgsFromStored(found.messages);
      photoTargetRef.current = lastAwaitPhoto(restoredMsgs);
      setMessages(restoredMsgs);
      setThreadList(listThreads(scope));
      if (!opts?.fromHistory) syncThreadUrl(id, 'push');
      setThreadsOpen(false);
    },
    [applySelectedShop],
  );

  const removeThread = useCallback((id: string) => {
    const scope = threadScopeRef.current;
    deleteThread(scope, id);
    const remaining = listThreads(scope);
    setThreadList(remaining);
    if (threadIdRef.current === id) {
      const freshId = newThreadId();
      threadIdRef.current = freshId;
      setActiveThreadState(freshId);
      setActiveThreadId(scope, null);
      syncThreadUrl(null, 'replace');
      skipRestoreRef.current = true;
      bootedOnceRef.current = false;
      setCode(null);
      setMessages([]);
      setBootKey((k) => k + 1);
    }
  }, []);

  // Support browser Back/Forward between per-conversation URLs (/asistente-negocio/c/<id>).
  useEffect(() => {
    if (typeof window === 'undefined' || isEmbedded()) return;
    const onPop = () => {
      const id = readThreadIdFromLocation();
      if (id && id !== threadIdRef.current) {
        openThread(id, { fromHistory: true });
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [openThread]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ChatThemeMode = prev === 'dark' ? 'light' : 'dark';
      saveChatTheme(next);
      return next;
    });
  }, []);

  const toggleSounds = useCallback(() => {
    setSoundsEnabled((prev) => {
      const next = !prev;
      setChatSoundsEnabled(next);
      return next;
    });
  }, []);

  const consumeOnce = useCallback(async () => {
    if (consumedRef.current || !code) return;
    consumedRef.current = true;
    await apiPost({
      handoffCode: code,
      handoffAction: 'consume',
    }).catch(() => null);
  }, [apiPost, code]);

  const pushAssistant = useCallback((json: ApiJson) => {
    const wantAuth = Boolean(json.needsAuth || json.showAuthCard);
    setNeedsAuth(wantAuth);
    setShowAuthCard(wantAuth);
    if (json.selectedComercioId) applySelectedShop(json.selectedComercioId);
    if (json.needsComercioSelect || json.showBusinessSetup) applySelectedShop(null);
    if (json.chips?.length) {
      setChips(mapChips(json.chips));
    } else if (json.awaitPhoto) {
      setChips(
        mapChips([
          { id: 'take_photo', label: '📸 Tomar foto', text: 'tomar foto' },
          { id: 'photo_gallery', label: '🖼️ Galería', text: 'usar galería' },
        ]),
      );
    }
    // Only replace the photo target when the server sends a new one (or clears with null
    // on a dedicated awaitPhoto field). Don't wipe it on ordinary text turns.
    if (json.awaitPhoto) {
      photoTargetRef.current = json.awaitPhoto;
    }
    pendingImageRef.current = json.pendingImageUrl ?? null;
    const showNew = Boolean(json.showNewBusiness);
    const showSetup = Boolean(json.showBusinessSetup);
    const resolved = json.proposalResolved;
    if (resolved === 'cancelled' || resolved === 'applied') {
      clearBusinessHandoffPending();
    }
    setMessages((m) => {
      // Cancel / list_shops must hide any stuck “Nuevo negocio” card from prior turns.
      let next =
        !showNew && !showSetup
          ? m.map((msg) =>
              msg.showNewBusiness || msg.showBusinessSetup
                ? { ...msg, showNewBusiness: false, showBusinessSetup: false }
                : msg,
            )
          : m;
      if (resolved === 'cancelled' || resolved === 'applied') {
        next = resolveOpenProposals(next, resolved);
      } else if (json.proposal?.confirmToken) {
        // A newer proposal supersedes older open cards.
        next = resolveOpenProposals(next, 'cancelled');
      }
      return [
        ...next,
        {
          id: newId('a'),
          role: 'assistant',
          text: json.text || 'No me llegó respuesta esta vez 😅 Intenta de nuevo en un momento.',
          createdAt: Date.now(),
          awaitPhoto: json.awaitPhoto ?? null,
          proposal: json.proposal ?? null,
          proposalStatus: json.proposal?.confirmToken ? 'pending' : undefined,
          showAuthCard: wantAuth,
          showAccountCard: json.showAccountCard ?? null,
          showBusinessSetup: showSetup,
          showNewBusiness: showNew,
          planPayment: json.showPlanPayment ?? null,
          menuView: json.menuView ?? null,
          ordersView: json.ordersView ?? null,
          metricsView: json.metricsView ?? null,
          analyticsView: json.analyticsView ?? null,
          customersView: json.customersView ?? null,
          paymentsView: json.paymentsView ?? null,
          card: json.card ?? null,
          imageUrl: json.imageUrl ?? null,
          fileAttachment: json.fileAttachment ?? null,
        },
      ];
    });
  }, [applySelectedShop, mapChips]);

  const postConfirmAction = useCallback(
    async (proposal: Proposal, action: 'apply' | 'cancel') => {
      const token = proposal.confirmToken;
      setMessages((m) =>
        resolveOpenProposals(m, action === 'cancel' ? 'cancelled' : 'applied', token),
      );
      clearBusinessHandoffPending();
      unlockAudio();
      busyRef.current = true;
      setBusy(true);
      try {
        const { json } = await apiPost({
          confirmToken: token,
          confirmAction: action,
          handoffCode: code || undefined,
          handoffAction: 'peek',
          comercioId: selectedComercioIdRef.current || undefined,
        });
        const followUp = proposal.followUpText?.trim();
        const withResolved: ApiJson = {
          ...json,
          proposalResolved:
            json.proposalResolved ??
            (action === 'cancel' ? 'cancelled' : 'applied'),
          chips: followUp
            ? [
                { id: 'follow_up', label: `➡️ Ahora: ${followUp}`.slice(0, 60), text: followUp },
                ...(json.chips || []).filter((c) => c.id !== 'follow_up'),
              ]
            : json.chips,
        };
        pushAssistant(withResolved);
      } catch {
        setMessages((m) => [
          ...m,
          {
            id: newId('a'),
            role: 'assistant',
            text:
              action === 'cancel'
                ? 'Cambio cancelado en pantalla; no pude avisar al servidor. No toqué nada.'
                : 'No pude confirmar eso ahora 😅 Prueba otra vez.',
            createdAt: Date.now(),
          },
        ]);
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [apiPost, code, pushAssistant, unlockAudio],
  );

  const onConfirm = useCallback(
    async (proposal: Proposal, action: 'apply' | 'cancel') => {
      if (busyRef.current) return;
      await postConfirmAction(proposal, action);
    },
    [postConfirmAction],
  );

  const sendText = useCallback(
    async (
      text: string,
      opts?: {
        comercioId?: string | null;
        imageUrl?: string | null;
        /** Product the uploaded photo belongs to (photo picker card). */
        imageProductId?: string | null;
        /** Local photo preview for the user bubble (no product-photo routing). */
        previewImageUrl?: string | null;
        voice?: { url: string; durationMs: number; bytes?: number } | null;
        /** Reuse an optimistic bubble id (voice/image pending → ready). */
        replaceMessageId?: string | null;
      },
    ) => {
      const trimmed = text.trim();
      const hasVoice = Boolean(opts?.voice?.url);
      if ((!trimmed && !opts?.imageUrl && !hasVoice) || busyRef.current) return;
      if (opts?.comercioId) applySelectedShop(opts.comercioId);

      // Camera / gallery shortcuts (chips may also trigger these without sending text).
      if (/^tomar foto$/i.test(trimmed) && !opts?.imageUrl && !hasVoice) {
        const cam = document.querySelector(
          '[data-chat-camera-input="1"]',
        ) as HTMLInputElement | null;
        cam?.click();
        return;
      }
      if (/^usar galer[ií]a$/i.test(trimmed) && !opts?.imageUrl && !hasVoice) {
        const gal = document.querySelector(
          '[data-chat-gallery-input="1"]',
        ) as HTMLInputElement | null;
        gal?.click();
        return;
      }

      // Route verbal cancel/confirm through structured confirm so nonces are consumed.
      const pendingProposals = messagesRef.current.filter(isProposalPending);
      const isCancelText =
        /^(cancelar|cancel|cancela|cancelame|no)$/i.test(trimmed) ||
        /^cancelar\b/i.test(trimmed);
      const isConfirmText =
        /^(confirmar|confirma|confirmalo|confirmala|sí|si|dale|ok|okay|listo)$/i.test(
          trimmed,
        );
      if (isCancelText && pendingProposals.length > 0 && !opts?.imageUrl && !hasVoice) {
        const userMsg: Msg = {
          id: newId('u'),
          role: 'user',
          text: trimmed,
          createdAt: Date.now(),
          deliveryStatus: 'sent',
        };
        const next = [...messagesRef.current, userMsg];
        messagesRef.current = next;
        setMessages(next);
        playChatSound('messageSent');
        const tokens = [
          ...new Set(
            pendingProposals
              .map((m) => m.proposal?.confirmToken)
              .filter((t): t is string => Boolean(t)),
          ),
        ];
        setMessages((m) => resolveOpenProposals(m, 'cancelled'));
        clearBusinessHandoffPending();
        unlockAudio();
        busyRef.current = true;
        setBusy(true);
        try {
          let lastJson: ApiJson | null = null;
          for (const token of tokens) {
            const { json } = await apiPost({
              confirmToken: token,
              confirmAction: 'cancel',
              handoffCode: code || undefined,
              handoffAction: 'peek',
              comercioId: selectedComercioIdRef.current || undefined,
            });
            lastJson = json;
          }
          if (lastJson) {
            pushAssistant({
              ...lastJson,
              proposalResolved: 'cancelled',
              proposal: null,
            });
          }
        } catch {
          setMessages((m) => [
            ...m,
            {
              id: newId('a'),
              role: 'assistant',
              text: 'Cambio cancelado en pantalla; no pude avisar al servidor. No toqué nada.',
              createdAt: Date.now(),
            },
          ]);
        } finally {
          busyRef.current = false;
          setBusy(false);
        }
        return;
      }
      if (isConfirmText && !opts?.imageUrl && !hasVoice) {
        const userMsg: Msg = {
          id: newId('u'),
          role: 'user',
          text: trimmed,
          createdAt: Date.now(),
          deliveryStatus: 'sent',
        };
        const next = [...messagesRef.current, userMsg];
        messagesRef.current = next;
        setMessages(next);
        playChatSound('messageSent');
        if (pendingProposals.length === 0) {
          setMessages((m) => [
            ...m,
            {
              id: newId('a'),
              role: 'assistant',
              text: 'No hay un cambio pendiente para confirmar.',
              createdAt: Date.now(),
            },
          ]);
          return;
        }
        if (pendingProposals.length > 1) {
          setMessages((m) => [
            ...m,
            {
              id: newId('a'),
              role: 'assistant',
              text: 'Hay varios cambios pendientes. Toca *Confirmar* en la tarjetita que quieras aplicar ✅',
              createdAt: Date.now(),
            },
          ]);
          return;
        }
        await postConfirmAction(pendingProposals[0]!.proposal!, 'apply');
        return;
      }
      // A photo is waiting for its product: the next answer ("Agua 1L", a chip) completes it.
      const carriedImage =
        !opts?.imageUrl &&
        pendingImageRef.current &&
        !/^(no\b|cancel|nada|olvid|ya no|dejalo|déjalo|ver |menu|menú|pedido|ayuda|venta|hola|gracias)/i.test(trimmed)
          ? pendingImageRef.current
          : null;
      const sendImageUrl = opts?.imageUrl || carriedImage || undefined;
      const outbound =
        trimmed ||
        (opts?.imageUrl ? 'Cambiar foto de producto' : '');
      if (!outbound) return;

      const lower = trimmed.toLowerCase();
      if (needsAuth && /entrar|login|iniciar/.test(lower)) {
        setShowAuthCard(true);
        setAuthModeHint('login');
        setMessages((m) => [
          ...m,
          { id: newId('u'), role: 'user', text: trimmed, createdAt: Date.now() },
          {
            id: newId('a'),
            role: 'assistant',
            text: 'Perfecto 🔐 Entra con tu correo en la tarjetita de abajo — no tienes que salir del chat.',
            createdAt: Date.now(),
            showAuthCard: true,
          },
        ]);
        return;
      }
      if (needsAuth && /registrar|registrarme|crear (mi )?cuenta|sign ?up/.test(lower)) {
        setShowAuthCard(true);
        setAuthModeHint('register');
        setMessages((m) => [
          ...m,
          { id: newId('u'), role: 'user', text: trimmed, createdAt: Date.now() },
          {
            id: newId('a'),
            role: 'assistant',
            text: '¡Vamos! ✨ Crea tu cuenta en la tarjetita de abajo, aquí mismo en el chat.',
            createdAt: Date.now(),
            showAuthCard: true,
          },
        ]);
        return;
      }
      if (!needsAuth && !selectedComercioIdRef.current && /registrar|crear/.test(lower) && /negocio|local|restaurante|tienda/.test(lower)) {
        setMessages((m) => [
          ...m,
          { id: newId('u'), role: 'user', text: trimmed, createdAt: Date.now() },
          {
            id: newId('a'),
            role: 'assistant',
            text: '¡Dale! 🏪 Llena la tarjetita de abajo y en un minuto tu negocio queda registrado.',
            createdAt: Date.now(),
            showBusinessSetup: true,
          },
        ]);
        return;
      }

      unlockAudio();
      const quoted = replyToRef.current;
      setReplyTo(null);
      const replaceId = opts?.replaceMessageId || null;
      const base = messagesRef.current;
      const userMsg: Msg = {
        id: replaceId || newId('u'),
        role: 'user',
        text: outbound,
        createdAt: Date.now(),
        voiceUrl: opts?.voice?.url ?? null,
        voiceDurationMs: opts?.voice?.durationMs,
        voicePending: false,
        voiceBytes: opts?.voice?.bytes,
        mediaPending: false,
        uploadProgress: undefined,
        deliveryStatus: 'sent',
        imageUrl: opts?.imageUrl || opts?.previewImageUrl || null,
        ...(quoted ? { replyTo: quoted } : {}),
      };
      // Always read the live thread (messagesRef). The React state closure is often
      // stale right after an optimistic voice bubble — replace would miss and wipe it.
      const nextMsgs =
        replaceId && base.some((m) => m.id === replaceId)
          ? base.map((m) => (m.id === replaceId ? { ...m, ...userMsg, id: replaceId } : m))
          : [...base, userMsg];
      messagesRef.current = nextMsgs;
      setMessages(nextMsgs);
      if (!replaceId) playChatSound('messageSent');
      busyRef.current = true;
      setBusy(true);
      await consumeOnce();
      try {
        const apiMessages = nextMsgs
          .filter((m) => m.text.trim())
          .slice(-30)
          .map((m, idx, arr) => {
            const isLast = idx === arr.length - 1;
            const body =
              isLast && quoted
                ? `${buildReplyContextLine(quoted, base)}\n${m.text}`.slice(0, 1900)
                : m.text.slice(0, 1900);
            return { role: m.role, text: body };
          });
        const { json } = await apiPost({
          // Only the latest turns travel to the server (it keeps at most 40): a long saved thread
          // must never make the request fail.
          messages: apiMessages,
          handoffCode: code || undefined,
          handoffAction: 'peek',
          comercioId: selectedComercioIdRef.current || undefined,
          imageUrl: sendImageUrl,
          imageProductId: opts?.imageUrl ? opts?.imageProductId || undefined : undefined,
        });
        pushAssistant(json);
      } catch {
        setMessages((m) => [
          ...m,
          {
            id: newId('a'),
            role: 'assistant',
            text: 'Se me fue la red un segundo 😅 Intenta de nuevo.',
            createdAt: Date.now(),
          },
        ]);
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [apiPost, applySelectedShop, code, consumeOnce, needsAuth, postConfirmAction, pushAssistant, unlockAudio],
  );

  /** Structured submit from an in-chat card: shows a short user bubble, sends typed fields. */
  const sendCardAction = useCallback(
    async (label: string, action: BusinessCardAction) => {
      if (busyRef.current) return;
      unlockAudio();
      const userMsg: Msg = {
        id: newId('u'),
        role: 'user',
        text: label,
        createdAt: Date.now(),
        deliveryStatus: 'sent',
      };
      const nextMsgs = [...messagesRef.current, userMsg];
      messagesRef.current = nextMsgs;
      setMessages(nextMsgs);
      playChatSound('messageSent');
      busyRef.current = true;
      setBusy(true);
      try {
        const { json } = await apiPost({
          messages: nextMsgs
            .filter((m) => m.text.trim())
            .slice(-12)
            .map((m) => ({ role: m.role, text: m.text.slice(0, 1900) })),
          handoffCode: code || undefined,
          handoffAction: 'peek',
          comercioId: selectedComercioIdRef.current || undefined,
          cardAction: action,
        });
        pushAssistant(json);
      } catch {
        setMessages((m) => [
          ...m,
          {
            id: newId('a'),
            role: 'assistant',
            text: 'Se me fue la red un segundo 😅 Intenta de nuevo.',
            createdAt: Date.now(),
          },
        ]);
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [apiPost, code, pushAssistant, unlockAudio],
  );

  const pushOnboardingMessage = useCallback((msg: Omit<Msg, 'id' | 'role' | 'createdAt'>) => {
    setMessages((m) => [...m, { id: newId('a'), role: 'assistant', createdAt: Date.now(), ...msg }]);
  }, []);

  const onShopCreated = useCallback(
    (shop: CreatedShop) => {
      applySelectedShop(shop.comercioId);
      setShopNames((prev) => ({ ...prev, [shop.comercioId]: shop.nombre }));
      setChips(mapChips([{ id: 'menu', label: '📋 Ver menú', text: 'ver menú' }]));
      pushOnboardingMessage({
        text: `¡Listo! *${shop.nombre}* ya está registrado 🎉\n\nAhora lo mejor: tu menú 📋 Mándame una foto de tu carta y la IA crea tus platos con sus precios, o escríbelos tú.`,
        menuStarter: shop,
      });
    },
    [applySelectedShop, mapChips, pushOnboardingMessage],
  );

  const onMenuBuilt = useCallback(
    (shop: CreatedShop, result: MenuBuildResult) => {
      pushOnboardingMessage({
        text: `¡Tu menú quedó armado! ✨ Creé *${result.createdCategories} ${
          result.createdCategories === 1 ? 'categoría' : 'categorías'
        }* y *${result.createdProducts} ${result.createdProducts === 1 ? 'producto' : 'productos'}*.${
          result.note ? `\n\n⚠️ ${result.note}` : ''
        }\n\nRevísalo y, si algo no quedó bien, dímelo aquí: "cambia el precio de la arepa a $4" ✍️`,
        menuReady: { shop, result },
      });
      setChips(
        mapChips([
          { id: 'menu', label: '📋 Ver menú', text: 'ver menú' },
          { id: 'add', label: '➕ Agregar plato', text: 'quiero agregar un plato' },
          { id: 'member', label: '💳 Membresía', text: 'membresía' },
        ]),
      );
    },
    [mapChips, pushOnboardingMessage],
  );

  const onActivatePlan = useCallback(
    (shop: CreatedShop) => {
      pushOnboardingMessage({
        text: `¡Vamos a activar *${shop.nombre}*! 💳 Elige tu plan y paga aquí mismo: en cuanto verifiquemos tu pago, tu menú queda público para tus clientes.`,
        planPayment: shop,
      });
    },
    [pushOnboardingMessage],
  );

  const onPlanActive = useCallback(
    (shop: CreatedShop & { purpose?: 'activate' | 'renew' }) => {
      const renewed = shop.purpose === 'renew';
      pushOnboardingMessage({
        text: renewed
          ? `¡Membresía renovada! 🎉 *${shop.nombre}* queda con el plan extendido.\n\nCuando quieras ver el corte o renovar otra vez, dime *mi membresía*. ¿Qué más ajustamos?`
          : `¡Tu plan está activo! 🎉 *${shop.nombre}* ya es público y tus clientes pueden ver el menú y pedir.\n\nComparte tu enlace y, cuando llegue un pedido, te aviso por aquí. ¿Qué más ajustamos?`,
      });
      setChips(
        mapChips([
          { id: 'menu', label: '📋 Ver menú', text: 'ver menú' },
          { id: 'link', label: '🔗 Enlace del menú', text: 'enlace del menú' },
          { id: 'orders', label: '🧾 Pedidos', text: 'pedidos' },
        ]),
      );
    },
    [mapChips, pushOnboardingMessage],
  );

  const onMenuLater = useCallback(
    (shop: CreatedShop) => {
      pushOnboardingMessage({
        text: 'Perfecto 👌 Escríbeme cada plato con su precio y yo lo agrego, por ejemplo:\n\n*agrega una arepa reina pepiada a $3.5*\n\nTe muestro un resumen y tú solo confirmas ✅',
        menuReady: { shop, result: null },
      });
    },
    [pushOnboardingMessage],
  );

  const onAuthed = useCallback((accessToken: string) => {
    writeBearer(accessToken);
    setNeedsAuth(false);
    setShowAuthCard(false);
    // The input always stays empty; the WhatsApp context is shown as a message on reboot.
    // One intentional reboot → home greeting with metrics (don't also append a duplicate bubble).
    bootedOnceRef.current = false;
    setBootKey((k) => k + 1);
  }, []);

  const onSend = useCallback(() => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    void sendText(text);
  }, [draft, sendText]);

  const postMedia = useCallback(async (file: Blob, name: string): Promise<MediaResponse | null> => {
    try {
      const fd = new FormData();
      fd.append('audience', 'business');
      fd.append('file', new File([file], name, { type: file.type || 'application/octet-stream' }));
      const headers: Record<string, string> = {};
      const token = readBearer();
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/assistant-media', { method: 'POST', headers, body: fd });
      return (await res.json()) as MediaResponse;
    } catch {
      return null;
    }
  }, []);

  const pushLocalAssistant = useCallback((text: string) => {
    setMessages((m) => [...m, { id: newId('a'), role: 'assistant', text, createdAt: Date.now() }]);
  }, []);

  const onSendVoice = useCallback(
    (payload: ChatVoicePayload) => {
      // Never silently drop a note while another turn/media is in flight — queue it.
      voiceQueueRef.current = voiceQueueRef.current
        .then(async () => {
          // Wait for the agent turn to finish so sendText is not busy-rejected.
          for (let i = 0; i < 200 && busyRef.current; i += 1) {
            await new Promise((r) => window.setTimeout(r, 50));
          }
          if (busyRef.current) return;

          unlockAudio();
          playChatSound('messageSent');
          const msgId = newId('u');
          const browserTranscript = isUnusableTranscript(payload.transcript)
            ? ''
            : (payload.transcript || '').trim();
          // Always run server STT — browser SpeechRecognition often returns
          // "[inaudible]" or short junk that used to skip the upload entirely.
          const optimistic: Msg = {
            id: msgId,
            role: 'user',
            text: '',
            createdAt: Date.now(),
            voiceUrl: payload.url,
            voiceDurationMs: payload.durationMs,
            voicePending: true,
            voiceBytes: payload.blob.size,
            uploadProgress: 0.15,
            deliveryStatus: 'pending',
          };
          messagesRef.current = [...messagesRef.current, optimistic];
          setMessages(messagesRef.current);
          mediaBusyRef.current = true;
          setMediaBusy(true);
          try {
            let transcript = browserTranscript;
            const media = await postMedia(payload.blob, 'voz.webm');
            if (media && media.ok && media.kind === 'audio') {
              const server = (media.transcript || '').trim();
              if (!isUnusableTranscript(server)) {
                transcript =
                  server.length >= browserTranscript.length
                    ? server
                    : browserTranscript || server;
              }
            }
            const cleared = messagesRef.current.map((row) =>
              row.id === msgId
                ? {
                    ...row,
                    voicePending: false,
                    uploadProgress: undefined,
                    deliveryStatus: 'sent' as const,
                  }
                : row,
            );
            messagesRef.current = cleared;
            setMessages(cleared);
            if (isUnusableTranscript(transcript)) {
              pushLocalAssistant(
                'No alcancé a entender tu audio 🎧 ¿Me lo repites un poquito más cerca del micrófono o me lo escribes?',
              );
              return;
            }
            mediaBusyRef.current = false;
            setMediaBusy(false);
            await sendText(transcript, {
              voice: {
                url: payload.url,
                durationMs: payload.durationMs,
                bytes: payload.blob.size,
              },
              replaceMessageId: msgId,
            });
          } finally {
            mediaBusyRef.current = false;
            setMediaBusy(false);
          }
        })
        .catch(() => {
          /* keep the queue alive */
        });
    },
    [postMedia, pushLocalAssistant, sendText, unlockAudio],
  );

  const onSendImage = useCallback(
    async (file: File, previewUrl: string, explicitTarget?: PhotoTarget | null) => {
      if (busy || mediaBusy) return;
      unlockAudio();
      const shopId = selectedComercioIdRef.current;
      const target = explicitTarget ?? photoTargetRef.current;
      setMediaBusy(true);
      try {
        const caption = draft.trim();
        let uploadFile = file;
        try {
          uploadFile = await prepareProductPhoto(file);
        } catch (err) {
          setMediaBusy(false);
          if (target) photoTargetRef.current = target;
          setMessages((m) => [
            ...m,
            { id: newId('u'), role: 'user', text: caption, createdAt: Date.now(), imageUrl: previewUrl },
          ]);
          pushLocalAssistant(
            'No pude leer esa foto (a veces la cámara manda HEIC o un archivo muy pesado) 😅 Prueba otra vez o usa *Galería*. El producto sigue seleccionado.',
          );
          void err;
          return;
        }
        // When we already know the product there is nothing to analyse: upload and propose.
        const analysisPromise = target
          ? Promise.resolve(null)
          : postMedia(uploadFile, uploadFile.name || 'foto.jpg');
        let uploaded: string | null = null;
        if (shopId) {
          try {
            const fd = new FormData();
            fd.append('comercioId', shopId);
            fd.append('file', uploadFile);
            const headers: Record<string, string> = {};
            const token = readBearer();
            if (token) headers.Authorization = `Bearer ${token}`;
            const res = await fetch('/api/asistente-negocio/upload', { method: 'POST', headers, body: fd });
            const json = (await res.json()) as { imageUrl?: string; ok?: boolean; error?: string };
            uploaded = json.imageUrl || null;
            if (!uploaded && !res.ok) {
              console.warn('product photo upload failed', res.status, json.error);
            }
          } catch {
            uploaded = null;
          }
        }
        const media = await analysisPromise;
        const analysis = media && media.ok && media.kind === 'image' ? media.analysis : null;
        setDraft('');
        setMediaBusy(false);

        const isProductPhoto = !analysis || analysis.tipo === 'plato' || analysis.tipo === 'logo' || analysis.tipo === 'otro';
        if (isProductPhoto) {
          if (!shopId || !uploaded) {
            if (target) photoTargetRef.current = target;
            setMessages((m) => [
              ...m,
              { id: newId('u'), role: 'user', text: caption, createdAt: Date.now(), imageUrl: previewUrl },
            ]);
            pushLocalAssistant(
              !shopId
                ? 'Primero elige el negocio 🏪 y luego mándame la foto.'
                : 'No pude subir la foto 😅 Intenta de nuevo con *Tomar foto* o *Galería* — el producto sigue seleccionado.',
            );
            return;
          }
          if (target) {
            await sendText(caption || `Foto para ${target.productName}`, {
              imageUrl: uploaded,
              imageProductId: target.productId,
            });
            // Target consumed on successful upload+send; keep it only on failures above.
            if (photoTargetRef.current?.productId === target.productId) {
              photoTargetRef.current = null;
            }
            return;
          }
          await sendText(caption || 'Foto del producto', { imageUrl: uploaded });
          return;
        }

        // Cards / receipts / screenshots: read them and answer in the chat.
        setMessages((m) => [
          ...m,
          { id: newId('u'), role: 'user', text: caption, createdAt: Date.now(), imageUrl: previewUrl },
        ]);
        playChatSound('messageSent');
        const lines = analysis.texto
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 12)
          .join('\n');
        if (analysis.tipo === 'menu') {
          pushLocalAssistant(
            `Leí tu carta 📋 ${analysis.resumen}\n\n${lines}\n\nDime qué quieres hacer con esto, por ejemplo: “agrega pizza margarita a 12” o “cambia el precio de la hawaiana a 14”, y lo preparo para que confirmes.`,
          );
        } else if (analysis.tipo === 'comprobante') {
          pushLocalAssistant(
            `Veo un comprobante 🧾 ${analysis.resumen}${lines ? `\n\n${lines}` : ''}\n\nSi es de un pedido, dime el número y lo marco como pagado.`,
          );
        } else {
          pushLocalAssistant(
            `Vi esto 👀 ${analysis.resumen}${lines ? `\n\n${lines}` : ''}\n\n¿Qué quieres que haga con esta imagen?`,
          );
        }
      } finally {
        setMediaBusy(false);
      }
    },
    [busy, draft, mediaBusy, postMedia, pushLocalAssistant, sendText, unlockAudio],
  );

  const vars = chatThemeVars(theme) as CSSProperties;
  const showChips =
    !needsAuth &&
    !busy &&
    !messages.some((m) => isProposalPending(m)) &&
    chips.length > 0;

  if (!mounted) {
    return (
      <div
        className="flex h-[100dvh] w-full items-center justify-center text-sm text-slate-500"
        data-business-assistant="1"
      >
        Cargando…
      </div>
    );
  }

  const showSidebarShell = !needsAuth && !showAuthCard;
  const goToPanelHome = () => {
    if (isEmbedded()) {
      postToParent({ type: 'elmenuxfa:navigate', target: 'home' });
      return;
    }
    window.location.href = BUSINESS_ASSISTANT_APP_HOME;
  };
  const openMenuInChat = () => {
    setThreadsOpen(false);
    void sendText('ver mi menú');
  };

  return (
    <div
      className="flex w-full flex-col overflow-hidden"
      style={{ ...vars, ...frameStyle }}
      data-chat-theme={theme}
      data-business-assistant="1"
      onPointerDownCapture={unlockAudio}
    >
      <div className="flex h-full w-full flex-row overflow-hidden bg-[var(--chat-bg)]">
        {/* Desktop modern WhatsApp–style left rail + Chats sidebar */}
        {showSidebarShell ? (
          <div
            className="hidden h-full w-[400px] shrink-0 border-r md:flex lg:w-[440px]"
            style={{ borderColor: 'var(--chat-header-border)' }}
            data-testid="business-threads-sidebar"
          >
            <BusinessThreadsSidebar
              threads={threadList}
              activeId={activeThreadId}
              shopNames={shopNames}
              shopLogos={shopLogos}
              theme={theme}
              mode="desktop"
              onOpen={(id) => openThread(id)}
              onDelete={removeThread}
              onNew={startNewConversation}
              onBackToPanel={goToPanelHome}
              onOpenMenuInChat={openMenuInChat}
              onToggleTheme={toggleTheme}
            />
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <ChatHeader
            businessName={
              selectedComercioId && shopNames[selectedComercioId]
                ? `Asistente de ${shopNames[selectedComercioId]}`
                : 'Asistente del negocio'
            }
            logoUrl={
              (selectedComercioId && shopLogos[selectedComercioId]) || BRAND_AVATAR
            }
            initialLetter={
              (
                (selectedComercioId && shopNames[selectedComercioId]) ||
                'A'
              )
                .trim()
                .charAt(0)
                .toUpperCase() || 'A'
            }
            cartCount={0}
            cartTotalLabel=""
            theme={theme}
            onToggleTheme={toggleTheme}
            hideBackOnDesktop={showSidebarShell}
            onBack={() => {
              // Mobile: ← returns to the full-screen Chats list (exact WhatsApp Android UX).
              if (showSidebarShell && typeof window !== 'undefined' && window.innerWidth < 768) {
                openThreads();
                return;
              }
              goToPanelHome();
            }}
            onOpenMenu={() => undefined}
            onOpenCart={() => undefined}
            onNewConversation={startNewConversation}
            hideCommerceActions
            extraMenuActions={[
              { id: 'threads', label: 'Chats', onSelect: openThreads, testId: 'business-threads-open' },
              { id: 'panel', label: 'Ir al panel', onSelect: goToPanelHome },
            ]}
            isTyping={busy}
            subtitle={busy ? undefined : 'en línea'}
            soundsEnabled={soundsEnabled}
            onToggleSounds={toggleSounds}
          />

        <div
          className="relative flex min-h-0 flex-1 flex-col"
          style={{ backgroundColor: 'var(--chat-bg)' }}
          data-chat-wallpaper="1"
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-0"
            data-chat-doodle="1"
            style={{
              backgroundImage: `url('${CHAT_DOODLE_URL}')`,
              backgroundRepeat: 'repeat',
              backgroundPosition: 'top center',
              backgroundSize: '420px auto',
              opacity: theme === 'dark' ? 0.06 : 0.055,
              filter: theme === 'light' ? 'invert(1)' : 'none',
            }}
          />

          <div
            id={listId}
            ref={listRef}
            onScroll={(e) => {
              if (Date.now() - lastAutoScrollRef.current < 700) return;
              const el = e.currentTarget;
              const near = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
              stickRef.current = near;
              setShowJump(!near);
            }}
            className="chat-scrollbar relative z-10 flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden overscroll-contain px-0 py-2 [touch-action:pan-y]"
            role="log"
            aria-live="polite"
            data-testid="business-thread"
            data-chat-scroll="1"
          >
            <div ref={contentRef} className="flex w-full flex-col px-3 pb-3 md:px-4 md:pb-4">
              {messages.map((m, index) => {
                const prev = messages[index - 1];
                const isUser = m.role === 'user';
                const dayChanged = !prev || chatDayKey(prev.createdAt) !== chatDayKey(m.createdAt);
                const groupedWithPrev = Boolean(prev) && !dayChanged && prev.role === m.role;
                const radius = chatBubbleRadius(isUser, groupedWithPrev);
                const timeLabel = formatChatClock(m.createdAt);
                const ticks = isUser
                  ? m.deliveryStatus === 'pending'
                    ? 'pending'
                    : m.deliveryStatus || 'sent'
                  : null;
                const isLast = index === messages.length - 1;
                const cardLive = Boolean(m.card) && !messages.slice(index + 1).some((x) => x.card);
                return (
                  <div key={m.id} className="flex w-full flex-col">
                    {dayChanged ? <ChatDayChip label={chatDayLabel(m.createdAt)} /> : null}
                  <div
                    className={`flex w-full flex-col ${
                      groupedWithPrev ? 'mt-0.5' : 'mt-1.5'
                    }`}
                  >
                    <ChatBubbleInteractionShell
                      isUser={isUser}
                      className={[
                        'w-fit max-w-[min(75%,19.5rem)] overflow-visible px-2.5 pb-1.5 pt-1.5 text-[14.5px] leading-[1.4] shadow-sm md:max-w-[min(60%,28rem)]',
                        radius,
                        isUser
                          ? 'bg-[var(--chat-bubble-out)] text-[var(--chat-text)]'
                          : 'bg-[var(--chat-bubble-in)] text-[var(--chat-text)]',
                      ].join(' ')}
                      onReply={() =>
                        setReplyTo({
                          messageId: m.id,
                          role: m.role,
                          preview: m.voiceUrl
                            ? 'Nota de voz'
                            : m.imageUrl
                              ? 'Foto'
                              : (m.text || 'Mensaje').slice(0, 120),
                          kind: m.voiceUrl
                            ? 'audio'
                            : m.imageUrl
                              ? 'image'
                              : 'text',
                          ...(m.imageUrl ? { thumbUrl: m.imageUrl } : {}),
                          authorLabel: isUser ? 'Tú' : 'Asistente',
                        })
                      }
                      onReact={(emoji) =>
                        setMessages((prev) =>
                          prev.map((row) =>
                            row.id === m.id
                              ? {
                                  ...row,
                                  reactions: toggleChatReaction(
                                    row.reactions,
                                    emoji,
                                    'consumer',
                                  ),
                                }
                              : row,
                          ),
                        )
                      }
                      reactions={m.reactions}
                    >
                      {groupedWithPrev ? null : <ChatBubbleTail isUser={isUser} />}
                      {m.replyTo ? (
                        <div
                          className="mb-1 flex max-w-full items-stretch gap-2 overflow-hidden rounded-md border-l-[3px] border-[var(--chat-send)] bg-[color-mix(in_srgb,var(--chat-text)_7%,transparent)] py-1 pl-2 pr-1"
                          data-chat-reply-quote="1"
                        >
                          <div className="min-w-0 flex-1 py-0.5">
                            <p className="text-[11.5px] font-semibold leading-tight text-[var(--chat-send)]">
                              {m.replyTo.authorLabel || 'Mensaje'}
                            </p>
                            <p className="mt-0.5 truncate text-[12.5px] text-[var(--chat-text-muted)]">
                              {m.replyTo.preview}
                            </p>
                          </div>
                        </div>
                      ) : null}
                      {m.voiceUrl ? (
                        <div className={m.text && !m.voicePending ? 'mb-0.5' : undefined}>
                          <ChatVoiceNote
                            src={m.voiceUrl}
                            durationMs={m.voiceDurationMs}
                            pending={m.voicePending}
                            uploadProgress={m.uploadProgress}
                            byteSize={m.voiceBytes}
                            onCancel={
                              m.voicePending
                                ? () =>
                                    setMessages((prev) =>
                                      prev.filter((row) => row.id !== m.id),
                                    )
                                : undefined
                            }
                            incoming={!isUser}
                            avatarUrl={
                              isUser
                                ? undefined
                                : (selectedComercioId && shopLogos[selectedComercioId]) ||
                                  BRAND_AVATAR
                            }
                            avatarLetter={
                              isUser
                                ? undefined
                                : (
                                    (selectedComercioId && shopNames[selectedComercioId]) ||
                                    'A'
                                  )
                                    .trim()
                                    .charAt(0)
                                    .toUpperCase() || 'A'
                            }
                            time={timeLabel}
                            ticks={ticks}
                          />
                        </div>
                      ) : null}
                      {m.imageUrl && m.card?.type !== 'share' ? (
                        <div
                          className="relative mb-1 w-full overflow-hidden rounded-lg bg-[var(--chat-input)]"
                          data-chat-media-image="1"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={m.imageUrl}
                            alt={isUser ? 'Imagen enviada' : 'QR / archivo del menú'}
                            className={[
                              // QR must not be cropped; user photos can stay cover.
                              isUser
                                ? 'max-h-56 w-full object-cover'
                                : 'mx-auto max-h-64 w-full object-contain p-2',
                              m.mediaPending ? 'brightness-[0.85]' : '',
                            ].join(' ')}
                          />
                          {m.mediaPending ? (
                            <ChatMediaPendingOverlay
                              progress={m.uploadProgress}
                              onCancel={() =>
                                setMessages((prev) =>
                                  prev.filter((row) => row.id !== m.id),
                                )
                              }
                            />
                          ) : null}
                        </div>
                      ) : null}
                      {m.text && !m.voicePending && m.voiceUrl ? (
                        <div
                          className={`${CHAT_VOICE_TRANSCRIPT_CLASS} whitespace-pre-wrap`}
                          data-chat-voice-transcript="1"
                        >
                          {formatChatText(formatVoiceTranscriptQuote(m.text))}
                        </div>
                      ) : m.text && !m.voicePending ? (
                        <ChatBubbleTextWithMeta
                          time={timeLabel}
                          ticks={ticks}
                          className="whitespace-pre-wrap"
                        >
                          {formatChatText(m.text)}
                        </ChatBubbleTextWithMeta>
                      ) : m.voiceUrl ? null : (
                        <ChatBubbleMetaRow time={timeLabel} ticks={ticks} />
                      )}
                    </ChatBubbleInteractionShell>

                    {m.menuView && m.menuView.categories.length > 0 ? (
                      <BusinessMenuView
                        menu={m.menuView}
                        onAction={(text) => void sendText(text)}
                      />
                    ) : null}

                    {m.ordersView && m.ordersView.orders.length > 0 ? (
                      <BusinessOrdersListCard
                        data={m.ordersView}
                        onAction={(text) => void sendText(text)}
                      />
                    ) : null}

                    {m.metricsView ? (
                      <BusinessMetricsCard
                        data={m.metricsView}
                        onAction={(text) => void sendText(text)}
                      />
                    ) : null}

                    {m.analyticsView ? (
                      <BusinessAnalyticsCard
                        data={m.analyticsView}
                        onAction={(text) => void sendText(text)}
                      />
                    ) : null}

                    {m.fileAttachment?.url && m.card?.type !== 'share' ? (
                      <a
                        href={m.fileAttachment.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        download={m.fileAttachment.name}
                        className="mt-1.5 flex w-full max-w-[min(92%,22rem)] items-center gap-3 overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] p-3 shadow-sm transition-colors hover:bg-[var(--chat-input)]/40"
                        data-business-file-attachment={m.fileAttachment.mime || '1'}
                      >
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[var(--chat-input)] text-xl">
                          {m.fileAttachment.mime?.startsWith('image/') ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={m.fileAttachment.url}
                              alt=""
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            '📄'
                          )}
                        </span>
                        <span className="min-w-0 text-left">
                          <span className="block truncate text-[13px] font-semibold text-[var(--chat-text)]">
                            {m.fileAttachment.label || m.fileAttachment.name}
                          </span>
                          <span className="block text-[12px] text-[var(--chat-text-muted)]">
                            {m.fileAttachment.mime?.startsWith('image/')
                              ? 'Toca para abrir / descargar la imagen'
                              : m.fileAttachment.mime === 'application/pdf'
                                ? 'Toca para abrir / descargar el PDF'
                                : 'Toca para abrir / descargar el archivo'}
                          </span>
                        </span>
                      </a>
                    ) : null}

                    {m.customersView && m.customersView.customers.length > 0 ? (
                      <BusinessCustomersCard
                        data={m.customersView}
                        onAction={(text) => void sendText(text)}
                      />
                    ) : null}

                    {m.paymentsView && m.paymentsView.groups.length > 0 ? (
                      <BusinessPaymentMethodsCard
                        data={m.paymentsView}
                        onAction={(text) => void sendText(text)}
                      />
                    ) : null}

                    {m.card ? (
                      <BusinessCardView
                        card={m.card}
                        live={cardLive}
                        busy={busy}
                        onText={(text) => void sendText(text)}
                        onAction={(label, action) => void sendCardAction(label, action)}
                      />
                    ) : null}

                    {isLast && m.awaitPhoto ? (
                      <BusinessPhotoPickerCard
                        target={m.awaitPhoto}
                        disabled={busy || mediaBusy}
                        onPick={(file, url, target) => void onSendImage(file, url, target)}
                      />
                    ) : null}

                    {m.proposal?.confirmToken ? (
                      <div
                        className={`mt-1.5 w-full max-w-[min(92%,22rem)] overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] p-3 shadow-sm ${
                          isProposalPending(m) ? '' : 'opacity-80'
                        }`}
                        data-business-proposal={m.proposal.action}
                        data-proposal-status={m.proposalStatus || 'pending'}
                      >
                        {isProposalPending(m) ? (
                          <>
                            <p className="text-[13px] font-semibold text-[var(--chat-text)]">
                              Confirmar cambio
                            </p>
                            <p className="mt-1 text-[12px] leading-snug text-[var(--chat-text-muted)]">
                              {m.proposal.summary}
                            </p>
                            <div className="mt-2.5 flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void onConfirm(m.proposal!, 'apply')}
                                className="inline-flex flex-1 items-center justify-center rounded-lg bg-[var(--chat-send)] px-3 py-2 text-[12px] font-semibold text-[var(--chat-send-fg)]"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void onConfirm(m.proposal!, 'cancel')}
                                className="inline-flex flex-1 items-center justify-center rounded-lg border border-[var(--chat-card-border)] bg-[var(--chat-input)] px-3 py-2 text-[12px] font-semibold text-[var(--chat-text)]"
                              >
                                Cancelar
                              </button>
                            </div>
                          </>
                        ) : (
                          <p className="text-[12.5px] font-medium leading-snug text-[var(--chat-text-muted)]">
                            {m.proposalStatus === 'applied'
                              ? 'Cambio aplicado'
                              : 'Cambio cancelado'}
                            {m.proposal.summary
                              ? ` · ${m.proposal.summary}`
                              : ''}
                          </p>
                        )}
                      </div>
                    ) : null}

                    {isLast && showAuthCard ? (
                      <BusinessAuthCard key={authModeHint || 'auth'} initialMode={authModeHint} onAuthed={onAuthed} />
                    ) : null}

                    {isLast && m.showBusinessSetup && !needsAuth && !selectedComercioId ? (
                      <BusinessSetupCard getToken={readBearer} onCreated={onShopCreated} />
                    ) : null}

                    {isLast && m.showNewBusiness && !needsAuth ? (
                      <BusinessSetupCard additional getToken={readBearer} onCreated={onShopCreated} />
                    ) : null}

                    {m.menuStarter ? (
                      <MenuStarterCard
                        shop={m.menuStarter}
                        getToken={readBearer}
                        onDone={(result) => onMenuBuilt(m.menuStarter!, result)}
                        onLater={() => onMenuLater(m.menuStarter!)}
                      />
                    ) : null}

                    {m.menuReady ? (
                      <MenuReadyCard
                        shop={m.menuReady.shop}
                        result={m.menuReady.result}
                        onSeeMenu={() => void sendText('ver menú')}
                        onAddProduct={() => void sendText('quiero agregar un plato')}
                        onActivatePlan={() => onActivatePlan(m.menuReady!.shop)}
                      />
                    ) : null}

                    {m.planPayment ? (
                      <PlanPaymentCard
                        shop={m.planPayment}
                        purpose={m.planPayment.purpose}
                        getToken={readBearer}
                        onActive={() => onPlanActive(m.planPayment!)}
                      />
                    ) : null}

                    {m.showAccountCard ? (
                      <BusinessAccountCard
                        mode={m.showAccountCard}
                        onPickMode={(mode) => {
                          void sendText(
                            mode === 'password' ? 'cambiar contraseña' : 'cambiar email',
                          );
                        }}
                        onDone={(message) => {
                          setMessages((prev) => [
                            ...prev,
                            {
                              id: newId('a'),
                              role: 'assistant',
                              text: message,
                              createdAt: Date.now(),
                            },
                          ]);
                        }}
                      />
                    ) : null}
                  </div>
                  </div>
                );
              })}

              {busy || mediaBusy ? (
                <div className="mt-1.5 flex justify-start pb-1" data-chat-typing="1">
                  <ChatTypingBubble
                    groupedWithPrev={messages[messages.length - 1]?.role === 'assistant'}
                  />
                </div>
              ) : null}
              <div ref={bottomRef} className="h-3 w-full shrink-0" aria-hidden />
            </div>
          </div>
          {showJump ? (
            <ChatJumpToLatest
              onClick={() => {
                stickRef.current = true;
                setShowJump(false);
                lastAutoScrollRef.current = Date.now();
                const list = listRef.current;
                if (list) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
              }}
            />
          ) : null}
        </div>

        <div
          className="relative z-20 shrink-0 bg-[var(--chat-composer)] pb-[max(0.25rem,env(safe-area-inset-bottom))] md:bg-transparent md:pb-0"
          data-business-composer-shell="1"
        >
          <ChatSuggestedReplies
            chips={chips}
            hidden={!showChips}
            onPick={(chip) => {
              const assistantChip = chip as AssistantChip;
              if (assistantChip.id === 'more_actions') {
                void sendText('más acciones');
                return;
              }
              if (
                assistantChip.id === 'take_photo' ||
                (chip.action.type === 'text' &&
                  /^tomar foto$/i.test(chip.action.text.trim()))
              ) {
                const cam = document.querySelector(
                  '[data-chat-camera-input="1"]',
                ) as HTMLInputElement | null;
                cam?.click();
                return;
              }
              if (
                assistantChip.id === 'photo_gallery' ||
                (chip.action.type === 'text' &&
                  /^usar galer[ií]a$/i.test(chip.action.text.trim()))
              ) {
                const gal = document.querySelector(
                  '[data-chat-gallery-input="1"]',
                ) as HTMLInputElement | null;
                gal?.click();
                return;
              }
              const fromId =
                assistantChip.id.startsWith('shop:') && assistantChip.id.length > 5
                  ? assistantChip.id.slice(5)
                  : undefined;
              const comercioId = assistantChip.comercioId || fromId;
              const text =
                chip.action.type === 'text'
                  ? chip.action.text
                  : chip.label.replace(/^[^\wÁÉÍÓÚÜÑáéíóúüñ0-9]+/u, '').trim() ||
                    chip.label;
              void sendText(text, comercioId ? { comercioId } : undefined);
            }}
          />
          <ChatComposer
            value={draft}
            disabled={busy || mediaBusy}
            onChange={setDraft}
            onSend={onSend}
            onSendVoice={(payload) => {
              void onSendVoice(payload);
            }}
            onSendFile={(payload) => {
              if (payload.kind !== 'image') return;
              void onSendImage(payload.file, payload.url);
            }}
            replyTo={replyTo}
            onClearReply={() => setReplyTo(null)}
            placeholder="Mensaje"
            inputTestId="business-composer-input"
            sendTestId="business-composer-send"
            onComposerFocus={() => {
              unlockAudio();
              if (window.scrollY !== 0) window.scrollTo(0, 0);
            }}
          />
        </div>
        </div>
      </div>
      {/* Mobile full-screen WhatsApp Android Chats view */}
      {threadsOpen ? (
        <div
          className="fixed inset-0 z-[90] flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Chats"
        >
          <BusinessThreadsSidebar
            threads={threadList}
            activeId={activeThreadId}
            shopNames={shopNames}
            shopLogos={shopLogos}
            theme={theme}
            mode="mobile"
            onOpen={(id) => openThread(id)}
            onDelete={removeThread}
            onNew={startNewConversation}
            onBackToPanel={goToPanelHome}
            onOpenMenuInChat={openMenuInChat}
            onToggleTheme={toggleTheme}
          />
        </div>
      ) : null}
    </div>
  );
}
