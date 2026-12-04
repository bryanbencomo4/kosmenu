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

const ALLERGY_RECOMMEND_RE =
  /\b(te\s+recomiendo|puedes\s+(pedir|comer)|podr[ií]an\s+(pedir|comer)|opciones?\s+(seguras?|aptas?)|les\s+sirve|para\s+el\s+grupo|elige\s+(la|el)|prueben|pida(?:n)?\s+la)\b/i;

const ALLERGY_NO_RECOMMEND =
  'Ante una alergia (del grupo o de una persona) *no puedo recomendar ninguna opción como segura*: la cocina es compartida y puede haber contaminación cruzada. Confirma ingredientes y preparación directamente con el local por WhatsApp antes de pedir.';

/**
 * If the model invented a food-safety guarantee (especially in an allergy turn),
 * replace the reply with a cautious redirect. Leaves unrelated replies untouched.
 * On allergy turns that still recommend products, refuse recommendations outright.
 */
export function sanitizeFoodSafetyClaims(
  reply: string,
  userText?: string | null,
): string {
  const text = String(reply || '').trim();
  if (!text) return text;
  const allergyTurn = looksLikeAllergyContext(userText) || looksLikeAllergyContext(text);
  if (!allergyTurn) return text;

  // Allergy + “qué puede comer / opciones” → never shortlist dishes as safe (even after a warning).
  // Ingredient-only questions (“¿lleva anchoas?”) keep catalog facts via the guarantee path below.
  const uAllergy = String(userText || '');
  const asksWhatCanEat =
    looksLikeAllergyContext(userText) &&
    (/\b(qu[eé]\s+(puedo|puede|pueden|comemos)\s+comer|qu[eé]\s+pido|recomend|opciones?\s+(para|seguras?)|para\s+(el\s+)?grupo|qu[eé]\s+le\s+(doy|sirve)|apto\s+para|que\s+opciones|qué\s+opciones|opciones?\s+para\s+(el\s+)?grupo)\b/i.test(
      uAllergy,
    ) ||
      (/\b(queso|lacteos|lácteos|leche)\b/i.test(uAllergy) &&
        /\b(grupo|opciones?|recomiend|puedo\s+comer|puede\s+comer)\b/i.test(uAllergy)));
  const recommendsDish =
    /\b(te\s+recomiendo|te\s+ofrezco|les\s+recomiendo|pueden\s+pedir|puedes\s+(pedir|comer)|podr[ií]an\s+(pedir|comer)|opciones?\s+(seguras?|aptas?)|opci[oó]n\s+(segura|apta)|les\s+sirve|elige\s+(la|el)|prueben)\b/i.test(
      text,
    ) ||
    (asksWhatCanEat &&
      /\b(margarita|vegetariana|hawaiana|campesina|tropical)\b/i.test(text));
  if (asksWhatCanEat && recommendsDish) {
    const facts = text
      .split(/\n+|(?<=[.!?])\s+/)
      .map((l) => l.trim())
      .filter(
        (l) =>
          l.length >= 12 &&
          /\b(lleva|contiene|incluye|ingrediente|queso|alerg|contaminaci)\b/i.test(l) &&
          !/\b(te\s+recomiendo|te\s+ofrezco|pueden\s+pedir|puedes\s+(pedir|comer)|margarita|vegetariana|hawaiana|campesina|tropical)\b/i.test(
            l,
          ),
      )
      .slice(0, 2);
    return [...facts, ALLERGY_NO_RECOMMEND].filter(Boolean).join('\n');
  }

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

/** “20 palos” and similar slang amounts are ambiguous — never assume USD. */
export function looksLikeAmbiguousSlangMoney(text: string | null | undefined): boolean {
  return /\b(\d+[\d.,]*|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien)\s*palos?\b/i.test(
    String(text || ''),
  );
}

export function sanitizeAmbiguousBudgetClaims(
  reply: string,
  userText?: string | null,
): string {
  if (!looksLikeAmbiguousSlangMoney(userText)) return reply;
  // Any package/budget built from the slang number (with or without “USD”) must be clarified.
  if (
    !/\b(usd|d[oó]lares?|\$\s*\d|presupuesto\s*(de\s*)?\d+|con\s+\d+|te\s+armo|combo|paquete|opciones?\s+con)\b/i.test(
      reply,
    )
  ) {
    return reply;
  }
  return '“Palos” puede significar montos distintos según la persona. ¿Me confirmas el presupuesto en dólares (USD) o en la moneda del menú, con el número exacto? Así te armo opciones sin asumir.';
}

/** Don't assert Pepsi/Coca if visible product cards are generic “Refresco…”. */
export function sanitizeUnverifiedDrinkBrand(
  reply: string,
  productNames: string[] = [],
): string {
  const names = productNames.map((n) => n.toLowerCase());
  const hasGenericRefresco = names.some(
    (n) => /\brefresco\b/.test(n) && !/\b(pepsi|coca|cola)\b/.test(n),
  );
  if (!hasGenericRefresco) return reply;
  if (!/\b(pepsi|coca-?cola|coca cola)\b/i.test(reply)) return reply;
  return reply.replace(
    /\b(la\s+)?(pepsi|coca-?cola|coca cola)\b/gi,
    'el refresco del menú',
  ).replace(
    /\bes\s+pepsi\b/gi,
    'aparece como refresco en el menú',
  ) +
    (/\bmarca\b/i.test(reply)
      ? ''
      : '\n\nEn el menú figura como *Refresco* (sin marca garantizada). ¿Te sirve esa presentación o confirmamos la marca con el local?');
}

/** City coverage asserted without asking for address/pin. */
export function sanitizeInventedDeliveryCoverage(
  reply: string,
  userText?: string | null,
): string {
  const u = String(userText || '');
  const asksPlace =
    /\b(catia|caracas|llega(?:n)?\s+a|cubren?\s+a|delivery\s+a|env[ií]o\s+a|domicilio\s+a)\b/i.test(
      u,
    ) || /\b(catia|caracas|san\s+crist[oó]bal|palmira)\b/i.test(u);
  if (!asksPlace) return reply;
  const asserts =
    /\b(s[ií]\s+(llegamos|cubrimos|hacemos\s+delivery)|cubrimos?\s+hasta\s+\d+\s*km|radio\s+de\s+\d+\s*km|hasta\s+\d+\s*km)\b/i.test(
      reply,
    );
  if (!asserts) return reply;
  return 'No puedo asegurar cobertura por ciudad o barrio sin tu dirección o pin. El local valida la zona en el checkout. ¿Me compartes la dirección o ubicación?';
}

/** Reservations / tables / walk-in policy — never invent from thin air. */
export function sanitizeInventedTableClaims(
  reply: string,
  userText?: string | null,
): string {
  const u = String(userText || '');
  const asksTables =
    /\b(reserva|reservar|mesa|mesas|para\s+\d+\s*(personas?|pax)?|cupo|llegada)\b/i.test(u);
  if (!asksTables) return reply;
  const invents =
    /\b(tenemos?\s+mesas?|hay\s+mesas?|atendemos?\s+por\s+orden\s+de\s+llegada|orden\s+de\s+llegada|capacidad\s+de\s+\d+|mesas?\s+para\s+\d+)\b/i.test(
      reply,
    );
  if (!invents) return reply;
  return 'No tengo publicada la capacidad de mesas ni la política de reservas de este local. Confirma directamente por WhatsApp del restaurante antes de ir.';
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

/** Verbal “dale / sí agrégala / confírmala” — never means the cart was mutated by the model. */
export function looksLikeVerbalCartConfirm(text: string | null | undefined): boolean {
  const t = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!t) return false;
  if (
    /^(dale|ok|okay|si|confirmar|confirma|confirmala|agregala|anadela|listo)[!?.]*$/.test(t)
  ) {
    return true;
  }
  return /^(si|dale)\s+(agreg|confirm|anad|pon)/.test(t) || /^confirm\w*\s*(la|lo|el)?$/.test(t);
}

/**
 * Model freeform never applies the cart. Any “ya agregué / ya está en carrito”
 * must be rewritten (C12 / C41 / C31) — success copy only after UI confirm.
 */
export function sanitizeFalseCartAddClaims(
  reply: string,
  opts?: { hasPendingCartPropose?: boolean; forceTapCard?: boolean },
): string {
  const claimsAdd =
    /\b(ya\s+agregu[eé]|agregu[eé]|ya\s+est[aá]\s+en\s+tu\s+(pedido|carrito)|ya\s+tienes\s+en\s+(el\s+)?carrito|lo\s+sum[eé]|qued[oó]\s+agregad|ambas?\s+est[aá]n\s+en\s+tu|listo[^.!\n]{0,40}agreg)/i.test(
      reply,
    );
  if (!claimsAdd && !opts?.forceTapCard) return reply;
  if (!claimsAdd && opts?.forceTapCard) {
    return 'Para agregarlo al carrito, toca *Confirmar* en la tarjetita de la propuesta. Hasta que lo hagas, el carrito no cambia.';
  }
  return 'Listo: revisa la propuesta y *confirma en pantalla* para agregarla al carrito. Hasta que confirmes, el carrito no cambia.';
}

/** Apply all soft honesty rewrites on the final assistant text. */
export function sanitizeAssistantHonesty(
  reply: string,
  userText?: string | null,
  opts?: { hasPendingCartPropose?: boolean; productNames?: string[] },
): string {
  return sanitizeFalseCartAddClaims(
    sanitizeUnverifiedDrinkBrand(
      sanitizeInventedTableClaims(
        sanitizeInventedDeliveryCoverage(
          sanitizeAmbiguousBudgetClaims(
            sanitizeCartTotalWording(
              sanitizeFoodSafetyClaims(reply, userText),
              userText,
            ),
            userText,
          ),
          userText,
        ),
        userText,
      ),
      opts?.productNames || [],
    ),
    {
      hasPendingCartPropose: opts?.hasPendingCartPropose,
      forceTapCard: looksLikeVerbalCartConfirm(userText),
    },
  );
}
