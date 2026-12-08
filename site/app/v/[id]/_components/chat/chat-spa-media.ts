/**
 * Spa catalog media helpers.
 * Commerce logos reused as product thumbs look empty in dark chat — treat them
 * as "no service photo" so cards use the compact Spa illustration instead.
 */
export function isLikelyCommerceLogoUrl(url: string | null | undefined): boolean {
  const u = (url || '').trim().toLowerCase();
  if (!u) return false;
  return (
    u.includes('/logos-comercios/') ||
    u.includes('/logos_comercios/') ||
    u.includes('/logo-comercios/')
  );
}

export function hasSpaServicePhoto(url: string | null | undefined): boolean {
  const u = (url || '').trim();
  if (!u) return false;
  return !isLikelyCommerceLogoUrl(u);
}
