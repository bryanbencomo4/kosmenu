/**
 * Spa advice helpers: natural-language recommendation replies that must
 * include real catalog name / duration / price before any Sí/No soft ask.
 * Follow-ups about a named service must NOT re-emit the gift template.
 */
import type { LoadedPublicMenu } from '../../menu/_lib/load-public-menu';
import {
  getProductMinimumPrice,
} from '../../../_lib/menu-product-options';
import { buildProductCard, type ChatProductCard } from './cart-proposals';
import { formatChatMoney, resolveMenuCurrency } from './chat-currency';
import { recommendFromCatalog } from './commercial-strategy';
import { resolveSpaServiceTiming } from './spa-appointments';

type ProductRow = {
  id: string;
  nombre?: string | null;
  descripcion?: string | null;
  opciones_menu?: unknown;
  disponible?: boolean | null;
  precio?: number | null;
};

function asProducts(menu: LoadedPublicMenu): ProductRow[] {
  return Array.isArray(menu.productos) ? (menu.productos as ProductRow[]) : [];
}

function fold(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Strip trailing “45 min” from names when we already show duration separately. */
export function spaDisplayServiceName(name: string): string {
  return String(name || '')
    .replace(/\s*[-–—]?\s*\d{1,3}\s*min(utos?)?\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Follow-up about a named service (zones, intensity, body coverage).
 * Must not trigger the gift/recommend template again.
 */
export function matchSpaServiceFollowUp(text: string): boolean {
  const raw = String(text || '');
  const t = fold(raw);
  if (!t.trim()) return false;
  if (
    /^(s[ií]\b|dale|ok|okay|listo).{0,40}(cita|agendar|solicitar)/.test(t) ||
    /\b(hoy|ma[nñ]ana)\b.{0,20}\d{1,2}/.test(t)
  ) {
    return false;
  }
  // Fresh gift / recommend / price shopping stays on the advice path.
  if (
    /\b(recomend|regal|mam[aá]|mama|qu[eé] me (conviene|recomiendas)|qu[eé] (me )?sugieres|cu[aá]nto cuesta|precios?|primera vez|nunca se ha|principiante|estr[eé]s|estres)\b/i.test(
      raw,
    )
  ) {
    return false;
  }
  // Need a concrete catalog variant (not just the word “masaje”).
  const namedVariant =
    /\b(relajante|descontracturante|deportivo|facial|ritual)\b/.test(t);
  if (!namedVariant) return false;
  return (
    /\b(tambien|o es|es para|trabaja|cubre|zona|cuerpo|todo el cuerpo|intenso|enfoque|incluye|que tal|como es|en que consiste|diferencia)\b/.test(
      t,
    ) || /\?\s*$/.test(raw.trim())
  );
}

/** Gift / stress / first-massage / recommend / price questions (fresh advice). */
export function matchSpaAdviceIntent(text: string): boolean {
  const t = String(text || '').toLowerCase();
  if (!t.trim()) return false;
  // Already mid booking — leave to appointment tools.
  if (
    /^(s[ií]\b|dale|ok|okay|listo).{0,40}(cita|agendar|solicitar)/i.test(t) ||
    /\b(hoy|ma[nñ]ana)\b.{0,20}\d{1,2}/i.test(t)
  ) {
    return false;
  }
  // Follow-up about a named service → different deterministic path.
  if (matchSpaServiceFollowUp(text)) return false;
  return (
    /\b(recomend|regal|mam[aá]|mamá|estr[eé]s|espalda|cuello|hombros|tensi[oó]n|dolor|principiante|nunca se ha|primera vez|qu[eé] me (conviene|recomiendas)|qu[eé] (me )?sugieres|cu[aá]nto cuesta|precios?|diferencia)\b/i.test(
      t,
    ) || /\b(masaje|facial|ritual)\b.*\b(recomend|mejor|conviene|cuesta)\b/i.test(t)
  );
}

/** Clear “I want an appointment for X” → open stepper without LLM. */
export function matchSpaAppointmentStartIntent(text: string): string | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const m =
    /^(?:s[ií][,.]?\s+)?(?:quiero\s+)?(?:solicitar\s+)?(?:una\s+)?cita\s+para\s+(.+?)\s*$/i.exec(
      raw,
    ) ||
    /^s[ií],?\s+quiero\s+solicitar\s+una\s+cita\s+para\s+(.+?)\s*$/i.exec(raw);
  if (!m?.[1]) return null;
  const name = m[1].replace(/[.!?]+$/, '').trim();
  return name.length >= 3 ? name : null;
}

/** Model/fallback replies that ask to tap buttons without answering. */
export function isSpaWaitingOnlyReply(text: string): boolean {
  const t = String(text || '').trim();
  if (!t) return true;
  if (
    /aguardando tu elecci[oó]n|elige una opci[oó]n|espera(r)? la selecci[oó]n|botones de abajo|tu elecci[oó]n/i.test(
      t,
    )
  ) {
    // Waiting-only if it does not also cite a concrete price or duration.
    if (!/(\dus\$|usd|\$\s*\d|\d+\s*min)/i.test(t)) return true;
  }
  return false;
}

export function buildSpaSoftAskChoices(serviceName?: string | null): Array<{
  id: string;
  label: string;
  text: string;
}> {
  const svc =
    spaDisplayServiceName(serviceName || 'este servicio') || 'este servicio';
  return [
    {
      id: 'spa-yes',
      label: 'Sí, solicitar cita',
      text: `Sí, quiero solicitar una cita para ${svc}`,
    },
    {
      id: 'spa-no',
      label: 'Ahora no',
      text: 'Ahora no, gracias',
    },
  ];
}

export type SpaAdviceCard = ChatProductCard & { durationMinutes?: number };

function cardLabel(c: SpaAdviceCard): string {
  return spaDisplayServiceName(c.name) || c.name;
}

export function buildSpaAdviceReplyFromCards(
  cards: SpaAdviceCard[],
  opts?: { askAppointment?: boolean },
): string {
  const list = cards.slice(0, 3);
  if (list.length === 0) return '';
  const lines: string[] = [];
  if (list.length === 1) {
    const c = list[0]!;
    const dur = c.durationMinutes ? `${c.durationMinutes} min` : null;
    const price = c.price_label || '';
    const bits = [dur, price].filter(Boolean).join(' · ');
    lines.push(`Te recomiendo el *${cardLabel(c)}*${bits ? ` (${bits})` : ''}.`);
  } else {
    lines.push('Para regalo o primera vez, estas opciones del catálogo te sirven:');
    for (const c of list) {
      const timing = c.durationMinutes ? `${c.durationMinutes} min` : null;
      const price = c.price_label || '';
      const bits = [timing, price].filter(Boolean).join(' · ');
      lines.push(`• *${cardLabel(c)}*${bits ? ` — ${bits}` : ''}`);
    }
    lines.push(
      `Si hay tensión en espalda/cuello, suele convenir empezar por *${cardLabel(list[0]!)}*; si busca algo más suave y largo, *${cardLabel(list[1]!)}*.`,
    );
  }
  if (opts?.askAppointment !== false) {
    lines.push('¿Te gustaría *solicitar una cita*?');
  }
  return lines.join('\n');
}

/**
 * Resolve a product mentioned in free text (relajante, descontracturante, …).
 */
export function findSpaProductMention(
  menu: LoadedPublicMenu,
  userText: string,
): ProductRow | null {
  const products = asProducts(menu).filter((p) => p.disponible !== false);
  const folded = fold(userText);
  const scored = products.map((p) => {
    const name = fold(String(p.nombre || ''));
    let score = 0;
    if (!name) return { product: p, score };
    // Prefer the service the user is asking about now (often after “el/la”).
    const tokens = name.split(/\s+/).filter((w) => w.length > 3);
    for (const tok of tokens) {
      if (folded.includes(tok)) score += 3;
    }
    if (/relaj/.test(folded) && /relaj/.test(name)) score += 5;
    if (/descontract/.test(folded) && /descontract/.test(name)) score += 5;
    if (/facial/.test(folded) && /facial/.test(name)) score += 4;
    if (/ritual/.test(folded) && /ritual/.test(name)) score += 4;
    // If both services appear, prefer the one after “el/la” near the question.
    const focus =
      /\b(?:el|la|del|al)\s+([a-záéíóúñ0-9][a-záéíóúñ0-9\s-]{2,40}?)(?:\s+(?:tambien|también|o|es|trabaja|cubre|\?))/i.exec(
        userText,
      );
    if (focus?.[1] && name.includes(fold(focus[1]).slice(0, 12))) score += 6;
    return { product: p, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (!top || top.score < 3) return null;
  return top.product;
}

export function toSpaAdviceCard(
  menu: LoadedPublicMenu,
  product: ProductRow,
): SpaAdviceCard {
  const currency = resolveMenuCurrency(menu);
  const timing = resolveSpaServiceTiming({
    serviceName: product.nombre,
    opcionesMenu: product.opciones_menu,
  });
  const unit = getProductMinimumPrice(product as never);
  const card = buildProductCard(menu, product as never, {
    unitPrice: unit ?? undefined,
  });
  return {
    ...card,
    name: spaDisplayServiceName(card.name) || card.name,
    price_label:
      card.price_label ||
      formatChatMoney(unit ?? card.price_unit ?? 0, currency),
    durationMinutes: timing.durationMinutes,
  };
}

/**
 * Answer a follow-up from catalog description only — never invent zones.
 */
export function buildSpaServiceFollowUpReply(
  menu: LoadedPublicMenu,
  userText: string,
  opts?: { askAppointment?: boolean },
): { text: string; card: SpaAdviceCard | null } {
  const product = findSpaProductMention(menu, userText);
  if (!product) {
    return {
      text: '¿Me dices el nombre del servicio (por ejemplo *Masaje Relajante*)? Así te leo lo que está en el catálogo, sin inventar.',
      card: null,
    };
  }
  const card = toSpaAdviceCard(menu, product);
  const label = cardLabel(card);
  const desc = String(product.descripcion || '')
    .replace(/\s+/g, ' ')
    .trim();
  const foldedQ = fold(userText);
  const asksZone =
    /\b(espalda|cuello|hombros|cuerpo|zona|trabaja|cubre|todo el cuerpo|completo)\b/.test(
      foldedQ,
    );
  const dur = card.durationMinutes ? `${card.durationMinutes} min` : null;
  const price = card.price_label || '';
  const bits = [dur, price].filter(Boolean).join(' · ');
  const lines: string[] = [];

  if (desc) {
    lines.push(`El *${label}*${bits ? ` (${bits})` : ''} en catálogo: _${desc}_.`);
    if (asksZone) {
      const descFold = fold(desc);
      const mentionsBack = /\b(espalda|cuello|hombros|cuerpo)\b/.test(descFold);
      if (!mentionsBack) {
        lines.push(
          'No especifica si es solo espalda o cuerpo completo; no invento esa cobertura. Si quieres que te lo confirmen, pide el *WhatsApp del spa* o arma la *solicitud de cita*.',
        );
      } else if (/\bcuerpo\b/.test(descFold)) {
        lines.push('Según esa descripción, el enfoque incluye el cuerpo (tal como está publicado).');
      } else {
        lines.push(
          'Según esa descripción, el enfoque publicado es en esas zonas; no afirma “cuerpo completo” más allá de eso.',
        );
      }
    }
  } else {
    lines.push(
      `Tengo el *${label}*${bits ? ` (${bits})` : ''} en catálogo, pero sin detalle de zonas en la ficha. No invento cobertura; el spa lo confirma al revisar la solicitud.`,
    );
  }

  if (opts?.askAppointment !== false) {
    lines.push(`¿Te gustaría *solicitar una cita* para el *${label}*?`);
  }
  return { text: lines.join('\n'), card };
}

/**
 * Pull 1–3 spa services from the live catalog for an advice turn.
 * Prefers massage / back-tension matches when the query hints at them.
 */
export function collectSpaAdviceCards(
  menu: LoadedPublicMenu,
  userText: string,
  limit = 2,
): SpaAdviceCard[] {
  const products = asProducts(menu).filter((p) => p.disponible !== false);
  const folded = fold(userText);
  const prefersTension =
    /espalda|cuello|hombros|descontract|tension|dolor|estres/.test(folded);
  const prefersRelax =
    /relaj|regalo|suave|primera vez|principiante|nunca/.test(folded);

  const scored = products.map((p) => {
    const name = String(p.nombre || '');
    const n = fold(name);
    let score = 0;
    if (/masaje/.test(n)) score += 3;
    if (/facial|ritual/.test(n)) score += 1;
    if (prefersTension && /descontract|deport|terapeut|cuello|espalda/.test(n))
      score += 4;
    if (prefersRelax && /relaj|calm|suave/.test(n)) score += 3;
    if (prefersTension && /relaj/.test(n)) score += 1;
    return { product: p, score, name };
  });
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  let picks = scored.filter((s) => s.score > 0).slice(0, limit);
  if (picks.length < 2) {
    const rec = recommendFromCatalog(menu, {
      query: userText.slice(0, 120) || 'masaje',
      limit: Math.max(limit, 3),
    });
    for (const row of rec.results) {
      if (picks.some((p) => p.product.id === row.id)) continue;
      const product = products.find((p) => p.id === row.id);
      if (!product) continue;
      picks.push({ product, score: 1, name: String(product.nombre || '') });
      if (picks.length >= limit) break;
    }
  }
  if (picks.length === 0) {
    picks = scored.slice(0, limit);
  }

  return picks.slice(0, limit).map((row) => toSpaAdviceCard(menu, row.product));
}

/** Ensure soft-ask bubbles always carry a real recommendation in the text. */
export function ensureSpaAdviceText(params: {
  text: string;
  cards: SpaAdviceCard[];
  askAppointment?: boolean;
}): string {
  const trimmed = String(params.text || '').trim();
  if (!isSpaWaitingOnlyReply(trimmed) && trimmed.length >= 40) {
    if (
      !/aguardando tu elecci[oó]n|elige una opci[oó]n en los botones/i.test(
        trimmed,
      )
    ) {
      return trimmed;
    }
  }
  const built = buildSpaAdviceReplyFromCards(params.cards, {
    askAppointment: params.askAppointment,
  });
  return built || trimmed || 'Puedo orientarte con los servicios del catálogo.';
}
