/**
 * Shared redaction helpers for WA capture → Promptfoo sync (Node ESM).
 * Mirrors site/app/api/_lib/qa-wa-capture.ts rules without importing Next/server code.
 */

const SECRET_RE =
  /(api[_-]?key|password\s*[:=]|Bearer\s+[A-Za-z0-9._\-]+|sk-[A-Za-z0-9]{10,}|AIza[0-9A-Za-z\-_]{20,})/gi;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/g;

export function redactQaText(raw, max = 2000) {
  let s = String(raw || '');
  s = s.replace(SECRET_RE, '[REDACTED_SECRET]');
  s = s.replace(EMAIL_RE, '[REDACTED_EMAIL]');
  s = s.replace(PHONE_RE, '[REDACTED_PHONE]');
  return s.slice(0, max);
}

export function looksLikeSecret(raw) {
  return SECRET_RE.test(String(raw || ''));
}
