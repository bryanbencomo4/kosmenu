/**
 * Work items: tasks the merchant is in the middle of (editing a product, creating one).
 *
 * Rules (design: "no borrar el contexto de edición solo porque cambió de tema"):
 *  - They live in `summary.workItems`, NOT in `task`/`brainPending` (consumer state that topic
 *    changes clear). Nothing the consumer flows do can touch them.
 *  - They end only by: explicit cancel, completion, or REAL expiry (`expiresAtMs`), enforced by
 *    `pruneWorkItems` on every load (normalizeSummary) and every save.
 *  - Values are only what the merchant said. Missing ones are listed in `missing`, never invented.
 *  - At most MAX_WORK_ITEMS; the newest edit/draft is `open`, older ones are `parked` and can be
 *    resumed by naming the product.
 */

import type { WaMasterWorkItem, WaMasterWorkItemKind } from '../types';

export const EDIT_TTL_MS = 4 * 60 * 60 * 1000;
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
export const MAX_WORK_ITEMS = 3;

const KINDS = new Set(['edit', 'draft']);
const STATES = new Set(['open', 'parked', 'awaiting_user', 'ready']);

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

export function ttlFor(kind: WaMasterWorkItemKind): number {
  return kind === 'draft' ? DRAFT_TTL_MS : EDIT_TTL_MS;
}

/** Validates the stored shape and drops everything expired or malformed. Pure. */
export function pruneWorkItems(raw: unknown, nowMs: number): WaMasterWorkItem[] {
  if (!Array.isArray(raw)) return [];
  const out: WaMasterWorkItem[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const it = r as Partial<WaMasterWorkItem>;
    if (typeof it.id !== 'string' || !KINDS.has(String(it.kind)) || !STATES.has(String(it.state))) continue;
    const expiresAtMs = Number(it.expiresAtMs);
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) continue;
    out.push({
      id: it.id,
      kind: it.kind as WaMasterWorkItemKind,
      state: it.state as WaMasterWorkItem['state'],
      comercioId: typeof it.comercioId === 'string' && it.comercioId ? it.comercioId : null,
      field: String(it.field || 'product').slice(0, 24),
      productHint: typeof it.productHint === 'string' && it.productHint ? it.productHint.slice(0, 80) : null,
      fields: it.fields && typeof it.fields === 'object' ? sanitizeFields(it.fields) : {},
      missing: Array.isArray(it.missing) ? it.missing.map((m) => String(m).slice(0, 24)).slice(0, 8) : [],
      createdAtMs: Number(it.createdAtMs) || nowMs,
      updatedAtMs: Number(it.updatedAtMs) || nowMs,
      expiresAtMs,
    });
  }
  // Newest first, capped.
  return out.sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, MAX_WORK_ITEMS);
}

function sanitizeFields(f: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(f).slice(0, 8)) {
    if (typeof v === 'string' || typeof v === 'number') out[String(k).slice(0, 24)] = String(v).slice(0, 120);
  }
  return out;
}

export function liveItem(
  items: WaMasterWorkItem[] | undefined,
  kind: WaMasterWorkItemKind,
  nowMs: number,
  comercioId?: string | null,
): WaMasterWorkItem | null {
  const live = pruneWorkItems(items, nowMs).filter(
    (i) => i.kind === kind && (comercioId === undefined || i.comercioId === comercioId || i.comercioId === null),
  );
  return live.find((i) => i.state !== 'parked') ?? null;
}

export function anyLiveItem(items: WaMasterWorkItem[] | undefined, nowMs: number): WaMasterWorkItem | null {
  const live = pruneWorkItems(items, nowMs);
  return live.find((i) => i.state !== 'parked') ?? null;
}

let seq = 0;
function newId(kind: string, nowMs: number): string {
  seq = (seq + 1) % 1_000_000;
  return `wi_${kind}_${nowMs.toString(36)}_${seq.toString(36)}`;
}

/**
 * Opens a work item. The previous open item of the same kind is PARKED (not deleted) so the
 * merchant can come back to it; an item about the same product is replaced.
 */
export function openWorkItem(
  items: WaMasterWorkItem[] | undefined,
  next: {
    kind: WaMasterWorkItemKind;
    comercioId: string | null;
    field: string;
    productHint: string | null;
    fields?: Record<string, string>;
    missing?: string[];
    state?: WaMasterWorkItem['state'];
  },
  nowMs: number,
): WaMasterWorkItem[] {
  const base = pruneWorkItems(items, nowMs);
  const sameProduct = (i: WaMasterWorkItem) =>
    i.kind === next.kind &&
    i.comercioId === next.comercioId &&
    fold(i.productHint || '') === fold(next.productHint || '');
  const existing = base.find(sameProduct);
  const rest = base
    .filter((i) => !sameProduct(i))
    .map((i) => (i.kind === next.kind && i.state === 'open' ? { ...i, state: 'parked' as const } : i));
  const item: WaMasterWorkItem = {
    id: existing?.id ?? newId(next.kind, nowMs),
    kind: next.kind,
    state: next.state ?? 'open',
    comercioId: next.comercioId,
    field: next.field,
    productHint: next.productHint,
    fields: { ...(existing?.fields ?? {}), ...(next.fields ?? {}) },
    missing: next.missing ?? existing?.missing ?? [],
    createdAtMs: existing?.createdAtMs ?? nowMs,
    updatedAtMs: nowMs,
    expiresAtMs: nowMs + ttlFor(next.kind),
  };
  return pruneWorkItems([item, ...rest], nowMs);
}

/** Touch / patch an item (extends its life, merges said values, recomputes missing). */
export function updateWorkItem(
  items: WaMasterWorkItem[] | undefined,
  id: string,
  patch: Partial<Pick<WaMasterWorkItem, 'state' | 'field' | 'productHint' | 'missing'>> & { fields?: Record<string, string> },
  nowMs: number,
): WaMasterWorkItem[] {
  return pruneWorkItems(
    pruneWorkItems(items, nowMs).map((i) =>
      i.id === id
        ? {
            ...i,
            ...patch,
            fields: { ...i.fields, ...(patch.fields ?? {}) },
            missing: patch.missing ?? i.missing,
            updatedAtMs: nowMs,
            expiresAtMs: nowMs + ttlFor(i.kind),
          }
        : i,
    ),
    nowMs,
  );
}

export function removeWorkItem(items: WaMasterWorkItem[] | undefined, id: string, nowMs: number): WaMasterWorkItem[] {
  return pruneWorkItems(items, nowMs).filter((i) => i.id !== id);
}

/** Resume a parked/open item by naming its product ("volvamos a la pizza margarita"). */
export function findItemByMention(
  items: WaMasterWorkItem[] | undefined,
  text: string,
  nowMs: number,
): WaMasterWorkItem | null {
  const t = fold(text);
  const live = pruneWorkItems(items, nowMs);
  for (const i of live) {
    const hint = fold(i.productHint || '');
    if (hint.length >= 3 && t.includes(hint)) return i;
  }
  // Partial mention ("lo de la margarita" for "pizza margarita"): the item sharing the most
  // significant words wins; a tie is NOT guessed (null → the caller asks / uses the open one).
  const words = new Set(t.split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4));
  let best: WaMasterWorkItem | null = null;
  let bestScore = 0;
  let tie = false;
  for (const i of live) {
    const score = fold(i.productHint || '')
      .split(/[^a-z0-9ñ]+/)
      .filter((w) => w.length >= 4 && words.has(w)).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
      tie = false;
    } else if (score === bestScore && score > 0) {
      tie = true;
    }
  }
  return best && !tie ? best : null;
}

/** Re-opens a parked item and parks the other open one of the same kind. */
export function resumeWorkItem(items: WaMasterWorkItem[] | undefined, id: string, nowMs: number): WaMasterWorkItem[] {
  const base = pruneWorkItems(items, nowMs);
  const target = base.find((i) => i.id === id);
  if (!target) return base;
  return pruneWorkItems(
    base.map((i) =>
      i.id === id
        ? { ...i, state: 'open' as const, updatedAtMs: nowMs, expiresAtMs: nowMs + ttlFor(i.kind) }
        : i.kind === target.kind && i.state === 'open'
          ? { ...i, state: 'parked' as const }
          : i,
    ),
    nowMs,
  );
}
