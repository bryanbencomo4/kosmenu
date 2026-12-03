/**
 * Soft guard against unverified allergen / cross-contamination guarantees.
 * Prompt rules come first; this only rewrites clear unsafe claims in the final reply.
 */

const ALLERGY_CONTEXT_RE =
  /alerg|al[eé]rgic|intoleran|celiac|cel[ií]ac|gluten|anchoas?|mani\b|man[ií]|nueces?|lactosa|contaminaci[oó]n\s+cruzada/i;

const UNSAFE_GUARANTEE_RE =
  /\b(con\s+total\s+tranquilidad|sin\s+riesgo|100\s*%\s*seguro|garantizamos\s+que\s+no|sin\s+contaminaci[oó]n\s+cruzada|no\s+habr[aá]\s+contaminaci[oó]n|puedes\s+pedir\s+tranqui(?:lo|la)?)\b/i;

const SAFE_CAUTION =
  'Ante una alergia no puedo garantizar que no haya contaminación cruzada en cocina. Confirma directamente con el local por WhatsApp antes de pedir.';

export function looksLikeAllergyContext(text: string | null | undefined): boolean {
  return ALLERGY_CONTEXT_RE.test(String(text || ''));
}

/**
 * If the model invented a food-safety guarantee (especially in an allergy turn),
 * replace the reply with a cautious redirect. Leaves unrelated replies untouched.
 */
export function sanitizeFoodSafetyClaims(
  reply: string,
  userText?: string | null,
): string {
  const text = String(reply || '').trim();
  if (!text) return text;
  const allergyTurn = looksLikeAllergyContext(userText) || looksLikeAllergyContext(text);
  if (!allergyTurn) return text;
  if (!UNSAFE_GUARANTEE_RE.test(text)) return text;
  // Keep any concrete catalog fact lines that do not claim safety, then add caution.
  const kept = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l && !UNSAFE_GUARANTEE_RE.test(l) && !/tranquilidad|sin riesgo/i.test(l))
    .slice(0, 2);
  return [...kept, SAFE_CAUTION].filter(Boolean).join('\n');
}
