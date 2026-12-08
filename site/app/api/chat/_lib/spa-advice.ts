/**
 * Spa advice helpers: natural-language recommendation replies that must
 * include real catalog name / duration / price before any Sí/No soft ask.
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
};

function asProducts(menu: LoadedPublicMenu): ProductRow[] {
  return Array.isArray(menu.productos) ? (menu.productos as ProductRow[]) : [];
}

/** Gift / stress / first-massage / recommend / price questions. */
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
  return (
    /\b(recomend|regal|mam[aá]|mamá|estr[eé]s|espalda|cuello|hombros|tensi[oó]n|dolor|principiante|nunca se ha|primera vez|qu[eé] me (conviene|recomiendas)|qu[eé] (me )?sugieres|cu[aá]nto cuesta|precios?|diferencia)\b/i.test(
      t,
    ) || /\b(masaje|facial|ritual)\b.*\b(recomend|mejor|conviene|cuesta)\b/i.test(t)
  );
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
  const svc = (serviceName || 'este servicio').trim() || 'este servicio';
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
    lines.push(`Te recomiendo el *${c.name}*${bits ? ` (${bits})` : ''}.`);
  } else {
    lines.push('Para regalo o primera vez, estas opciones del catálogo te sirven:');
    for (const c of list) {
      const timing = c.durationMinutes ? `${c.durationMinutes} min` : null;
      const price = c.price_label || '';
      const bits = [timing, price].filter(Boolean).join(' · ');
      lines.push(`• *${c.name}*${bits ? ` — ${bits}` : ''}`);
    }
    lines.push(
      `Si hay tensión en espalda/cuello, suele convenir empezar por *${list[0]!.name}*; si busca algo más suave y largo, *${list[1]!.name}*.`,
    );
  }
  if (opts?.askAppointment !== false) {
    lines.push('¿Te gustaría *solicitar una cita*?');
  }
  return lines.join('\n');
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
  const currency = resolveMenuCurrency(menu);
  const products = asProducts(menu).filter((p) => p.disponible !== false);
  const folded = userText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const prefersTension =
    /espalda|cuello|hombros|descontract|tension|dolor|estres/.test(folded);
  const prefersRelax =
    /relaj|regalo|suave|primera vez|principiante|nunca/.test(folded);

  const scored = products.map((p) => {
    const name = String(p.nombre || '');
    const n = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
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

  const cards: SpaAdviceCard[] = [];
  for (const row of picks.slice(0, limit)) {
    const timing = resolveSpaServiceTiming({
      serviceName: row.product.nombre,
      opcionesMenu: row.product.opciones_menu,
    });
    const unit = getProductMinimumPrice(row.product as never);
    const card = buildProductCard(menu, row.product as never, {
      unitPrice: unit ?? undefined,
    });
    cards.push({
      ...card,
      price_label:
        card.price_label ||
        formatChatMoney(unit ?? card.price_unit ?? 0, currency),
      durationMinutes: timing.durationMinutes,
    });
  }
  return cards;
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
