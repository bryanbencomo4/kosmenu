/**
 * Single fail-closed policy: who may receive ANY automatic WA replies
 * (Master, receptionist, classic router, welcome, fallback, Gemini).
 *
 * No hardcoded phone defaults. Empty / missing PLATFORM_WA_AUTO_REPLY_DIGITS ⇒ nobody.
 * Orders / supervision notifications are out of scope (different send sources).
 */

import { phonesMatchDigits } from '../../wa-master/_lib/phone';

export const PLATFORM_WA_OFFICIAL_EMITTER_DIGITS = '584220451906';

function parseDigitsList(raw: string): string[] {
  return String(raw || '')
    .split(/[,\s;]+/)
    .map((d) => d.replace(/\D/g, ''))
    .filter((d) => d.length >= 10);
}

export function loadPlatformWaAutoReplyAllowlist(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const raw = (env.PLATFORM_WA_AUTO_REPLY_DIGITS || '').trim();
  if (!raw) return [];
  return parseDigitsList(raw);
}

export function isPlatformWaAutoReplyAllowed(
  fromDigits: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const digits = String(fromDigits || '').replace(/\D/g, '');
  if (!digits) return false;
  const raw = (env.PLATFORM_WA_AUTO_REPLY_DIGITS || '').trim();
  // Vitest-only escape. Never set PLATFORM_WA_AUTO_REPLY_DIGITS=* outside tests.
  if (
    raw === '*' &&
    (env.VITEST === 'true' || env.VITEST === '1' || env.NODE_ENV === 'test')
  ) {
    return true;
  }
  const list = loadPlatformWaAutoReplyAllowlist(env);
  if (list.length === 0) return false;
  // VE mobiles: 58424… must match inbound 424… / 0424…
  return list.some((d) => phonesMatchDigits(digits, d));
}

/** Human return-to-AI must never enable auto replies for non-allowlisted contacts. */
export function canResumeAutoReplyForContact(
  fromDigits: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return isPlatformWaAutoReplyAllowed(fromDigits, env);
}
