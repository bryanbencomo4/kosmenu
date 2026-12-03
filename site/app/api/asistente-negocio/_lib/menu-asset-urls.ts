/** Flutter-parity public menu URLs (no server-only deps — safe for unit tests). */

export function publicMenuQrUrl(slug: string): string {
  const s = (slug || '').trim();
  if (!s) return '';
  return `https://elmenuxfa.com/v/${encodeURIComponent(s)}?src=qr`;
}

export function publicMenuPlainUrl(slug: string): string {
  const s = (slug || '').trim();
  if (!s) return '';
  return `https://elmenuxfa.com/v/${encodeURIComponent(s)}`;
}
