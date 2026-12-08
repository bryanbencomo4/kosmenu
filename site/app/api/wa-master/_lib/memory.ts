import type {
  WaMasterIntent,
  WaMasterMemory,
  WaMasterProfile,
  WaMasterSummary,
  WaMasterTurn,
} from './types';
import { pruneWorkItems } from './router/work-items';

/**
 * Single history window for the whole Master stack: in-process append, Supabase
 * load/save, Gemini prompts (agent + compose). Keep one number so a turn never
 * disappears between persistence and the next prompt.
 */
export const WA_MASTER_TURN_CAP = 40;

export function emptySummary(nowMs: number): WaMasterSummary {
  return {
    activeService: null,
    selectedComercioId: null,
    goal: null,
    pendingQuestion: null,
    proposedAction: null,
    askedFields: [],
    recentErrors: [],
    humanIntervened: false,
    lastIntent: null,
    updatedAtMs: nowMs,
    zone: null,
    lastRestaurants: [],
    signupDraft: null,
    pendingAdminProposal: null,
    lastHandoffUrl: null,
    lastHandoffAtMs: null,
    spaWaWebInviteSentFor: null,
    menuId: null,
    menuProfile: null,
    menuUpdatedAtMs: 0,
    misunderstandCount: 0,
    supportIssueText: null,
    brainPending: null,
    activeRestaurant: null,
    activeAtMs: null,
    task: null,
    foodHint: null,
    placeText: null,
    geo: null,
    lastMenuView: null,
  };
}

/** Migrate older in-memory snapshots missing new L2 fields. */
export function normalizeSummary(raw: Partial<WaMasterSummary> | null | undefined, nowMs: number): WaMasterSummary {
  const base = emptySummary(nowMs);
  if (!raw) return base;
  return {
    ...base,
    ...raw,
    askedFields: Array.isArray(raw.askedFields) ? raw.askedFields : [],
    recentErrors: Array.isArray(raw.recentErrors) ? raw.recentErrors : [],
    lastRestaurants: Array.isArray(raw.lastRestaurants) ? raw.lastRestaurants : [],
    zone: raw.zone ?? null,
    signupDraft: raw.signupDraft ?? null,
    pendingAdminProposal: raw.pendingAdminProposal ?? null,
    lastHandoffUrl: raw.lastHandoffUrl ?? null,
    lastHandoffAtMs: raw.lastHandoffAtMs ?? null,
    spaWaWebInviteSentFor: raw.spaWaWebInviteSentFor ?? null,
    menuId: raw.menuId ?? null,
    menuProfile: raw.menuProfile ?? null,
    menuUpdatedAtMs: raw.menuUpdatedAtMs ?? 0,
    misunderstandCount: raw.misunderstandCount ?? 0,
    supportIssueText: raw.supportIssueText ?? null,
    brainPending: raw.brainPending ?? null,
    activeRestaurant: raw.activeRestaurant ?? null,
    // Missing stamp used to leave an eternal active restaurant — treat as unset.
    activeAtMs: raw.activeAtMs ?? null,
    task: raw.task ?? null,
    foodHint: raw.foodHint ?? null,
    placeText: raw.placeText ?? null,
    geo: raw.geo ?? null,
    lastMenuView: raw.lastMenuView ?? null,
    // Router work items: real expiry on every load. Absent stays absent (previous snapshots unchanged).
    ...(raw.workItems !== undefined ? { workItems: pruneWorkItems(raw.workItems, nowMs) } : {}),
  };
}

export function emptyProfile(fromDigits: string, nowMs: number, ttlMs: number): WaMasterProfile {
  return {
    fromDigits,
    roles: ['unknown'],
    linkedComercioIds: [],
    preferences: {},
    preferenceProvenance: {},
    lastIntent: null,
    attentionState: 'ai',
    lastActiveAtMs: nowMs,
    retentionUntilMs: nowMs + ttlMs,
  };
}

export function createEmptyMemory(
  fromDigits: string,
  nowMs: number,
  profileTtlMs: number,
): WaMasterMemory {
  return {
    turns: [],
    summary: emptySummary(nowMs),
    profile: emptyProfile(fromDigits, nowMs, profileTtlMs),
  };
}

export function appendTurn(
  memory: WaMasterMemory,
  turn: WaMasterTurn,
  cap = WA_MASTER_TURN_CAP,
): WaMasterMemory {
  const turns = [...memory.turns, turn].slice(-cap);
  return { ...memory, turns };
}

export function patchSummary(
  memory: WaMasterMemory,
  patch: Partial<WaMasterSummary>,
  nowMs: number,
): WaMasterMemory {
  return {
    ...memory,
    summary: {
      ...memory.summary,
      ...patch,
      updatedAtMs: nowMs,
    },
  };
}

export function rememberAskedField(memory: WaMasterMemory, field: string, nowMs: number): WaMasterMemory {
  if (memory.summary.askedFields.includes(field)) return memory;
  return patchSummary(
    memory,
    { askedFields: [...memory.summary.askedFields, field] },
    nowMs,
  );
}

export function setLastIntent(
  memory: WaMasterMemory,
  intent: WaMasterIntent,
  nowMs: number,
): WaMasterMemory {
  return {
    ...patchSummary(memory, { lastIntent: intent }, nowMs),
    profile: {
      ...memory.profile,
      lastIntent: intent,
      lastActiveAtMs: nowMs,
    },
  };
}

/** Compact text block for prompts / debugging — not a full transcript dump. */
export function formatMemoryForPrompt(memory: WaMasterMemory, maxTurns: number): string {
  const recent = memory.turns.slice(-maxTurns);
  const lines = recent.map((t) => `${t.role}: ${t.text}`);
  const s = memory.summary;
  return [
    `Resumen: servicio=${s.activeService ?? '—'}; meta=${s.goal ?? '—'}; comercio=${s.selectedComercioId ?? '—'}; pendiente=${s.pendingQuestion ?? '—'}; última_intención=${s.lastIntent ?? '—'}; humano=${s.humanIntervened ? 'sí' : 'no'}; ya_preguntado=${s.askedFields.join(',') || '—'}`,
    'Turnos recientes:',
    ...lines,
  ].join('\n');
}
