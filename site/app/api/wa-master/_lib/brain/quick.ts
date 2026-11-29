/**
 * Numbered quick replies.
 *
 * A reply can end with a short numbered list of the real next actions. The list is remembered in the
 * conversation summary: when the person answers with just a number, that number is translated into
 * the sentence the option stands for ("say") and the normal brain answers it. Nothing new is
 * interpreted here: each option is a phrase the brain already understands, so permissions, existing
 * restaurants and every other validation keep applying exactly as if the person had typed it.
 */

export type QuickOption = {
  /** What the person reads next to the number. */
  label: string;
  /** The sentence the brain receives when that number is chosen. */
  say: string;
};

export type QuickState = { atMs: number; options: QuickOption[] };

/** Numbers stay valid for a while: people answer after a coffee, not after a day. */
export const QUICK_TTL_MS = 45 * 60_000;
export const QUICK_MAX = 9;

const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣'];

export const keycap = (index: number): string => KEYCAPS[index] ?? `${index + 1}.`;

export const QUICK_HINT = '_Responde con un número o escríbeme lo que prefieras._';

export function renderQuickOptions(options: QuickOption[]): string {
  return options
    .slice(0, QUICK_MAX)
    .map((o, i) => `${KEYCAPS[i]} ${o.label}`)
    .join('\n');
}

/** The numbered block plus the one-line hint. */
export function renderQuick(options: QuickOption[], hint: string | null = QUICK_HINT): string {
  const body = renderQuickOptions(options);
  return hint ? `${body}\n\n${hint}` : body;
}

/** "2", "2.", "2)", "2️⃣", "opción 2", "la 2", "el 2", "número 2" → 2. Anything longer is a sentence. */
export function quickDigit(text: string): number | null {
  const t = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const m = /^(?:(?:la\s+|el\s+)?(?:opcion|numero|num|no\.?)\s*|la\s+|el\s+)?([1-9])(?:\uFE0F?\u20E3)?\s*[.)\-]?$/.exec(t);
  return m ? Number(m[1]) : null;
}

/** The sentence a bare number stands for, when the last reply offered numbered options and they are fresh. */
export function resolveQuick(
  text: string,
  state: QuickState | null | undefined,
  nowMs: number,
): { say: string; label: string; index: number } | null {
  if (!state?.options?.length || nowMs - state.atMs > QUICK_TTL_MS) return null;
  const n = quickDigit(text);
  if (n == null) return null;
  const hit = state.options[n - 1];
  return hit ? { say: hit.say, label: hit.label, index: n } : null;
}
