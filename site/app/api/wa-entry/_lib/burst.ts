/**
 * Burst control for the WhatsApp assistant: a person who sends many messages in a row gets ONE
 * answer to what they said, not one answer per message.
 *
 * How it works (per sender, inside one server instance):
 *  - The first message after a quiet period is answered at once (no added delay).
 *  - A message that arrives while a burst is going (the previous one was less than `gapMs` ago) is held
 *    for a short quiet window. If another message arrives in that window, the earlier one stands down and
 *    the newest one answers with everything that was said, joined in order.
 *  - A very long stream still gets an answer: after `maxWaitMs` the next message that wakes up answers.
 *  - Turns of the same sender run one after another, never at the same time, so the conversation memory is
 *    never written by two turns at once.
 *
 * Nothing here decides what a message MEANS. It only decides when to answer and with which text.
 * A hard per-minute / per-hour ceiling (see `floodVerdict`) stops anything that still gets through.
 */

export type BurstOptions = {
  /** A message closer than this to the previous one belongs to a burst. */
  gapMs: number;
  /** A held message waits this long for a newer one before it answers. */
  quietMs: number;
  /** A burst never makes anyone wait longer than this for an answer. */
  maxWaitMs: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export const DEFAULT_BURST: BurstOptions = { gapMs: 8_000, quietMs: 2_500, maxWaitMs: 12_000 };

/** Replies a person can get per minute / per hour before the assistant goes quiet (defence against floods). */
export const FLOOD_MAX_PER_MINUTE = 6;
export const FLOOD_MAX_PER_HOUR = 60;

/** Off in unit tests (which send several messages in a row on purpose); on everywhere else. */
export function burstOptionsFromEnv(env: NodeJS.ProcessEnv): BurstOptions | null {
  if (env.VITEST) return null;
  const quiet = Number(env.PLATFORM_WA_BURST_QUIET_MS);
  if (Number.isFinite(quiet) && env.PLATFORM_WA_BURST_QUIET_MS !== undefined && quiet <= 0) return null;
  return { ...DEFAULT_BURST, ...(Number.isFinite(quiet) && quiet > 0 ? { quietMs: Math.min(quiet, 8_000) } : {}) };
}

type Pending = { text: string; at: number };
type Row = { lastAt: number; seq: number; pending: Pending[]; tail: Promise<void> };
const rows = new Map<string, Row>();

function rowOf(key: string): Row {
  let row = rows.get(key);
  if (!row) {
    row = { lastAt: 0, seq: 0, pending: [], tail: Promise.resolve() };
    rows.set(key, row);
  }
  return row;
}

/** Tests only. */
export function resetBurstState(): void {
  rows.clear();
}

const MAX_PIECES = 8;
const MAX_CHARS = 700;

/** Joins what was said in order. A last message that is only a menu choice ("2", "0") stands alone. */
export function joinBurstTexts(texts: string[]): string {
  const clean = texts.map((t) => t.trim()).filter(Boolean);
  if (clean.length <= 1) return clean[0] ?? '';
  const last = clean[clean.length - 1]!;
  if (/^[0-9]{1,2}[.)]?$/.test(last)) return last;
  const unique = clean.filter((t, i) => clean.indexOf(t) === i).slice(-MAX_PIECES);
  const joined = unique.map((t) => t.replace(/[\s.!?¡¿,;:]+$/u, '')).filter(Boolean).join('. ');
  return joined.length > MAX_CHARS ? joined.slice(joined.length - MAX_CHARS) : joined;
}

export type BurstVerdict = { go: false } | { go: true; text: string; merged: number };

export async function coalesceBurst(key: string, text: string, opts: BurstOptions): Promise<BurstVerdict> {
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const row = rowOf(key);
  const arrived = now();
  const inBurst = row.pending.length > 0 || arrived - row.lastAt < opts.gapMs;
  row.lastAt = arrived;
  if (!inBurst) return { go: true, text, merged: 1 };

  row.pending.push({ text, at: arrived });
  const mine = ++row.seq;
  await sleep(opts.quietMs);
  row.lastAt = Math.max(row.lastAt, now());

  const newerExists = row.seq !== mine;
  const oldest = row.pending[0];
  const overdue = Boolean(oldest) && now() - (oldest as Pending).at >= opts.maxWaitMs;
  if (newerExists && !overdue) return { go: false };

  const taken = row.pending.splice(0);
  if (!taken.length) return { go: false }; // a sibling already answered for this burst
  return { go: true, text: joinBurstTexts(taken.map((p) => p.text)), merged: taken.length };
}

/** Runs `fn` after every earlier turn of the same sender has finished. */
export async function withSenderTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const row = rowOf(key);
  const before = row.tail;
  let release!: () => void;
  row.tail = new Promise<void>((r) => {
    release = r;
  });
  await before;
  try {
    return await fn();
  } finally {
    release();
  }
}

/** Has this person already had more replies than a human conversation produces? */
export function floodVerdict(repliesAtMs: number[], nowMs: number): { limited: boolean; window?: 'minute' | 'hour' } {
  const inMinute = repliesAtMs.filter((t) => nowMs - t < 60_000).length;
  if (inMinute >= FLOOD_MAX_PER_MINUTE) return { limited: true, window: 'minute' };
  const inHour = repliesAtMs.filter((t) => nowMs - t < 3_600_000).length;
  if (inHour >= FLOOD_MAX_PER_HOUR) return { limited: true, window: 'hour' };
  return { limited: false };
}
