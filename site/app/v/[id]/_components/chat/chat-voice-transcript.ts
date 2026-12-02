/**
 * Shared voice-transcript hygiene for commerce / discovery / business.
 * Browser SpeechRecognition often returns "[inaudible]" / empty / punctuation —
 * those must NEVER skip server STT or be sent as the user message.
 */

export function isUnusableTranscript(value: string | null | undefined): boolean {
  const t = (value ?? '').trim();
  if (!t) return true;
  if (/^[[(]?\s*inaudible\s*[\])]?[.!]?\s*$/i.test(t)) return true;
  // Chrome sometimes emits only ellipsis / noise markers.
  if (/^[.…·•\-\s]+$/u.test(t)) return true;
  return !/[\p{L}\p{N}]/u.test(t);
}

/** Browser STT → usable text, or undefined so callers fall through to server STT. */
export function sanitizeBrowserTranscript(
  value: string | null | undefined,
): string | undefined {
  const t = (value ?? '').trim();
  if (isUnusableTranscript(t)) return undefined;
  return t;
}
