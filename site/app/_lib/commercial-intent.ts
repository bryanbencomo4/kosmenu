/** Client-safe commercial / admin intent detection for Discovery → business handoff. */

import { PLATFORM_PLANS } from '../api/wa-master/_lib/knowledge/platform';
import { marketingWhatsappDigits, publicSiteUrl } from './public-site-config';

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function detectCommercialIntentFromText(text: string): {
  commercial: boolean;
  kind: 'register' | 'admin' | 'pricing' | null;
} {
  const t = fold(text);
  const businessContext =
    /\b(negocio|menu|plataforma|restaurante|local|ustedes|arepera|pizzeria|cafeteria|comida rapida|food ?truck)\b/.test(
      t,
    );
  const asksPriceOrHow =
    /\b(plan|planes|cuanto (cuesta|vale|sale|cobran)|precio|precios|tarifa|como funciona|como es el servicio)\b/.test(
      t,
    );
  if (
    /\b(registrar|poner mi menu|crear.*negocio|tengo un restaurante|unirme a la plataforma|contratar|adquirir el servicio|quiero (tener|mi) (un |mi )?menu)\b/.test(
      t,
    )
  ) {
    return { commercial: true, kind: asksPriceOrHow ? 'pricing' : 'register' };
  }
  if (asksPriceOrHow && businessContext) {
    return { commercial: true, kind: 'pricing' };
  }
  if (
    /\b(editar mis productos|cambiar (el )?precio|actualizar (la )?tasa|agregar (un )?producto|ya tengo un negocio|mi menu digital)\b/.test(
      t,
    )
  ) {
    return { commercial: true, kind: 'admin' };
  }
  return { commercial: false, kind: null };
}

/**
 * Friendly sales answer for a restaurant owner who wants the service. Facts only
 * from the published landing (`PLATFORM_PLANS`); links are the official ones.
 */
export function buildProspectPitch(kind: 'register' | 'pricing'): string {
  const site = publicSiteUrl.replace(/\/$/, '');
  const p = PLATFORM_PLANS;
  const opening =
    kind === 'register'
      ? '¡Qué bueno que quieras sumarte! 🙌 Te cuento cómo funciona *elmenuxfa.com*:'
      : '¡Con mucho gusto! 🙌 Te cuento cómo funciona *elmenuxfa.com* y cuánto cuesta:';
  return [
    opening,
    '',
    '1) Creas tu cuenta y registras tu negocio.',
    '2) Armas tu menú: subes una foto de tu carta y la IA lo arma por ti, o cargas productos y precios a mano.',
    '3) Compartes tu enlace o QR: tus clientes ven el menú y piden desde el celular, sin descargar apps.',
    '',
    '💰 *Precio de lanzamiento*',
    `• ${p.kitLabel.replace(' (lanzamiento)', '')}: *$${p.kitLaunchUsd}*`,
    `• ${p.platformLabel}: *$${p.platformMonthlyUsd}/mes* o *$${p.platformYearlyUsd}/año*`,
    'Puedes pagar en bolívares a tasa BCV oficial.',
    '',
    `👀 Mira un menú de ejemplo: ${site}/v/demo`,
    `✅ Empieza aquí, todo desde el chat (cuenta, negocio y menú en minutos): ${site}/asistente-negocio`,
    ...(marketingWhatsappDigits
      ? ['', `💬 ¿Prefieres que un asesor te acompañe paso a paso? Escríbenos: https://wa.me/${marketingWhatsappDigits}`]
      : []),
  ].join('\n');
}

/** Existing merchant asking to manage their menu from the public directory chat. */
export function buildMerchantHandoffText(businessAssistantUrl: string): string {
  return [
    'Para cambiar tu menú, precios o configuración usa el asistente de tu negocio (con la misma cuenta del panel):',
    businessAssistantUrl,
  ].join('\n');
}
