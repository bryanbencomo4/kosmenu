/**
 * Soft guard against unverified allergen / cross-contamination guarantees.
 * Prompt rules come first; this only rewrites clear unsafe claims in the final reply.
 */

/** Real allergy/safety framing — not a bare ingredient mention (“¿lleva anchoas?”). */
const ALLERGY_CONTEXT_RE =
  /alerg|al[eé]rgic|intoleran|celiac|cel[ií]ac|gluten|lactosa|contaminaci[oó]n\s+cruzada|sin\s+trigo|sin\s+huevo|sin\s+l[aá]cteos?/i;

const UNSAFE_GUARANTEE_RE =
  /\b(con\s+total\s+tranquilidad|sin\s+riesgo|100\s*%\s*seguro|garantizamos\s+que\s+no|sin\s+contaminaci[oó]n\s+cruzada|no\s+habr[aá]\s+contaminaci[oó]n|puedes\s+pedir\s+tranqui(?:lo|la)?|no\s+te\s+preocupes[^.!?]{0,40}(seguro|apto|safe)|est[aá]\s+100\s*%\s*libre|cero\s+riesgo|totalmente\s+seguro|puedes\s+estar\s+tranquil[oa])\b/i;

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
  // Strip every guarantee phrase (global), keep product facts, then add caution.
  let cleaned = text;
  for (let i = 0; i < 6 && UNSAFE_GUARANTEE_RE.test(cleaned); i += 1) {
    cleaned = cleaned.replace(UNSAFE_GUARANTEE_RE, ' ');
  }
  cleaned = cleaned
    .replace(/\by\s+es\s*(,|\.|$)/gi, '$1')
    .replace(/\bpuedes\s+pedir\b[^.!?]*/gi, ' ')
    .replace(/,\s*,/g, ',')
    .replace(/\s+,/g, ',')
    .replace(/,\s*\./g, '.')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const kept = cleaned
    .split(/\n+|(?<=[.!?])\s+/)
    .map((l) => l.replace(/^[,\s]+|[,\s]+$/g, '').trim())
    .filter(
      (l) =>
        l.length >= 8 &&
        !/^(y|e|o|\.)+$/i.test(l) &&
        !/tranquilidad|sin riesgo|totalmente seguro|cero riesgo|100\s*%\s*(seguro|libre)|puedes pedir/i.test(
          l,
        ),
    )
    .slice(0, 3);
  return [...kept, SAFE_CAUTION].filter(Boolean).join('\n');
}

/**
 * Prefer “subtotal de productos” over “total del pedido/carrito” in freeform replies.
 * Does not rewrite checkout / payment phrasing.
 */
export function sanitizeCartTotalWording(
  reply: string,
  userText?: string | null,
): string {
  const text = String(reply || '');
  if (!text.trim()) return text;
  const cartContext =
    /\b(carrito|llevo|subtotal|qu[eé]\s+llevo|cu[aá]nto\s+gasto|cu[aá]nto\s+va)\b/i.test(
      String(userText || ''),
    ) ||
    /\b(carrito|subtotal|llevas\s+\d|productos?\s+en\s+tu)\b/i.test(text);
  if (!cartContext) return text;
  const mentionsShipping =
    /\b(env[ií]o|delivery|domicilio)\b/i.test(String(userText || '')) ||
    /\b(env[ií]o|delivery|domicilio)\b/i.test(text);
  let out = text
    .replace(/\btotal del pedido\b/gi, 'subtotal de productos')
    .replace(/\btotal del carrito\b/gi, 'subtotal de productos')
    .replace(/\bel total (es|seria|sería)\b/gi, 'el subtotal de productos $1')
    .replace(/\btotal estimad[oa]\b/gi, 'subtotal estimado de productos')
    .replace(/\btu total\b/gi, 'tu subtotal de productos');
  // Don't turn “total a pagar (con envío)” into a contradictory “sin envío”.
  if (!mentionsShipping) {
    out = out.replace(/\btotal a pagar\b/gi, 'subtotal de productos (sin envío)');
  }
  return out;
}

/** Apply all soft honesty rewrites on the final assistant text. */
export function sanitizeAssistantHonesty(
  reply: string,
  userText?: string | null,
): string {
  return sanitizeCartTotalWording(
    sanitizeFoodSafetyClaims(reply, userText),
    userText,
  );
}
