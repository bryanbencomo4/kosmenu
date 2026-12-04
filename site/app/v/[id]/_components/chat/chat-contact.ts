import {
  businessBenefitsHref,
  chatWhatsappHref,
} from '../../../../_lib/public-site-config';

/**
 * Restaurant customer-care intents (NOT platform / Kit Menú support).
 * Includes claims, complaints, human handoff, and published local WhatsApp.
 */
export const CONTACT_INTENT_RE =
  /\b(whats?app|wa\.?me|hablar con (un |una )?(humano|persona|alguien|asesor|mesero|cajero|el local|el restaurante|ustedes)|atencion (humana|personal|al cliente)|pasar(me)? (con |a )?(un )?humano|(pasa(me)?|dame|quiero|necesito|envia(me)?|manda(me)?) (el |tu |su )?contacto|numero (de )?(whats?app|telefono|contacto)|telefono (del |de la |de el |de )?(negocio|local|restaurante|pizzeria|tienda|comercio)|contacto (del |de la |de el |de )?(negocio|local|restaurante|pizzeria|tienda|comercio)|el contacto( (del |de la |de el |de )?\w+)?|escribir(le)? (al|a) (local|restaurante|pizzeria)|reclam(ar|o|acion|ación)|queja|quejar(me)?|devoluci[oó]n|pedido (incompleto|equivocado|malo|errado|danado|dañado)|me (falt[oó]|lleg[oó] mal|cobraron)|problema con (el |mi )?pedido|soporte (del |de (mi )?pedido)|atenci[oó]n (del |de (mi )?pedido))\b/i;

/** "elmenuxfa", "cómo creo un menú", "este chat para mi negocio"… */
export const PLATFORM_INTENT_RE =
  /\b(el ?menu ?xfa|elmenuxfa|como (creo|hago|armo|publico) (un |mi )?menu|quiero (un |mi )?menu (asi|como este|igual|digital)|kit menu|para mi (restaurante|negocio|local)|montar (un )?menu|menu inteligente)\b/i;

/** "tienen delivery", "recoger", "para llevar", "domicilio"… */
export const FULFILLMENT_INTENT_RE =
  /\b(tienen (delivery|domicilio|envio)|hacen (delivery|domicilio|envio)|delivery|domicilio|envio a domicilio|para llevar|recoger|pickup|pasar(lo)? a buscar|comer (aqui|alla)|retiro (en|del) local)\b/i;

/** "¿cuánto tarda el delivery?", "¿llegan en 20 minutos?" — never affirm customer minutes. */
export const DELIVERY_ETA_INTENT_RE =
  /\b(cuanto (tarda|tardaria|demora)|tarda(ria)? (el |la )?(delivery|domicilio|envio|pedido)|demora (del|de el|el|de la) (delivery|domicilio|envio|pedido)|llegan?\s+en\s+\d+\s*minutos?|en\s+\d+\s*minutos?\s+(llega|llegan|el delivery|el pedido)|tiempo (de|del) (delivery|envio|domicilio))\b/i;

/** "¿hacen delivery a San Cristóbal / Palmira / mi zona?" — coverage by place name. */
export const DELIVERY_COVERAGE_INTENT_RE =
  /\b((hacen|tienen|llega|llegan|cubre|cobijan|envian|mandan)\s+(delivery|domicilio|envio)\s+(a|hasta|en|para)\s+(?!\d+\b)(?!las\b)(?!la\b)(?!el\b)(?!hoy\b)\w+|(delivery|domicilio|envio)\s+(a|hasta|en|para)\s+(?!\d+\b)(?!las\b)(?!llevar\b)(?!comer\b)\w+|fuera\s+de\s+(zona|radio)|dentro\s+del\s+radio|cobertura)\b/i;

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[¿?¡!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shortEnough(norm: string, maxWords: number): boolean {
  return Boolean(norm) && norm.split(' ').length <= maxWords;
}

export function matchContactIntent(text: string | null | undefined): boolean {
  const norm = fold((text ?? '').trim());
  if (!shortEnough(norm, 16)) return false;
  return CONTACT_INTENT_RE.test(norm);
}

export function matchPlatformIntent(text: string | null | undefined): boolean {
  const norm = fold((text ?? '').trim());
  if (!shortEnough(norm, 18)) return false;
  return PLATFORM_INTENT_RE.test(norm);
}

export function matchFulfillmentIntent(text: string | null | undefined): boolean {
  const norm = fold((text ?? '').trim());
  if (!shortEnough(norm, 14)) return false;
  // Coverage-by-city questions need the richer delivery reply, not the generic one.
  if (DELIVERY_COVERAGE_INTENT_RE.test(norm)) return false;
  // ETA questions need the time reply, not the generic “tenemos delivery”.
  if (DELIVERY_ETA_INTENT_RE.test(norm)) return false;
  // Hours+pickup/delivery (“¿a qué hora abren para recoger?”, “abiertos y hacen delivery”)
  // belongs to the hours card (which can append a fulfillment line).
  if (
    /\b(horario|abren|cierran|abiertos?|cerrados?|atienden?|a que hora)\b/i.test(
      norm,
    )
  ) {
    return false;
  }
  return FULFILLMENT_INTENT_RE.test(norm);
}

export function matchDeliveryEtaIntent(text: string | null | undefined): boolean {
  const norm = fold((text ?? '').trim());
  if (!shortEnough(norm, 18)) return false;
  return DELIVERY_ETA_INTENT_RE.test(norm);
}

/** True when the text also asks about delivery/pickup (for hours+fulfillment combo). */
export function textAsksFulfillmentNouns(text: string | null | undefined): boolean {
  const norm = fold((text ?? '').trim());
  return /\b(delivery|domicilio|envio|para llevar|recoger|pickup|comer (aqui|alla))\b/i.test(
    norm,
  );
}

export function buildDeliveryEtaReplyText(input: {
  deliveryEnabled: boolean;
  estimatedDeliveryMinutes?: number | null;
  estimatedPreparationMinutes?: number | null;
  /** Customer named a place — refuse city confirmation. */
  mentionsPlace?: boolean;
}): string {
  if (!input.deliveryEnabled) {
    return 'Por ahora no tengo delivery activo, así que no cotizo tiempo de envío. Si pides para llevar, el local confirma el tiempo de preparación.';
  }
  const mins =
    typeof input.estimatedDeliveryMinutes === 'number' &&
    input.estimatedDeliveryMinutes > 0
      ? Math.round(input.estimatedDeliveryMinutes)
      : null;
  const prep =
    typeof input.estimatedPreparationMinutes === 'number' &&
    input.estimatedPreparationMinutes > 0
      ? Math.round(input.estimatedPreparationMinutes)
      : null;
  const timeLine = mins
    ? `La referencia configurada es *~${mins} min* de delivery${
        prep ? ` (preparación ~${prep} min)` : ''
      }; puede variar con la zona y la demanda — el local confirma al recibir el pedido.`
    : 'El tiempo exacto de delivery lo confirma el local al armar el pedido; no puedo garantizar un número de minutos.';
  const placeLine = input.mentionsPlace
    ? ' No confirmo ciudades por nombre sin tu dirección o pin.'
    : '';
  return `${timeLine}${placeLine}`.trim();
}

export function matchDeliveryCoverageIntent(
  text: string | null | undefined,
): boolean {
  const norm = fold((text ?? '').trim());
  if (!shortEnough(norm, 22)) return false;
  return DELIVERY_COVERAGE_INTENT_RE.test(norm);
}

export function buildDeliveryCoverageReplyText(input: {
  deliveryEnabled: boolean;
  pickupAvailable?: boolean;
  feeOverview?: string[];
  coverageMaxKm?: number | null;
  tariffCurrency?: string | null;
  /** Flat fallback (costo_envio) when the tariff engine is off. */
  flatFeeLabel?: string | null;
  tariffEngineEnabled?: boolean;
}): string {
  const pickup = input.pickupAvailable !== false;
  const pickupHint = pickup
    ? ' También puedes pedir para llevar y pasar a recoger.'
    : '';
  if (!input.deliveryEnabled) {
    return `Por ahora no tengo delivery activo.${pickup ? ' Puedes armar el pedido y pasarlo a recoger.' : ''}`;
  }
  const engineOn = input.tariffEngineEnabled !== false;
  if (!engineOn) {
    const flat = (input.flatFeeLabel || '').trim();
    return flat
      ? `Sí hay delivery. Referencia de envío: *${flat}* (la confirma el checkout con tu dirección).${pickupHint}`
      : `Sí hay delivery; el cargo de envío se confirma en el checkout con tu dirección.${pickupHint}`;
  }
  const range =
    input.feeOverview && input.feeOverview.length
      ? ` Zonas/tarifas: ${input.feeOverview.slice(0, 4).join('; ')}.`
      : input.coverageMaxKm != null
        ? ` La cobertura configurada llega hasta ~${input.coverageMaxKm} km (referencial).`
        : '';
  const currency = input.tariffCurrency
    ? ` Tarifas en ${input.tariffCurrency}.`
    : '';
  return `Puedo cotizar delivery, pero *no confirmo ciudades por nombre* sin tu dirección o ubicación.${range}${currency} Compárteme el pin o la dirección y el checkout valida si está dentro de la zona.${pickupHint}`;
}

export type ChatContactCardData = {
  whatsappUrl: string;
  /** Digits or pretty label for display. */
  label: string;
  /** Business display name (WhatsApp contact header). */
  businessName: string;
  /** Optional circular avatar (logo). */
  avatarUrl?: string | null;
  phoneDisplay: string | null;
};

export function buildRestaurantContactCard(input: {
  whatsappUrl: string | null | undefined;
  phoneDisplay?: string | null;
  businessName?: string | null;
  avatarUrl?: string | null;
}): ChatContactCardData | null {
  const url = (input.whatsappUrl || '').trim();
  if (!url) return null;
  const name = (input.businessName || '').trim() || 'el restaurante';
  return {
    whatsappUrl: url,
    label: name,
    businessName: name,
    avatarUrl: (input.avatarUrl || '').trim() || null,
    phoneDisplay: (input.phoneDisplay || '').trim() || null,
  };
}

/** True when a model reply dumps a raw WhatsApp deep link (prefer contact card UI). */
export function replyContainsWhatsAppLink(text: string | null | undefined): boolean {
  return /(?:api\.)?whatsapp\.com\/send|wa\.me\//i.test(text ?? '');
}

/** Remove raw WA URLs once the contact card carries the action. */
export function stripWhatsAppLinksFromText(text: string): string {
  return text
    .replace(/https?:\/\/(?:api\.)?whatsapp\.com\/send\?[^\s)\]>"']+/gi, '')
    .replace(/https?:\/\/wa\.me\/[^\s)\]>"']+/gi, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function buildPlatformPitchText(): string {
  return [
    'Este chat corre sobre *elmenuxfa*, el menú digital inteligente para restaurantes.',
    `Puedes armar uno igual en ${businessBenefitsHref} o escribirnos por WhatsApp para el *Kit Menú Inteligente*: ${chatWhatsappHref}`,
  ].join('\n');
}

export type ChatFulfillmentOptions = {
  delivery: boolean;
  pickup: boolean;
  dineIn: boolean;
  /** Outer radius from zones / included km when known. */
  coverageMaxKm?: number | null;
  /** Human tariff lines already labeled with currency amounts. */
  feeOverview?: string[];
  /** Currency of delivery fees (may differ from menu). */
  tariffCurrency?: string | null;
  /** When false, chat must not claim zone validation; use flatFeeLabel. */
  tariffEngineEnabled?: boolean;
  /** Labeled flat fee (costo_envio) when the tariff engine is off. */
  flatFeeLabel?: string | null;
  estimatedDeliveryMinutes?: number | null;
  estimatedPreparationMinutes?: number | null;
};

export function buildFulfillmentReplyText(
  options: ChatFulfillmentOptions,
): string {
  const parts: string[] = [];
  if (options.delivery) {
    const feeBits: string[] = [];
    if (options.tariffEngineEnabled === false && options.flatFeeLabel) {
      feeBits.push(`referencia de envío *${options.flatFeeLabel}*`);
    } else if (options.feeOverview?.length) {
      feeBits.push(`tarifas: ${options.feeOverview.slice(0, 2).join('; ')}`);
    }
    parts.push(
      feeBits.length
        ? `Tenemos *delivery* (${feeBits.join('; ')}). Comparte tu ubicación o dirección y el checkout confirma.`
        : 'Tenemos *delivery*: comparte tu ubicación o dirección y te ayudo a cotizar en el checkout.',
    );
  }
  if (options.pickup) {
    parts.push(
      'También puedes *pasar a recoger* / pedir para llevar en el local.',
    );
  }
  if (options.dineIn) {
    parts.push('Y si prefieres, puedes *comer aquí*.');
  }
  if (parts.length === 0) {
    return 'Por ahora confirma con el restaurante cómo prefieren entregar el pedido (WhatsApp o menú tradicional).';
  }
  if (!options.delivery && options.pickup) {
    return `Por ahora no tengo delivery activo. ${parts.join(' ')}`;
  }
  return parts.join(' ');
}
