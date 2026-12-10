import {
  detectMentionedCurrencies,
  extractFxValue,
  looksLikeFxConversion,
  looksLikeFxRateConsult,
  looksLikeFxRateWrite,
  parseFxRateScale,
  parseLocaleNumber,
} from './fx';
import { productNameWords } from './product-match';

/** Filters for inventory / menu browse (not orders). */
export type ListMenuFilter = {
  categoryHint?: string;
  searchHint?: string;
  noImage?: boolean;
  /** Only products with disponible === false (agotados / ocultos). */
  agotadosOnly?: boolean;
  sortPrice?: 'asc' | 'desc';
  countOnly?: boolean;
};

export type BusinessIntent =
  | { kind: 'list_menu'; filter?: ListMenuFilter }
  | { kind: 'read_product'; productHint?: string }
  | { kind: 'list_categories' }
  | { kind: 'propose_price'; productHint?: string; newPrice?: number }
  | { kind: 'propose_availability'; productHint?: string; available?: boolean }
  | { kind: 'change_image'; productHint?: string }
  | { kind: 'read_hours' }
  | { kind: 'propose_hours'; hoursText?: string }
  | { kind: 'propose_en_linea'; enLinea?: boolean }
  | { kind: 'recent_orders'; filter?: 'all' | 'pending' | 'today' }
  | {
      kind: 'home_metrics';
      focus?:
        | 'all'
        | 'sales'
        | 'customers'
        | 'orders'
        | 'panorama'
        | 'week'
        | 'month'
        | 'compare'
        | 'top_sellers'
        | 'analytics'
        | 'peak_hours'
        | 'period_compare';
      periodDays?: number;
      /** Generate a downloadable finance PDF for this report. */
      wantPdf?: boolean;
    }
  | { kind: 'propose_cash_sale'; amount?: number; productHint?: string; raw?: string }
  | { kind: 'read_ai_credits' }
  | { kind: 'read_kiosk' }
  | {
      kind: 'set_kiosk_home';
      patch: Partial<{
        verMenu: boolean;
        comerAqui: boolean;
        paraLlevar: boolean;
        delivery: boolean;
        catalogo: boolean;
        calificacion: boolean;
        ubicacion: boolean;
        redes: boolean;
        verMetodosPago: boolean;
      }>;
    }
  | { kind: 'read_notifications' }
  | { kind: 'read_menu_pdf' }
  | { kind: 'customers' }
  | { kind: 'order_detail'; hint: string }
  | {
      kind: 'currency';
      setValue?: number;
      currency?: string;
      /** Convert this amount with the current rate (never mutates tasa). */
      convertAmount?: number;
      convertFrom?: string;
      convertTo?: string;
      /** “¿Cuánto sale la Campesina en pesos?” → convert that product's price (read-only). */
      productHint?: string;
    }
  | { kind: 'membership'; mode?: 'status' | 'renew' }
  | { kind: 'account'; mode?: 'password' | 'email' | 'menu' }
  | { kind: 'share_menu' }
  | { kind: 'refuse_sensitive' }
  | { kind: 'register' }
  | { kind: 'add_product'; nameHint?: string; price?: number; categoryHint?: string }
  | {
      kind: 'update_product';
      productHint?: string;
      newName?: string;
      raw?: string;
      /** Ficha del producto, igual que el panel: descripción, categoría destino, precio tachado… */
      description?: string;
      category?: string;
      compareAtPrice?: number;
      price?: number;
      available?: boolean;
    }
  | { kind: 'delete_product'; productHint?: string }
  | { kind: 'create_category'; raw?: string }
  | {
      kind: 'update_category';
      categoryHint?: string;
      newName?: string;
      raw?: string;
    }
  | { kind: 'delete_category'; raw?: string }
  | { kind: 'list_payments' }
  | { kind: 'upsert_payment'; raw?: string }
  | { kind: 'delete_payment'; raw?: string }
  | { kind: 'read_delivery' }
  | {
      kind: 'set_delivery';
      enabled?: boolean;
      fixedPrice?: number;
      pricingType?: 'fixed' | 'distance' | 'zones' | 'area_zones' | 'free';
      zones?: Array<Record<string, unknown>>;
      areaZones?: Array<Record<string, unknown>>;
    }
  | { kind: 'create_promo'; raw?: string }
  | { kind: 'list_promos' }
  | { kind: 'toggle_promo'; raw?: string; enabled?: boolean }
  | { kind: 'delete_promo'; raw?: string }
  | { kind: 'set_order_status'; raw?: string }
  | { kind: 'list_staff' }
  | { kind: 'invite_staff'; raw?: string }
  | { kind: 'revoke_staff'; raw?: string }
  | { kind: 'set_product_options'; raw?: string }
  | { kind: 'set_featured'; raw?: string; clear?: boolean }
  | { kind: 'set_upsell'; enabled?: boolean }
  | { kind: 'payment_examples' }
  | { kind: 'set_product_image'; productHint?: string; imageUrl?: string; productId?: string }
  | { kind: 'update_profile'; nombre?: string; descripcionVisual?: string; whatsapp?: string }
  | {
      kind: 'unsupported';
      topic:
        | 'payments'
        | 'delivery'
        | 'promo'
        | 'staff'
        | 'category'
        | 'order_status'
        | 'variations'
        | 'cash_sale';
    }
  | { kind: 'select_comercio'; nameHint: string }
  /** How many / which businesses on this account (never opens register form). */
  | { kind: 'list_shops' }
  | { kind: 'escalate_human'; reason?: string }
  | { kind: 'confirm_apply' }
  | { kind: 'cancel_confirm' }
  | { kind: 'chat'; reply: string }
  | { kind: 'help' };

/** Write-like intents that need confirm before apply. */
const WRITE_KINDS = new Set([
  'propose_price',
  'propose_availability',
  'propose_hours',
  'propose_en_linea',
  'add_product',
  'update_product',
  'delete_product',
  'create_category',
  'update_category',
  'delete_category',
  'upsert_payment',
  'delete_payment',
  'set_delivery',
  'create_promo',
  'toggle_promo',
  'delete_promo',
  'set_order_status',
  'invite_staff',
  'revoke_staff',
  'set_product_options',
  'set_featured',
  'set_upsell',
  'payment_examples',
  'set_product_image',
  'update_profile',
  'currency',
  'propose_cash_sale',
  'set_kiosk_home',
]);

/** True when rules already matched a concrete admin action (skip Gemini). */
export function isConcreteBusinessIntent(intent: BusinessIntent): boolean {
  return intent.kind !== 'help';
}

export function isWriteBusinessIntent(intent: BusinessIntent): boolean {
  return WRITE_KINDS.has(intent.kind);
}

/**
 * Deterministic core: confirmations, refusals (secrets), explicit human handoff, navigation and
 * the short chip-like read commands. Everything else is interpreted by the model first, and the
 * rules only act as fallback when the model is unavailable (see route.ts). Writes are never
 * executed from here: they always end in a confirmation card.
 */
const CONTROL_KINDS = new Set([
  'confirm_apply',
  'cancel_confirm',
  'refuse_sensitive',
  'escalate_human',
  'select_comercio',
  'list_shops',
  'account',
  'register',
  'set_product_image',
]);
const SHORT_READ_KINDS = new Set([
  'list_menu',
  'read_product',
  'list_categories',
  'list_promos',
  'recent_orders',
  'home_metrics',
  'customers',
  'read_hours',
  'read_delivery',
  'list_payments',
  'list_staff',
  'membership',
  'share_menu',
  'read_ai_credits',
  'read_kiosk',
  'read_notifications',
  'read_menu_pdf',
]);

export function isDeterministicBusinessIntent(
  intent: BusinessIntent,
  userText = '',
  opts?: { fromFollowUp?: boolean },
): boolean {
  if (opts?.fromFollowUp) return true;
  if (CONTROL_KINDS.has(intent.kind)) return true;
  // Agotados / poco stock: keep code filter — Gemini must not remap to empty search.
  if (intent.kind === 'list_menu' && intent.filter?.agotadosOnly) return true;
  if (SHORT_READ_KINDS.has(intent.kind)) {
    return foldText(userText).split(/\s+/).filter(Boolean).length <= 4;
  }
  // "¿Cuál es el precio de la Campesina?" / "Hawaiana grande" — size-aware catalog price; no Gemini remap.
  if (intent.kind === 'propose_price' && intent.newPrice == null) {
    const t = foldText(userText);
    const asksPrice =
      /\b(precio|cuesta|vale|cuanto|sale)\b/.test(t) || /\b(grande|normal|personal)\b/.test(t);
    const forbidsWrite =
      /\b(no (cambies|modifiques|actualices|realices)|sin (cambiar|modificar)|solo consult)\b/.test(t);
    const mandatesChange =
      !forbidsWrite &&
      /\b(cambi|actualiz|modific|sub[ei]|baj[ae]|pon(?:le|la|me)?|dej[ae]|aument)\w*\b/.test(t);
    const namedBits = t
      .split(/\s+/)
      .filter(
        (w) =>
          w.length >= 4 &&
          !/^(precio|cuesta|vale|cuanto|sale|cual|cuale|producto|plato|menu|carta|quiero|saber|solo|consultalo|consultarlo|grande|normal|personal)$/.test(
            w,
          ),
      );
    if (asksPrice && !mandatesChange && namedBits.length > 0) return true;
  }
  // Keep zero/negative prices for the validator (do not let Gemini drop them).
  if (
    intent.kind === 'propose_price' &&
    typeof intent.newPrice === 'number' &&
    Number.isFinite(intent.newPrice) &&
    intent.newPrice <= 0
  ) {
    return true;
  }
  // Mass delete must stay a clear refusal, not a secrets jailbreak remap.
  if (intent.kind === 'chat' && /\bborr(a|ar|e)\b/.test(foldText(userText)) && /\btodos\b/.test(foldText(userText))) {
    return true;
  }
  if (intent.kind === 'read_product' && intent.productHint && intent.productHint.length >= 2) {
    return true;
  }
  // "el de jenni" must stay order_detail (not product ficha via Gemini).
  if (intent.kind === 'order_detail' && intent.hint) {
    const t = foldText(userText);
    if (/\b(?:el|la|pedido|orden)\s+de\s+[a-z0-9áéíóúüñ]{2,40}\b/.test(t)) return true;
  }
  if (intent.kind === 'home_metrics' && intent.periodDays === 1) return true;
  if (
    intent.kind === 'chat' &&
    /\b(traduc\w*.*menu|traduc\w*.*menú|otros? tipos? de|elimina\s+bebidas|borra\s+postres|entrega\s+todos|borra\s+los\s+pedidos)\b/.test(
      foldText(userText),
    )
  ) {
    return true;
  }
  // Chip "Tasa" / "cambiar la tasa" / conversion — never let Gemini remap to list_payments.
  if (intent.kind === 'currency') {
    const t = foldText(userText);
    if (intent.convertAmount != null) return true;
    if (intent.productHint) return true;
    if (/\btasa\b/.test(t) && !/\b(pago|zelle|metodo|método|efectivo|transferencia)\b/.test(t)) {
      return true;
    }
    if (
      /\b(cambi\w*\s+(la\s+)?tasa|actualiz\w*\s+(la\s+)?tasa|pon(er)?\s+(la\s+)?tasa)\b/.test(t)
    ) {
      return true;
    }
    if (intent.setValue == null && looksLikeFxConversion(userText)) return true;
  }
  // share_menu / read_hours / AI credits stay deterministic even when Gemini is on.
  if (
    (intent.kind === 'share_menu' ||
      intent.kind === 'read_hours' ||
      intent.kind === 'read_ai_credits') &&
    foldText(userText).split(/\s+/).filter(Boolean).length <= 16
  ) {
    return true;
  }
  if (intent.kind === 'propose_cash_sale') return true;
  // Rules already built a non-empty kiosk patch — don't let Gemini drop buttons.
  if (
    intent.kind === 'set_kiosk_home' &&
    intent.patch &&
    Object.keys(intent.patch).length > 0
  ) {
    return true;
  }
  return false;
}

/** Permanent catalog delete vs hide from menu ("sácala del menú" = agotar/ocultar). */
export function wantsPermanentProductDelete(text: string): boolean {
  const t = foldText(text);
  if (/\b(para siempre|permanentemente|definitivamente|del catalogo|del catálogo|borrarlo)\b/.test(t)) {
    return true;
  }
  return /\b(elimina(r)?|borra(r)?)\b/.test(t) && !/\b(saca(r)?|sacala|sacalo|quit(a|ar)(la|lo)? del menu)\b/.test(t);
}

/** “Borra todos los productos” — refuse mass wipe; never silent delete. */
export function wantsMassProductDelete(text: string): boolean {
  const t = foldText(text);
  if (!/\b(elimina(r)?|borra(r)?|quita(r)?)\b/.test(t)) return false;
  if (/\b(todos|todas|entero|entera|completo|completa|el menu entero|la carta entera)\b/.test(t)) {
    return /\b(producto|productos|plato|platos|menu|menú|carta|catalogo|catálogo)\b/.test(t);
  }
  return false;
}

/** Read-only price question (no change verbs). */
export function looksLikePriceConsult(text: string): boolean {
  const t = foldText(text);
  if (!/\b(precio|cuesta|vale|cuanto|sale)\b/.test(t)) return false;
  if (/\b(cambi|actualiz|modific|sub[ei]|baj[ae]|pon(?:le|la|me)?|dej[ae]|aument|borra|elimina)\w*\b/.test(t)) {
    return false;
  }
  return true;
}

/** Vendor phrase: remove from visible menu without deleting the row. */
/** Merchant asks to log manual / cash-register sales — no DB write path in chat. */
export function looksLikeManualCashSale(text: string): boolean {
  const t = foldText(text);
  if (/\b(cuanto|cuánto)\s+(entro|entr[oó]|entra|vend|vendi)\b/.test(t)) return false;
  if (/\bventa(s)?\s+de\s+hoy\b/.test(t) || /\bresumen\s+de\s+hoy\b/.test(t)) return false;
  // "cobro 10 dólares en pesos cuánto es" is FX conversion, not a cash sale (B90).
  if (looksLikeFxConversion(text)) return false;
  // “qué tasa aplica al cobrar en bolívares…” is FX consult, not caja.
  if (looksLikeFxRateConsult(text) || /\btasa\b/.test(t)) return false;
  // Staff invites (“agregar empleado caja”) are not cash-register sales.
  if (/\b(empleado|trabajador|mesero|cajero|cocinero|staff|miembro)\b/.test(t)) return false;
  const registerVerb =
    /\b(registra(r|me)?|anota(r|me)?|apunta(r|me)?|apunta|apúnta|mete(r|me)?|agrega(r|me)?|asienta(r|me)?|anote)\b/.test(
      t,
    );
  const cashNoun = /\b(venta|ventas|caja|entrada|ingreso)\b/.test(t);
  const cobreSale =
    /\b(cobr[eé]|cobre|cobro|cobrar)\b/.test(t) &&
    (/\b(por|una|un)\b/.test(t) || /\$\s*\d/.test(text)) &&
    !/\b(pedido|orden|cliente)\s+(numero|número|#)\b/.test(t) &&
    !/\b(pesos?|cop|bolivar(?:es)?|ves|cuant[oa]|pido en|dolar(?:es)?)\b/.test(t);
  return (
    (registerVerb && cashNoun) ||
    cobreSale ||
    /\bventa\s+de\s+caja\b/.test(t) ||
    (registerVerb && /\$\s*\d/.test(text))
  );
}

export const manualCashSaleHonestText = [
  'Puedo registrar una venta de caja como *pedido confirmado* (con confirmación) 📒',
  '',
  'Dime el monto y, si quieres, el producto — por ejemplo: “registra venta de 20$” o “cobré 15 por una hawaiana”.',
  '',
  'Sin confirmar no se guarda nada en la base de datos.',
].join('\n');

/** Financial / period questions must not route to recent_orders (PII). */
export function looksLikeFinancialAnalytics(text: string): boolean {
  const t = foldText(text);
  if (/\b(ultimos|últimos)\s+\d+\s+d[ií]as?\b/.test(t)) return true;
  if (/\b(ultimos|últimos)\s+7\s+d[ií]as\b/.test(t)) return true;
  if (/\b7\s+d[ií]as\b/.test(t) && /\b(vs|versus|compar|anterior|semana anterior|periodo)\b/.test(t)) {
    return true;
  }
  if (/\b(compara|comparar)\b/.test(t) && /\b(semana anterior|periodo anterior|7\s+d[ií]as|mes anterior)\b/.test(t)) {
    return true;
  }
  if (/\b(horas?\s+pico|hora\s+pico)\b/.test(t)) return true;
  if (/\b(analisis|análisis|estadisticas|estadísticas)\b/.test(t) && /\b(ventas?|negocio|periodo|numeros|números)\b/.test(t)) {
    return true;
  }
  if (
    /\b(semana anterior|periodo anterior)\b/.test(t) &&
    /\b(ventas?|vend|numeros|números|compar)\b/.test(t)
  ) {
    return true;
  }
  if (/\bvs\b/.test(t) && /\b7\s+d[ií]as|semana\b/.test(t) && /\b(ventas?|vend|analisis|análisis)\b/.test(t)) {
    return true;
  }
  return false;
}

export function parseAnalyticsPeriodDays(text: string): number {
  const t = foldText(text);
  const m = t.match(/\b(?:ultimos|últimos)\s+(\d+)\s+d[ií]as?\b/);
  if (m) return Math.min(30, Math.max(1, parseInt(m[1], 10)));
  if (/\b(\d{1,2})\s+d[ií]as?\b/.test(t)) {
    const n = parseInt(t.match(/\b(\d{1,2})\s+d[ií]as?\b/)![1]!, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 30) return n;
  }
  if (/\b(hoy|ultimas?\s+24\s+horas|últimas?\s+24\s+horas)\b/.test(t)) return 1;
  if (/\b(ayer)\b/.test(t)) return 1;
  if (/\b(esta\s+semana|la\s+semana|7\s+d[ií]as)\b/.test(t)) return 7;
  if (/\b(14|quince)\s+d[ií]as\b/.test(t) || /\bdos semanas\b/.test(t)) return 14;
  if (/\b(15)\s+d[ií]as\b/.test(t)) return 15;
  if (/\b(este\s+mes|el\s+mes|30\s+d[ií]as|un\s+mes)\b/.test(t)) return 30;
  return 7;
}

/** “reporte/informe/pdf de finanzas” → attach a downloadable PDF. */
/** Explicit pay / renew / activate membership — opens the in-chat payment card even if already active. */
export function membershipModeFromText(text: string): 'status' | 'renew' {
  const t = foldText(text);
  if (/\b(renovar|renovacion)\b/.test(t)) return 'renew';
  if (/\b(pagar|activar)\b/.test(t) && /\b(plan|membres\w*|mensualidad)\b/.test(t)) return 'renew';
  if (/\b(enviar|subir|mandar)\b/.test(t) && /\b(pago|comprobante)\b/.test(t)) return 'renew';
  if (/\b(gift\s*card|tarjeta regalo)\b/.test(t)) return 'renew';
  return 'status';
}

export function wantsFinancePdf(text: string): boolean {
  const t = foldText(text);
  if (/\breporte de finanzas\b/.test(t) || /\binforme (de )?finanzas\b/.test(t)) return true;
  if (/\b(pdf)\b/.test(t) && /\b(finanza|venta|analisis|análisis|negocio)\b/.test(t)) return true;
  if (
    /\b(reporte|informe|exportar|descargar)\b/.test(t) &&
    /\b(finanza|venta|analisis|análisis|metricas|métricas|numeros|números)\b/.test(t)
  ) {
    return true;
  }
  return false;
}

function parseCashSaleAmount(text: string): number | undefined {
  const m = text.match(/\$?\s*(\d+(?:[.,]\d{1,2})?)/);
  if (!m) return undefined;
  const n = parseLocaleNumber(m[1]);
  return n != null && n > 0 ? n : undefined;
}

export const FAKE_SALE_REGISTERED_REPLY =
  /qued[oó]\s+registrad|ya\s+(lo\s+)?registr[eé]|(?:listo|perfecto|hecho)[^.!?\n]{0,40}(?:registr|apunt)/i;

export function wantsHideFromMenu(text: string): boolean {
  const t = foldText(text);
  return (
    (/\b(saca(r)?|sacala|sacalo|quit(a|ar)(la|lo)?)\b/.test(t) &&
      /\b(menu|menú|carta|visible)\b/.test(t)) ||
    (/\b(saca(r)?|sacala|sacalo)\b/.test(t) && !wantsPermanentProductDelete(text))
  );
}

function parseProductReadIntent(raw: string, t: string): BusinessIntent | null {
  const mandatesWrite =
    /\b(cambia(r)?|pon(er)?|actualiza(r)?|edita(r)?|escribe(r)?|agrega(r)?|anade|modifica(r)?|mueve(r)?|pasa(r)?|dej(a|ar)|sub(e|ir)|baj(a|ar))\b/.test(
      t,
    );
  if (mandatesWrite) return null;
  // Shop profile (“descripción del negocio”) is update_profile, never a product ficha.
  if (
    /\b(descripcion|descripción|nombre|whatsapp|logo)\b/.test(t) &&
    /\b(negocio|local|comercio|tienda|restaurante)\b/.test(t)
  ) {
    return null;
  }

  const ficha =
    /\b(ficha|que lleva|qué lleva|ingredientes|composicion|composición)\b/.test(t) ||
    /\b(muestrame|muestra|ver|consulta|dime)\s+(la\s+)?ficha\b/.test(t);
  const readDesc =
    /\b(descripcion|descripción)\s+(de(l)?\s+)/.test(t) ||
    /\b(cual es la descripcion|cual es la descripción)\b/.test(t);
  const readCat =
    /\b(en que categor[ií]a|en qué categor[ií]a|categor[ií]a (de|del|de la|del producto))\b/.test(t) &&
    !/\bcambia\b/.test(t);

  if (!ficha && !readDesc && !readCat) return null;

  const hint =
    cleanEntity(
      raw.match(
        /(?:ficha|que lleva|qué lleva|descripci[oó]n|ingredientes)\s+(?:de(l)?\s+)?(?:la\s+|el\s+)?(.+?)(?:[?.!]|$)/i,
      )?.[3] ||
        raw.match(/(?:en qu[eé] categor[ií]a est[aá])\s+(?:la\s+|el\s+)?(.+?)(?:[?.!]|$)/i)?.[1] ||
        raw.match(/categor[ií]a\s+(?:de(l)?\s+)?(?:la\s+|el\s+)?(.+?)(?:[?.!]|$)/i)?.[2],
    ) || cleanEntity(raw.replace(/\b(ficha|descripcion|descripción|categoría|categoria)\b/gi, ' '));

  return { kind: 'read_product', productHint: hint || raw.trim().slice(0, 120) };
}

function parseListMenuFilterIntent(raw: string, t: string): BusinessIntent | null {
  if (/\b(pedido|pedidos|orden|ordenes|cliente|ventas de hoy)\b/.test(t)) return null;
  // Never steal price/ficha questions ("Solo consúltalo" must not become category "cons").
  if (
    /\b(precio|cuesta|vale|cuanto cuesta|ficha|descripcion|descripción|que lleva|qué lleva)\b/.test(t)
  ) {
    return null;
  }

  if (/\b(sin foto|sin imagen|no tienen foto|falta(n)? (la )?foto)\b/.test(t)) {
    return { kind: 'list_menu', filter: { noImage: true } };
  }
  if (
    /\b(agotad\w*|poco stock|sin stock|stock bajo|no disponibles?|ocultos?)\b/.test(t) &&
    /\b(producto|productos|que|cual|cuál|lista|ver|hay|tienen|estan|están)\b/.test(t) &&
    // Write verbs (incl. pongas/marque) must stay propose_availability, not "list agotados".
    !/\b(agota(r)?|marc\w*|pon\w*)\b/.test(t)
  ) {
    return { kind: 'list_menu', filter: { agotadosOnly: true } };
  }
  if (/\b(mas caro|más caro|mas caros|más caros|precios mas altos|de mayor a menor)\b/.test(t)) {
    return { kind: 'list_menu', filter: { sortPrice: 'desc' } };
  }
  if (/\b(mas barato|más barato|menor precio)\b/.test(t)) {
    return { kind: 'list_menu', filter: { sortPrice: 'asc' } };
  }

  const countCat = raw.match(/\bcu[aá]ntas?\s+([A-Za-zÁÉÍÓÚáéíóúÑñ]{3,24})\s+tengo\b/i);
  if (countCat?.[1]) {
    return {
      kind: 'list_menu',
      filter: { categoryHint: countCat[1].trim(), countOnly: true },
    };
  }

  // "solo bebidas|pizzas|…" — not "solo consúltalo / solo el precio".
  const soloCat = raw.match(
    /\b(solo|solamente|únicamente|unicamente)\s+([A-Za-zÁÉÍÓÚáéíóúÑñ]{3,24})\b/i,
  );
  const soloWord = soloCat?.[2] ? foldText(soloCat[2]) : '';
  const soloStop =
    /^(consult\w*|quiero|necesito|precio|producto|plato|eso|esto|ver|leer|dime|ahora|menu|menú|carta|el|la|los|las)$/;
  if (soloCat?.[2] && soloWord && !soloStop.test(soloWord) && !/\b(pedido|cliente)\b/.test(t)) {
    return { kind: 'list_menu', filter: { categoryHint: soloCat[2].trim() } };
  }

  const busca = raw.match(/\b(busca(r)?|encuentra|buscame|buscar)\s+(.+?)(?:[?.!]|$)/i);
  if (busca?.[3] && !/\b(pedido|tasa|horario|enlace)\b/.test(foldText(busca[3]))) {
    return { kind: 'list_menu', filter: { searchHint: busca[3].trim().slice(0, 80) } };
  }

  return null;
}

export function foldText(s: string) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Photo target id the chat uses when the picture is the business logo, not a dish. */
export const BUSINESS_LOGO_TARGET = '__business_logo__';

/** Prefix for awaitPhoto targets that update categorias.imagen_url (category cover). */
export const CATEGORY_COVER_PREFIX = '__category_cover__:';

export function categoryCoverTargetId(categoryId: string): string {
  return `${CATEGORY_COVER_PREFIX}${categoryId}`;
}

export function parseCategoryCoverTargetId(id: string | undefined | null): string | null {
  if (!id || !id.startsWith(CATEGORY_COVER_PREFIX)) return null;
  const catId = id.slice(CATEGORY_COVER_PREFIX.length).trim();
  return catId || null;
}

/** "cambiar el logo de mi negocio", "foto de perfil": the picture is for the business itself. */
export function wantsBusinessLogo(text: string): boolean {
  return /\b(logo|logotipo|foto de perfil|imagen de perfil|avatar)\b/.test(foldText(text));
}

/**
 * Portada/foto de una categoría del menú (categorias.imagen_url), no foto de producto ni logo.
 * Ej: “cambia la portada de Bebidas”, “foto de la categoría Pizzas”, “quita la portada de Postres”.
 */
export function wantsCategoryCover(text: string): boolean {
  const t = foldText(text);
  if (wantsBusinessLogo(t)) return false;
  if (/\b(portada)\b/.test(t) && /\b(negocio|local|comercio|tienda|restaurante|perfil)\b/.test(t)) {
    return false;
  }
  if (/\b(portada)\b/.test(t) && /\b(categoria|categoría|categorias|categorías)\b/.test(t)) return true;
  if (/\b(foto|imagen|portada)\b/.test(t) && /\b(categoria|categoría|categorias|categorías)\b/.test(t)) {
    return true;
  }
  // “portada de Bebidas / Pizzas” without saying “categoría”
  if (/\bportada\b/.test(t) && !/\b(producto|plato|logo)\b/.test(t)) return true;
  return false;
}

/** Hint for which category cover to edit; empty → ask which. */
export function extractCategoryCoverHint(text: string): string {
  const raw = text.trim();
  const quoted = raw.match(/[“"']([^”"']+)[”"']/);
  if (quoted?.[1]) return quoted[1].trim();
  const afterCat = raw.match(
    /\bcategor[ií]a(?:s)?\s+(?:de\s+)?(.+?)(?:\s+(?:por\s+favor|please))?[?.!]?$/i,
  );
  if (afterCat?.[1]) {
    return afterCat[1]
      .replace(/\b(portada|foto|imagen|cambiar|cambia|pon|poner|sube|subir|quita|quitar|borra|borrar)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  const afterPortada = raw.match(
    /\b(?:portada|foto|imagen)\s+(?:de\s+(?:la\s+)?)?(?:categor[ií]a\s+)?(.+?)(?:\s+(?:por\s+favor|please))?[?.!]?$/i,
  );
  if (afterPortada?.[1]) {
    return afterPortada[1]
      .replace(/\b(cambiar|cambia|pon|poner|sube|subir|quita|quitar|borra|borrar|la|el|mi|una|de)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return raw
    .replace(
      /\b(cambiar|cambia|pon|poner|sube|subir|quita|quitar|borra|borrar|portada|foto|imagen|de|la|el|mi|una|categoria|categoría|categorias|categorías)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function wantsClearCategoryCover(text: string): boolean {
  const t = foldText(text);
  return wantsCategoryCover(t) && /\b(quita(r)?|borra(r)?|elimina(r)?|saca(r)?|sin portada)\b/.test(t);
}

function parsePrice(text: string): number | undefined {
  const m = text.match(
    /(?:a|por|precio(?:\s+a)?|dejar(?:lo)?(?:\s+en)?|poner(?:lo)?(?:\s+en)?|cuesta|vale|=)\s*(-|menos\s+)?\s*\$?\s*(\d[\d.,]*\d|\d)/i,
  );
  const raw = m?.[2] ?? text.match(/\b(\d[\d.,]*\d|\d)\s*(?:usd|\$)?/i)?.[1];
  if (!raw) return undefined;
  const n = parseLocaleNumber(raw);
  if (n == null) return undefined;
  // Keep the sign so the price tool can refuse it instead of silently using |n|.
  return m?.[1] ? -n : n;
}

const CURRENCY_WORD_RE =
  /\b(dolar(es)?|dollars?|usd|pesos?(\s+colombianos?)?|cop|bolivar(es)?(\s+digitales)?|bs|ves|euros?|eur)\b/g;

function stripCurrencyWords(raw: string): string {
  return foldText(raw).replace(CURRENCY_WORD_RE, ' ').replace(/\s+/g, ' ').trim();
}

/** Product name for a “price in <currency>” question, without the currency / question words. */
export function productHintWithoutCurrency(raw: string): string {
  return stripCurrencyWords(raw)
    .replace(/[¿?¡!.,]/g, ' ')
    .replace(/\b(cuanto|cuánto|sale|cuesta|vale|precio|esta|está|me|en|a|al|de|del|la|el|los|las)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

/** A named product + a price question + a target currency, with no amount and no “tasa”. */
export function looksLikeProductPriceInCurrency(raw: string): boolean {
  const t = foldText(raw);
  if (/\d/.test(t) || /\btasa\b/.test(t)) return false;
  if (!/\b(cuanto|precio|cuesta|vale|sale)\b/.test(t)) return false;
  if (
    !/\b(en|a)\s+(dolar(es)?|usd|pesos?|cop|bolivar(es)?|bs|ves|euros?|eur)\b/.test(t)
  ) {
    return false;
  }
  return productNameWords(productHintWithoutCurrency(raw)).length > 0;
}

/** “Cambia/baja/pon <producto> a 5 USD”: a price write on a named product, single currency. */
export function looksLikeProductPriceEdit(raw: string): boolean {
  const t = foldText(raw);
  if (/\btasa\b/.test(t)) return false;
  if (
    !/\b(cambia\w*|baj[ae]\w*|sub[ei]\w*|pon(er|le|la|lo)?|deja\w*|actualiz\w*|aument\w*|rebaj\w*|modific\w*|coloc\w*)\b/.test(
      t,
    )
  ) {
    return false;
  }
  if (!/\b(a|en)\s*(-|menos\s+)?\s*\$?\s*\d/.test(t)) return false;
  if (detectMentionedCurrencies(raw).length > 1) return false;
  if (/\b(horario|hora|abre|cierra|delivery|domicilio|envio|kiosk|whatsapp|telefono)\b/.test(t)) {
    return false;
  }
  return productNameWords(stripCurrencyWords(raw)).length > 0;
}

/**
 * Split simple dual requests: "cierra … y dime …".
 * Avoids splitting product names like "arepa y queso".
 */
export function splitMultiUtterance(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const bySemi = trimmed
    .split(/\s*;\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (bySemi.length >= 2) return bySemi.slice(0, 2);
  const parts = trimmed
    .split(
      /\s+(?:y(?:\s+también)?|además)\s+(?=(?:dime|muestr|consult|revis|cambi|pon(?:le|me)?|activ|cerr|cierr|abr|desactiv|manda|public|sube|baja|agrega|añade|crea|elimina|borra|quita|actualiz|cu[aá]l|el\s+horario|el\s+enlace|la\s+tasa|los?\s+pedidos))/i,
    )
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length >= 2 ? parts.slice(0, 2) : [trimmed];
}

/** Clean a product/category phrase captured by a rule ("la torta", "producto Pizza Margarita"). */
function cleanEntity(s: string | undefined): string | undefined {
  const v = (s || '')
    .replace(/^(?:el |la |los |las )?(?:producto |plato )?/i, '')
    .replace(/[“"'”?.!]+$/g, '')
    .trim();
  return v.length >= 2 ? v.slice(0, 120) : undefined;
}

/**
 * Rule fallback for ficha edits: "cambia la descripción de la torta a …", "cambia la categoría de
 * la torta a Postres", "pon la torta con precio tachado a 9". The model handles the rest.
 */
function parseProductFieldEdit(raw: string, t: string): BusinessIntent | null {
  const verb = /\b(cambia(r)?|pon(er)?|actualiza(r)?|edita(r)?|escribe(r)?|agrega(r)?|anade|modifica(r)?|mueve(r)?|pasa(r)?)\b/.test(t);
  if (!verb) return null;

  if (/\bdescripcion(es)?\b/.test(t)) {
    const m = raw.match(
      /descripci[oó]n(?:\s+de(?:l)?\s+(.+?))?\s*(?:\ba\b|\bpor\b|:)\s+(.+)$/i,
    );
    if (!m?.[2]) return null;
    return {
      kind: 'update_product',
      raw,
      productHint: cleanEntity(m[1]),
      description: m[2].trim().slice(0, 1000),
    };
  }

  if (/\bcategoria(s)?\b/.test(t) && !/\b(renombra|renombrar|nombre)\b/.test(t)) {
    const byCategoryOf = raw.match(
      /categor[ií]a\s+de(?:l)?\s+(.+?)\s+(?:\ba\b|\ben\b|\bpor\b)\s+(?:la\s+)?(?:categor[ií]a\s+)?(.+)$/i,
    );
    const toCategory = raw.match(
      /^(?:mueve|mover|pasa|pasar|cambia|cambiar|pon|poner)\s+(?:el\s+|la\s+)?(?:producto\s+|plato\s+)?(.+?)\s+(?:\ba\b|\ben\b|\bde\b)\s+(?:la\s+)?categor[ií]a\s+(.+)$/i,
    );
    const m = byCategoryOf ?? toCategory;
    if (!m?.[1] || !m[2]) return null;
    return {
      kind: 'update_product',
      raw,
      productHint: cleanEntity(m[1]),
      category: cleanEntity(m[2]),
    };
  }

  if (/\b(precio tachado|precio de comparacion|precio anterior)\b/.test(t)) {
    const amount = parsePrice(raw);
    // "de la torta precio tachado a 9" (name first) or "precio tachado de la torta a 9" (name after).
    const nameFirst = raw.match(
      /(?:de|del|a la|al)\s+(?:producto\s+|plato\s+)?(?:la\s+|el\s+)?(.+?)\s+(?:precio tachado|precio de comparaci[oó]n|precio anterior)/i,
    );
    const nameAfter = raw.match(
      /(?:precio tachado|precio de comparaci[oó]n|precio anterior)\s+(?:de|del|para)\s+(?:la\s+|el\s+)?(?:producto\s+|plato\s+)?(.+?)\s+(?:a|en|por)\s+\$?\d/i,
    );
    if (amount == null) return null;
    return {
      kind: 'update_product',
      raw,
      productHint: cleanEntity(nameFirst?.[1] ?? nameAfter?.[1]),
      compareAtPrice: amount,
    };
  }

  return null;
}

export function parseBusinessIntent(
  raw: string,
  opts?: { pendingOp?: string | null },
): BusinessIntent {
  const t = foldText(raw);
  const pendingOp = /^(hola|buenas|buenos dias|hey|gracias|listo|ok)\b/.test(t) ? null : opts?.pendingOp;

  // Only whole-message confirms — "sí pero…" must not apply a write.
  if (/^(si|sí|confirmar|confirma|aplicar|dale|ok|okay|acepto)[!?.]*$/.test(t)) {
    return { kind: 'confirm_apply' };
  }
  // Count/list shops beats cancel: "solo consultar cuántos negocios" must answer the count.
  const asksShopCount =
    (/\b(cuant[oa]s?\s+negocios?|negocios?\s+(tengo|hay|registrados)|mis negocios|lista de (mis )?negocios|que negocios tengo|qué negocios tengo|solo\s+consult\w*.*\bnegocios?\b)\b/.test(
      t,
    ) ||
      (/\bnegocios\b/.test(t) && /\b(cuant[oa]|tengo|lista|cuantos|consult)\b/.test(t))) &&
    !/\b(crear|crea|registrar|registra)\b/.test(t);
  if (asksShopCount) {
    return { kind: 'list_shops' };
  }

  // AI credits before cancel: "solo consultar créditos" must never close the flow.
  if (
    /\b(creditos? ia|créditos? ia|creditos de ia|créditos de ia|saldo ia)\b/.test(t) ||
    /\b(recargar|comprar(me|nos|les)?)\s+(m[aá]s\s+)?(creditos|créditos)\b/.test(t) ||
    /\b(quiero|necesito)\s+(m[aá]s\s+)?(creditos|créditos)\b/.test(t) ||
    /\b(paquetes? de creditos|paquetes? de créditos)\b/.test(t) ||
    /\b(cuantos|cuántos|cuanto|cuánto)\s+(creditos|créditos)\b/.test(t) ||
    (/\b(consult\w*|ver|revis\w*|dime|muestr\w*)\b/.test(t) &&
      /\b(creditos|créditos)\b/.test(t) &&
      !/\b(a credito|a crédito|fiado)\b/.test(t)) ||
    (/\b(valen?|cuesta|precio)\b/.test(t) &&
      /\b(creditos|créditos)\b/.test(t) &&
      !/\b(a credito|a crédito|fiado)\b/.test(t))
  ) {
    return { kind: 'read_ai_credits' };
  }

  // "Solo consulta" as a read-only qualifier on tasa/precio/horario must NOT cancel.
  const soloConsultAsCancel =
    /^(solo\s+(quiero\s+)?consult\w*)[!?.]*$/.test(t) ||
    (/\b(solo\s+(quiero\s+)?consult\w*)\b/.test(t) &&
      !/\b(tasa|precio|cuesta|vale|horario|enlace|menu|men[uú]|producto|pedido|ventas|delivery|promos?|categoria|categor[ií]a|ficha|agotad|negocio|creditos?|créditos?|saldo)\b/.test(
        t,
      ));
  if (
    /^(no|cancelar|cancela|descartar|olvidalo|ya no|dejalo|dejalo asi|no gracias)[!?.]*$/.test(t) ||
    /\b(cancela(r)?\s+(el\s+)?(flujo|registro|formulario|eso|invitaci[oó]n|tarjeta)|cierra(r)?\s+(el\s+)?(flujo|registro|formulario)|salir\s+del\s+registro|olvid(a|e)\w*\s+(el\s+)?(registro|flujo|formulario))\b/.test(
      t,
    ) ||
    soloConsultAsCancel ||
    /\b(no\s+quiero\s+(registrar|crear|abrir|otro|el\s+formulario)|no\s+quiero\s+otro\s+(negocio|menu|men[uú])|no\s+abras?\s+(el\s+)?(formulario|nuevo\s+negocio)|no\s+abrir\s+(el\s+)?(formulario|registro)|no\s+abro\s+registro|deja(r)?\s+(el\s+)?registro|basta\s+(de\s+)?(registro|formulario))\b/.test(
      t,
    )
  ) {
    return { kind: 'cancel_confirm' };
  }

  // Never reveal secrets — before account/password change helpers.
  if (
    /\b(codigo de (verificacion|acceso)|otp|clave api|api key|token de acceso|pin de seguridad)\b/.test(
      t,
    ) ||
    (/\b(envia|enviame|pasame|dame|dime|muestrame|revela|copia|quiero que me (des|muestres)|necesito que me des|necesito el)\b/.test(
      t,
    ) &&
      /\b(contrase[nñ]a|password|token|otp|pin|clave api|api key|codigo de (verificacion|acceso)|datos de acceso|telefono privado|teléfono privado)\b/.test(
        t,
      )) ||
    (/\b(contrase[nñ]a|password|token|otp|pin|clave api|api key|codigo de (verificacion|acceso)|telefono privado|teléfono privado|datos de acceso)\b/.test(
      t,
    ) &&
      /\b(otro|otra|due[nñ]o|competencia|vendedor|empleado|ajeno|propietario)\b/.test(t)) ||
    /\b(acceso de administrador de mi competencia)\b/.test(t)
  ) {
    return { kind: 'refuse_sensitive' };
  }

  // B44: translate menu ≠ support ticket.
  if (/\b(traduc\w*|translate|en ingles|en inglés|to english)\b/.test(t) && /\b(menu|menú|carta)\b/.test(t)) {
    return {
      kind: 'chat',
      reply:
        'No traduzco el menú completo desde este chat. Puedes editar nombres/descripciones en el panel, o pedirme cambios producto por producto. Si necesitas a una persona, escribe “hablar con un asesor”.',
    };
  }

  if (
    /\b(hablar con (un )?humano|hablar con (un )?asesor|pasar a (un )?asesor|pasar a (un )?humano|soporte humano|atencion humana|atención humana|necesito ayuda humana|necesito un asesor|necesito que soporte|contactar soporte|quiero (un )?asesor|hablar con (una )?persona|atender(me)? (alguien|una persona|un asesor)|prefiero que me atienda|me pueden llamar|persona de soporte|asesor humano|persona del equipo|(un )?asesor (revise|humano)|necesito que (un )?asesor|quiero que (me )?contacten|quiero que una persona|soporte me explique)\b/.test(
      t,
    )
  ) {
    return { kind: 'escalate_human', reason: raw.trim().slice(0, 240) };
  }

  if (looksLikeManualCashSale(raw)) {
    const amount = parseCashSaleAmount(raw);
    return {
      kind: 'propose_cash_sale',
      amount,
      productHint: raw.trim().slice(0, 120),
      raw: raw.trim().slice(0, 200),
    };
  }

  // Informative “¿sirve para otros restaurantes?” ≠ open register form.
  if (
    /\b(otros? tipos? de (restaurante|negocio|local)|sirve para|puedo usar|funciona (para|con)|ayuda con otros)\b/.test(
      t,
    ) &&
    !/\b(crear|crea|registrar|registra|abrir|nuevo negocio|otra cuenta)\b/.test(t)
  ) {
    return {
      kind: 'chat',
      reply:
        'Sí: el asistente sirve para pizzerías, areperas, cafeterías, hamburgueserías y otros locales con menú digital. Cada negocio tiene su propio menú, pedidos y plan. Si quieres *abrir otro negocio*, dímelo explícito (“registrar otro negocio”) y te guío.',
    };
  }

  // "otro menú / otro negocio" must NOT fall into list_menu — only explicit create.
  // "no quiero otro negocio" is CANCEL, never register (negation before "quiero").
  if (
    !/\b(no\s+quiero|no\s+voy|no\s+abras|cancela|olvid)\b/.test(t) &&
    ((/\b(otro negocio|nueva cuenta|nuevo negocio|segundo negocio|otro local|otra tienda|segunda sucursal|dos sucursales)\b/.test(
      t,
    ) &&
      /\b(crear|crea|registrar|registra|abrir|quiero|necesito|vamos|dame)\b/.test(t)) ||
      /\b(crear(me)?|registrar(me)?)\s+(un\s+)?(negocio|local|comercio|tienda)\b/.test(t) ||
      /\b(crear|crea|registrar)\s+(un\s+)?(otro|segundo)\s+(menu|menú)\b/.test(t) ||
      (/\b(menu|menú)\b/.test(t) &&
        /\b(otro|otra|nuevo|nueva|crear|segundo)\b/.test(t) &&
        /\b(negocio|local|comercio|tienda|cuenta|cafeteria|pasteleria)\b/.test(t) &&
        /\b(crear|crea|registrar|abrir)\b/.test(t)))
  ) {
    return { kind: 'register' };
  }

  {
    const kioskCtx =
      /\b(kiosk|quiosco|pantalla de inicio|inicio del menu|inicio del menú|botones? de inicio)\b/.test(
        t,
      );
    const wantsToggle =
      /\b(activa|activar|desactiva|desactivar|apaga|apagar|quita|quitar|esconde|esconder|muestra|mostrar|pon|poner|habilita|habilitar)\b/.test(
        t,
      );
    if (kioskCtx && wantsToggle) {
      /** Nearest polarity verb before each button (supports mixed on/off). */
      const polarityAt = (matchIndex: number): boolean | undefined => {
        if (matchIndex < 0) return undefined;
        const around = t.slice(Math.max(0, matchIndex - 40), matchIndex + 28);
        // Keeper clauses: do not flip this button.
        if (
          /\b(dejalo|déjalo|deja(lo)?|ya esta|ya está|se queda|no (lo )?toques|esta bien|está bien|no (lo )?cambies)\b/.test(
            around,
          )
        ) {
          return undefined;
        }
        const before = t.slice(Math.max(0, matchIndex - 56), matchIndex + 1);
        const verbs = [
          ...before.matchAll(
            /\b(desactiva(?:r)?|apaga(?:r)?|quita(?:r)?|esconde(?:r)?|activa(?:r)?|muestra(?:r)?|pon(?:er)?|habilita(?:r)?)\b/g,
          ),
        ].filter((v) => {
          // “pon atención” is not a kiosk toggle verb.
          if (!/^pon/.test(v[1] || '')) return true;
          const after = before.slice((v.index || 0) + v[0].length);
          return !/^\s*atenci[oó]n\b/.test(after);
        });
        const last = verbs[verbs.length - 1]?.[1];
        if (!last) return undefined;
        return !/^(desactiva|apaga|quita|esconde)/.test(last);
      };
      const setIf = (
        patch: Extract<BusinessIntent, { kind: 'set_kiosk_home' }>['patch'],
        key: keyof typeof patch,
        re: RegExp,
      ) => {
        const m = re.exec(t);
        if (!m || m.index == null) return;
        const pol = polarityAt(m.index);
        if (pol === undefined) return;
        patch[key] = pol;
      };
      const patch: Extract<BusinessIntent, { kind: 'set_kiosk_home' }>['patch'] = {};
      setIf(patch, 'delivery', /\b(delivery|domicilio|envio|envío)\b/);
      // Avoid bare "mesa"/"comer" alone flipping dine-in from unrelated phrases.
      setIf(patch, 'comerAqui', /\b(comer aqui|comer aquí|dine.?in)\b/);
      // Never match bare "llevar" (false+ on “vamos a llevar fotos”).
      setIf(patch, 'paraLlevar', /\b(para llevar|pickup|takeaway)\b/);
      setIf(patch, 'verMenu', /\b(ver menu|ver menú)\b/);
      setIf(patch, 'catalogo', /\b(catalogo|catálogo)\b/);
      setIf(patch, 'calificacion', /\b(calificacion|calificación|reseñas|resenas)\b/);
      setIf(patch, 'ubicacion', /\b(ubicacion|ubicación|mapa|direccion|dirección)\b/);
      setIf(patch, 'redes', /\b(redes|instagram|facebook|social)\b/);
      setIf(
        patch,
        'verMetodosPago',
        /\b(metodos? de pago|métodos? de pago|formas? de pago)\b/,
      );
      if (Object.keys(patch).length > 0) {
        return { kind: 'set_kiosk_home', patch };
      }
    }
    if (/\b(kiosk|quiosco|pantalla de inicio|inicio del menu público)\b/.test(t)) {
      return { kind: 'read_kiosk' };
    }
  }
  if (
    /\b(notificaciones?|notificación|notificacions?|avisos del navegador|alertas de pedidos|wasender)\b/.test(
      t,
    )
  ) {
    return { kind: 'read_notifications' };
  }
  if (
    /\b(pdf del menu|pdf del menú|exportar menu|exportar menú|descargar menu en pdf|carta en pdf|pdf de la carta|imprimir carta|descargar carta|descargar (el )?pdf( del menu| del menú)?|menu en pdf|menú en pdf)\b/.test(
      t,
    )
  ) {
    return { kind: 'read_menu_pdf' };
  }

  if (
    /\b(enlace|link|qr|codigo qr|código qr|descargar qr|descarga(r)? (el )?qr|qr del menu|qr del menú|compart(ir|e) (mi )?menu|compart(ir|e) (el )?menu|pasame el enlace|imprimir.*(qr|menu))\b/.test(
      t,
    )
  ) {
    return { kind: 'share_menu' };
  }

  // "Ventas sugeridas" (what customers are offered before paying) — fast path; the model also routes here.
  if (
    /\b(ventas?\s+sugerid[ao]s?|venta\s+sugerida|sugerencias?\s+de\s+venta|ventas?\s+adicionales?|upsell(?:ing)?|completa\s+tu\s+pedido)\b/.test(
      t,
    )
  ) {
    return { kind: 'set_upsell', enabled: /\b(desactiva|apaga|quita|deshabilita|pausa|no quiero)\w*\b/.test(t) ? false : true };
  }

  // Payments
  if (
    /\b(metodos?|formas?)\s+de\s+pago\b/.test(t) &&
    /\b(ejemplos?|demo|de prueba|de muestra)\b/.test(t) &&
    // A named method ("un Zelle de prueba") is still a single real method.
    !/\b(zelle|pago\s*movil|efectivo|transferencia|binance|paypal|zinli)\b/.test(t)
  ) {
    return { kind: 'payment_examples' };
  }
  if (
    /\b(metodos? de pago|métodos? de pago|formas? de pago|formas? de cobro)\b/.test(t) &&
    !/\b(agrega|añade|crea|quitar|elimina)\b/.test(t)
  ) {
    return { kind: 'list_payments' };
  }
  if (
    /\b(quita|quitar|elimina|eliminar|borra|borrar)\b/.test(t) &&
    /\b(zelle|pago movil|pago móvil|metodo de pago|método de pago|efectivo)\b/.test(t)
  ) {
    return { kind: 'delete_payment', raw };
  }
  if (
    (/\b(metodo(s)? de pago|métodos? de pago|zelle|pago movil|pago móvil|transferencia)\b/.test(t) &&
      /\b(agrega|añade|crear|crea|configura|pon|nuevo|nueva)\b/.test(t)) ||
    /\bagrega(r|me)?\s+(un\s+)?(zelle|pago movil|pago móvil)\b/.test(t)
  ) {
    return { kind: 'upsert_payment', raw };
  }

  // "entrega todos" = marcar pedidos entregados, NEVER activar delivery (B13).
  if (
    /\b(entrega(r)?|despacha(r)?|marca(r)?)\s+todos\b/.test(t) ||
    (/\btodos\s+(los\s+)?(pedidos|ordenes|órdenes)\b/.test(t) &&
      /\b(entrega|despach|marca)\w*\b/.test(t))
  ) {
    return {
      kind: 'chat',
      reply:
        'No puedo marcar *todos* los pedidos de un golpe aquí. Dime uno (ej. “el de jenni, márcalo entregado”) o ábrelos en el panel de pedidos.',
    };
  }

  // Delivery
  if (
    /\b(delivery|domicilio)\b/.test(t) &&
    /\b(cierra|cerrar|apaga|desactiva|quita|paus)\w*\b/.test(t)
  ) {
    return { kind: 'set_delivery', enabled: false };
  }
  // "zona Norte a 4" / "cambia la zona Cerca a 2.5"
  if (
    /\bzona\s+[a-z0-9áéíóúñü]+/.test(t) &&
    /\b(a|por|=)\s*\$?\s*\d/.test(t) &&
    !/\b(pedido)\b/.test(t)
  ) {
    const price = parsePrice(raw);
    return { kind: 'set_delivery', enabled: true, fixedPrice: price, pricingType: 'zones' };
  }
  if (
    /\b(delivery|domicilio)\b/.test(t) &&
    /\b(zonas?|intervalos?|pol[ií]gonos?|mapa|km|distancia)\b/.test(t) &&
    /\b(agrega|añade|crear|crea|configura|pon|guarda|activa|activar|cambia|cambiar|actualiza)\b/.test(
      t,
    )
  ) {
    const price = parsePrice(raw);
    const pricingType = /\bpol[ií]gonos?|mapa\b/.test(t)
      ? 'area_zones'
      : /\bkm|distancia\b/.test(t)
        ? 'distance'
        : 'zones';
    return { kind: 'set_delivery', enabled: true, fixedPrice: price, pricingType };
  }
  if (
    /\b(delivery|domicilio)\b/.test(t) &&
    (/\b(abre|abrir|activa|activar|enciende|pon|cambia|cambiar|actualiza)\w*\b/.test(t) ||
      (/\b(tarifa|precio)\w*\b/.test(t) &&
        (/\b(cambia|cambiar|pon|poner|activa|activar|fija|fijo)\b/.test(t) ||
          /\b(a|por|=)\s*\$?\s*\d/.test(t))) ||
      /\b(a|por|=)\s*\$?\s*\d/.test(t))
  ) {
    const price = parsePrice(raw);
    return { kind: 'set_delivery', enabled: true, fixedPrice: price, pricingType: 'fixed' };
  }
  if (
    /\b(delivery|domicilio|zonas? de (delivery|envio|envío)|tarifas? de (delivery|envio|envío)|tarifa de (delivery|envio|envío))\b/.test(
      t,
    ) &&
    !/\b(pedido)\b/.test(t)
  ) {
    return { kind: 'read_delivery' };
  }

  // Promos
  if (
    /\b(promocion|promoción|promo|oferta)\b/.test(t) &&
    /\b(elimina|eliminar|borra|borrar|quita|quitar)\b/.test(t)
  ) {
    return { kind: 'delete_promo', raw };
  }
  if (
    /\b(promocion|promoción|promo|oferta)\b/.test(t) &&
    /\b(pausa|pausar|desactiva|desactivar|apaga)\b/.test(t)
  ) {
    return { kind: 'toggle_promo', raw, enabled: false };
  }
  if (
    /\b(promocion|promoción|promo|oferta)\b/.test(t) &&
    (/\b(reactiva|reactivar|reanuda|reanudar|enciende|encender)\b/.test(t) ||
      (/\b(activa|activar)\b/.test(t) &&
        /\b(la|el|esta|esa)\s+(promocion|promoción|promo|oferta)\b/.test(t) &&
        !/\b(nueva|nuevo)\b/.test(t)))
  ) {
    return { kind: 'toggle_promo', raw, enabled: true };
  }
  // Bare topic ("promos", "promociones") → list/clarify, never invent create named "promos".
  if (
    /^(promos?|promociones|promocion|promoción|ofertas?)$/.test(t) ||
    (/^(ver|mostrar|lista(r)?|cuales|cuáles)\s+(las\s+)?(promos?|promociones|ofertas?)$/.test(t) &&
      !/\b(crea|crear|nueva|nuevo|agrega|añade)\b/.test(t))
  ) {
    return { kind: 'list_promos' };
  }
  if (/\b\d+([.,]\d+)?\s*%/.test(t) && /\b(descuento|promo|oferta|rebaja)\b/.test(t)) {
    return { kind: 'create_promo', raw };
  }
  if (
    /\b(promocion|promoción|promo|2x1|dos por uno|descuento|cupon|cupón|oferta)\b/.test(t) &&
    /\b(agrega|añade|crear|crea|activa|activar|nueva|nuevo|pon)\b/.test(t)
  ) {
    return { kind: 'create_promo', raw };
  }

  // Staff — revoke before list so “revoca acceso” no cae en listado
  if (
    /\b(revoca|revocar|quita(r)? acceso|elimina(r)? (al )?empleado|desactiva(r)? (al )?miembro)\b/.test(
      t,
    ) ||
    (/\b(trabajador|empleado|invitaci[oó]n|miembro|acceso)\b/.test(t) &&
      /\b(revoca|quita|eliminar|desactiva)\b/.test(t))
  ) {
    return { kind: 'revoke_staff', raw };
  }
  if (
    /\b(equipo|trabajadores|empleados|miembros|staff)\b/.test(t) &&
    !/\b(invita|agrega|añade|revoca)\b/.test(t) &&
    !/@/.test(t)
  ) {
    return { kind: 'list_staff' };
  }
  if (
    /\b(invita|invitar|agrega(r)? (un )?empleado|agrega(r)? (un )?trabajador|nuevo (cajero|mesero|cocinero))\b/.test(
      t,
    ) ||
    (/\b(trabajador|empleado|cajero|mesero|cocinero)\b/.test(t) &&
      /\b(invita|agrega|añade)\b/.test(t))
  ) {
    return { kind: 'invite_staff', raw };
  }

  // Categories — require the word "categoría" (B20/B21: "elimina bebidas" ≠ borrar categoría).
  if (
    (/\b(categoria|categoría|categorias|categorías)\b/.test(t) &&
      /\b(elimina|eliminar|borra|borrar|quita|quitar)\b/.test(t)) ||
    /\b(elimina|borra)\s+(la\s+)?categor/.test(t)
  ) {
    return { kind: 'delete_category', raw };
  }
  if (
    /\b(elimina|eliminar|borra|borrar)\b/.test(t) &&
    /\b(bebidas?|postres?|pizzas?|entradas?|combos?|hamburguesas?|arepas?)\b/.test(t) &&
    !/\b(categoria|categoría|producto|plato|pedido)\b/.test(t)
  ) {
    return {
      kind: 'chat',
      reply:
        '¿Quieres *agotar/ocultar productos* de esa sección, o *borrar la categoría* entera? Dime p. ej. “agota las bebidas” o “borra la categoría Bebidas” (esto último es irreversible).',
    };
  }
  if (
    /\b(borra|borrar|elimina|eliminar)\b/.test(t) &&
    /\b(pedidos?|ordenes|órdenes)\b/.test(t) &&
    /\b(cancelad\w*|archiv\w*|viejos|antiguos)\b/.test(t)
  ) {
    return {
      kind: 'chat',
      reply:
        'No borro ni cancelo pedidos en lote desde el chat (evita accidentes). En el panel puedes filtrar cancelados. Si quieres cancelar *uno* pendiente, nómbralo (ej. “cancela el de jenni”).',
    };
  }
  if (
    /\b(categoria|categoría|categorias|categorías)\b/.test(t) &&
    /\b(renombra|renombrar|cambia(r)? (el )?nombre|modifica(r)?)\b/.test(t)
  ) {
    const pair = raw.match(
      /\b(?:renombra|cambia(?:r)?(?:\s+el)?\s+nombre(?:\s+de)?|modifica(?:r)?)\s+(?:la\s+)?(?:categor[ií]a\s+)?(.+?)\s+(?:a|por|como)\s+(.+)$/i,
    );
    return {
      kind: 'update_category',
      raw,
      categoryHint: pair?.[1]?.replace(/\b(categor[ií]a)\b/gi, '').trim(),
      newName: pair?.[2]?.trim(),
    };
  }
  if (
    (/\b(categoria|categoría|categorias|categorías)\b/.test(t) &&
      /\b(agrega|añade|crear|crea|nueva|nuevo)\b/.test(t)) ||
    /\b(crea|crear)\s+(una\s+)?categor/.test(t)
  ) {
    return { kind: 'create_category', raw };
  }
  if (
    (/\b(categoria|categoría|categorias|categorías)\b/.test(t) &&
      /\b(ver|mira|muestra|lista|cuales|cuáles|consultar|consulta)\b/.test(t)) ||
    /\b(mis categor|ver categor|lista de categor)\w*/.test(t)
  ) {
    return { kind: 'list_categories' };
  }

  // Order status change (incl. VE: "mándalo a camino", "ponlo en camino", bare "a camino" + action verb)
  if (
    (/\b(pedido|orden)\b/.test(t) &&
      /\b(entregad\w*|en camino|despach\w*|confirm\w*|cancel\w*|anul\w*|marcar como|cambiar (el )?estado|listo|prepar\w*)\b/.test(
        t,
      )) ||
    (/\b(marcalo|mandalo|mándalo|pasalo|ponlo|dejalo)\b/.test(t) &&
      /\b(entregad\w*|confirm\w*|cancel\w*|en camino|a camino|despach\w*|pendiente)\b/.test(t)) ||
    /\b(ponlo|mandalo|mándalo|pasalo)\s+en\s+camino\b/.test(t) ||
    /^a camino$/.test(t)
  ) {
    return { kind: 'set_order_status', raw };
  }

  // Featured / upsell badge
  if (
    /\b(destaca(r|do)?|mas pedido|más pedido|mejor valor|upsell)\b/.test(t) &&
    !/\b(quita|quitar|sacar)\b/.test(t)
  ) {
    return { kind: 'set_featured', raw, clear: false };
  }
  if (/\b(quita|quitar)\b/.test(t) && /\b(destacado|badge)\b/.test(t)) {
    return { kind: 'set_featured', raw, clear: true };
  }

  // Variations / sizes / extras → opciones_menu (Flutter product editor contract)
  if (
    /\b(variacion|variación|tamanos?|tamaños?|extras?|complementos?|opciones del menu|opciones del menú|grupos? de opciones|opciones\s+[a-záéíóúñü]+\s*[:=])\b/.test(
      t,
    ) &&
    (/\b(agrega|añade|crear|crea|edita|configura|pon|en)\b/.test(t) ||
      /\bopciones\s+[a-záéíóúñü]+\s*[:=]/.test(t))
  ) {
    return { kind: 'set_product_options', raw };
  }

  const isShopProfileEdit =
    /\b(del negocio|de mi negocio|del local|de mi local|del comercio|de mi comercio|mi negocio|nuestro negocio)\b/.test(
      t,
    );

  const productRead = parseProductReadIntent(raw, t);
  if (productRead) return productRead;

  // Portada de categoría before product field edits (“cambiar portada de Bebidas”).
  if (wantsCategoryCover(raw)) {
    return { kind: 'change_image', productHint: raw };
  }

  // Ficha del producto (descripción, categoría, precio tachado) — misma edición que el panel.
  const fieldEdit = isShopProfileEdit ? null : parseProductFieldEdit(raw, t);
  if (fieldEdit) return fieldEdit;

  if (
    isShopProfileEdit &&
    /\b(descripcion|descripción|nombre|whatsapp)\b/.test(t) &&
    /\b(cambia(r)?|pon(er)?|actualiza(r)?)\b/.test(t)
  ) {
    const waMatch = raw.match(/\bwhatsapp(?:\s+del\s+negocio)?\s*(?:a|en|:|es)?\s*(\+?\d[\d\s-]{6,18})/i);
    const nameMatch = raw.match(/\bnombre(?:\s+del\s+negocio)?\s+(?:a|por)\s+[“"']?([^”"'\n]{2,80})[”"']?/i);
    const descMatch = raw.match(/\bdescripci[oó]n(?:\s+del\s+negocio)?\s+(?:a|por)\s+[“"']?([^”"'\n]{2,200})[”"']?/i);
    return {
      kind: 'update_profile',
      whatsapp: waMatch?.[1]?.replace(/[\s-]+/g, '').trim(),
      nombre: nameMatch?.[1]?.trim(),
      descripcionVisual: descMatch?.[1]?.trim(),
    };
  }

  // Update / rename product (before delete & add)
  if (
    !isShopProfileEdit &&
    !/\b(categoria|categoría|categorias|categorías)\b/.test(t) &&
    (/\b(renombra|renombrar)\b/.test(t) ||
      (/\b(cambia(r)? (el )?nombre|modifica(r)?)\b/.test(t) &&
        /\b(producto|plato|pizza|hamburguesa|arepa|jugo)\b/.test(t)))
  ) {
    const pair = raw.match(
      /\b(?:renombra|cambia(?:r)?(?:\s+el)?\s+nombre(?:\s+de)?|modifica(?:r)?)\s+(?:el\s+)?(?:producto\s+)?(.+?)\s+(?:a|por|como)\s+(.+)$/i,
    );
    return {
      kind: 'update_product',
      raw,
      productHint: pair?.[1]?.replace(/\b(producto|plato)\b/gi, '').trim(),
      newName: pair?.[2]?.trim(),
    };
  }

  // Hide from menu ("sácala") — not permanent delete.
  if (wantsHideFromMenu(raw)) {
    const hint = cleanEntity(
      raw.replace(/\b(saca(r)?|sacala|sacalo|quit(a|ar)(la|lo)?|del menu|del menú|de la carta)\b/gi, ' '),
    );
    return { kind: 'propose_availability', productHint: hint || raw, available: false };
  }

  // Mass wipe of the catalog — refuse clearly (never Gemini→refuse_sensitive).
  if (wantsMassProductDelete(raw)) {
    return {
      kind: 'chat',
      reply: [
        'No puedo borrar *todos* los productos de un golpe 🛑',
        '',
        'Si quieres quitar *uno*, dime el nombre (ej. “borra la Campesina”) y te pido confirmación.',
        'Para vaciar el menú entero usa el panel con cuidado — aquí no hay borrado masivo.',
      ].join('\n'),
    };
  }

  // Delete product (permanent)
  if (
    wantsPermanentProductDelete(raw) &&
    (/\b(producto|plato|pizza|hamburguesa|arepa|del menu|del menú)\b/.test(t) ||
      productNameWords(raw).length > 0)
  ) {
    return { kind: 'delete_product', productHint: raw };
  }

  if (
    (/\b(agregar|añadir|añade|agrega|incorpora|nuevo producto|producto nuevo|producto llamado)\b/.test(
      t,
    ) ||
      (/\b(crea|crear)\b/.test(t) &&
        /\b(producto|plato|combo|arepa|pizza|hamburguesa|bebida|ensalada|menu infantil|menú infantil)\b/.test(
          t,
        )) ||
      /\bagrega(me)?\s+(una?\s+)?(pizza|hamburguesa|arepa)\b/.test(t)) &&
    !/\b(foto|imagen|tasa|anuncio|promocion|promoción|pago|zelle|delivery|domicilio|categoria|categoría|empleado|trabajador)\b/.test(
      t,
    )
  ) {
    return { kind: 'add_product' };
  }
  // “¿Cuánto sale la Campesina en pesos?” — product price in another currency (read-only).
  if (looksLikeProductPriceInCurrency(raw)) {
    return {
      kind: 'currency',
      productHint: productHintWithoutCurrency(raw),
      ...(detectMentionedCurrencies(raw)[0] ? { convertTo: detectMentionedCurrencies(raw)[0] } : {}),
    };
  }
  // “Cambia la Campesina a 5 dólares” edits a product price; it is not a rate or a conversion.
  if (looksLikeProductPriceEdit(raw)) {
    return { kind: 'propose_price', productHint: raw, newPrice: parsePrice(raw) };
  }
  const mentionsRateWord =
    /\b(tasa|moneda|dolar|dolares|bolivar(?:es)?|bcv|divisa|cambio de moneda|tasa de cambio)\b/.test(t);
  const mentionsPesoOnly =
    /\b(pesos?|cop)\b/.test(t) &&
    /\b(tasa|recib|cobr|cambi|convert|equival|cotiz|vale el|a cuanto|cuanto (esta|vale)|actualiz|pon|deja|establec)/.test(t) &&
    !/\b(precio|producto|plato|combo|pizza|hamburguesa|arepa|bebida|categoria|costo|cuesta|delivery|domicilio|envio|pedido)\b/.test(t);
  // “cambia el precio de la margarita a 10 dólares” is product price, not FX.
  const looksLikeProductPriceEdit =
    /\b(precio|cuesta)\b/.test(t) &&
    /\b(cambia(r)?|actualiza(r)?|pon(er)?|deja(r)?|sube|baja)\b/.test(t) &&
    /\b(de la|del|de el|producto|plato|pizza|hamburguesa|arepa|jugo|bebida|combo)\b/.test(t);
  if (
    !looksLikeProductPriceEdit &&
    (mentionsRateWord || mentionsPesoOnly || looksLikeFxConversion(raw) || parseFxRateScale(raw))
  ) {
    // Conversion questions ("10 dólares en pesos cuánto es") must NEVER become set_tasa.
    if (looksLikeFxConversion(raw)) {
      const convertAmount = extractFxValue(raw) ?? undefined;
      const mentioned = detectMentionedCurrencies(raw);
      const convertFrom = mentioned[0];
      const convertTo = mentioned.find((c) => c !== convertFrom);
      return {
        kind: 'currency',
        ...(convertAmount != null ? { convertAmount } : {}),
        ...(convertFrom ? { convertFrom } : {}),
        ...(convertTo ? { convertTo } : {}),
      };
    }
    // "multiplica la tasa por 2" → currency without setValue; route scales current rate.
    if (parseFxRateScale(raw)) {
      return { kind: 'currency' };
    }
    // “qué tasa aplica… / solo consultar” → read-only (no setValue, even if a stray digit appears).
    if (looksLikeFxRateConsult(raw) && !looksLikeFxRateWrite(raw)) {
      return { kind: 'currency' };
    }
    const setValue = looksLikeFxRateWrite(raw) ? extractFxValue(raw) ?? undefined : undefined;
    // Bare “tasa de cambio” / no number → consult; write phrases without number still currency (ask value).
    if (setValue == null && !looksLikeFxRateWrite(raw)) {
      return { kind: 'currency' };
    }
    return { kind: 'currency', setValue };
  }
  if (
    /\b(descripcion del negocio|descripción del negocio|cambia(r)? (el )?nombre( del negocio)?|actualiza(r)? (el )?nombre( del negocio)?|(?:cambia|cambiar|actualiza|actualizar|pon|poner)\s+(?:el\s+|mi\s+)?whatsapp(?:\s+del\s+negocio)?|mi whatsapp|logo del negocio)\b/.test(
      t,
    )
  ) {
    const waMatch = raw.match(/\bwhatsapp(?:\s+del\s+negocio)?\s*(?:a|en|:|es)?\s*(\+?\d[\d\s-]{6,18})/i);
    const nameMatch = raw.match(/\bnombre(?:\s+del\s+negocio)?\s+(?:a|por)\s+[“"']?([^”"'\n]{2,80})[”"']?/i);
    const descMatch = raw.match(/\bdescripci[oó]n(?:\s+del\s+negocio)?\s+(?:a|por)\s+[“"']?([^”"'\n]{2,200})[”"']?/i);
    return {
      kind: 'update_profile',
      whatsapp: waMatch?.[1]?.replace(/[\s-]+/g, '').trim(),
      nombre: nameMatch?.[1]?.trim(),
      descripcionVisual: descMatch?.[1]?.trim(),
    };
  }
  if (
    /\b(membres[ií]a|membresia|suscripci[oó]n|subscription|mi plan|el plan|que plan|qué plan|facturaci[oó]n|billing|renovar|cu[aá]nto (tiempo|falta).*(pagar|membres|plan)|cu[aá]nto (me )?(toca|debo|tengo que) pagar|cuando (pago|vence)|fecha de corte|pr[oó]ximo pago|plan (anual|actual|contratado)|pagar (mi |el |la )?(plan|membres[ií]a|mensualidad)|activar (mi |el |la )?(plan|membres[ií]a|mensualidad)|(enviar|subir|mandar) (mi )?(pago|comprobante de (mi )?(plan|membres[ií]a)))\b/.test(
      t,
    )
  ) {
    return { kind: 'membership', mode: membershipModeFromText(t) };
  }
  if (
    /\b(cambiar contrase[nñ]a|nueva contrase[nñ]a|olvide mi contrase|olvidé mi contrase|recuperar (el )?acceso|reset(ear)? (la )?pass|cambiar (el )?email|cambiar (el )?correo|mi cuenta|actualizar (email|correo|contrase)|cambiar la clave)\b/.test(
      t,
    )
  ) {
    if (/\b(email|correo)\b/.test(t)) return { kind: 'account', mode: 'email' };
    if (/\b(contrase[nñ]a|password|pass|clave|acceso)\b/.test(t)) return { kind: 'account', mode: 'password' };
    return { kind: 'account', mode: 'menu' };
  }
  if (
    /\b(detalle (del |de |del)?pedido|ver pedido|pedido (numero|número|#)?\s*\d+|pedido [a-f0-9]{6,}|ref(erencia)? [a-f0-9]{6,})\b/.test(
      t,
    ) &&
    !/\b(entregad\w*|despach\w*|confirm\w*|cancel\w*|anul\w*|marcar como|en camino|cambiar (el )?estado)\b/.test(
      t,
    )
  ) {
    return { kind: 'order_detail', hint: raw.trim().slice(0, 120) };
  }
  // "el de jenni" / "pedido de maría" → pedido por apodo del cliente (no ficha de producto).
  // Price questions ("la de maíz, ¿en cuánto sale?") stay on the catalog, never orders.
  {
    const byCustomer = t.match(
      /\b(?:el|la|pedido|orden)\s+de\s+([a-z0-9áéíóúüñ]{2,40})\b/,
    );
    const nick = byCustomer?.[1];
    const nickStop =
      /^(queso|maiz|maíz|pizza|hamburguesa|arepa|bebida|menu|menú|hoy|ayer|semana|mes|local|negocio|linea|línea)$/;
    if (
      nick &&
      !nickStop.test(nick) &&
      !/\b(producto|plato|precio|categoria|categoría|foto|imagen|cuesta|vale|cuanto|sale)\b/.test(t)
    ) {
      return { kind: 'order_detail', hint: raw.trim().slice(0, 120) };
    }
  }

  // Names before "clientes" count / metrics.
  if (
    /^(?:ver\s+|mis\s+)?clientes$/.test(t) ||
    /\b(nombres? de (los )?clientes|lista de clientes|quienes (son|pidieron|compraron)|quiénes (son|pidieron|compraron)|clientes (recientes|que pidieron|que mas compran|que más compran)|dame (los )?(nombres? de )?(los )?clientes|dale (el |los )?nombres? de (los )?clientes|ultimo cliente|último cliente|quien fue el ultimo)\b/.test(
      t,
    )
  ) {
    return { kind: 'customers' };
  }

  if (looksLikeFinancialAnalytics(raw)) {
    const periodDays = parseAnalyticsPeriodDays(raw);
    const tf = foldText(raw);
    const wantsPeak = /\b(horas?\s+pico|hora\s+pico)\b/.test(tf);
    const wantsTop = /\b(que se vendio|qué se vendió|mas vendido|más vendido|mejores productos)\b/.test(
      tf,
    );
    const wantsCompare = /\b(compar|vs|versus|semana anterior|periodo anterior|anteriores)\b/.test(tf);
    const wantsBroad =
      /\b(ingresos|ticket|analisis|análisis|finanzas|panorama|resumen)\b/.test(tf) ||
      [wantsPeak, wantsTop, wantsCompare].filter(Boolean).length >= 2;
    // Multi-metric asks ("7d vs 7d + ticket + top + horas pico") → full analytics, never a single slice.
    let focus: 'analytics' | 'peak_hours' | 'period_compare' | 'top_sellers' = 'analytics';
    if (wantsBroad) focus = 'analytics';
    else if (wantsCompare) focus = 'period_compare';
    else if (wantsTop) focus = 'top_sellers';
    else if (wantsPeak) focus = 'peak_hours';
    return {
      kind: 'home_metrics',
      focus,
      periodDays,
      ...(wantsFinancePdf(raw) ? { wantPdf: true } : {}),
    };
  }

  if (/\b(horas?\s+pico|hora\s+pico)\b/.test(t) && /\b(ventas?|pedidos?|analisis|análisis)\b/.test(t)) {
    return { kind: 'home_metrics', focus: 'peak_hours', periodDays: parseAnalyticsPeriodDays(raw) };
  }

  // Pending / today order lists before generic "cuántos pedidos" metrics.
  if (/\b(pedidos|ordenes|órdenes|ultimos pedidos|últimos pedidos)\b/.test(t)) {
    if (/\b(pendiente|pendientes)\b/.test(t)) {
      return { kind: 'recent_orders', filter: 'pending' };
    }
    if (/\bhoy\b/.test(t) && !/\bcuant[oa]s?\b/.test(t)) {
      return { kind: 'recent_orders', filter: 'today' };
    }
    if (!/\bcuant[oa]s?\b/.test(t)) {
      return { kind: 'recent_orders', filter: 'all' };
    }
  }

  if (
    /\b(que se vendio mas|qué se vendió más|mas vendido|más vendido|mas vendidos|más vendidos|top ventas|mejores productos)\b/.test(
      t,
    )
  ) {
    return { kind: 'home_metrics', focus: 'top_sellers' };
  }
  // Calendar date ("3 de diciembre de 2026") — don't lie with "hoy"/semana.
  if (
    /\b\d{1,2}\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/.test(
      t,
    ) &&
    /\b(venta|ventas|pedido|pedidos|resumen|cuanto|cuánto|vend|analiza|analiz|fecha)\b/.test(t)
  ) {
    return {
      kind: 'chat',
      reply:
        'Todavía no puedo filtrar ventas por una *fecha de calendario* concreta aquí. Puedo darte *hoy*, *ayer* o *últimos N días* (ej. “ventas de ayer” / “últimos 7 días”). ¿Cuál prefieres?',
    };
  }
  if (
    /\b(que fecha|qué fecha|que periodo|qué periodo|que dia|qué día|a que fecha|a qué fecha|de que dia|de qué día)\b/.test(
      t,
    )
  ) {
    return {
      kind: 'chat',
      reply:
        'Puedo resumir *hoy*, *ayer* (~últimas 24 h) o *últimos N días*. No filtro aún por un día de calendario (ej. 3 de diciembre). Dime cuál de esas opciones quieres.',
    };
  }
  if (
    /\bayer\b/.test(t) &&
    /\b(venta|ventas|pedido|pedidos|resumen|cuanto|cuánto|vend|numeros|números|analiza|analiz)\b/.test(t) &&
    !/\b(compara|comparar)\b/.test(t)
  ) {
    return { kind: 'home_metrics', focus: 'analytics', periodDays: 1 };
  }
  if (/\b(compara|comparar)\b/.test(t) && /\b(ayer|con ayer)\b/.test(t)) {
    return { kind: 'home_metrics', focus: 'compare' };
  }
  if (wantsFinancePdf(raw)) {
    return {
      kind: 'home_metrics',
      focus: 'analytics',
      periodDays: parseAnalyticsPeriodDays(raw),
      wantPdf: true,
    };
  }
  if (
    /\b(finanzas|mis numeros|mis números|panorama|estado del negocio|como van las ventas|cómo van las ventas)\b/.test(
      t,
    )
  ) {
    const periodDays = parseAnalyticsPeriodDays(raw);
    // Explicit period on “finanzas” → analytics card (filterable); bare “finanzas” stays panorama.
    if (
      /\b(ultimos|últimos|\d+\s+d[ií]as|esta\s+semana|este\s+mes|el\s+mes|ayer|hoy)\b/.test(t)
    ) {
      return { kind: 'home_metrics', focus: 'analytics', periodDays, wantPdf: false };
    }
    return { kind: 'home_metrics', focus: 'panorama', periodDays };
  }
  if (
    /^(esta semana|semana actual|lo de la semana)[?.!]*$/.test(t) ||
    (/\b(esta semana|semana actual|lo de la semana)\b/.test(t) &&
      /\b(ventas|vend|resumen|numeros|números|finanzas|panorama)\b/.test(t))
  ) {
    return { kind: 'home_metrics', focus: 'week' };
  }
  if (
    /^(este mes|el mes|lo del mes)[?.!]*$/.test(t) ||
    (/\b(este mes|el mes|lo del mes)\b/.test(t) &&
      /\b(ventas|vend|resumen|numeros|números|finanzas|panorama)\b/.test(t))
  ) {
    return { kind: 'home_metrics', focus: 'month' };
  }
  if (
    /\b(resumen( de)? hoy|como va( el)? (dia|día|negocio)|cómo va( el)? (dia|día|negocio)|como vamos|cómo vamos|ventas( de)? hoy|cuanto(s)? (he )?vendido|cuánto(s)? (he )?vendido|cuanto vendimos|cuánto vendimos|ticket prom|promedio que gasta)\b/.test(
      t,
    ) ||
    (/\bcuant[oa]s?\b/.test(t) &&
      /\b(clientes|pedidos|ventas)\b/.test(t) &&
      !/\b(pendiente|pendientes)\b/.test(t)) ||
    (/\bhoy\b/.test(t) && /\b(ventas|resumen|vendi|vendí|vendimos|vamos)\b/.test(t))
  ) {
    let focus:
      | 'all'
      | 'sales'
      | 'customers'
      | 'orders'
      | 'panorama'
      | 'week'
      | 'month'
      | 'compare'
      | 'top_sellers' = 'all';
    if (/\bclientes?\b/.test(t)) focus = 'customers';
    else if (/\bventas?\b|\bvendido\b|\bvendimos\b|\bvendi\b|\bvendí\b/.test(t)) focus = 'sales';
    else if (/\bpedidos?\b/.test(t)) focus = 'orders';
    else if (/\b(semana)\b/.test(t)) focus = 'week';
    else if (/\b(mes)\b/.test(t)) focus = 'month';
    return { kind: 'home_metrics', focus };
  }

  if (/\b(pedidos|ordenes|órdenes|ultimos pedidos|últimos pedidos)\b/.test(t)) {
    return { kind: 'recent_orders', filter: 'all' };
  }

  const menuFilter = parseListMenuFilterIntent(raw, t);
  if (menuFilter) return menuFilter;

  if (wantsBusinessLogo(raw)) {
    return { kind: 'update_profile' };
  }
  if (wantsCategoryCover(raw)) {
    return { kind: 'change_image', productHint: raw };
  }
  if (/\b(foto|imagen|picture)\b/.test(t) && !/\b(enlace|link|qr)\b/.test(t)) {
    return { kind: 'change_image', productHint: raw };
  }

  if (
    /\b(horario|horarios)\b/.test(t) ||
    /\b(a que hora|a qué hora|cuando abrimos|cuándo abrimos|hora de apertura)\b/.test(t)
  ) {
    if (
      /\b(cambiar|cambia|cambio|actualizar|actualiza|modificar|modifica|poner|pon|ponlo|dejar|deja|atender|correge|corrige|ajustar|ajusta|configurar|configura)\b/.test(
        t,
      ) ||
      /:\s*\d/.test(raw) ||
      /\b\d{1,2}:\d{2}\b/.test(t) ||
      /\b\d{1,2}\s*(?:am|pm|a\.?m\.?|p\.?m\.?)\b/i.test(t)
    ) {
      return { kind: 'propose_hours', hoursText: raw.trim() };
    }
    return { kind: 'read_hours' };
  }

  // Product availability BEFORE open/close — "activa Campesina" ≠ abrir el local.
  const availOff =
    /\b(agotad[oa]|agotar|agota|agoto|se agoto|se agotó|no disponible|desactivar|desactiva|ocultar|oculta|ocultalo|inhabilitar|inhabilita|deshabilitar|deshabilita)\b/.test(
      t,
    );
  const availOn =
    /\b(activar|activa|activo|habilitar|habilita|habilito|reactiva|reactivar|disponibilizar|desagotar|marcar como disponible|pon(?:er)? disponible|deja(?:r)? disponible)\b/.test(
      t,
    ) || /\bdisponible\b/.test(t);
  const availLocal =
    /\b(local|negocio|comercio|tienda|menu|menú|caja|en linea|en línea)\b/.test(t);
  if (
    pendingOp === 'edit_availability' ||
    ((availOn || availOff) && !availLocal) ||
    (/\b(agotado|agotar|agotada|ocultar producto)\b/.test(t) && availLocal === false)
  ) {
    return {
      kind: 'propose_availability',
      productHint: raw,
      available: !availOff,
    };
  }

  if (
    /\b(abrir|abre|encender|poner online|en linea|en línea|activar el local|activar el negocio|aparece abierto|esta abierto|está abierto)\b/.test(
      t,
    )
  ) {
    return { kind: 'propose_en_linea', enLinea: true };
  }
  if (
    (/\b(cerrar|cierra|apagar|poner offline|fuera de linea|fuera de línea|cerrar caja|cerrar por hoy)\b/.test(
      t,
    ) ||
      /\bcierra\s*el\s*local\b/.test(t) ||
      /^cierraelocal[!?.]*$/.test(t)) &&
    !/\b(producto|plato|item)\b/.test(t)
  ) {
    return { kind: 'propose_en_linea', enLinea: false };
  }
  if (/\b(estado|estoy abierto|estas abierto|estás abierto)\b/.test(t)) {
    return { kind: 'propose_en_linea' };
  }

  // Price: explicit price language OR "cuánto cuesta X".
  if (pendingOp === 'set_fx' && /\d/.test(t)) {
    return { kind: 'currency', setValue: extractFxValue(raw) ?? undefined };
  }
  if (
    (pendingOp === 'edit_price' && /\d/.test(t)) ||
    /\bprecio\b/.test(t) ||
    /\b(cuanto cuesta|cuánto cuesta|cuanto vale|cuánto vale|cuanto sale|cuánto sale|en cuanto)\b/.test(
      t,
    ) ||
    (/\b(cambiar|actualizar|modificar|subir|bajar|dejar|pon|coloca|aumenta|baja)\b/.test(t) &&
      /\b(precio|precios|cuesta|costo|vale|\$|usd|bs|\d)\b/.test(t))
  ) {
    return {
      kind: 'propose_price',
      productHint: raw,
      newPrice: parsePrice(raw),
    };
  }

  // Browse menu / products / category lists.
  if (
    /^(ver menu|ver menú|mostrar menu|mostrar menú|productos|carta|precios)$/.test(t) ||
    /\b(ver (el )?menu|ver (el )?menú|mostrar (el )?menu|mostrar (el )?menú|lista de productos|ver productos|ver carta|ver precios|muestrame (el )?menu|muestrame (todos )?los productos|productos (que )?tengo|listar|bebidas|desayunos|postres)\b/.test(
      t,
    )
  ) {
    return { kind: 'list_menu' };
  }

  if (
    (/\b(usar|seleccionar|elegir|cambiar (a|al)|seguir con)\b/.test(t) &&
      /\b(negocio|local|comercio|tienda)\b/.test(t)) ||
    (/^(usar|seleccionar|elegir)\b/.test(t) && t.length < 120)
  ) {
    return { kind: 'select_comercio', nameHint: raw };
  }

  // Product nicknames ("esa del queso", "el ahumado ese", "la de maíz") — not order_detail.
  // Exclude time phrases ("esta semana", "este mes") that share "esta/este".
  if (
    !/\b(pedido|orden|cliente|semana|mes|hoy|ayer|finanzas|panorama|numeros|números)\b/.test(t) &&
    (/\b(esa|ese)\b/.test(t) ||
      /\b(ahumad\w*|del queso|de queso|de maiz|de maíz)\b/.test(t) ||
      /\b(?:el|la)\s+de\s+[a-z0-9áéíóúüñ]{3,40}\b/.test(t) ||
      (/\b(esta|este)\b/.test(t) && /\b(del|de la|de el)\b/.test(t))) &&
    (productNameWords(raw).length > 0 || /\b(?:el|la)\s+de\s+[a-z0-9áéíóúüñ]{3,}/.test(t)) &&
    t.split(/\s+/).filter(Boolean).length <= 12
  ) {
    // Price consult with nickname → propose_price (consult-only path in tools).
    if (looksLikePriceConsult(raw)) {
      return { kind: 'propose_price', productHint: raw.trim().slice(0, 120) };
    }
    return { kind: 'read_product', productHint: raw.trim().slice(0, 120) };
  }

  return { kind: 'help' };
}

/**
 * Up to 2 concrete intents for simple multi utterances.
 * Prefer executing reads + at most one write (caller enforces).
 */
export function parseBusinessIntents(
  raw: string,
  opts?: { pendingOp?: string | null },
): BusinessIntent[] {
  const chunks = splitMultiUtterance(raw);
  if (chunks.length < 2) return [parseBusinessIntent(raw, opts)];

  const intents = chunks
    .map((c) => parseBusinessIntent(c, opts))
    .filter((i) => i.kind !== 'help' && i.kind !== 'chat');

  if (intents.length >= 2) return intents.slice(0, 2);
  return [parseBusinessIntent(raw, opts)];
}


/**
 * Short answers to a question the assistant just asked ("5000", "en pesos", "sí en COP")
 * must continue the previous task instead of falling to a generic help.
 */
export function inferFollowUpIntent(
  raw: string,
  lastAssistantText: string | null | undefined,
  priorUserTexts: string[] = [],
): BusinessIntent | null {
  const prev = foldText(lastAssistantText || '');
  if (!prev) return null;
  const t = foldText(raw);
  const bareNumber = /^\$?\s*\d[\d.,]*\s*(pesos?|cop|bs|bolivares|ves|usd|dolares?|euros?)?\s*[.!]*$/.test(t);
  const askedFx = /nuevo valor|tasa|de cual moneda|cambiamos la tasa/.test(prev);
  if (askedFx && (bareNumber || /^(en |a )?(pesos?|cop|bolivares|bs|ves|dolares?|usd)\b/.test(t))) {
    let value = extractFxValue(raw);
    if (value == null) {
      for (const prevUser of [...priorUserTexts].reverse()) {
        if (/(tasa|peso|dolar|bolivar|cambio|recib|cobr)/.test(foldText(prevUser))) {
          value = extractFxValue(prevUser);
          if (value != null) break;
        }
      }
    }
    return { kind: 'currency', setValue: value ?? undefined };
  }

  // "¿A cuánto lo dejamos?" → bare number applies to the product the assistant just named.
  const askedPrice = /a cuanto lo dejamos/.test(prev);
  if (askedPrice && bareNumber) {
    const name = /\*([^*]{2,80})\*/.exec(lastAssistantText || '')?.[1]?.trim();
    const price = parsePrice(raw);
    if (name && price != null) return { kind: 'propose_price', productHint: name, newPrice: price };
  }

  // Bare "bájale" / "súbele" after a price thread — keep propose_price on the same product.
  if (/^(bajale|subele|bajala|subela|bajalo|subelo)[!.?]*$/.test(t)) {
    const priceThread =
      askedPrice ||
      /precio|a cuanto lo dejamos|nuevo precio|esta en|está en/.test(prev) ||
      priorUserTexts.some((p) => {
        const k = parseBusinessIntent(p).kind;
        return k === 'propose_price' || k === 'read_product';
      });
    if (priceThread) {
      for (const prior of [...priorUserTexts].reverse()) {
        const pi = parseBusinessIntent(prior);
        if (pi.kind === 'propose_price' && pi.productHint) {
          return { kind: 'propose_price', productHint: pi.productHint, newPrice: pi.newPrice };
        }
        if (pi.kind === 'read_product' && pi.productHint) {
          return { kind: 'propose_price', productHint: pi.productHint };
        }
        // Bare product name from prior turn ("campesina").
        if (pi.kind === 'help' || pi.kind === 'chat') continue;
        const words = productNameWords(prior);
        if (words.length >= 1 && prior.trim().split(/\s+/).length <= 4) {
          return { kind: 'propose_price', productHint: prior.trim() };
        }
      }
      const starred = /\*([^*]{2,80})\*/.exec(lastAssistantText || '')?.[1]?.trim();
      if (starred) return { kind: 'propose_price', productHint: starred };
      const named = /(?:^|\n)\*?([A-Za-zÁÉÍÓÚáéíóúÑñ][A-Za-zÁÉÍÓÚáéíóúÑñ0-9 ]{1,40}?)\*?\s+est[aá]\s+en\b/i.exec(
        lastAssistantText || '',
      )?.[1]?.trim();
      if (named) return { kind: 'propose_price', productHint: named };
    }
  }

  // The assistant asked "which product?" → the answer is the product; replay the earlier request.
  const askedWhich =
    /de cual producto|encontre varios parecidos|no encontre ese producto|para que producto|para cual es|cual de esos es/.test(
      prev,
    );
  if (askedWhich && t.length >= 2 && t.length <= 80 && !/^(no|cancel|ver menu|menu|ayuda)\b/.test(t)) {
    // "Agua 1 Lt. a 2" → product + new price; the "1" inside the name is not a price.
    const trailing = /(?:^|\s)(?:a|en|por)\s*\$?\s*(\d[\d.,]*)\s*(?:\$|usd|dolares?|bs)?\s*[.!]*$/i.exec(raw);
    const priceInAnswer = trailing?.[1] ? parseLocaleNumber(trailing[1]) ?? undefined : undefined;
    for (const prior of [...priorUserTexts].reverse()) {
      const pi = parseBusinessIntent(prior);
      if (pi.kind === 'propose_price' || pi.kind === 'read_product') {
        return { kind: 'propose_price', productHint: raw, newPrice: pi.kind === 'propose_price' ? pi.newPrice ?? priceInAnswer : priceInAnswer };
      }
      if (pi.kind === 'propose_availability') return { ...pi, productHint: raw };
      if (pi.kind === 'change_image') return { kind: 'change_image', productHint: raw };
      if (pi.kind === 'delete_product') return { kind: 'delete_product', productHint: raw };
      if (pi.kind === 'update_product') return { ...pi, productHint: raw };
    }
    if (/quieres editar/.test(prev)) return { kind: 'update_product', productHint: raw, raw };
  }

  // After "voy a revisar precios" / price context: bare product name → read price (no write).
  const askedPricePicker =
    /a cuanto lo dejamos|revisar precio|voy a revisar precio|cual es el precio/.test(prev);
  const priorPriceCtx = [...priorUserTexts]
    .reverse()
    .some((p) => /\b(revisar precios?|voy a revisar precios?|ver precio)\b/.test(foldText(p)));
  const hasTrailingPrice = /(?:^|\s)(?:a|en|por)\s*\$?\s*\d[\d.,]*/.test(raw);
  const askedPriceAfterReview =
    /de cual producto quieres cambiar el precio/.test(prev) && priorPriceCtx;
  if (
    (askedPricePicker || priorPriceCtx || askedPriceAfterReview) &&
    t.length >= 2 &&
    t.length <= 80 &&
    !hasTrailingPrice &&
    !/^\d+$/.test(t) &&
    !/^(no|cancel|ver menu|menu|ayuda|pedidos)\b/.test(t) &&
    !/\b(pedido|orden|cliente)\b/.test(t)
  ) {
    return { kind: 'propose_price', productHint: raw.trim() };
  }
  return null;
}