/**
 * Central brain — resolves one WhatsApp turn in natural prose.
 *
 * Principles (from the support guide):
 *  - Resolve with the real directory / DB tools first; hand off only when needed.
 *  - Never present numbered "1/2" choices; links live inside the sentence.
 *  - Never claim an action is done; never ask for passwords/tokens.
 *  - Phone alone is a hint, not ownership (merchant actions need a verified session).
 *  - If we can't verify something, say so and offer the next step.
 */

import type { WaMasterConfig } from '../config';
import type {
  WaMasterDiscoveryCard,
  WaMasterDiscoveryCtx,
  WaMasterDiscoveryExecute,
} from '../discovery-bridge';
import { commerceAssistantIsLive, issueMasterHandoff } from '../handoff';
import { buildHandoffContextFromMemory } from '../knowledge/handoff-context';
import {
  PLATFORM_HOW_IT_WORKS,
  PLATFORM_WHAT_IS,
  formatKitRedirect,
  formatPublishedPricing,
  officialProspectLinks,
} from '../knowledge/platform';
import { buildPublicMenuLinks } from '../menu-links';
import type { WaHandoffStore } from '../../../_lib/wa-handoff';
import type {
  WaMasterBrainPending,
  WaMasterComercioRef,
  WaMasterIdentity,
  WaMasterIntent,
  WaMasterMemory,
  WaMasterRestaurantRef,
  WaMasterSpecialist,
  WaMasterSummary,
  WaMasterTask,
} from '../types';
import { ADVISOR_OFFER, matchFeature, pricingNote } from './kb';
import { isPizzaOffering } from '../../../_lib/public-directory-geo';
import {
  MAX_SANE_DELIVERY_KM,
  NEARBY_LOCALITY_KM,
  describeDelivery,
  loadShopDeliveryFromDb,
  quoteShopDelivery,
  type LoadShopDelivery,
  type ShopDeliveryQuote,
} from './delivery';
import {
  computeTotals,
  dedupeProducts,
  describeProductOptions,
  describeTotal,
  isMenuAsk,
  loadMenuSnapshotFromDb,
  matchCategories,
  money,
  parseMenuAsk,
  planBudget,
  productLine,
  productMentions,
  selectProducts,
  type LoadMenu,
  type MenuProduct,
  type MenuSnapshot,
} from './menu';
import {
  looksLikeConfiguredOffer,
  offerLines,
  offerQuick,
  offerMemoryOf,
  resolveConfiguredOffer,
  wantsConfiguredOffer,
  type ConfiguredOffer,
} from './offer';
import { extractPlaceText, isBareCity } from './place';
import { MAIN_MENU_LINE, QUICK_MAX, keycap, renderQuick, type QuickOption } from './quick';
import { PLATFORM_WORDS, foodKey, planTurn, type TurnPlan } from './plan';
import { detectAmbiguousProduct, parseProductIntentAnswer, productIntentQuestion } from './product-intent';
import {
  ACTIVE_REF_TTL_MS,
  TASK_TTL_MS,
  crossAsk,
  detectExclusion,
  detectReset,
  type Exclusion,
  freshTask,
  isExcluded,
  isRestaurantListAsk,
  mentionsRestaurant,
  uniquePartialMatch,
  parseCount,
  sameSearch,
  wantsCheap,
  wantsDeliveryFilter,
  wantsOthers,
} from './task';
import { haversineKm } from '../../../../_lib/delivery-config';
import { describeImageTurn, parseImageTurn, type ImageTurn } from '../image-turn';
import { extractCoords, geocodeAddress, looksLikeAddress, looksLikePlaceAnswer } from '../../../_lib/geocode';
import { interpretTurn, type Interpretation } from '../router/interpret';
import { looksLikeOwnBusinessIntent, looksLikePlatformAdoptionAsk } from '../router/gemini-interpret';
import { scopeAllowsShop, type WaMasterRouterTurn } from '../router/scope';
import type { WaMasterWorkItem } from '../types';
import {
  anyLiveItem,
  openWorkItem,
  pruneWorkItems,
  removeWorkItem,
  resumeWorkItem,
  updateWorkItem,
} from '../router/work-items';
import {
  CONSUMER_FLAVOURED,
  detectMerchantVoice,
  inferMerchantDomain,
  isBareOwnerStatement,
} from './stance';
import {
  classifyCentralTopic,
  extractCities,
  extractRestaurantName,
  fold,
  foldColloquial,
  prospectSignal,
  type CentralTopic,
  type MerchantDomain,
  type TopicResult,
} from './topics';
import { repairReply, sameAsPrevious } from './repeat';
import { newMenuTurn, type NewMenuTurn } from './new-menu';

export const BRAIN_PENDING_TTL_MS = 30 * 60 * 1000;

export type BrainResult = {
  replies: string[];
  toolsUsed: string[];
  memoryPatch: Partial<WaMasterSummary>;
  specialist: WaMasterSpecialist;
  intent: WaMasterIntent;
  topic: CentralTopic;
  delegate?: { specialist: WaMasterSpecialist; intent: WaMasterIntent };
  escalateHuman?: boolean;
  /**
   * Figures (prices, delivery, totals) were computed from the real menu/tariff: the natural-voice
   * composer must not reword them (it could drop a line or blur a coverage verdict).
   */
  skipCompose?: boolean;
  /**
   * The numbered options and the way back to the main menu. Kept apart from the body so the
   * composer can word the body; the orchestrator adds it to the last reply (never on an escalation).
   */
  footer?: string;
};

export type BrainParams = {
  text: string;
  identity: WaMasterIdentity;
  memory: WaMasterMemory;
  config: WaMasterConfig;
  nowMs: number;
  fromDigits: string;
  handoffStore?: WaHandoffStore;
  discoveryCtx: WaMasterDiscoveryCtx;
  executeDiscovery: WaMasterDiscoveryExecute;
  /** Delivery facts of one restaurant (real tariff config). Injectable for tests. */
  loadShopDelivery?: LoadShopDelivery;
  /** The restaurant's public menu (same source as /v/{slug}). Injectable for tests. */
  loadPublicMenu?: LoadMenu;
  /** Intelligent router for this turn. Absent → the previous behaviour, byte for byte. */
  router?: WaMasterRouterTurn;
  /** Router: the validated model reading of a number with no business ("this is a platform question"). */
  visitorTopic?: CentralTopic | null;
  /** `text` is the sentence behind a numbered option the person picked (set by the orchestrator). */
  viaQuick?: boolean;
};

type Ctx = BrainParams & {
  tr: TopicResult;
  t: string;
  shops: WaMasterComercioRef[];
  tools: string[];
};

const BRAND = 'ElMenúXFA';

function P(...parts: Array<string | null | undefined | false>): string {
  return parts.filter((p): p is string => Boolean(p)).join('\n\n');
}

/** What a person with no business linked can really do from here. Each line is a sentence the brain already answers. */
/** The menu for a person who also owns a business (their number is linked to one or more shops). */
const ADVISOR_OPTION: QuickOption = { label: 'Hablar con una persona 🙋', say: 'necesito un asesor' };
/** A reply that sends the person to the web (panel, web assistant, registration page). */
const WEB_REDIRECT_RE = /app\.elmenuxfa\.com|elmenuxfa\.com\/asistente-negocio/i;
const ADVISOR_MENTION_RE = /\basesor\b|una persona|alguien del equipo/i;
const ADVISOR_LINE = '🙋 Si prefieres, una persona del equipo te acompaña por aquí: escribe *asesor*.';

const MERCHANT_OPTIONS: QuickOption[] = [
  { label: 'Gestionar mi negocio 🏪', say: 'quiero gestionar mi negocio' },
  { label: 'Cambiar tasas y cobros 💱', say: 'quiero cambiar la tasa' },
  { label: 'Ver el enlace de mi menú 🔗', say: 'cuál es el enlace de mi menú' },
  { label: 'Mi plan: renovar o ver vencimiento 💳', say: 'quiero ver mi plan' },
  { label: 'Conseguir más clientes 📣', say: 'cómo consigo más clientes' },
  { label: 'Registrar un nuevo menú ➕', say: 'quiero registrar un nuevo menú' },
  { label: 'Buscar comida para mí 📍', say: 'quiero comer algo' },
  ADVISOR_OPTION,
];

/** The two ways to register one more menu (same account, or an independent business). */
const NEW_MENU_SAME: QuickOption = { label: 'Otro menú en mi misma cuenta 🏪', say: 'quiero registrar otro menú asociado a mi misma cuenta' };
const NEW_MENU_INDEPENDENT: QuickOption = {
  label: 'Un negocio independiente (otro número) 🆕',
  say: 'quiero registrar un negocio independiente con otro número',
};

/** Submenu "Mi plan" (a person with a linked business). */
const PLAN_OPTIONS: QuickOption[] = [
  { label: 'Renovar o pagar mi plan 💳', say: 'quiero renovar mi plan' },
  { label: 'Ver cuándo vence 📅', say: 'cuándo vence mi plan' },
  { label: 'Planes y precios 💰', say: 'cuánto cuesta' },
  { label: 'Cambiar o cancelar mi plan ✏️', say: 'quiero cambiar o cancelar mi plan' },
  { label: 'Tengo un problema con un pago ⚠️', say: 'tengo un problema con mi pago' },
  ADVISOR_OPTION,
];

/** Submenu "Tu negocio" (a person with no business linked who has one, or wants one). */
const BUSINESS_OPTIONS: QuickOption[] = [
  { label: 'Registrar mi negocio 🏪', say: 'quiero registrar mi negocio' },
  { label: '¿Qué es y cómo funciona? 💡', say: 'explícame qué hacen y cómo funciona para mi negocio' },
  { label: 'Planes y precios 💰', say: 'cuánto cuesta' },
  { label: 'Ver un menú de ejemplo 👀', say: 'quiero ver un ejemplo de menú' },
  { label: 'Kit Portamenú 📦', say: 'kit portamenú' },
  { label: 'Ya soy cliente: renovar o pagar 💳', say: 'quiero renovar mi plan' },
  ADVISOR_OPTION,
];

/** What comes next, by topic: the funnel of someone discovering the service (never the food menu again). */
const REGISTER_NEXT: QuickOption = { label: 'Registrar mi negocio 🏪', say: 'quiero registrar mi negocio' };
const PRICES_NEXT: QuickOption = { label: 'Planes y precios 💰', say: 'cuánto cuesta' };
const EXAMPLE_NEXT: QuickOption = { label: 'Ver un menú de ejemplo 👀', say: 'quiero ver un ejemplo de menú' };
const HOW_NEXT: QuickOption = { label: '¿Cómo funciona? 💡', say: 'explícame qué hacen y cómo funciona para mi negocio' };
const WHAT_IS_FOLLOW: QuickOption[] = [
  { label: 'Buscar comida cerca de mí 📍', say: 'quiero comer algo' },
  { label: 'Tengo un negocio 🏪', say: 'tengo un negocio' },
  ADVISOR_OPTION,
];
const INFO_FOLLOW: QuickOption[] = [REGISTER_NEXT, PRICES_NEXT, EXAMPLE_NEXT, ADVISOR_OPTION];
const PRICING_FOLLOW: QuickOption[] = [REGISTER_NEXT, EXAMPLE_NEXT, HOW_NEXT, ADVISOR_OPTION];
const EXAMPLE_FOLLOW: QuickOption[] = [REGISTER_NEXT, PRICES_NEXT, HOW_NEXT, ADVISOR_OPTION];

/** The two answers to a business handoff offer ("sí" → the link again; "lo hago yo" → the panel path). */
const OFFER_OPTIONS: QuickOption[] = [
  { label: 'Hacerlo con el asistente del negocio 🤖', say: 'sí' },
  { label: 'Lo hago yo en el panel 🧭', say: 'lo hago yo' },
];

/** Default options for a reply that did not bring its own: the person's real main menu. */
function defaultQuick(c: Pick<Ctx, 'shops'>, topic?: CentralTopic): QuickOption[] {
  if (c.shops.length) return topic === 'pricing' ? PLAN_OPTIONS : MERCHANT_OPTIONS;
  switch (topic) {
    case 'what_is':
      return WHAT_IS_FOLLOW;
    case 'how_start':
    case 'assistant_info':
    case 'feature':
      return INFO_FOLLOW;
    case 'pricing':
      return PRICING_FOLLOW;
    case 'example_menu':
      return EXAMPLE_FOLLOW;
    default:
      return GREETING_OPTIONS;
  }
}

/** The main menu footer for a person with (or without) a linked business: used by replies from older paths. */
export function mainMenuOptions(hasShops: boolean): QuickOption[] {
  return hasShops ? MERCHANT_OPTIONS : GREETING_OPTIONS;
}
export function mainMenuFooter(hasShops: boolean): string {
  return renderQuick(mainMenuOptions(hasShops));
}

const GREETING_OPTIONS: QuickOption[] = [
  { label: 'Buscar comida cerca de mí 📍', say: 'quiero comer algo' },
  { label: 'Ver el menú de un restaurante 🍽️', say: 'quiero ver el menú de un restaurante' },
  { label: 'Tengo un negocio 🏪', say: 'tengo un negocio' },
  ADVISOR_OPTION,
];

function absMenu(card: { slug: string; menuUrl?: string }, config: WaMasterConfig): string {
  if (card.menuUrl && /^https?:\/\//.test(card.menuUrl)) return card.menuUrl;
  const base = (config.publicSiteUrl || 'https://elmenuxfa.com').replace(/\/$/, '');
  return `${base}/v/${encodeURIComponent(card.slug)}`;
}

function openWord(card: WaMasterDiscoveryCard): string {
  if (card.isOpen === true) return 'abierto ahora';
  if (card.isOpen === false) return 'cerrado en este momento';
  return 'horario no confirmado';
}

function toRefs(cards: WaMasterDiscoveryCard[], config: WaMasterConfig): WaMasterRestaurantRef[] {
  return cards.slice(0, 5).map((r) => ({
    id: r.id,
    slug: r.slug,
    nombre: r.nombre,
    menuUrl: absMenu(r, config),
    chatUrl: r.chatUrl ?? null,
  }));
}

function bulletList(cards: WaMasterDiscoveryCard[], config: WaMasterConfig): string {
  return cards
    .slice(0, 5)
    .map(
      (c) =>
        `• *${c.nombre}* (${openWord(c)}${
          typeof c.distanceKm === 'number' ? ` · a ${c.distanceKm.toFixed(1).replace('.', ',')} km` : ''
        })${c.matchedDish ? `\n  🍽 ${c.matchedDish}` : ''}\n  ${absMenu(c, config)}`,
    )
    .join('\n');
}

const PICK_HINT = '_Responde con el número para ver su menú._';

/** The real things that can be done once a restaurant is on the table. */
function restaurantActions(snap: Pick<MenuSnapshot, 'online' | 'categories'>): QuickOption[] {
  const out: QuickOption[] = [];
  const first = snap.categories[0]?.nombre;
  if (first) out.push({ label: `Ver ${first.toLowerCase()} y precios 📋`, say: `muéstrame ${first.toLowerCase()}` });
  out.push({ label: 'Lo más barato 💸', say: 'cuál es lo más barato' });
  if (snap.online) out.push({ label: 'Hacer mi pedido 🛍️', say: 'quiero pedir' });
  out.push(
    { label: '¿Llega a mi zona? (delivery) 🛵', say: 'tiene delivery hasta donde estoy' },
    { label: 'Ver otros restaurantes 🔄', say: 'muéstrame otros' },
  );
  return out;
}

/** One line per restaurant, numbered so the person can answer with just the number. */
function numberedCards(cards: WaMasterDiscoveryCard[], more = false): string {
  const lines = cards.slice(0, 5).map((c, i) => {
    const state = c.isOpen === true ? '🟢 abierto' : c.isOpen === false ? '🔴 cerrado' : '⚪ horario sin confirmar';
    const km = typeof c.distanceKm === 'number' ? ` · ${c.distanceKm.toFixed(1).replace('.', ',')} km` : '';
    const dish = c.matchedDish ? `\n      🍽 ${c.matchedDish}` : '';
    return `${keycap(i)} *${c.nombre}* · ${state}${km}${dish}`;
  });
  if (more) lines.push(`${keycap(Math.min(cards.length, 5))} Ver más opciones 🔄`);
  return lines.join('\n');
}

/** What each number of `numberedCards` stands for. */
function pickOptions(cards: Array<{ nombre: string }>, more = false): QuickOption[] {
  const picks: QuickOption[] = cards.slice(0, 5).map((c) => ({ label: c.nombre, say: `el de ${c.nombre}` }));
  if (more) picks.push({ label: 'Ver más opciones 🔄', say: 'muéstrame otros' });
  return picks;
}

/** Singular-ish stem so "tequeños"/"tequeno" and "empanadas"/"empanada" compare equal. */
function stem(word: string): string {
  const w = fold(word);
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
  return w;
}

function editDistanceAtMost1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

const DISH_TOKEN_STOP = new Set(['de', 'del', 'con', 'sin', 'la', 'el', 'los', 'las', 'un', 'una', 'y', 'al', 'en', 'para', 'pero']);
const DISH_SIZE = new Set(['grande', 'mediana', 'mediano', 'pequena', 'pequeno', 'normal', 'familiar', 'personal', 'individual', 'broaster', 'jumbo']);

/**
 * The menu item of this restaurant that actually matches the dish asked for (or null).
 * Size words and the word "pizza" do not have to sit inside the product name: a pizzeria
 * can sell "Queso y Bocadillo" with Grande as an option.
 */
export function dishEvidence(card: WaMasterDiscoveryCard, query: string): string | null {
  const qTokens = fold(query)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !DISH_TOKEN_STOP.has(w))
    .map(stem);
  if (!qTokens.length) return null;
  const hasToken = (hay: string[], q: string) =>
    hay.some(
      (h) =>
        h === q ||
        (q.length >= 4 && h.startsWith(q)) ||
        (h.length >= 4 && q.startsWith(h)) ||
        (q.length >= 5 && editDistanceAtMost1(h, q)),
    );
  const withoutSize = qTokens.filter((q) => !DISH_SIZE.has(q));
  const flavorTokens = withoutSize.filter((q) => q !== 'pizza' && !q.startsWith('pizzer'));
  const need = flavorTokens.length ? flavorTokens : withoutSize.length ? withoutSize : qTokens;
  const names = [card.matchedDish, ...(card.productNames || [])].filter((n): n is string => Boolean(n));
  const pizzaAsk = qTokens.some((q) => q === 'pizza' || q.startsWith('pizzer'));
  const shopIsPizza = [card.nombre, ...(card.productNames || [])].some((name) => isPizzaOffering(name));
  const accepts = (name: string) => !pizzaAsk || isPizzaOffering(name) || shopIsPizza;
  for (const name of names) {
    const hay = fold(name).split(/\s+/).map(stem);
    if (need.every((q) => hasToken(hay, q)) && accepts(name)) return name;
  }
  // A restaurant literally named after the dish ("Tequeñería Don Pepe", "Auto Pizzas").
  const nameHay = fold(card.nombre).split(/\s+/).map(stem);
  if (need.every((q) => hasToken(nameHay, q)) && accepts(card.nombre)) return card.nombre;
  return null;
}

/** A known distance that is another state, or too far from the city the person named. */
function inSearchArea(km: number | null | undefined, anchored: boolean): boolean {
  if (typeof km !== 'number' || !Number.isFinite(km) || km < 0) return true;
  if (km > MAX_SANE_DELIVERY_KM) return false;
  if (anchored && km > NEARBY_LOCALITY_KM) return false;
  return true;
}

/**
 * "Pastel de pizza" is not a pizza. Only applied to a pizza search, and only
 * when the card actually names a dish or the business. Other cuisines are untouched.
 */
function withoutFalsePizza(cards: WaMasterDiscoveryCard[], query: string | null): WaMasterDiscoveryCard[] {
  if (!query || !/pizza|pizzer/.test(fold(query))) return cards;
  return cards.filter((card) => {
    const names = [card.nombre, card.matchedDish || '', ...(card.productNames || [])].filter(Boolean);
    if (!names.length) return true;
    if (!names.some((name) => isPizzaOffering(name))) return false;
    return true;
  }).map((card) => {
    const dish =
      (card.matchedDish && isPizzaOffering(card.matchedDish) ? card.matchedDish : null) ||
      (card.productNames || []).find((name) => isPizzaOffering(name)) ||
      null;
    return dish ? { ...card, matchedDish: dish } : card;
  });
}

/** Drop far fillers when a real nearby match exists. If every match is far, keep them and say so. */
function dropDistantFillers(cards: WaMasterDiscoveryCard[], anchored: boolean): WaMasterDiscoveryCard[] {
  if (!anchored) return cards;
  const near = cards.filter((card) => inSearchArea(card.distanceKm, true));
  return near.length ? near : cards;
}

async function dirSearch(
  c: Ctx,
  tool: 'search_restaurants' | 'filter_restaurants',
  args: Record<string, unknown>,
): Promise<{ ok: boolean; cards: WaMasterDiscoveryCard[]; total: number | null; hasMore: boolean | null }> {
  try {
    const out = await c.executeDiscovery(tool, { limit: 5, offset: 0, ...args }, c.discoveryCtx);
    c.tools.push(tool);
    return {
      ok: Boolean(out.ok),
      cards: out.restaurants ?? [],
      total: typeof out.total === 'number' ? out.total : null,
      hasMore: typeof out.hasMore === 'boolean' ? out.hasMore : null,
    };
  } catch {
    return { ok: false, cards: [], total: null, hasMore: null };
  }
}

/**
 * Reads the directory PAGE BY PAGE until it has what the request needs — or all of it when the
 * request is exhaustive ("todos los restaurantes", "el directorio completo"). Reports whether every
 * result was read so the answer never claims "only one exists" from a partial look.
 */
async function collectDirectory(
  c: Ctx,
  args: Record<string, unknown>,
  opts: { exhaustive: boolean; need: number },
): Promise<{ ok: boolean; cards: WaMasterDiscoveryCard[]; total: number; complete: boolean }> {
  const PAGE = opts.exhaustive ? 120 : 40;
  const MAX_PAGES = 6;
  const cards: WaMasterDiscoveryCard[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  let complete = false;
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const res = await dirSearch(c, 'search_restaurants', { ...args, limit: PAGE, offset });
    if (!res.ok) return { ok: page > 0, cards, total: total ?? cards.length, complete: false };
    for (const card of res.cards) {
      if (!seen.has(card.id)) {
        seen.add(card.id);
        cards.push(card);
      }
    }
    if (res.total != null) total = res.total;
    const more = res.hasMore ?? res.cards.length >= PAGE;
    if (!more || !res.cards.length) {
      complete = true;
      break;
    }
    offset += res.cards.length;
    if (!opts.exhaustive && cards.length >= opts.need) break;
  }
  return { ok: true, cards, total: Math.max(total ?? cards.length, cards.length), complete };
}

function matchCard(cards: WaMasterDiscoveryCard[], name: string): WaMasterDiscoveryCard | null {
  const n = fold(name);
  if (!n) return null;
  const exact = cards.find((r) => fold(r.nombre) === n);
  if (exact) return exact;
  const incl = cards.filter((r) => fold(r.nombre).includes(n) || n.includes(fold(r.nombre)));
  if (incl.length === 1) return incl[0];
  const tokens = n.split(' ').filter((w) => w.length > 2);
  const scored = cards
    .map((r) => ({ r, s: tokens.filter((w) => fold(r.nombre).includes(w)).length }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
  if (scored.length && (scored.length === 1 || scored[0].s > scored[1].s)) return scored[0].r;
  return null;
}

function cleanName(text: string): string {
  return text
    .replace(/[¿?¡!.,;:]/g, ' ')
    .replace(/\b(el|la|los|las|restaurante|negocio|local|se llama|es|del|de|quiero|el menu de|menu de)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickShop(c: Ctx): WaMasterComercioRef | null {
  if (!c.shops.length) return null;
  const mentioned = c.shops.find((s) => c.t.includes(fold(s.publicName)));
  if (mentioned) return mentioned;
  const selected = c.memory.summary.selectedComercioId;
  const hit = selected ? c.shops.find((s) => s.comercioId === selected) : null;
  return hit || c.shops[0];
}

const AFFIRM = /^(si|sí|dale|ok|okey|listo|va|vale|claro|perfecto|de una|mandalo|envialo|pasame(lo)?|pásame(lo)?|1|ese|el asistente|asistente|por el asistente|quiero el asistente)\b/i;
const PANEL = /^(2|panel|yo lo hago|lo hago yo|por el panel|prefiero el panel)\b/i;

type DomainCopy = { need: string; panel: string; pendingOp: string; intent: WaMasterIntent };

const DOMAIN_COPY: Record<MerchantDomain, DomainCopy> = {
  fx: {
    need: 'cambiar la tasa',
    panel: 'entra a app.elmenuxfa.com, ve a Configuración → Tasas y cobros y ahí la actualizas',
    pendingOp: 'set_fx',
    intent: 'admin.fx',
  },
  price: {
    need: 'cambiar un precio',
    panel: 'entra a app.elmenuxfa.com, abre el producto en tu menú y edita el precio',
    pendingOp: 'edit_price',
    intent: 'admin.edit_price',
  },
  product: {
    need: 'agregar o editar productos',
    panel: 'entra a app.elmenuxfa.com y ve a los productos de tu menú',
    pendingOp: 'edit_products',
    intent: 'admin.edit_product',
  },
  availability: {
    need: 'cambiar la disponibilidad de un producto',
    panel: 'entra a app.elmenuxfa.com y marca el producto como disponible o agotado desde tu menú',
    pendingOp: 'set_availability',
    intent: 'admin.availability',
  },
  delivery: {
    need: 'configurar el delivery',
    panel: 'entra a app.elmenuxfa.com y ve a la configuración de delivery (zonas y tarifas)',
    pendingOp: 'set_delivery',
    intent: 'admin.delivery',
  },
  links: {
    need: 'obtener tus enlaces',
    panel: 'entra a app.elmenuxfa.com y copia el enlace o el QR de tu menú',
    pendingOp: 'menu_links',
    intent: 'admin.menu_links',
  },
  hours: {
    need: 'ajustar el horario o cerrar temporalmente',
    panel: 'entra a app.elmenuxfa.com y ve a Configuración → horarios',
    pendingOp: 'set_hours',
    intent: 'admin.hours',
  },
  payments: {
    need: 'configurar tus métodos de pago',
    panel: 'entra a app.elmenuxfa.com y ve a Configuración → Tasas y cobros',
    pendingOp: 'admin_settings',
    intent: 'admin.settings',
  },
  photo: {
    need: 'cambiar la foto de un producto',
    panel: 'entra a app.elmenuxfa.com, abre el producto en tu menú y toca su foto para cambiarla',
    pendingOp: 'change_product_image',
    intent: 'admin.edit_product',
  },
  logo: {
    need: 'cambiar imagen o descripción del negocio',
    panel: 'entra a app.elmenuxfa.com y ve a la configuración del perfil de tu negocio',
    pendingOp: 'admin_settings',
    intent: 'admin.settings',
  },
  promo: {
    need: 'crear una promoción',
    panel: 'entra a app.elmenuxfa.com y edita los productos que quieras poner en oferta',
    pendingOp: 'admin_settings',
    intent: 'admin.settings',
  },
  category: {
    need: 'crear una categoría',
    panel: 'entra a app.elmenuxfa.com y ve a las categorías de tu menú',
    pendingOp: 'edit_products',
    intent: 'admin.edit_product',
  },
  order_status: {
    need: 'cambiar el estado de un pedido',
    panel: 'entra a app.elmenuxfa.com y abre la sección de pedidos',
    pendingOp: 'admin_settings',
    intent: 'admin.settings',
  },
  staff: {
    need: 'agregar a una persona de tu equipo',
    panel: 'entra a app.elmenuxfa.com y ve a Usuarios; ahí eliges el rol (administrador, cocina, marketing o mesero)',
    pendingOp: 'admin_settings',
    intent: 'admin.settings',
  },
  metrics: {
    need: 'ver cuántos pedidos y cuánto has vendido',
    panel: 'entra a app.elmenuxfa.com: en el Inicio de tu panel ves las ventas, los pedidos y los clientes del día',
    pendingOp: 'admin_settings',
    intent: 'admin.settings',
  },
  // (view/howto variants below; change copy stays here)
  settings: {
    need: 'revisar la configuración de tu negocio',
    panel: 'entra a app.elmenuxfa.com y abre la configuración de tu negocio',
    pendingOp: 'admin_settings',
    intent: 'admin.settings',
  },
};

/**
 * The same domain, but the person only wants to LOOK at it (read) or asks HOW it is done: consulting
 * is never modifying. Only the wording differs; links, scope and the guide-only rule are the same.
 */
const VIEW_COPY: Partial<Record<MerchantDomain, { need: string; panel: string }>> = {
  order_status: {
    need: 'ver tus pedidos pendientes',
    panel: 'entra a app.elmenuxfa.com y abre la sección de pedidos: ahí ves cuántos tienes pendientes y su detalle',
  },
  metrics: {
    need: 'ver cuántos pedidos, ventas y clientes tuviste',
    panel: 'entra a app.elmenuxfa.com: en el Inicio de tu panel ves las ventas, los pedidos y los clientes del día',
  },
  hours: {
    need: 'consultar tu horario',
    panel: 'entra a app.elmenuxfa.com y ve a Configuración → horarios: ahí ves hasta qué hora abres cada día',
  },
  delivery: {
    need: 'consultar la configuración de tu delivery',
    panel: 'entra a app.elmenuxfa.com y ve a la configuración de delivery para ver tus zonas y tarifas',
  },
  payments: {
    need: 'ver tus métodos de pago',
    panel: 'entra a app.elmenuxfa.com y ve a Configuración → Tasas y cobros',
  },
  fx: {
    need: 'ver la tasa que tienes configurada',
    panel: 'entra a app.elmenuxfa.com y ve a Configuración → Tasas y cobros',
  },
  price: {
    need: 'consultar el precio de un producto',
    panel: 'entra a app.elmenuxfa.com y abre tu menú: ahí ves el precio de cada producto',
  },
  product: {
    need: 'ver tus productos',
    panel: 'entra a app.elmenuxfa.com y abre los productos de tu menú',
  },
  availability: {
    need: 'ver qué productos están disponibles o agotados',
    panel: 'entra a app.elmenuxfa.com y abre tu menú: ahí ves el estado de cada producto',
  },
};
const HOWTO_COPY: Partial<Record<MerchantDomain, { need: string; panel: string }>> = {
  product: {
    need: 'agregar un producto nuevo',
    panel:
      'entra a app.elmenuxfa.com, abre los productos de tu menú y toca agregar producto; o dime aquí el nombre y el precio del producto y te llevo a tu asistente del negocio con todo listo',
  },
  category: {
    need: 'crear una categoría',
    panel: 'entra a app.elmenuxfa.com y, en las categorías de tu menú, toca agregar categoría',
  },
  promo: {
    need: 'crear una promoción',
    panel: 'entra a app.elmenuxfa.com y marca en oferta los productos que quieras promocionar',
  },
};

/** The wording for (domain, ask): read / how-to variants fall back to the standard "change" copy. */
function domainCopyFor(domain: MerchantDomain, ask: string | null | undefined): DomainCopy | null {
  const base = DOMAIN_COPY[domain];
  if (!base) return null;
  const variant = ask === 'view' ? VIEW_COPY[domain] : ask === 'howto' ? HOWTO_COPY[domain] ?? VIEW_COPY[domain] : undefined;
  return variant ? { ...base, ...variant } : base;
}

async function businessHandoff(
  c: Ctx,
  opts: { intent: WaMasterIntent; pendingOp: string; shop: WaMasterComercioRef | null; hint?: string },
): Promise<string | null> {
  // Link security (router on): a management link is only ever issued after the identity check — the
  // identity must have loaded, the number must have a linked business, and the business must be one of them.
  if (c.router?.active) {
    if (c.router.scope.identityStatus !== 'ok' || c.shops.length === 0) {
      c.router.audit?.({ kind: 'handoff_denied', detail: { reason: c.shops.length === 0 ? 'no_linked_business' : 'identity_unverified' } });
      return null;
    }
    if (opts.shop && !scopeAllowsShop(c.router.scope, opts.shop.comercioId)) {
      c.router.audit?.({ kind: 'handoff_denied', comercioId: opts.shop.comercioId, detail: { reason: 'not_in_scope' } });
      return null;
    }
  }
  const issued = await issueMasterHandoff({
    store: c.handoffStore,
    config: c.config,
    destination: 'business_assistant',
    fromDigits: c.fromDigits,
    nowMs: c.nowMs,
    payload: buildHandoffContextFromMemory({
      memory: c.memory,
      identity: c.identity,
      text: c.text,
      intent: opts.intent,
      pendingOperation: opts.pendingOp,
      comercioId: opts.shop?.comercioId ?? null,
      slug: opts.shop?.slug ?? null,
      profile: 'business',
      extra: {
        conversationHint: (opts.hint ?? c.text.trim()).slice(0, 160),
        summary: `${opts.pendingOp}${opts.shop ? ` · ${opts.shop.publicName}` : ''}`.slice(0, 200),
      },
    }),
  });
  if (issued?.url) c.tools.push('handoff_business');
  return issued?.url ?? null;
}

function reply(
  c: Ctx,
  topic: CentralTopic,
  replies: string[],
  extraIn: Partial<BrainResult> & { quick?: QuickOption[]; quickMemo?: QuickOption[]; plain?: boolean } = {},
): BrainResult {
  // Every reply gives the person something to answer with: `quick` are the options of this reply,
  // `quickMemo` are options the message already shows (a numbered list), and `plain` is a question
  // where a number would mean nothing (only the way back is offered). Otherwise the default options
  // of the person's situation are shown: the same menu a program offers, always ending in 0.
  const { quick: quickIn, quickMemo, plain, ...extra } = extraIn;
  // Whenever this chat sends the person to the web (panel, assistant, registration), a person from the
  // team is always offered too: as an option and, if the text does not already say it, as a line.
  const sendsToWeb = replies.some((r) => WEB_REDIRECT_RE.test(r));
  const quickShown =
    sendsToWeb && quickIn?.length && !quickMemo?.length && !quickIn.some((o) => o.say === ADVISOR_OPTION.say)
      ? [...quickIn.slice(0, QUICK_MAX - 1), ADVISOR_OPTION]
      : quickIn;
  if (sendsToWeb && !replies.some((r) => ADVISOR_MENTION_RE.test(r)) && !quickShown?.some((o) => o.say === ADVISOR_OPTION.say)) {
    const at = replies.length - 1;
    if (at >= 0) replies = replies.map((r, i) => (i === at ? P(r, ADVISOR_LINE) : r));
  }
  // A question the brain is waiting on ("¿consumir o gestionar?", "¿dónde estás?") owns the next
  // number: its own answers are read, the default menu is not offered over them.
  const asking = Boolean(extra.memoryPatch?.brainPending);
  // A business handoff offer is answered with its two real ways: the assistant (sí) or the panel.
  const pendingOffer = extra.memoryPatch?.brainPending?.kind === 'offer';
  const offered: QuickOption[] | undefined = quickShown?.length
    ? quickShown
    : quickMemo?.length
      ? quickMemo
      : pendingOffer
        ? OFFER_OPTIONS
        : plain || asking
          ? undefined
          : defaultQuick(c, topic);
  const quick = offered?.length ? offered : undefined;
  const last = replies.length - 1;
  // Options that are part of the text (a numbered list, figures) reach the person exactly as written.
  // Any other menu is a footer: the composer words the body, then the orchestrator adds the footer.
  let footer: string | undefined;
  if (quickShown?.length) {
    replies = replies.map((r, i) => (i === last ? P(r, renderQuick(quickShown)) : r));
    extra.skipCompose = true;
  } else if (quickMemo?.length) {
    if (last >= 0 && !replies[last]!.includes(MAIN_MENU_LINE)) {
      replies = replies.map((r, i) => (i === last ? P(r, MAIN_MENU_LINE) : r));
    }
    extra.skipCompose = true;
  } else {
    footer = quick ? renderQuick(quick) : MAIN_MENU_LINE;
  }
  const specialistByTopic: Partial<Record<CentralTopic, WaMasterSpecialist>> = {
    search_food: 'consumer',
    browse_directory: 'consumer',
    menu_of: 'consumer',
    contact_of: 'consumer',
    hours_of: 'consumer',
    open_now: 'consumer',
    delivery_find: 'consumer',
    payments: 'consumer',
    consumer_howto: 'consumer',
    order_howto: 'consumer',
    restaurant_assistant: 'consumer',
    example_menu: 'commercial',
    pricing: 'commercial',
    register: 'commercial',
    feature: 'commercial',
    assistant_info: 'commercial',
    merchant_ops: 'admin',
    merchant_report: 'admin',
    merchant_diag: 'admin',
    merchant_access: 'admin',
    merchant_account: 'admin',
    order_issue: 'support',
    link_broken: 'support',
    support_info: 'support',
    sensitive: 'support',
  };
  const intentByTopic: Partial<Record<CentralTopic, WaMasterIntent>> = {
    search_food: 'consumer.search',
    browse_directory: 'consumer.search',
    menu_of: 'consumer.search',
    contact_of: 'consumer.search',
    hours_of: 'consumer.hours',
    open_now: 'consumer.hours',
    delivery_find: 'consumer.delivery',
    payments: 'consumer.search',
    consumer_howto: 'consumer.order_help',
    order_howto: 'consumer.order_help',
    order_issue: 'consumer.order_help',
    restaurant_assistant: 'consumer.search',
    pricing: 'commercial.pricing',
    register: 'commercial.register',
    feature: 'commercial.info',
    assistant_info: 'commercial.info',
    example_menu: 'commercial.info',
    merchant_ops: 'admin.settings',
    merchant_report: 'admin.view_menu',
    merchant_diag: 'admin.view_menu',
    merchant_access: 'admin.settings',
    merchant_account: 'admin.settings',
    support_info: 'support.question',
    sensitive: 'support.question',
    link_broken: 'support.issue',
    greeting: 'greeting',
  };
  return {
    replies,
    toolsUsed: [...new Set(['brain', ...c.tools])],
    specialist: specialistByTopic[topic] ?? 'orchestrator',
    intent: intentByTopic[topic] ?? 'unknown',
    topic,
    ...extra,
    ...(footer ? { footer } : {}),
    // Numbers are only valid for the reply that offered them: any other reply clears them.
    memoryPatch: {
      ...(extra.memoryPatch ?? { menuId: null, menuProfile: null }),
      quickOptions: quick?.length ? { atMs: c.nowMs, options: quick.slice(0, QUICK_MAX) } : null,
    },
  };
}

function askName(c: Ctx, topic: CentralTopic, prompt: string): BrainResult {
  return reply(c, topic, [prompt], {
    memoryPatch: {
      brainPending: { kind: 'name', topic, atMs: c.nowMs },
    },
  });
}

function askZone(c: Ctx, topic: CentralTopic, prompt: string, extra: Partial<WaMasterBrainPending> = {}): BrainResult {
  return reply(c, topic, [prompt], {
    memoryPatch: {
      brainPending: { kind: 'zone', topic, atMs: c.nowMs, ...extra },
    },
  });
}

/** Restaurant by name through the real directory. */
async function findByName(
  c: Ctx,
  name: string,
): Promise<{ card: WaMasterDiscoveryCard | null; options: WaMasterDiscoveryCard[]; ok: boolean }> {
  const { ok, cards } = await dirSearch(c, 'search_restaurants', { query: name, limit: 8 });
  return { card: matchCard(cards, name), options: cards, ok };
}

async function restaurantFlow(c: Ctx, topic: CentralTopic, name: string | null): Promise<BrainResult> {
  const prompts: Partial<Record<CentralTopic, string>> = {
    menu_of: '¡Claro! Dime el nombre del restaurante (y la ciudad si la sabes) y te paso el enlace correcto de su menú.',
    contact_of:
      'Te lo consigo. Dime el nombre exacto del negocio (y la ciudad) para estar seguro de que es el correcto, y te paso lo que tenga publicado.',
    hours_of: 'Claro, reviso el horario que el restaurante tenga registrado. ¿Cuál local es y en qué ciudad está?',
    payments: 'Reviso los métodos de pago que tenga publicados. ¿De qué restaurante hablamos?',
    restaurant_assistant: '¡Claro! ¿Con cuál restaurante quieres hablar? Dime el nombre y te conecto con su asistente si lo tiene activo.',
  };
  if (!name) {
    const last = c.memory.summary.lastRestaurants || [];
    const active = activeRef(c);
    if (active) {
      name = active.nombre;
    } else if (last.length === 1) {
      name = last[0].nombre;
    } else {
      return askName(c, topic, prompts[topic] || prompts.menu_of!);
    }
  }
  const found = await findByName(c, name);
  if (!found.ok) {
    return reply(c, topic, [
      'Ahora mismo no logro consultar el directorio. Intenta de nuevo en un momento, o si prefieres escribe *asesor* y te ayuda una persona.',
    ]);
  }
  if (!found.card) {
    if (found.options.length > 1) {
      return reply(
        c,
        topic,
        [
          P(
            `Encontré varios parecidos a *${name}*:`,
            bulletList(found.options, c.config),
            '¿Cuál es? Dime el nombre y te lo paso.',
          ),
        ],
        { memoryPatch: { lastRestaurants: toRefs(found.options, c.config) } },
      );
    }
    return reply(
      c,
      topic,
      [
        P(
          `No encuentro *${name}* en el directorio de ${BRAND}. Puede que no esté registrado, o que lo tengas con otro nombre.`,
          '¿Me confirmas el nombre exacto o la ciudad? También puedo mostrarte qué restaurantes sí tenemos.',
        ),
      ],
      { memoryPatch: { brainPending: { kind: 'name', topic, atMs: c.nowMs } } },
    );
  }
  const card = found.card;
  const url = absMenu(card, c.config);
  const refs = toRefs([card], c.config);
  const patch = { lastRestaurants: refs, brainPending: null, activeRestaurant: refs[0] };

  if (topic === 'hours_of') {
    return reply(c, topic, [P(`*${card.nombre}*: ${openWord(card)}${card.openLabel ? ` (${card.openLabel})` : ''}.`, `Menú y datos publicados: ${url}`)], {
      memoryPatch: patch,
    });
  }
  if (topic === 'payments') {
    const channels = card.paymentChannels?.length ? card.paymentChannels.join(', ') : null;
    const cur = card.currencies?.length ? card.currencies.join(' / ') : null;
    return reply(
      c,
      topic,
      [
        channels || cur
          ? P(
              `*${card.nombre}* tiene publicado${channels ? `: ${channels}` : ''}${cur ? `. Monedas: ${cur}${card.acceptsVesBcv ? ' (bolívares a tasa BCV)' : ''}` : ''}.`,
              `Lo ves completo en su menú: ${url}`,
            )
          : P(`*${card.nombre}* no tiene métodos de pago publicados en el directorio.`, `Revisa su menú o pregúntale directo: ${url}`),
      ],
      { memoryPatch: patch },
    );
  }
  if (topic === 'restaurant_assistant') {
    // Only open ?chatbot=1 when discovery already exposed a chatUrl (assistant active).
    if (!card.chatUrl) {
      return reply(
        c,
        topic,
        [
          P(
            `*${card.nombre}* no tiene el asistente virtual activo por ahora.`,
            `Aquí está su menú, donde también ves el contacto que publicaron: ${url}`,
          ),
        ],
        { memoryPatch: patch },
      );
    }
    const issued = await issueMasterHandoff({
      store: c.handoffStore,
      config: c.config,
      destination: 'commerce_chatbot',
      fromDigits: c.fromDigits,
      nowMs: c.nowMs,
      openChatbot: true,
      payload: buildHandoffContextFromMemory({
        memory: c.memory,
        identity: c.identity,
        text: c.text,
        intent: 'consumer.search',
        slug: card.slug,
        comercioId: card.id,
        profile: 'commerce',
        extra: { conversationHint: `Cliente desde WhatsApp central: ${c.text.trim().slice(0, 140)}` },
      }),
    });
    const assistantLive = issued?.openChatbot === true;
    const chat = issued?.url || null;
    if (issued?.url) c.tools.push('handoff_commerce_chatbot');
    if (!assistantLive) {
      return reply(
        c,
        topic,
        [
          P(
            `*${card.nombre}* no tiene el asistente virtual activo por ahora.`,
            `Aquí está su menú, donde también ves el contacto que publicaron: ${issued?.url || url}`,
          ),
        ],
        { memoryPatch: patch },
      );
    }
    return reply(
      c,
      topic,
      [
        chat
          ? P(
              `Dale, con *${card.nombre}* sí puedes hablar con su asistente virtual; responde con la información real de su menú.`,
              chat,
              `Si prefieres ver el menú directo: ${url}`,
            )
          : P(
              `*${card.nombre}* no tiene el asistente virtual activo por ahora.`,
              `Aquí está su menú, donde también ves el contacto que publicaron: ${url}`,
            ),
      ],
      { memoryPatch: patch },
    );
  }
  if (topic === 'contact_of') {
    const chat = await gatedChatUrl(card);
    return reply(
      c,
      topic,
      [
        P(
          `Aquí tienes *${card.nombre}*: ${url}`,
          `En su menú ves la ubicación y el contacto que el negocio publicó.${chat ? ` Y si prefieres preguntarle algo sobre sus platos, su asistente está aquí: ${chat}` : ''}`,
          'No comparto números que el negocio no haya hecho públicos.',
        ),
      ],
      { memoryPatch: patch },
    );
  }
  // menu_of: resolve first (what it sells, whether it reaches the person), the link after.
  return selectRestaurant(c, refs[0]);
}

async function foodFlow(c: Ctx, topic: 'search_food' | 'browse_directory' | 'open_now' | 'delivery_find', opts: {
  zone: string | null;
  category?: string | null;
  query?: string | null;
  label?: string | null;
  openOnly?: boolean;
  /** Where the person is (shared location or geocoded address): sort by distance. */
  geo?: { lat: number; lng: number; label?: string | null } | null;
  /**
   * A shared pin / coordinates are trusted. A place guessed from typed text is not: when
   * nothing sits within a sane distance of it we say so and do NOT remember that point.
   */
  geoTrusted?: boolean;
  /** Out-param: set when the (untrusted) point turned out to be far from every result. */
  probe?: { far: boolean };
}): Promise<BrainResult> {
  const { zone } = opts;
  // The place they described ("Los Palos Grandes, Caracas") is remembered to check coverage later,
  // and (when it is more than a bare city) used to sort by real distance.
  const cityList = c.tr.cities.length ? c.tr.cities : zone ? [zone] : [];
  const place = zone && !opts.geo ? extractPlaceText(c.text, cityList) : null;
  let geo = opts.geo ?? null;
  let placeGeo: Dest | null = null;
  if (!geo && place && !isBareCity(place, cityList)) {
    const p = await geocodeAddress(place);
    if (p) {
      geo = { lat: p.lat, lng: p.lng, label: place };
      placeGeo = { lat: p.lat, lng: p.lng, label: place, approx: 'place' };
    }
  }
  const args: Record<string, unknown> = { limit: 5 };
  if (zone) args.region = zone;
  if (geo) {
    args.lat = geo.lat;
    args.lng = geo.lng;
  }
  if (opts.category) args.category = opts.category;
  if (opts.query) args.query = opts.query;
  // A dish search must be backed by the menu: fetch more candidates + their product names,
  // then keep only restaurants that really list that dish (the directory ranks fuzzily).
  const dishQuery = !opts.category && opts.query ? opts.query : null;
  if (dishQuery || (opts.query && /pizza|pizzer/.test(fold(opts.query)))) {
    args.limit = 15;
    args.includeDishes = true;
  }
  const verify = (list: WaMasterDiscoveryCard[]) => {
    const checked = dishQuery
      ? list
          .map((card) => ({ ...card, matchedDish: dishEvidence(card, dishQuery) }))
          .filter((card) => card.matchedDish)
      : list;
    return withoutFalsePizza(checked, opts.query ?? null).slice(0, 5);
  };
  const tool = opts.openOnly ? 'filter_restaurants' : 'search_restaurants';
  if (opts.openOnly) args.openOnly = true;
  const first = await dirSearch(c, tool, args);
  const { ok } = first;
  let cards = verify(first.cards);
  let zoneMiss = false;
  if (!ok) {
    return reply(c, topic, [
      'Ahora mismo no logro consultar el directorio. Intenta de nuevo en un momento, o escribe *asesor* y te ayuda una persona.',
    ]);
  }
  // Zone data is sparse: when the zone filter finds nothing, retry without it and be honest.
  if (!cards.length && zone && !opts.openOnly) {
    const { region: _drop, ...rest } = args;
    void _drop;
    const wide = await dirSearch(c, tool, rest);
    const verified = verify(wide.cards);
    if (wide.ok && verified.length) {
      cards = verified;
      zoneMiss = true;
    }
  }
  const offerText = wantsConfiguredOffer(c.text) ? c.text : wantsConfiguredOffer(String(opts.query || '')) ? String(opts.query) : '';
  if (offerText) {
    const configured = await configuredOffersReply(c, cards, offerText, geo ? { lat: geo.lat, lng: geo.lng } : null);
    if (configured) return configured;
  }

  const what = opts.label ? `*${opts.label}*` : 'lo que buscas';
  const where = zone ? ` en *${zone}*` : geo ? ' cerca de ti' : '';
  const orderNote = /\b(pedir|pido|pedido|ordenar)\b/.test(c.t)
    ? 'Los pedidos se hacen desde el menú de cada restaurante: ahí eliges y confirmas (delivery o retiro). Yo por aquí no tomo pedidos.'
    : null;
  const promoNote = /\bpromoci/.test(c.t)
    ? 'Las promociones las publica cada restaurante en su propio menú.'
    : null;
  const deliveryNote =
    topic === 'delivery_find'
      ? 'En el menú de cada uno ves si tiene delivery para tu zona y cuánto cuesta.'
      : null;

  if (!cards.length) {
    if (opts.openOnly) {
      return reply(c, topic, [
        P(
          `Ahora mismo no veo restaurantes abiertos${where} con horario confirmado. Algunos locales no tienen horario configurado.`,
          'Si quieres, dime qué se te antoja y busco igual.',
        ),
      ]);
    }
    const explore = (c.config.consumerAssistantUrl || 'https://elmenuxfa.com/asistente').trim();
    if (dishQuery) {
      return reply(
        c,
        topic,
        [
          P(
            `Busqué ${what}${where} en los menús publicados en ${BRAND} y no veo a ningún restaurante que lo tenga cargado ahora mismo 😕`,
            'Puede que alguno lo prepare y aún no lo haya subido. ¿Quieres que lo busque en otra ciudad o te sugiero algo parecido?',
          ),
        ],
        { memoryPatch: { zone, lastRestaurants: [] } },
      );
    }
    return reply(
      c,
      topic,
      [
        P(
          `No encontré ${what}${where} en el directorio de ${BRAND} por ahora.`,
          zone
            ? 'Puedo buscar en otra zona o con otro tipo de comida, ¿cuál probamos?'
            : 'Dime en qué ciudad estás o prueba con otro tipo de comida, y lo busco de nuevo.',
          `También puedes explorar con el asistente de descubrimiento: ${explore}`,
        ),
      ],
      { memoryPatch: { zone, lastRestaurants: [] } },
    );
  }

  const nearestKm = cards
    .map((r) => r.distanceKm)
    .filter((d): d is number => typeof d === 'number')
    .sort((a, b) => a - b)[0];
  // With something truly nearby, a shop in another city must not sit in a "cerca de ti" list.
  const droppedFar =
    Boolean(geo) && nearestKm != null && nearestKm <= MAX_SANE_DELIVERY_KM
      ? cards.filter((r) => typeof r.distanceKm === 'number' && r.distanceKm > MAX_SANE_DELIVERY_KM).length
      : 0;
  if (droppedFar) cards = cards.filter((r) => !(typeof r.distanceKm === 'number' && r.distanceKm > MAX_SANE_DELIVERY_KM));
  const refs = toRefs(cards, c.config);
  // Never let a partial page read as "that's all there is".
  const totalHere = !zoneMiss && !dishQuery && !droppedFar && first.total != null ? first.total : null;
  const hasMore = totalHere != null && totalHere > Math.min(cards.length, 5);
  const moreNote = hasMore ? `Hay ${totalHere} en total.` : null;
  const farAway = zoneMiss && nearestKm != null && nearestKm > MAX_SANE_DELIVERY_KM;
  // A point guessed from typed text that is nowhere near any result is most likely a wrong
  // place (a mis-heard voice note, a homonymous street): say so, never present it as "cerca de ti".
  const geoFar = Boolean(geo) && !zone && !opts.geoTrusted && nearestKm != null && nearestKm > MAX_SANE_DELIVERY_KM;
  if (opts.probe) opts.probe.far = geoFar;
  const intro = geoFar
    ? `Tomé *${geo!.label || 'ese lugar'}* como tu ubicación, pero lo más cercano que veo en ${BRAND} queda a unos ${Math.round(nearestKm!)} km, y eso no parece "cerca de ti" 🤔 Si ese lugar no es el correcto, te dejo igual lo que hay por si te sirve:`
    : farAway
    ? `No tengo ${what} confirmado en *${place || zone}*. Lo más cercano que veo en el directorio de ${BRAND} queda a unos ${Math.round(nearestKm!)} km, así que lo más probable es que no te llegue; te lo dejo por si te sirve:`
    : zoneMiss
    ? `No tengo confirmado ${what} específicamente en *${zone}*, pero esto es lo que hay en el directorio de ${BRAND} (revisa en cada menú si llegan a tu zona):`
    : opts.openOnly
    ? `Estos son los que veo abiertos${where}:`
    : opts.label
      ? `Encontré estas opciones de ${what}${where}:`
      : `Estos son algunos restaurantes${where}:`;
  const followZone = !zone && !geo && cards.length >= 5;
  const follow = geoFar
    ? 'Para afinarlo, escríbeme tu dirección con *sector y ciudad* (ej. «Av. Bolívar Norte, La Viña, Valencia»). En el celular también puedes enviar tu ubicación; en WhatsApp Web/PC escribe la dirección.'
    : followZone
    ? '¿En qué ciudad o zona estás? Así te filtro los más cercanos.'
    : cards.length
      ? PICK_HINT
      : 'Dime qué se te antoja (pizza, hamburguesas, arepas…) y lo afino.';
  return reply(
    c,
    topic,
    [
      P(
        intro,
        numberedCards(cards, hasMore),
        moreNote,
        orderNote,
        promoNote,
        deliveryNote,
        follow,
      ),
    ],
    {
      quickMemo: pickOptions(cards, hasMore),
      memoryPatch: {
        zone,
        lastRestaurants: refs,
        // A new list is a new context: the previous restaurant / product list no longer applies.
        activeRestaurant: refs.length === 1 ? refs[0] : null,
        lastMenuView: null,
        foodHint: opts.category ?? opts.query ?? null,
        task: {
          food: opts.category || opts.query || opts.label ? { category: opts.category ?? null, query: opts.query ?? null, label: opts.label ?? null } : null,
          zone,
          cheap: wantsCheap(c.t),
          delivery: wantsDeliveryFilter(c.t),
          excluded: [],
          op: 'search',
          investigated: [],
          lastSearch: { total: first.total ?? cards.length, complete: !(first.hasMore ?? false), shown: refs.length, atMs: c.nowMs },
          atMs: c.nowMs,
        },
        // A bare city never replaces the more precise place they already gave in that same city.
        ...(zone && (place || !(c.memory.summary.placeText && fold(c.memory.summary.placeText).includes(fold(zone))))
          ? { placeText: place ?? zone }
          : {}),
        ...(geo && !geoFar
          ? { geo: { lat: geo.lat, lng: geo.lng, label: geo.label ?? null, atMs: c.nowMs, ...(placeGeo ? { approx: 'place' as const } : {}) } }
          : {}),
        brainPending: geoFar
          ? {
              kind: 'zone',
              near: true,
              topic,
              category: opts.category ?? null,
              query: opts.query ?? null,
              openOnly: Boolean(opts.openOnly),
              atMs: c.nowMs,
            }
          : followZone
          ? {
              kind: 'zone',
              topic,
              category: opts.category ?? null,
              query: opts.query ?? null,
              openOnly: Boolean(opts.openOnly),
              atMs: c.nowMs,
            }
          : null,
      },
    },
  );
}

/** True when an earlier reply in this conversation already said "veo que X está registrado". */
function alreadyGreetedShop(c: Ctx): boolean {
  return (c.memory.turns || []).some((t) => t.role === 'assistant' && /est[aá] registrado con nosotros/i.test(t.text));
}

/** Deterministic rotation so repeated turns never read identical (the LLM composer varies further). */
function pickVariant(c: Ctx, options: string[]): string {
  const n = (c.memory.turns || []).length;
  return options[n % options.length];
}

async function merchantFlow(c: Ctx, domain: MerchantDomain, kind: 'ops' | 'report' | 'account' | 'diag'): Promise<BrainResult> {
  const copy = DOMAIN_COPY[domain] || DOMAIN_COPY.settings;
  const shop = pickShop(c);
  const topic: CentralTopic =
    kind === 'ops' ? 'merchant_ops' : kind === 'report' ? 'merchant_report' : kind === 'account' ? 'merchant_account' : 'merchant_diag';

  // "el link de mi panel" is the admin app, not the public menu (G-06).
  const wantsPanel =
    /\bpanel\b|\bapp\.elmenuxfa\b|\bmi (?:cuenta|sesion|dashboard)\b|\benlace de mi panel\b|\blink de mi panel\b/.test(c.t);
  if (domain === 'links' && wantsPanel) {
    const panelUrl = await businessHandoff(c, { intent: 'admin.settings', pendingOp: 'settings', shop });
    c.tools.push('panel_link');
    return reply(
      c,
      topic,
      [
        P(
          shop
            ? `Tu panel de *${shop.publicName}* está en https://app.elmenuxfa.com (inicias sesión con tu cuenta).`
            : 'Tu panel está en https://app.elmenuxfa.com.',
          panelUrl
            ? `Si prefieres, el asistente del negocio ya lleva lo que hablamos: ${panelUrl}`
            : 'Ahí ves pedidos, ventas y la configuración de tu negocio.',
        ),
      ],
      {
        memoryPatch: {
          ...(shop ? { selectedComercioId: shop.comercioId } : {}),
          activeService: 'admin',
          ...(panelUrl ? { lastHandoffUrl: panelUrl, lastHandoffAtMs: c.nowMs } : {}),
        },
        skipCompose: true,
      },
    );
  }

  // Real DB answer: public links are public data, safe to give for the linked shop.
  if (domain === 'links' && shop?.slug) {
    const links = buildPublicMenuLinks({ slug: shop.slug, siteBase: c.config.publicSiteUrl });
    c.tools.push('menu_links');
    return reply(
      c,
      topic,
      [
        P(
          `Vale, veo que *${shop.publicName}* está registrado con nosotros. Estos son tus enlaces:`,
          `• Menú público (compártelo por WhatsApp o Instagram): ${links.menuUrl}\n• Para tu código QR: ${links.qrUrl}\n• Para recibir pedidos: ${links.ordersUrl}`,
          'El QR y el enlace de pedidos llevan al mismo menú; el del QR solo marca que la visita vino del código.',
        ),
      ],
      { memoryPatch: { selectedComercioId: shop.comercioId } },
    );
  }

  const url = await businessHandoff(c, { intent: copy.intent, pendingOp: copy.pendingOp, shop });
  const memPatch: Partial<WaMasterSummary> = {
    ...(shop ? { selectedComercioId: shop.comercioId } : {}),
    activeService: 'admin',
    lastHandoffUrl: url ?? c.memory.summary.lastHandoffUrl ?? null,
    lastHandoffAtMs: url ? c.nowMs : c.memory.summary.lastHandoffAtMs,
    brainPending: url
      ? { kind: 'offer', topic, url, panelHint: copy.panel, atMs: c.nowMs }
      : null,
  };

  const intro = shop
    ? c.shops.length > 1
      ? `Vale, veo ${c.shops.length} negocios ligados a este número; sigo con *${shop.publicName}* (si es otro, dímelo).`
      : alreadyGreetedShop(c)
        ? pickVariant(c, [
            `Claro, seguimos con *${shop.publicName}*.`,
            `Listo, con *${shop.publicName}*.`,
            `Perfecto, vamos con eso para *${shop.publicName}*.`,
          ])
        : `Vale, veo que *${shop.publicName}* está registrado con nosotros.`
    : 'Por este número no veo un negocio registrado, así que por seguridad no puedo tocar nada sin verificarte.';

  if (kind === 'report') {
    return reply(
      c,
      topic,
      [
        P(
          intro,
          'Los pedidos y las ventas de tu negocio los consulto con tu sesión verificada: con solo el número de teléfono no puedo mostrarte cifras privadas.',
          url
            ? `Entra aquí con tu cuenta y pídelo directamente al asistente del negocio, que ya tiene tu solicitud: ${url}`
            : 'Entra a app.elmenuxfa.com y míralo en la sección de pedidos.',
        ),
      ],
      { memoryPatch: memPatch },
    );
  }

  if (kind === 'account') {
    const multi = /\b(otro local|dos|segundo|administrar|cambiar)\b/.test(c.t);
    const sub = /\b(vence|suscripcion|plan|membresia)\b/.test(c.t);
    const mail = /\bcorreo\b/.test(c.t);
    const names = c.shops.map((s) => `• ${s.publicName}`).join('\n');
    return reply(
      c,
      topic,
      [
        P(
          shop && multi && c.shops.length > 1
            ? `Vale, en este número veo estos negocios:\n${names}\n\nPuedo trabajar con cualquiera: dime cuál.`
            : intro,
          sub
            ? 'Tu plan y la fecha de vencimiento los muestro con tu sesión verificada, no solo con el teléfono.'
            : mail
              ? 'El correo de la cuenta lo cambias estando dentro de tu sesión; por seguridad no lo modifico por WhatsApp.'
              : multi
                ? 'Para vincular otro local a tu cuenta necesito que el sistema verifique que eres el dueño, así que se hace con tu sesión.'
                : 'Para revisar tu cuenta necesito que entres con tu sesión; por WhatsApp no pido ni recibo claves.',
          url
            ? `Continúa aquí con el contexto ya cargado: ${url}`
            : 'Entra a app.elmenuxfa.com.',
          'Si no logras resolverlo, escribe *asesor* y registro tu caso para que te contacte una persona.',
        ),
      ],
      { memoryPatch: memPatch },
    );
  }

  if (kind === 'diag') {
    let checkLine: string | null = null;
    if (shop?.slug && /\b(funcionando|visible|aparecen|pendiente|revisar)\b/.test(c.t)) {
      const { ok, cards } = await dirSearch(c, 'search_restaurants', { query: shop.slug, limit: 8 });
      const hit = cards.find((r) => r.slug === shop.slug) || null;
      if (ok && hit) {
        checkLine = `Revisé y *${hit.nombre}* aparece en el directorio público (${openWord(hit)}). Tu menú: ${absMenu(hit, c.config)}`;
      } else if (ok) {
        checkLine =
          'No te veo en el directorio público ahora mismo. Eso puede ser porque lo tienes oculto o aún sin publicar; el enlace directo de tu menú sí puede funcionar.';
      }
    }
    return reply(
      c,
      topic,
      [
        P(
          intro,
          checkLine,
          url
            ? `Para revisar productos, pendientes y configuración con tu cuenta, el asistente del negocio ya tiene tu caso: ${url}`
            : 'Para revisar el detalle de tu cuenta entra a app.elmenuxfa.com.',
          'Si algo sigue fallando, dime qué ves y lo escalo con una persona.',
        ),
      ],
      { memoryPatch: memPatch },
    );
  }

  // ops
  const withShop = url
    ? P(
        intro,
        `Para *${copy.need}* lo más fácil es hacerlo juntos en el asistente del negocio: ya tiene tu solicitud, inicia sesión aquí y lo resolvemos paso a paso:\n${url}`,
        `Si prefieres hacerlo tú, ${copy.panel}.`,
        shop ? null : 'Si aún no tienes negocio registrado, dime y te ayudo a empezar.',
      )
    : P(
        intro,
        `Para *${copy.need}*, ${copy.panel}.`,
        shop ? null : 'Si aún no tienes negocio registrado, dime y te ayudo a empezar.',
      );
  return reply(c, topic, [withShop], { memoryPatch: memPatch });
}

const GENERIC_PROSPECT_PROMPT =
  '¡Claro! Cuéntame qué tipo de negocio tienes y cómo recibes los pedidos hoy, así te explico qué herramientas de ElMenúXFA te sirven.';

async function featureFlow(c: Ctx, topic: CentralTopic): Promise<BrainResult> {
  const kb = matchFeature(c.text);
  if (kb) {
    return reply(c, topic, [
      P(kb.answer, '¿Tienes un negocio? Cuéntame de qué tipo y te digo cómo te encaja.'),
    ]);
  }
  return reply(c, topic, [GENERIC_PROSPECT_PROMPT]);
}

async function assistantInfo(c: Ctx): Promise<BrainResult> {
  const { cards } = await dirSearch(c, 'search_restaurants', { limit: 12 });
  let demo: { nombre: string; chatUrl: string } | null = null;
  for (const r of cards) {
    const chat = await gatedChatUrl(r);
    if (chat) {
      demo = { nombre: r.nombre, chatUrl: chat };
      break;
    }
  }
  return reply(c, 'assistant_info', [
    P(
      'Cada restaurante puede tener su asistente virtual: responde a los clientes con la información real del negocio (productos, precios, horarios) y los orienta para pedir. Funciona cuando el negocio lo tiene habilitado.',
      'Un menú digital muestra tu carta; el asistente además conversa con el cliente y resuelve dudas.',
      demo ? `Puedes probar uno real ahora: *${demo.nombre}* → ${demo.chatUrl}` : null,
      '¿Tienes un negocio y quieres uno?',
    ),
  ]);
}

async function exampleMenu(c: Ctx): Promise<BrainResult> {
  const { cards } = await dirSearch(c, 'search_restaurants', { limit: 5 });
  const card = cards[0];
  return reply(c, 'example_menu', [
    card
      ? P(
          `Claro, mira uno real funcionando: *${card.nombre}* → ${absMenu(card, c.config)}`,
          'Así lo ve tu cliente en su teléfono, sin descargar nada. ¿Te cuento cómo sería con tu negocio?',
        )
      : P('Aún no puedo mostrarte un ejemplo en vivo desde aquí.', GENERIC_PROSPECT_PROMPT),
  ]);
}

async function coverageFlow(c: Ctx): Promise<BrainResult> {
  const cities = c.tr.cities.length ? c.tr.cities.slice(0, 3) : [];
  if (!cities.length) {
    return reply(c, 'coverage', [
      P(
        `${BRAND} funciona por internet, no depende de una app. Lo que cambia es qué restaurantes hay en tu zona.`,
        '¿En qué ciudad estás? Reviso el directorio y te digo qué hay.',
      ),
    ], { memoryPatch: { brainPending: { kind: 'zone', topic: 'browse_directory', atMs: c.nowMs } } });
  }
  const lines: string[] = [];
  for (const city of cities) {
    const { ok, cards } = await dirSearch(c, 'search_restaurants', { region: city, limit: 5 });
    if (!ok) continue;
    lines.push(
      cards.length
        ? `• *${city}*: sí, tengo ${cards.length >= 5 ? 'varios' : cards.length} restaurante(s) en el directorio.`
        : `• *${city}*: por ahora no veo restaurantes registrados ahí.`,
    );
  }
  return reply(c, 'coverage', [
    lines.length
      ? P('Te cuento lo que veo en el directorio:', lines.join('\n'), '¿Quieres que te muestre las opciones de alguna zona?')
      : 'No logro consultar el directorio ahora mismo; intenta en un momento o escribe *asesor*.',
  ]);
}

function staticTopic(c: Ctx, topic: CentralTopic): BrainResult | null {
  const hasShops = c.shops.length > 0;
  switch (topic) {
    case 'greeting': {
      if (hasShops) {
        const n = c.shops[0].publicName;
        return reply(c, topic, [
          c.shops.length > 1
            ? `¡Hola! 👋 Veo ${c.shops.length} negocios ligados a este número. ¿Te ayudo con alguno o buscas comida?`
            : `¡Hola! 👋 Veo *${n}* ligado a este número. ¿Te ayudo con el negocio o buscas comida?`,
        ]);
      }
      return reply(c, topic, [`¡Hola! 👋 Soy el asistente de *${BRAND}*. ¿Qué hacemos hoy?`], { quick: GREETING_OPTIONS });
    }
    case 'thanks':
      return reply(c, topic, ['¡Con gusto! Si necesitas algo más, aquí estoy. 🙌']);
    case 'help':
      return reply(c, topic, [
        P(
          '¡Claro, con gusto! 🙌 Esto puedo hacer por ti:',
          hasShops
            ? 'Ayudarte con tu negocio, buscar comida cerca, mostrarte el menú de un restaurante o pasarte con una persona.'
            : 'Buscar comida cerca de ti, mostrarte el menú de un restaurante, registrar tu negocio o pasarte con una persona.',
          'Elige un número o cuéntame con tus palabras 👇',
        ),
      ]);
    case 'ack':
      return reply(c, topic, ['👌 Perfecto. ¿Qué quieres hacer ahora?']);
    case 'what_is':
      // Asked from the business side ("cómo funciona para mi negocio"): how it works, and where to go next.
      if (/\b(negocio|restaurante|local|comercio)\b/.test(c.t)) {
        return reply(c, topic, [
          P(PLATFORM_WHAT_IS, `*Así funciona:*\n${PLATFORM_HOW_IT_WORKS}`, 'Si quieres, lo vemos con precios o con un ejemplo real 👇'),
        ], { quick: [REGISTER_NEXT, PRICES_NEXT, EXAMPLE_NEXT, ADVISOR_OPTION] });
      }
      return reply(c, topic, [
        P(
          `¡Hola! Somos *${BRAND}*, una plataforma que ayuda a restaurantes y comercios a publicar su menú digital y recibir pedidos; y a los clientes a encontrar dónde pedir.`,
          PLATFORM_WHAT_IS.split('\n').slice(1).join(' ') || null,
          '¿Lo quieres usar como cliente o tienes un negocio?',
        ),
      ]);
    case 'who_are_you':
      return reply(c, topic, [
        `Soy el asistente virtual de *${BRAND}*: te ayudo a encontrar restaurantes y menús, y a resolver dudas de la plataforma. Si prefieres hablar con una persona, escribe *asesor*. ¿Qué necesitas?`,
      ]);
    case 'official_number':
      return reply(c, topic, [
        `Sí, este es el WhatsApp central de *${BRAND}* (elmenuxfa.com). Aquí te ayudo a buscar restaurantes, ver menús o conocer el servicio para tu negocio. ¿Qué necesitas?`,
      ]);
    case 'how_start': {
      const links = officialProspectLinks(c.config);
      // c.t is folded (no accents).
      if (/\b(privacidad|terminos|politica de privacidad)\b/.test(c.t)) {
        return reply(c, topic, [
          P(
            `Aquí tienes los documentos oficiales de *${BRAND}*:`,
            `• Privacidad: ${links.privacy}`,
            `• Términos: ${links.terms}`,
          ),
        ], { skipCompose: true });
      }
      if (/\b(apk|android|aplicacion android|descarg\w* (la )?(apk|app))\b/.test(c.t)) {
        return reply(c, topic, [
          P(
            'La app Android se descarga desde el sitio oficial (no uses APK de terceros):',
            links.androidApk,
            `También puedes empezar por la web: ${links.landing}`,
          ),
        ], { skipCompose: true });
      }
      if (/\b(iniciar sesion|inicio sesion|entrar al panel|ir al panel|mi panel|login)\b/.test(c.t)) {
        return reply(c, topic, [
          P(
            'Para iniciar sesión en el panel de tu negocio:',
            links.panel,
            `Si aún no tienes cuenta, regístrate aquí: ${links.register}`,
          ),
        ], { skipCompose: true });
      }
      if (/\b(landing|pagina (comercial|de negocios)|business\.elmenuxfa)\b/.test(c.t)) {
        return reply(c, topic, [
          P(
            'La página comercial de *elmenuxfa* para negocios está aquí:',
            links.landing,
            `Para crear tu cuenta: ${links.register}`,
          ),
        ], { skipCompose: true });
      }
      return reply(c, topic, [
        P(
          '¡Con gusto te oriento! Cuéntame qué necesitas:',
          '• si buscas comida, dime qué se te antoja y en qué ciudad estás;\n• si tienes un negocio, te explico cómo tener tu menú digital;\n• si ya estás registrado, dime con qué te ayudo.',
        ),
      ]);
    }
    case 'no_app':
      return reply(c, topic, [
        'No necesitas descargar ninguna aplicación ni crear una cuenta para ver menús: se abren desde el navegador de tu teléfono. Si quieres administrar un negocio, te indico el acceso.',
      ]);
    case 'vs_apps':
      return reply(c, topic, [
        `${BRAND} no es una app de delivery con repartidores propios: cada restaurante tiene su menú digital y gestiona sus pedidos (delivery o retiro). Tú entras al menú desde el navegador, sin descargar nada. ¿Buscas algún restaurante en particular?`,
      ]);
    case 'order_by_chat':
      return reply(c, topic, [
        P(
          'Por aquí no tomo pedidos: te ayudo a encontrar el restaurante y su menú, y el pedido lo haces ahí (delivery o retiro, según tenga activo).',
          'Dime qué se te antoja y en qué zona estás, y te paso opciones.',
        ),
      ]);
    case 'support_info':
      return reply(c, topic, [
        'Claro, puedo ayudarte por aquí. Y si necesitas atención de una persona, registro tu solicitud con el contexto de esta conversación y un asesor se comunica contigo lo antes posible. ¿Qué necesitas resolver?',
      ]);
    case 'sensitive':
      return reply(c, topic, [
        'Eso no lo puedo compartir: por privacidad no doy claves, códigos ni datos privados de otras personas o negocios. Si necesitas algo de tu propio negocio, entra a app.elmenuxfa.com con tu cuenta.',
      ]);
    case 'order_issue':
      return reply(c, topic, [
        P(
          'Lamento el inconveniente. Los pedidos los gestiona directamente cada restaurante: desde aquí no puedo ver, cancelar ni confirmar el estado de un pedido.',
          'Dime el nombre del restaurante y qué ocurrió; te paso su menú y su asistente o contacto publicado, y si no responden o es algo serio, registro tu caso para que te contacte un asesor.',
        ),
      ], { memoryPatch: { brainPending: { kind: 'name', topic: 'contact_of', atMs: c.nowMs } } });
    case 'link_broken':
      return reply(c, topic, [
        P(
          'Prueba abrirlo desde el navegador del teléfono (Chrome o Safari) en vez de dentro de otra app.',
          'Si sigue sin abrir, dime el nombre del restaurante y te paso el enlace actualizado.',
        ),
      ], { memoryPatch: { brainPending: { kind: 'name', topic: 'menu_of', atMs: c.nowMs } } });
    case 'order_howto':
      return reply(c, topic, [
        P(
          'Para pedir: abre el menú del restaurante, elige tus productos y completa el pedido ahí (delivery o retiro, según lo que tenga activo). Yo por aquí no tomo pedidos.',
          'Dime qué restaurante o qué comida quieres y te paso el enlace.',
        ),
      ]);
    case 'consumer_howto': {
      const t = c.t;
      let lead =
        'Eso depende de cada restaurante y se ve en su menú (opciones de los productos, notas del pedido, formas de pago y retiro o delivery).';
      if (/\b(bolivares|bs|tasa|precios)\b/.test(t)) {
        lead =
          'En el menú de cada restaurante ves los precios; si acepta bolívares, los muestra con la tasa que ese local tenga configurada (los que usan BCV la actualizan con la tasa del día).';
      } else if (/\b(compartir|familia|otra persona)\b/.test(t)) {
        lead = 'Sí, el menú es un enlace público: puedes reenviarlo por WhatsApp a quien quieras.';
      } else if (/\b(mismo|enviaron)\b/.test(t)) {
        lead =
          'El menú digital es el que el restaurante mantiene actualizado en la plataforma; si ves algo distinto al físico, dime el restaurante y lo confirmamos con ellos.';
      }
      return reply(c, topic, [
        P(lead, 'Dime cuál restaurante es y te paso su menú; si tiene asistente virtual, también puedes preguntarle ahí.'),
      ]);
    }
    case 'merchant_access':
      return null;
    default:
      return null;
  }
}

function pricingFlow(c: Ctx): BrainResult {
  const links = officialProspectLinks(c.config);
  // Kit = redirect to /kit (A488 / A494–A501). Never collect kit shipping or payment on WA.
  if (/\b(kit portamen|portamen[uú]|kit menu inteligente|kit men[uú] inteligente)\b/.test(c.t)) {
    return reply(c, 'pricing', [P(formatKitRedirect(links.kit, links.landing))], {
      skipCompose: true,
    });
  }
  const note = pricingNote(c.text);
  return reply(c, 'pricing', [
    P(note, formatPublishedPricing(c.config.businessLandingUrl), note ? ADVISOR_OFFER : null),
  ]);
}

function registerFlow(c: Ctx): BrainResult {
  const draft = c.memory.summary.signupDraft;
  const links = officialProspectLinks(c.config);
  if (draft?.businessName) {
    return {
      ...reply(c, 'register', []),
      delegate: { specialist: 'commercial', intent: 'commercial.register' },
    };
  }
  // "el link de registro y el del kit" → ambos canónicos; kit nunca se completa por WA.
  const wantsKit = /\b(kit|portamen)\b/.test(c.t);
  const wantsAdmin =
    /\bcambia(r)? (el |los |la )?(precio|precios)\b/.test(c.t) ||
    /\bsin cuenta\b/.test(c.t);
  return reply(
    c,
    'register',
    [
      P(
        wantsAdmin
          ? 'Para cambiar precios o gestionar el menú necesitas tu cuenta en el panel; desde este WhatsApp central no aplico cambios administrativos sin sesión verificada.'
          : '¡Excelente! Te ayudo a registrar tu negocio.',
        `El registro es aquí: ${links.register}`,
        wantsKit
          ? `Y el *Kit Portamenú* se pide en la web (sin datos de envío ni pago por este chat): ${links.kit}`
          : null,
        wantsAdmin
          ? `Panel: ${links.panel}`
          : 'Primero dime el nombre de tu negocio, qué tipo de comercio es y en qué ciudad funciona, y te indico los pasos.',
        /\b(hablar|persona|alguien)\b/.test(c.t) ? 'Y si prefieres que te explique una persona, escribe *asesor*.' : null,
      ),
    ],
    {
      memoryPatch: wantsAdmin
        ? { activeService: 'commercial' }
        : { pendingQuestion: 'business_name', activeService: 'commercial' },
      skipCompose: wantsKit || wantsAdmin,
      // The name is being asked: a number would mean nothing here, only the way back is offered.
      plain: !wantsAdmin,
    },
  );
}

/**
 * "Registrar un nuevo menú" from a number that already has a business. Guide only: the registration
 * itself happens in the web assistant with the owner's own session (this chat never creates anything).
 *  - start: ask which kind (same account / independent)
 *  - same_account: hand off to the web assistant with the request loaded (a second business in this account)
 *  - independent: the plain registration page, with no link to this number or account
 */
async function newMenuFlow(c: Ctx, kind: NewMenuTurn): Promise<BrainResult> {
  const shop = pickShop(c);
  const names = c.shops.map((s) => `*${s.publicName}*`).slice(0, 3).join(', ');

  if (kind === 'start') {
    return reply(
      c,
      'register',
      [
        P(
          '➕ ¡Claro! Te guío para registrar otro menú, igual que en la web.',
          `Puede ser:\n• *En tu misma cuenta*: un segundo negocio junto a ${names}. Puede usar este mismo WhatsApp u otro para los pedidos.\n• *Independiente*: otro número u otra cuenta, por ejemplo el negocio de otra persona. Queda totalmente separado.`,
          '¿Cuál prefieres?',
        ),
      ],
      { quick: [NEW_MENU_SAME, NEW_MENU_INDEPENDENT, ADVISOR_OPTION], memoryPatch: { activeService: 'commercial' } },
    );
  }

  if (kind === 'independent') {
    const links = officialProspectLinks(c.config);
    // The web assistant creates the account, the business and the menu inside its chat. It is a plain
    // link (no handoff code): the new business is not tied to this number or to this account.
    const assistant = c.config.businessAssistantUrl || links.panel;
    return reply(
      c,
      'register',
      [
        P(
          '🆕 Para un negocio independiente (otro número, otra cuenta o el menú de otra persona) el proceso es el mismo de la web:',
          `Hazlo con el asistente del negocio aquí: ${assistant}`,
          `O regístrate directo: ${links.register}`,
          'Crea la cuenta con *otro correo*; el WhatsApp para pedidos es el del nuevo negocio y no queda ligado a lo que ya tienes. Ahí mismo te voy pidiendo cada dato y armamos el menú con fotos o texto.',
          'Por seguridad, desde este chat no creo negocios. Si prefieres que te acompañe una persona, escribe *asesor*.',
        ),
      ],
      {
        quick: [
          { label: 'Hacerlo con el asistente del negocio 🤖', say: 'sí' },
          NEW_MENU_SAME,
          ADVISOR_OPTION,
        ],
        skipCompose: true,
        memoryPatch: {
          activeService: 'commercial',
          brainPending: { kind: 'offer', topic: 'register', url: assistant, panelHint: 'crea tu cuenta con otro correo en el asistente del negocio', atMs: c.nowMs },
        },
      },
    );
  }

  // same account
  const url = await businessHandoff(c, { intent: 'admin.settings', pendingOp: 'register_business', shop, hint: 'Registrar otro menú' });
  return reply(
    c,
    'register',
    [
      P(
        `🏪 ¡Perfecto! Para registrar otro menú en tu misma cuenta (junto a ${names}) entra al asistente del negocio: ahí lo creas con tu sesión segura, yo no creo negocios desde este chat.`,
        url
          ? `Ya lleva tu solicitud cargada: ${url}`
          : 'Entra a app.elmenuxfa.com con tu cuenta y dile *registrar otro negocio*.',
        'Te va pidiendo nombre, tipo de negocio, el WhatsApp para pedidos (puede ser este mismo número u otro) y la ciudad; después armas el menú con fotos o texto.',
      ),
    ],
    {
      quick: url ? [{ label: 'Abrir el asistente ➕', say: 'sí' }, { label: 'Prefiero hacerlo en el panel 🧭', say: 'lo hago yo' }, ADVISOR_OPTION] : [NEW_MENU_INDEPENDENT, ADVISOR_OPTION],
      skipCompose: true,
      memoryPatch: {
        activeService: 'admin',
        ...(shop ? { selectedComercioId: shop.comercioId } : {}),
        ...(url ? { lastHandoffUrl: url, lastHandoffAtMs: c.nowMs } : {}),
        brainPending: url
          ? { kind: 'offer', topic: 'register', url, panelHint: 'entra a app.elmenuxfa.com con tu cuenta y pide registrar otro negocio', atMs: c.nowMs }
          : null,
      },
    },
  );
}

/** "Tengo un negocio": the submenu with everything about the service. */
function businessMenuReply(c: Ctx): BrainResult {
  return reply(
    c,
    'business_menu',
    [P('🏪 ¡Genial! Te cuento lo que necesites de *ElMenúXFA* para tu negocio.', 'Elige una opción o cuéntame con tus palabras 👇')],
    { quick: BUSINESS_OPTIONS },
  );
}

type RenewKind = 'menu' | 'pay' | 'due' | 'change' | 'issue';

/** What about the plan: the clear cases by wording; anything else opens the "Mi plan" menu. */
function renewKind(t: string): RenewKind {
  if (/\b(problema|no (me )?(deja|funciona|aparece|se refleja|refleja|reconoce)|ya pague|pague|hice (el|mi) (pago|transferencia)|me cobraron|cobro (doble|repetido))\b/.test(t)) return 'issue';
  if (/\b(cancelar|cancelacion|dar de baja|darme de baja|cambiar|cambio|pausar|bajar)\b/.test(t)) return 'change';
  if (/\b(renov\w*|reactiv\w*|pagar|pago|abonar|vencio|vencida|vencido|acabo)\b/.test(t)) return 'pay';
  if (/\b(vence|vencimiento|fecha|corte|cuando|cuanto me queda|dias)\b/.test(t)) return 'due';
  return 'menu';
}

/**
 * Renew / pay / due date / change / payment problem. Honest by design: no plan data is shown from the phone
 * number alone (it needs the verified session), no payment is taken here, and anything the platform has not
 * published (cancellation terms, payment disputes) goes to a person.
 */
async function renewFlow(c: Ctx): Promise<BrainResult> {
  const kind = renewKind(c.t);
  const shop = pickShop(c);
  if (!shop) {
    return reply(
      c,
      'renew',
      [
        P(
          '💳 No veo un negocio ligado a este número, así que desde aquí no puedo ver ni mover un plan.',
          'Si ya eres cliente, entra a app.elmenuxfa.com con tu cuenta. Si no lo logras, o pagaste con otro número, una persona lo ubica y lo resuelve.',
          'Y si aún no tienes tu menú, te cuento cómo empezar.',
        ),
      ],
      { quick: [ADVISOR_OPTION, REGISTER_NEXT, PRICES_NEXT] },
    );
  }
  const seeMine: QuickOption = { label: 'Ver mi plan y vencimiento 📅', say: 'cuándo vence mi plan' };
  if (kind === 'menu') {
    return reply(c, 'renew', [P(`💳 *Mi plan* · *${shop.publicName}*`, '¿Qué necesitas?')], {
      quick: PLAN_OPTIONS,
      memoryPatch: { selectedComercioId: shop.comercioId },
    });
  }
  if (kind === 'change') {
    return reply(
      c,
      'renew',
      [
        P(
          `Para cambiar o cancelar el plan de *${shop.publicName}* lo confirma una persona según tu caso: no tengo publicadas las condiciones exactas y no quiero inventarlas.`,
          'Antes de eso puedes ver tu plan y tu fecha de corte con tu sesión.',
        ),
      ],
      { quick: [ADVISOR_OPTION, seeMine], memoryPatch: { selectedComercioId: shop.comercioId } },
    );
  }
  if (kind === 'issue') {
    return reply(
      c,
      'renew',
      [
        P(
          'Lamento el inconveniente 🙏 Un pago que no aparece o un cobro raro lo tiene que revisar una persona.',
          'Ten a mano la fecha, el monto y el método del pago; yo registro tu caso.',
        ),
      ],
      { quick: [ADVISOR_OPTION, seeMine], memoryPatch: { selectedComercioId: shop.comercioId } },
    );
  }
  // pay / due: the business assistant already carries the request, and shows the plan with the session.
  const url = await businessHandoff(c, { intent: 'admin.settings', pendingOp: 'membership', shop, hint: 'mi membresía' });
  const intro =
    kind === 'due'
      ? 'tu plan y la fecha de vencimiento los muestro con tu sesión verificada, no solo con el teléfono.'
      : 'tu plan lo ves y lo gestionas con tu sesión verificada, no solo con el teléfono.';
  return reply(
    c,
    'renew',
    [
      P(
        `💳 *${shop.publicName}*: ${intro}`,
        url
          ? `Tu asistente del negocio ya lleva lo que hablamos; ahí está *💳 Membresía* con tu plan, tu estado y tu fecha de corte: ${url}`
          : 'Entra a app.elmenuxfa.com y abre tu membresía.',
        'Si prefieres renovar con una persona, o tu pago no aparece, te conecto con un asesor.',
      ),
    ],
    {
      quick: url
        ? [
            { label: 'Abrir mi membresía 💳', say: 'sí' },
            { label: 'Prefiero hacerlo en el panel 🧭', say: 'lo hago yo' },
            ADVISOR_OPTION,
          ]
        : [ADVISOR_OPTION, PRICES_NEXT],
      skipCompose: true,
      memoryPatch: {
        selectedComercioId: shop.comercioId,
        activeService: 'admin',
        ...(url ? { lastHandoffUrl: url, lastHandoffAtMs: c.nowMs } : {}),
        brainPending: url
          ? { kind: 'offer', topic: 'renew', url, panelHint: 'entra a app.elmenuxfa.com con tu cuenta y abre tu membresía', atMs: c.nowMs }
          : null,
      },
    },
  );
}

/** "Cómo consigo más clientes": what the platform really gives (menu link, QR, orders, directory), no promises. */
function growFlow(c: Ctx): BrainResult {
  const shop = pickShop(c);
  if (shop?.slug) {
    const own = buildPublicMenuLinks({ slug: shop.slug, siteBase: c.config.publicSiteUrl });
    return reply(
      c,
      'grow',
      [
        P(
          `📣 Para que más gente conozca y pida en *${shop.publicName}*:`,
          `• Comparte tu menú por WhatsApp e Instagram: ${own.menuUrl}\n• Ponlo en tu local con tu QR: ${own.qrUrl}\n• Tu menú también puede aparecer en el directorio de ElMenúXFA, donde los clientes buscan dónde pedir.`,
          'Con promociones y productos en oferta le das más motivos para pedir.',
        ),
      ],
      {
        quick: [
          { label: 'Crear una promoción 🏷️', say: 'quiero crear una promoción' },
          { label: 'Kit Portamenú 📦', say: 'kit portamenú' },
          { label: 'Ver mi enlace y QR 🔗', say: 'cuál es el enlace de mi menú' },
          ADVISOR_OPTION,
        ],
        memoryPatch: { selectedComercioId: shop.comercioId },
      },
    );
  }
  return reply(
    c,
    'grow',
    [
      P(
        '📣 Esto es lo que ElMenúXFA te da para que más gente te encuentre y pida:',
        '• Un menú digital con enlace y *QR* para compartir en WhatsApp, Instagram y en tu local.\n• Pedidos con delivery o retiro desde ese mismo menú.\n• Aparecer en el directorio donde los clientes buscan dónde pedir (cuando tu menú está publicado).',
        'Puedes ver cómo luce uno real o empezar tu registro cuando quieras 👇',
      ),
    ],
    { quick: [REGISTER_NEXT, PRICES_NEXT, EXAMPLE_NEXT, { label: 'Kit Portamenú 📦', say: 'kit portamenú' }, ADVISOR_OPTION] },
  );
}

const GEO_TTL_MS = 6 * 60 * 60 * 1000;
const REST_PLURAL_RE = /\b(?:restaurantes|locales|negocios|sitios|lugares|comercios)\b/;
const NEAR_ME =
  /\b(cerca de mi|cerca de aqui|cerca de donde|cerca de casa|cerca de mi casa|por aqui cerca|cercan[oa]s?|mas cerca|mi zona|por mi zona|en mi zona|a mi alrededor|alrededor mio|por donde vivo|donde estoy|mi sector|por mi sector|cerquita)\b/;

const WRONG_LOCATION =
  /\b(no estoy (ahi|alli|en ese lugar)|(esa|esta|esa no es mi|esa no es la) ubicacion (no es|esta mal|es incorrecta|esta equivocada|incorrecta|equivocada)|ubicacion (incorrecta|equivocada|erronea)|me ubicaste mal|ubicame de nuevo|otra ubicacion|cambiar (mi )?ubicacion|esa no es mi ubicacion|ahi no vivo|ahi no estoy|no vivo ahi)\b/;

/** "Valencia" alone is a city answer for the legacy zone filter, not an address to geocode. */
function CITY_ONLY(t: string, cities: string[]): boolean {
  return cities.length > 0 && t.split(/\s+/).length <= 3 && !looksLikeAddress(t);
}

type Dest = { lat: number; lng: number; label?: string | null; approx?: 'city' | 'place' };

function recentGeo(c: Ctx): Dest | null {
  const g = c.memory.summary.geo;
  return g && c.nowMs - g.atMs <= GEO_TTL_MS ? g : null;
}

/**
 * Where the person is, for delivery coverage — most precise first: an address typed now, a
 * location shared recently, then the place they described earlier ("Los Palos Grandes, Caracas").
 * A place described in words is approximate and flagged so a fee is never presented as exact.
 */
async function resolveDest(c: Ctx): Promise<{ dest: Dest | null; fresh: boolean }> {
  if (looksLikeAddress(c.text)) {
    const p = await geocodeAddress(c.text);
    if (p) return { dest: p, fresh: true };
  }
  const g = recentGeo(c);
  if (g) return { dest: g, fresh: false };
  const place = c.memory.summary.placeText;
  if (place) {
    const p = await geocodeAddress(place);
    if (p) {
      const approx: 'city' | 'place' = isBareCity(place, extractCities(fold(place))) ? 'city' : 'place';
      return { dest: { lat: p.lat, lng: p.lng, label: place, approx }, fresh: true };
    }
  }
  return { dest: null, fresh: false };
}

function askLocation(
  c: Ctx,
  topic: 'search_food' | 'browse_directory' | 'open_now' | 'delivery_find',
  extra: Partial<WaMasterBrainPending> = {},
  label?: string | null,
): BrainResult {
  return reply(
    c,
    topic,
    [
      P(
        label
          ? `📍 Para decirte dónde conseguir *${label}* cerca de ti necesito saber dónde estás.`
          : '📍 Para mostrarte lo más cercano necesito saber dónde estás.',
        'Escríbeme tu dirección con *sector y ciudad* (ej. «Av. Bolívar Norte, La Viña, Valencia»). En el celular también puedes enviar tu ubicación (clip 📎 → *Ubicación*); en WhatsApp Web/PC escribe la dirección.',
      ),
    ],
    { memoryPatch: { brainPending: { kind: 'zone', near: true, topic, atMs: c.nowMs, ...extra } } },
  );
}

/**
 * Ask for the location at most ONCE (router on). If we already asked and the person still has not
 * given a place, asking again is a loop: show what exists, say plainly that it is not sorted by
 * distance, and offer to sort it later. The conversation moves forward instead of repeating itself.
 */
async function askLocationOnce(
  c: Ctx,
  topic: 'search_food' | 'browse_directory' | 'open_now' | 'delivery_find',
  extra: Partial<WaMasterBrainPending> = {},
  label?: string | null,
): Promise<BrainResult> {
  const prev = c.memory.summary.brainPending;
  const alreadyAsked = Boolean(c.router?.active && prev?.kind === 'zone' && prev.near && c.nowMs - prev.atMs <= BRAIN_PENDING_TTL_MS);
  if (!alreadyAsked) return askLocation(c, topic, extra, label);
  c.router?.audit?.({ kind: 'location_loop_broken', detail: { reason: 'asked_twice' } });
  const out = await foodFlow(c, topic, {
    zone: null,
    category: extra.category ?? prev?.category ?? null,
    query: extra.query ?? prev?.query ?? null,
    label: label ?? extra.query ?? prev?.query ?? null,
    openOnly: extra.openOnly ?? prev?.openOnly,
  });
  const note = 'Todavía no sé dónde estás, así que te muestro lo que hay sin ordenarlo por cercanía 📍. Cuando me escribas tu dirección (sector y ciudad) o me envíes tu ubicación lo ordeno por distancia.';
  if (out.replies[0]) out.replies = [P(note, out.replies[0]), ...out.replies.slice(1)];
  out.memoryPatch = { ...out.memoryPatch, brainPending: null };
  return out;
}

/** Restaurants sorted by distance from a point the person shared or typed. */
async function nearbyFlow(
  c: Ctx,
  point: { lat: number; lng: number; label?: string | null },
  pend: WaMasterBrainPending | null,
  trusted = false,
): Promise<BrainResult> {
  const topic = (['search_food', 'browse_directory', 'open_now', 'delivery_find'] as const).includes(
    pend?.topic as never,
  )
    ? (pend!.topic as 'search_food' | 'browse_directory' | 'open_now' | 'delivery_find')
    : 'browse_directory';
  const probe = { far: false };
  const out = await foodFlow(c, topic, {
    zone: null,
    category: pend?.category,
    query: pend?.query,
    label: pend?.query || pend?.category || null,
    openOnly: pend?.openOnly,
    geo: point,
    geoTrusted: trusted,
    probe,
  });
  // The point looked wrong (far from everything): keep the honest reply, remember nothing.
  if (probe.far) return out;
  const base = point.label ? `Listo, te ubiqué cerca de *${point.label}* 📍` : 'Listo, ya tengo tu ubicación 📍';
  if (out.replies[0]) out.replies = [P(base, out.replies[0]), ...out.replies.slice(1)];
  out.memoryPatch = {
    ...out.memoryPatch,
    geo: { lat: point.lat, lng: point.lng, label: point.label ?? null, atMs: c.nowMs },
  };
  return out;
}

/**
 * Location first: a food / delivery / "open now" search with no city in the message only
 * lists places once we know where the person is (recent share, address in the message),
 * otherwise we ask BEFORE showing anything that may be far away.
 */
async function locationGate(
  c: Ctx,
  topic: 'search_food' | 'open_now' | 'delivery_find',
  extra: Partial<WaMasterBrainPending>,
  label: string | null,
): Promise<BrainResult> {
  let geo = recentGeo(c);
  // Same guard as the zone-pending branch: do not geocode greetings / filler.
  if (!geo && looksLikeAddress(c.text) && looksLikePlaceAnswer(c.text)) {
    geo = await geocodeAddress(c.text);
  }
  if (!geo) return askLocationOnce(c, topic, extra, label);
  return nearbyFlow(c, geo, { kind: 'zone', near: true, topic, atMs: c.nowMs, ...extra });
}

/** The speaker declared they are the owner: switch role cleanly and offer next steps. */
async function ownerWelcome(c: Ctx): Promise<BrainResult> {
  const shop = pickShop(c);
  const url = await businessHandoff(c, { intent: 'admin.settings', pendingOp: 'admin_help', shop });
  return reply(
    c,
    'merchant_ops',
    [
      P(
        shop
          ? `Perfecto, seguimos con tu negocio *${shop.publicName}* 👍`
          : 'Perfecto, hablemos de tu negocio 👍 Por este número no veo un negocio registrado, pero te ayudo igual.',
        '¿Qué quieres hacer: precios, productos, agotados, horario, tasa, pedidos o tus enlaces? Cuéntame y lo resolvemos.',
        url
          ? `Si prefieres hacerlo directo en el chat de tu negocio, aquí lo tienes (ya sabe lo que hablamos):\n${url}`
          : null,
      ),
    ],
    {
      memoryPatch: {
        ...(shop ? { selectedComercioId: shop.comercioId } : {}),
        activeService: 'admin',
        lastRestaurants: [],
        zone: null,
        brainPending: url ? { kind: 'offer', topic: 'merchant_ops', url, atMs: c.nowMs } : null,
      },
    },
  );
}

// ---------------------------------------------------------------------------
// Photos / payment receipts
// ---------------------------------------------------------------------------

const OWNER_PHOTO_WORDS = /\b(producto|mi menu|mi negocio|mi restaurante|cambiar|cambia|actualiz|subir|sube|poner|pon|foto del|imagen del|logo)\b/;

/**
 * An inbound photo / PDF, already described by the vision model. Never pretends to verify a
 * payment; routes receipts to the restaurant and food photos to the real directory.
 */
async function imageFlow(c: Ctx, img: ImageTurn, params: BrainParams): Promise<BrainResult> {
  const readable = describeImageTurn(img);
  const cc: Ctx = { ...c, text: readable, t: fold(img.pie || '') };
  const owner = c.shops.length > 0;
  const last = c.memory.summary.lastRestaurants || [];
  const captionT = fold(img.pie || '');
  const rerun = (text: string) => runCentralBrainInner({ ...params, text });
  const prefixFirst = (out: BrainResult | null, intro: string): BrainResult | null => {
    if (out?.replies[0]) out.replies = [P(intro, out.replies[0]), ...out.replies.slice(1)];
    return out;
  };

  if (img.tipo === 'comprobante') {
    const bits = [
      img.monto && `por *${img.monto}*`,
      img.banco && `de *${img.banco}*`,
      img.referencia && `ref. ${img.referencia}`,
      img.fecha && `del ${img.fecha}`,
    ].filter(Boolean);
    const ack = bits.length
      ? `Recibí tu comprobante ${bits.join(', ')} 🧾`
      : 'Recibí tu imagen 🧾, pero no logro leer bien los datos del pago (monto, banco o referencia).';
    const honest =
      'Te aclaro algo: yo no recibo ni verifico pagos desde este chat; el comprobante lo confirma directamente el restaurante.';
    if (last.length === 1) {
      const r = last[0];
      const chat = await gatedChatUrl(r);
      return reply(cc, 'order_howto', [
        P(
          ack,
          honest,
          `Si es del pedido en *${r.nombre}*, mándaselo por su ${chat ? 'chat' : 'menú'} para que lo validen: ${chat || r.menuUrl}`,
          bits.length ? null : 'Si puedes, reenvíalo con mejor luz y sin recortes para que se lea bien.',
        ),
      ]);
    }
    if (owner && !last.length) {
      const shop = pickShop(cc);
      const url = await businessHandoff(cc, { intent: 'admin.settings', pendingOp: 'order_status', shop });
      return reply(
        cc,
        'merchant_ops',
        [
          P(
            ack,
            'Si eres el dueño y quieres revisar o confirmar el pago de un pedido, eso lo haces con la sesión de tu negocio (yo desde aquí no apruebo pagos).',
            url
              ? `Entra por aquí y dile al asistente qué pedido es; ya sabe lo que hablamos:\n${url}`
              : 'Entra a app.elmenuxfa.com → Pedidos para verlo.',
          ),
        ],
        { memoryPatch: { brainPending: url ? { kind: 'offer', topic: 'merchant_ops', url, atMs: c.nowMs } : null } },
      );
    }
    return reply(
      cc,
      'order_howto',
      [
        P(
          ack,
          honest,
          last.length > 1
            ? `¿Para cuál restaurante es? Estuvimos viendo ${last.map((r) => r.nombre).slice(0, 4).join(', ')}.`
            : '¿Para qué restaurante es el pago? Dime el nombre y te paso su chat para que se lo envíes.',
        ),
      ],
      { memoryPatch: { brainPending: { kind: 'name', topic: 'restaurant_assistant', atMs: c.nowMs } } },
    );
  }

  if (img.tipo === 'plato') {
    if (owner && (merchantish(captionT) || OWNER_PHOTO_WORDS.test(captionT))) {
      const out = await merchantFlow(cc, 'photo', 'ops');
      out.memoryPatch = { ...out.memoryPatch, lastRestaurants: [], zone: null };
      return out;
    }
    if (img.busqueda) {
      const out = await rerun(`donde venden ${img.busqueda}`);
      const hit = prefixFirst(out, `Por tu foto parece *${img.busqueda}* 😋`);
      if (hit) {
        if (owner && hit.replies[0]) {
          hit.replies = [P(hit.replies[0], 'Y si la foto es para un producto de tu negocio, dímelo y te paso al asistente del negocio.')];
        }
        return hit;
      }
    }
    return reply(cc, 'search_food', [
      P(
        `Qué rico se ve 😋${img.resumen ? ` (${img.resumen.toLowerCase().replace(/\.$/, '')})` : ''}`,
        '¿Quieres que te diga dónde conseguir algo así? Cuéntame qué plato es y desde dónde lo pides.',
      ),
    ]);
  }

  if (owner && (img.tipo === 'menu' || img.tipo === 'logo')) {
    const shop = pickShop(cc);
    const url = await businessHandoff(cc, { intent: 'admin.edit_product', pendingOp: 'edit_products', shop });
    return reply(
      cc,
      'merchant_ops',
      [
        P(
          img.tipo === 'menu'
            ? 'Veo la foto de un menú 📋 Si quieres cargarlo en tu negocio, el asistente del negocio lo lee y te ayuda a armar los productos.'
            : 'Veo un logo / imagen de marca 🎨 Para ponerlo en tu negocio, lo haces desde el asistente del negocio.',
          url ? `Entra por aquí y envíala allí; ya tiene el contexto:\n${url}` : 'Entra a app.elmenuxfa.com y súbela desde tu panel.',
        ),
      ],
      { memoryPatch: { brainPending: url ? { kind: 'offer', topic: 'merchant_ops', url, atMs: c.nowMs } : null } },
    );
  }

  // Anything else: what was typed with the photo drives the answer; otherwise describe and ask.
  if (img.pie) {
    const out = await rerun(img.pie);
    if (out) return out;
  }
  const seen = img.resumen ? `Veo ${img.resumen.charAt(0).toLowerCase()}${img.resumen.slice(1).replace(/\.$/, '')}.` : 'Recibí tu imagen.';
  if (img.tipo === 'menu') {
    return reply(cc, 'search_food', [
      P(
        'Veo la foto de un menú 📋 Desde una foto no armo pedidos.',
        'Si quieres, dime qué plato te interesa y te digo dónde conseguirlo, o dime el nombre del restaurante y te paso su menú digital.',
      ),
    ]);
  }
  return reply(cc, 'unknown', [
    P(`${seen} 📷`, '¿Qué necesitas con ella? Puedo ayudarte a buscar un plato o restaurante, o resolver algo de tu negocio si lo tienes registrado.'),
  ]);
}

function merchantish(t: string): boolean {
  return /\b(mi (negocio|menu|restaurante|producto|local)|producto|cambiar|actualiz|subir|sube)\b/.test(t);
}

// ---------------------------------------------------------------------------
// "¿Hacen delivery hasta mi casa y cuánto cobran?"
// ---------------------------------------------------------------------------

const DELIVERY_ASK =
  /\b(delivery|domicilio|a domicilio|envio|envios|reparto|repartidor|despacho|despachan|llevan|llegan|llega|mandan|traen|entregan|envian)\b/;
const DELIVERY_SPECIFIC =
  /(cuanto (cobra|cobran|cuesta|sale|es|me cobra|seria|me cobrarian)|cobran|cobra\b|tarifa|costo|precio|hacen|hace\b|tienen|tiene\b|llevan|llegan|llega\b|mandan|traen|entregan|envian|hasta (mi|donde|aqui|casa)|a mi (casa|zona|ubicacion|sector)|donde (estoy|me encuentro|vivo))/;
const DELIVERY_PRICE_ISH = /\b(cuanto|cobr\w*|tarifa|costo|precio|hasta (mi|donde|aqui|casa)|a mi (casa|zona|ubicacion))\b/;

export function isDeliveryQuestion(t: string): boolean {
  return DELIVERY_ASK.test(t) && DELIVERY_SPECIFIC.test(t);
}

const LOCATION_HOWTO =
  'escríbeme tu dirección con *sector y ciudad* (ej. «Av. Bolívar Norte, La Viña, Valencia»). En el celular también puedes enviar tu ubicación (clip 📎 → *Ubicación*); en WhatsApp Web/PC escribe la dirección';

/** Only advertise chatUrl when the shop assistant is still live (DB flag). */
async function gatedChatUrl(ref: {
  id: string;
  chatUrl?: string | null;
}): Promise<string | null> {
  if (!ref.chatUrl) return null;
  return (await commerceAssistantIsLive(ref.id)) ? ref.chatUrl : null;
}

/** The same link twice in a conversation reads like a bot: send it once, then just answer. */
function linkAlreadySent(c: Ctx, url: string): boolean {
  return (c.memory.turns || []).some((t) => t.role === 'assistant' && t.text.includes(url));
}

function activeRef(c: Ctx): WaMasterRestaurantRef | null {
  const a = c.memory.summary.activeRestaurant;
  if (!a?.id) return null;
  // Same TTL as the consumer task. A missing stamp is stale legacy state — never eternal.
  const at = c.memory.summary.activeAtMs;
  if (at == null || !Number.isFinite(at) || c.nowMs - at > ACTIVE_REF_TTL_MS) return null;
  return a;
}

/** Restaurants still on the table for this turn: fresh list + live active (TTL-aligned). */
function knownRefsOf(c: Ctx): WaMasterRestaurantRef[] {
  const active = activeRef(c);
  const last = c.memory.summary.lastRestaurants || [];
  const out: WaMasterRestaurantRef[] = [];
  const seen = new Set<string>();
  for (const r of [...last, ...(active ? [active] : [])]) {
    if (!r?.id || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

/** Everything on the table now plus restaurants shown earlier (the person may go back to one by name). */
function seenRefsOf(c: Ctx): WaMasterRestaurantRef[] {
  const out = knownRefsOf(c);
  const seen = new Set(out.map((r) => r.id));
  for (const r of c.memory.summary.seenRestaurants || []) {
    if (!r?.id || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

/**
 * "Quiero pedir en X": the order is placed on the restaurant's own menu, so hand the person over
 * with the conversation context (single-use code) instead of a generic "I don't take orders".
 * Only when the restaurant is unambiguous: named, the active one, or the only one on the table.
 */
const ORDER_NOW = /\b(hacer|realizar|armar|tomar|quiero|quisiera|listo para|ya)\b.{0,14}\b(el |mi |un |este )?pedido\b/;

async function orderRedirectFlow(c: Ctx, topic: CentralTopic): Promise<BrainResult | null> {
  const refs = knownRefsOf(c);
  const named = refs.filter((r) => mentionsRestaurant(c.t, r.nombre));
  const partial = named.length ? null : uniquePartialMatch(refs, c.t);
  const ref = named.length === 1 ? named[0]! : named.length ? null : (partial ?? activeRef(c) ?? (refs.length === 1 ? refs[0]! : null));
  if (!ref && !named.length && refs.length > 1) {
    // Several restaurants on the table and none chosen: put them in front of the person (with the
    // link to each menu) and ask which, instead of explaining "how to order" again.
    const options = refs.slice(0, 5).map((r, i) => `${i + 1}. *${r.nombre}* — ${absMenu(r, c.config)}`);
    return reply(
      c,
      topic,
      [P('Perfecto, vamos a pedir 🙌 ¿En cuál de estos quieres hacerlo? Dime el nombre o el número y te llevo con lo que hablamos:', options.join('\n'))],
      { skipCompose: true },
    );
  }
  if (!ref) return null;
  const wantChatbot = Boolean(ref.chatUrl);
  const issued = await issueMasterHandoff({
    store: c.handoffStore,
    config: c.config,
    destination: 'commerce_chatbot',
    fromDigits: c.fromDigits,
    nowMs: c.nowMs,
    openChatbot: wantChatbot,
    payload: buildHandoffContextFromMemory({
      memory: c.memory,
      identity: c.identity,
      text: c.text,
      intent: 'consumer.order_help',
      slug: ref.slug,
      comercioId: ref.id,
      profile: 'commerce',
      extra: { conversationHint: `Cliente desde WhatsApp central quiere pedir: ${c.text.trim().slice(0, 140)}` },
    }),
  });
  if (issued?.url) c.tools.push('handoff_commerce_chatbot');
  const openChatbot = issued?.openChatbot === true;
  // Never fall back to directory chatUrl — it can still carry ?chatbot=1 when the shop is off.
  const link = issued?.url || absMenu(ref, c.config);
  return reply(
    c,
    topic,
    [
      P(
        openChatbot
          ? `Para pedir en *${ref.nombre}* lo haces desde su menú: eliges tus productos y confirmas ahí (delivery o retiro). Yo por aquí no tomo el pedido, pero ya te llevo con lo que hablamos:`
          : `Para pedir en *${ref.nombre}* lo haces desde su menú: eliges tus productos y confirmas ahí (delivery o retiro). Yo por aquí no tomo el pedido; aquí tienes su menú:`,
        link,
      ),
    ],
    { memoryPatch: { activeRestaurant: ref, lastRestaurants: keepList(c, ref), brainPending: null }, skipCompose: true },
  );
}

/** Keeps the list the person is choosing from; only replaces it when the ref is not in it. */
function keepList(c: Ctx, ref: WaMasterRestaurantRef): WaMasterRestaurantRef[] {
  const last = c.memory.summary.lastRestaurants || [];
  return last.some((r) => r.id === ref.id) ? last : [ref];
}

function geoPatchOf(c: Ctx, dest: Dest | null, fresh: boolean): Partial<WaMasterSummary> {
  return dest && fresh
    ? { geo: { lat: dest.lat, lng: dest.lng, label: dest.label ?? null, atMs: c.nowMs, ...(dest.approx ? { approx: dest.approx } : {}) } }
    : {};
}

async function deliveryFlow(
  c: Ctx,
  ref: WaMasterRestaurantRef,
  dest: Dest | null,
  opts: { fresh: boolean; ageNote?: boolean; pendingTopic?: string },
): Promise<BrainResult> {
  const load = c.loadShopDelivery ?? loadShopDeliveryFromDb;
  let info = null as Awaited<ReturnType<LoadShopDelivery>>;
  try {
    info = await load(ref.id);
  } catch {
    info = null;
  }
  c.tools.push('delivery_quote');
  const base = { lastRestaurants: keepList(c, ref), activeRestaurant: ref };
  if (!info) {
    return reply(
      c,
      'delivery_find',
      [
        P(
          `Ahora mismo no logro leer la configuración de delivery de *${ref.nombre}* 😕`,
          `Míralo directo en su menú (ahí ves si llega a tu zona y cuánto cuesta): ${ref.menuUrl}`,
        ),
      ],
      { skipCompose: true, memoryPatch: { ...base, brainPending: null } },
    );
  }
  // A whole city is too coarse to quote a fee, but it is enough to say "that is far away".
  const km = dest && info.origin ? haversineKm(info.origin, dest) : null;
  const tooCoarse = dest?.approx === 'city' && !(km != null && km > MAX_SANE_DELIVERY_KM);
  const effective = tooCoarse ? null : dest;
  const ans = describeDelivery({ ...info, nombre: info.nombre || ref.nombre }, effective);
  const geoPatch = geoPatchOf(c, dest, opts.fresh);
  const needLocationText =
    tooCoarse && dest?.label
      ? `Me dijiste *${dest.label}*, pero para confirmar si te llega y cuánto cuesta necesito algo más preciso: ${LOCATION_HOWTO}.`
      : `Para confirmarte si llega hasta donde estás y cuánto te costaría exactamente, ${LOCATION_HOWTO}.`;
  if (ans.needsLocation || tooCoarse) {
    return reply(
      c,
      'delivery_find',
      [P(...ans.lines, needLocationText)],
      {
        skipCompose: true,
        memoryPatch: {
          ...base,
          ...geoPatch,
          brainPending: { kind: 'delivery', comercioId: ref.id, topic: opts.pendingTopic ?? 'delivery_find', atMs: c.nowMs },
        },
      },
    );
  }
  const approxNote =
    dest?.approx === 'place' && dest.label
      ? `Lo calculé con la zona que me dijiste (*${dest.label}*), que es aproximada; si me das una dirección más precisa (${LOCATION_HOWTO}) lo afino.`
      : null;
  const alternatives = !ans.delivers && dest ? await alternativesNote(c, ref.id, dest) : null;
  return reply(
    c,
    'delivery_find',
    [
      P(
        ...ans.lines,
        approxNote,
        alternatives,
        opts.ageNote
          ? `Usé la ubicación que me compartiste antes; si ya no estás ahí, ${LOCATION_HOWTO} y lo recalculo.`
          : null,
        linkAlreadySent(c, ref.menuUrl)
          ? null
          : ans.delivers
            ? `Para pedir, entra a su menú: ${ref.menuUrl}`
            : `Si quieres, ves su menú aquí: ${ref.menuUrl}`,
      ),
    ],
    { skipCompose: true, memoryPatch: { ...base, brainPending: null, ...geoPatch } },
  );
}

/** Which restaurant a delivery question is about: named, or the one we were just talking about. */
async function resolveDeliveryShop(
  c: Ctx,
): Promise<{ ref?: WaMasterRestaurantRef; ambiguous?: WaMasterRestaurantRef[]; notFound?: string }> {
  const last = c.memory.summary.lastRestaurants || [];
  const mentioned = last.find((r) => mentionsRestaurant(c.t, r.nombre));
  if (mentioned) return { ref: mentioned };
  const active = activeRef(c);
  const name = c.tr.restaurantName;
  if (name) {
    const { card } = await findByName(c, name);
    if (card) return { ref: toRefs([card], c.config)[0] };
    // A capitalised place ("Los Palos Grandes") is not a restaurant: stay with the one we are on.
    if (!active) return { notFound: name };
  }
  if (active) return { ref: active };
  if (last.length === 1) return { ref: last[0] };
  if (last.length > 1) return { ambiguous: last };
  return {};
}

async function deliveryQuestionFlow(c: Ctx): Promise<BrainResult | null> {
  const found = await resolveDeliveryShop(c);
  if (found.notFound) {
    return reply(c, 'delivery_find', [
      P(
        `No ubico un restaurante llamado *${found.notFound}* en el directorio de ${BRAND} 🤔`,
        '¿Me confirmas el nombre exacto o la ciudad? Así reviso su delivery.',
      ),
    ], { memoryPatch: { brainPending: { kind: 'name', topic: 'delivery_find', atMs: c.nowMs } } });
  }
  if (found.ambiguous) {
    return reply(c, 'delivery_find', [
      P(
        `¿De cuál restaurante quieres saber el delivery? Estuvimos viendo ${found.ambiguous.map((r) => `*${r.nombre}*`).slice(0, 4).join(', ')}.`,
        'Dime el nombre y te digo si llega a tu zona y cuánto cobra.',
      ),
    ], { memoryPatch: { brainPending: { kind: 'name', topic: 'delivery_find', atMs: c.nowMs } } });
  }
  if (!found.ref) {
    if (!DELIVERY_PRICE_ISH.test(c.t)) return null; // generic "who has delivery": the directory flow answers
    return reply(c, 'delivery_find', [
      '¡Claro! Dime de qué restaurante quieres saber el delivery (nombre y ciudad si la sabes) y te digo si llega hasta donde estás y cuánto cobra 🛵',
    ], { memoryPatch: { brainPending: { kind: 'name', topic: 'delivery_find', atMs: c.nowMs } } });
  }
  // Where is the person? An address in this message, a recent share, or the place they described.
  const { dest, fresh } = await resolveDest(c);
  const g = c.memory.summary.geo;
  const ageNote = Boolean(dest && !fresh && g && c.nowMs - g.atMs > 30 * 60 * 1000);
  return deliveryFlow(c, found.ref, dest, { fresh, ageNote });
}

// ---------------------------------------------------------------------------
// The restaurant's real menu: cheapest, compare, price, total, budget, variants
// ---------------------------------------------------------------------------

/** Menu product view rides the same TTL as the active restaurant / task. */
const VIEW_TTL_MS = ACTIVE_REF_TTL_MS;
const MENU_PRESCREEN =
  /\b(barat\w*|economic\w*|menor precio|mas bajo|mas car\w*|costos|premium|total|subtotal|cuanto (cuesta|cuestan|vale|valen|sale|salen|seria|serian|me|son|es)|precio|precios|a como|valor|recomiend\w*|recomend\w*|aconsej\w*|sugier\w*|presupuesto|conviene|que (tienen|hay|venden|manejan|ofrecen)|menu|carta|categorias|opciones|agotad\w*|disponib\w*|tiene|tienen|hay|viene|vienen|sin |doble|extra|combo|tamano|sabor|primera|segunda|tercera|cuarta|quinta|esas|esos|todas|todos|suma|calcula\w*|cuenta|pagar\w*)\b|\b\d[\d.,]*\s*(mil|k|cop|usd|bs|pesos|dolares)\b|\btengo\s+\d/;

async function getSnapshot(c: Ctx, ref: WaMasterRestaurantRef): Promise<MenuSnapshot | null> {
  const load = c.loadPublicMenu ?? loadMenuSnapshotFromDb;
  try {
    const snap = await load(ref.slug || ref.id);
    if (snap) c.tools.push('menu_query');
    return snap;
  } catch {
    return null;
  }
}

/**
 * The person named a flavor, a size or an extra. Open the real menus and price that
 * combination. A size that is not in the product name is still a real option.
 * Returns null when this message is not that kind of request, or when no menu could be read.
 */
async function configuredOffersReply(
  c: Ctx,
  cards: WaMasterDiscoveryCard[],
  text: string,
  dest: { lat: number; lng: number } | null,
): Promise<BrainResult | null> {
  if (!wantsConfiguredOffer(text)) return null;
  let pool = cards;
  if (!pool.length) {
    const food = c.tr.food;
    const args: Record<string, unknown> = { limit: 12, includeDishes: true };
    if (food?.category) args.category = food.category;
    else if (food?.query) args.query = food.query;
    if (dest) {
      args.lat = dest.lat;
      args.lng = dest.lng;
    }
    const wide = await dirSearch(c, 'search_restaurants', args);
    if (!wide.ok) return null;
    pool = dropDistantFillers(withoutFalsePizza(wide.cards, food?.query ?? null), Boolean(dest)).slice(0, 8);
  }
  const hits: Array<{ card: WaMasterDiscoveryCard; snap: MenuSnapshot; offer: ConfiguredOffer }> = [];
  let loaded = 0;
  for (const card of pool.slice(0, 8)) {
    const ref = toRefs([card], c.config)[0];
    if (!ref) continue;
    const snap = await getSnapshot(c, ref);
    if (!snap) continue;
    loaded += 1;
    const offer = resolveConfiguredOffer(snap, text, null);
    if (offer.kind === 'none' || offer.kind === 'absent') continue;
    if (!offer.productId && !offer.ambiguous.length) continue;
    hits.push({ card, snap, offer });
  }
  if (!hits.length) {
    if (!loaded) return null;
    return reply(
      c,
      'search_food',
      [
        P(
          `Revisé los menús publicados y esa combinación no está cargada. No la voy a inventar.`,
          'Dime otro sabor o pídeme los tamaños de una pizza que sí esté en el menú.',
        ),
      ],
      { skipCompose: true, memoryPatch: { lastRestaurants: toRefs(pool, c.config) } },
    );
  }
  const priced = hits.filter((hit) => hit.offer.kind === 'configured' && hit.offer.price != null);
  const shown = (priced.length ? priced : hits).slice(0, 3);
  const lines: string[] = [];
  for (const hit of shown) {
    const km = typeof hit.card.distanceKm === 'number' ? hit.card.distanceKm : null;
    const far = km != null && km > MAX_SANE_DELIVERY_KM;
    lines.push(...offerLines(hit.snap, hit.offer));
    if (far) lines.push(`Queda a unos ${Math.round(km!)} km, así que lo más probable es que no te llegue con delivery desde ahí.`);
    else if (km != null && km > NEARBY_LOCALITY_KM) lines.push(`Está a unos ${Math.round(km)} km. Revisa en el menú si llegan hasta donde estás.`);
    if (shown.length === 1) lines.push(`🔗 ${absMenu(hit.card, c.config)}`);
    else lines.push('');
  }
  const one = shown.length === 1 ? shown[0] : null;
  const mem = one ? offerMemoryOf(one.offer) : null;
  const picks: QuickOption[] = one
    ? offerQuick(one.snap, one.offer)
    : shown.map((hit) => ({ label: `Ver ${hit.card.nombre}`, say: `el de ${hit.card.nombre}` }));
  return reply(c, 'menu_of', [P(...lines.filter((line, i, all) => line || i < all.length - 1))], {
    skipCompose: true,
    quick: picks,
    memoryPatch: {
      activeRestaurant: one ? toRefs([one.card], c.config)[0] : null,
      lastRestaurants: toRefs(shown.map((hit) => hit.card), c.config),
      lastMenuView: one
        ? {
            slug: one.snap.slug,
            category: one.offer.categoryName,
            productIds: one.offer.productId ? [one.offer.productId] : [],
            atMs: c.nowMs,
            ...(mem ? { offer: mem } : {}),
          }
        : null,
      brainPending: null,
    },
  });
}

function currentView(c: Ctx, snap: MenuSnapshot) {
  const v = c.memory.summary.lastMenuView;
  return v && v.slug === snap.slug && c.nowMs - v.atMs <= VIEW_TTL_MS ? v : null;
}

function menuReply(
  c: Ctx,
  ref: WaMasterRestaurantRef,
  lines: Array<string | null | undefined | false>,
  extraPatch: Partial<WaMasterSummary> = {},
  quick?: QuickOption[],
): BrainResult {
  return reply(c, 'menu_of', [P(...lines)], {
    skipCompose: true,
    ...(quick?.length ? { quick } : {}),
    memoryPatch: { activeRestaurant: ref, lastRestaurants: keepList(c, ref), brainPending: null, ...extraPatch },
  });
}

const HERE_NEXT = '¿Qué hacemos ahora?';

/**
 * Answers a question about the active restaurant's products from its real public menu.
 * Returns null when the message is not about products (the normal brain continues).
 */
async function menuTurn(c: Ctx, ref: WaMasterRestaurantRef): Promise<BrainResult | null> {
  const priorOffer = c.memory.summary.lastMenuView?.offer ?? null;
  // Short follow-ups ("dime las papas", "salchipapas") carry no prescreen word; parseMenuAsk decides.
  const short = c.t.split(/\s+/).filter(Boolean).length <= 6;
  if (!MENU_PRESCREEN.test(c.t) && !short && !looksLikeConfiguredOffer(c.text, Boolean(priorOffer))) return null;
  const snap = await getSnapshot(c, ref);
  if (!snap) {
    // Only complain when the message is clearly a price / product question.
    if (!/\b(barat|economic|total|precio|cuanto|recomiend|presupuesto|menu)\b/.test(c.t)) return null;
    return menuReply(c, ref, [
      `Ahora mismo no logro consultar el menú de *${ref.nombre}* para darte precios exactos 😕`,
      'Dame un momento y vuelve a preguntarme; si prefieres verlo tú, está aquí: ' + ref.menuUrl,
    ]);
  }
  const view = currentView(c, snap);
  let ask = parseMenuAsk(c.text, snap, view);
  // "¿es la más barata?" right after searching for hamburgers means the cheapest HAMBURGER, not the
  // cheapest item of the whole menu (a juice): what they were looking for is the default category.
  const lookingFor = c.memory.summary.foodHint;
  if ((ask.cheapest || ask.priciest) && !ask.categories.length && !ask.products.length && !view?.category && lookingFor) {
    const cats = matchCategories(snap, fold(lookingFor));
    if (cats.length) ask = { ...ask, categories: cats };
  }
  const variantQuestion = /\bagotad|\b(viene|vienen|puedo elegir|ingredientes?|que (carnes|sabores|opciones))\b/.test(c.t) && !/\b(grande|median[ao]|pequen[ao]|familiar|personal)\b/.test(c.t);
  if (!variantQuestion && !ask.cheapest && !ask.priciest && !ask.budget && !ask.recommend && !ask.total) {
    const offer = resolveConfiguredOffer(snap, c.text, view?.offer ?? priorOffer);
    if (offer.kind !== 'none') {
      const mem = offerMemoryOf(offer);
      return menuReply(c, ref, offerLines(snap, offer), {
        lastMenuView: {
          slug: snap.slug,
          category: offer.categoryName,
          productIds: offer.productId ? [offer.productId] : [],
          atMs: c.nowMs,
          ...(mem ? { offer: mem } : {}),
        },
      }, offerQuick(snap, offer));
    }
  }
  if (!isMenuAsk(ask, Boolean(view?.productIds.length))) return null;

  if (!snap.online) {
    return menuReply(c, ref, [
      `El menú de *${snap.nombre}* no está disponible ahora mismo (el negocio lo tiene en mantenimiento), así que no puedo darte precios confiables.`,
      'Prueba más tarde o escribe *asesor* si necesitas ayuda de una persona.',
    ]);
  }

  const cur = snap.currency;
  // They asked for delivery earlier in this search ("opciones con delivery"): totals include it.
  const wantsDelivery = ask.withDelivery || Boolean(taskOf(c)?.delivery);

  // Delivery fee for this order (needs where the person is).
  const quoteFor = async (subtotal: number) => {
    const { dest, fresh } = await resolveDest(c);
    const far = dest && snap.delivery.origin ? haversineKm(snap.delivery.origin, dest) : null;
    const coarse = dest?.approx === 'city' && !(far != null && far > MAX_SANE_DELIVERY_KM);
    const used = coarse ? null : dest;
    const quote = quoteShopDelivery(snap.delivery, used, subtotal, snap.convert);
    return { quote, dest: used, origDest: dest, fresh, coarse };
  };
  const patchView = (ids: string[], category: string | null, qty: Record<string, number>): Partial<WaMasterSummary> => ({
    lastMenuView: { slug: snap.slug, category, productIds: ids.slice(0, 12), qty, atMs: c.nowMs },
  });
  const placeLabel = (d: Dest | null) => (d?.label ? `*${d.label}*` : null);

  // ---- Budget / "which do you recommend" ----------------------------------------------
  if (ask.budget || ask.recommend) {
    const sel = selectProducts(snap, { ...ask, cheapest: false, priciest: false, products: [] }, view);
    const pool = sel.pool;
    const sorted = [...pool].sort((a, b) => a.price - b.price || a.nombre.localeCompare(b.nombre, 'es'));
    if (!ask.budget) {
      const cheap = sorted.slice(0, 3);
      return menuReply(
        c,
        ref,
        [
          `Para recomendarte bien en *${snap.nombre}* dime tu presupuesto (en ${cur}) y si es con delivery.`,
          cheap.length ? `Mientras tanto, lo más económico${sel.category ? ` de ${sel.category.nombre}` : ''}:\n${cheap.map((p) => productLine(snap, p)).join('\n')}` : null,
        ],
        patchView(cheap.map((p) => p.id), sel.category?.nombre ?? null, {}),
      );
    }
    let fee = 0;
    let feeNote: string | null = null;
    let pendingLoc = false;
    if (wantsDelivery || view) {
      const q = await quoteFor(ask.budget.amount);
      if (q.quote.kind === 'fee') {
        fee = q.quote.free ? 0 : q.quote.fee;
        feeNote = `Descontando el delivery${placeLabel(q.dest) ? ` hasta ${placeLabel(q.dest)}` : ''}: ${money(snap, fee)}.`;
      } else if (wantsDelivery) {
        const t = describeTotal(snap, computeTotals([]), q.quote, null);
        pendingLoc = t.needsLocation || q.coarse;
        feeNote = pendingLoc
          ? `Para descontar el delivery necesito saber dónde estás (${LOCATION_HOWTO}); por ahora lo calculo sin delivery.`
          : t.lines.filter((l) => !l.startsWith('Subtotal')).join('\n') || null;
      }
    }
    const plan = planBudget(snap, ask.budget, pool, fee, { withSide: /\b(bebida|bebidas|jugo|refresco|gaseosa|malta|combo|acompan\w*|papas)\b/.test(c.t) });
    if (plan.ok === false && plan.reason === 'currency') {
      return menuReply(c, ref, [
        `Tu presupuesto está en ${plan.budget.currency} pero este menú cobra en ${cur} y no tengo una tasa verificable para convertir, así que no voy a mezclar monedas.`,
        `¿Me lo dices en ${cur}?`,
      ]);
    }
    if (plan.ok === false) {
      return menuReply(
        c,
        ref,
        [
          `Con ${money(snap, ask.budget.amount)}${fee ? ` (menos ${money(snap, fee)} de delivery)` : ''} no alcanza ni para lo más barato${sel.category ? ` de ${sel.category.nombre}` : ''}: ${plan.cheapest ? productLine(snap, plan.cheapest) : 'no hay productos con precio'}.`,
          plan.needed ? `Necesitarías al menos ${money(snap, plan.needed)}${fee ? ' con el delivery' : ''}.` : null,
        ],
        patchView(plan.cheapest ? [plan.cheapest.id] : [], sel.category?.nombre ?? null, {}),
      );
    }
    const convNote =
      ask.budget.currency && ask.budget.currency !== cur
        ? `(Convertí tu presupuesto de ${ask.budget.currency} a ${cur} con la tasa del menú: ${money(snap, plan.available + fee)}.)`
        : null;
    const unspecified = !ask.budget.currency ? `Tomé tu presupuesto en ${cur}, la moneda de este menú.` : null;
    const picks = [plan.main, ...(plan.side ? [plan.side] : [])];
    const total = round(plan.main.price + (plan.side?.price ?? 0) + fee);
    return menuReply(
      c,
      ref,
      [
        convNote,
        unspecified,
        `Con ${money(snap, ask.budget.amount)} te recomiendo en *${snap.nombre}*:`,
        `${productLine(snap, plan.main)}${plan.side ? `\n${productLine(snap, plan.side)}   (bebida más económica)` : ''}`,
        `Eso suma ${money(snap, plan.main.price + (plan.side?.price ?? 0))}${fee ? ` + delivery ${money(snap, fee)} = ${money(snap, total)}` : ''}${plan.leftover > 0 ? `; te sobran ${money(snap, plan.leftover)}` : ''}.`,
        plan.alternatives.length ? `Si prefieres algo más ligero:\n${plan.alternatives.map((p) => productLine(snap, p)).join('\n')}` : null,
        feeNote,
      ],
      {
        ...patchView(picks.map((p) => p.id), sel.category?.nombre ?? null, {}),
        ...(pendingLoc ? { brainPending: { kind: 'delivery', comercioId: ref.id, topic: 'menu_total', atMs: c.nowMs } } : {}),
      },
    );
  }

  // ---- Products: cheapest / priciest / named / from the last list ---------------------
  const sel = selectProducts(snap, ask, view);

  const wordsInCategory = sel.source === 'category' && ask.optionWords.length > 0;
  if (
    (ask.availability || ask.list) &&
    (!sel.lines.length || wordsInCategory) &&
    (!ask.categories.length || wordsInCategory) &&
    !ask.cheapest &&
    !ask.priciest
  ) {
    // "¿tienen algo con pollo?", "¿viene sin cebolla?", "¿hamburguesa de pescado?": search
    // ingredients / options / names (inside the category when one was named).
    const words = ask.optionWords.filter((w) => w.length >= 3);
    const hits = words.length
      ? snap.products.filter(
          (p) =>
            (!ask.categories.length || ask.categories.some((cat) => cat.id === p.categoriaId)) &&
            words.every((w) => productMentions(p, w)),
        )
      : [];
    if (hits.length) {
      const top = hits.slice(0, 6);
      return menuReply(
        c,
        ref,
        [
          `Sí, en *${snap.nombre}* veo ${hits.length === 1 ? 'esto' : 'estas opciones'} con *${words.join(' ')}*:`,
          top.map((p) => productLine(snap, p)).join('\n'),
          hits.length > top.length ? `Y ${hits.length - top.length} más.` : null,
        ],
        patchView(top.map((p) => p.id), null, {}),
      );
    }
    if (words.length) {
      return menuReply(c, ref, [
        `No veo *${words.join(' ')}* en el menú publicado de *${snap.nombre}*. El menú público solo muestra lo que está disponible ahora, así que puede estar agotado o simplemente no lo manejan.`,
        'Si quieres, te muestro lo más parecido por categoría o por precio.',
      ]);
    }
  }

  if (!sel.lines.length) {
    if (ask.list || ask.categories.length === 0) {
      if (ask.list) {
        const cats = snap.categories.map((cat) => {
          const min = Math.min(...snap.products.filter((p) => p.categoriaId === cat.id && p.price > 0).map((p) => p.price));
          return `• ${cat.nombre} (${cat.count})${Number.isFinite(min) ? ` — desde ${money(snap, min)}` : ''}`;
        });
        return menuReply(c, ref, [`Esto tiene *${snap.nombre}* (precios en ${cur}):`, cats.join('\n'), 'Dime la categoría o lo que se te antoja y te muestro los productos con sus precios.']);
      }
    }
    return menuReply(c, ref, [
      `¿De cuáles productos de *${snap.nombre}* quieres que lo calcule? Dime el nombre, o pídeme «las más baratas» de una categoría y lo armo.`,
    ]);
  }

  const lines = sel.lines;
  const ids = lines.map((l) => l.product.id);
  const qty: Record<string, number> = {};
  for (const l of lines) if (l.qty !== 1) qty[l.product.id] = l.qty;
  const catLabel = sel.category ? ` de ${sel.category.nombre}` : '';
  const header =
    sel.source === 'cheapest'
      ? `Las ${lines.length === 1 ? 'más económica' : `${lines.length} más económicas`}${catLabel} en *${snap.nombre}* (precios en ${cur}):`
      : sel.source === 'priciest'
        ? `Las ${lines.length === 1 ? 'más cara' : `${lines.length} más caras`}${catLabel} en *${snap.nombre}* (precios en ${cur}):`
        : sel.source === 'category'
          ? `${sel.category?.nombre ?? 'Productos'} en *${snap.nombre}*, de menor a mayor (precios en ${cur}):`
          : `Esto es lo que dice el menú de *${snap.nombre}* (precios en ${cur}):`;
  const body = lines.map((l) => productLine(snap, l.product, l.qty)).join('\n');
  const tieNote = sel.ties.length
    ? `Ojo: ${sel.ties.slice(0, 3).map((p) => p.nombre).join(', ')} ${sel.ties.length > 1 ? 'cuestan' : 'cuesta'} lo mismo (${money(snap, lines[lines.length - 1].product.price)}), por si quieres cambiar.`
    : null;
  const fromNote = lines.some((l) => l.product.from)
    ? 'Los marcados «desde» cambian según lo que elijas dentro del producto.'
    : null;

  // Variants of the product(s) asked about.
  let optionsBlock: string | null = null;
  if (ask.availability && sel.source === 'named') {
    const blocks: string[] = [];
    // Several products are already listed with their price: only add the ones that have variants.
    const multi = lines.length > 1;
    for (const l of lines.slice(0, 3)) {
      const opts = describeProductOptions(snap, l.product).slice(0, 5);
      if (multi && !opts.length) continue;
      blocks.push(
        `*${l.product.nombre}* sí aparece disponible (${money(snap, l.product.price)}${l.product.from ? ' desde' : ''}).${opts.length ? `\n${opts.map((o) => `  – ${o}`).join('\n')}` : ' No tiene variantes ni extras configurados.'}`,
      );
    }
    optionsBlock = blocks.join('\n') || null;
    // "sin cebolla": answer from the product's own removable ingredients.
    const sin = /\bsin\s+([a-zñ ]{3,30}?)(?:\s+y\s|\s+por\b|[?.,]|$)/.exec(fold(c.text));
    if (sin) {
      const word = sin[1].trim();
      const removable = lines.filter((l) => l.product.removals.some((r) => fold(r).includes(word) || word.includes(fold(r))));
      const sinLine = removable.length
        ? `Sí puedes pedirlo *sin ${word}*: está entre lo que se puede quitar.`
        : `No veo *${word}* entre los ingredientes que se pueden quitar; si lo necesitas, déjalo anotado al pedir o pregúntale al local.`;
      optionsBlock = optionsBlock ? `${optionsBlock}\n${sinLine}` : sinLine;
    }
  }

  // Order total (+ delivery) — only when asked.
  let totalBlock: string[] | null = null;
  let pending: Partial<WaMasterSummary> = {};
  let approxNote: string | null = null;
  let askLocation: string | null = null;
  let altNote: string | null = null;
  const wantsTotal = ask.total || (wantsDelivery && !ask.price && !ask.availability) || (ask.total && wantsDelivery);
  if (wantsTotal || (ask.price && wantsDelivery)) {
    const totals = computeTotals(lines);
    if (wantsDelivery) {
      const q = await quoteFor(totals.subtotal);
      const quoteKind = q.coarse ? ({ kind: 'needs_location' } as const) : q.quote;
      const t = describeTotal(snap, totals, quoteKind, placeLabel(q.dest));
      totalBlock = t.lines;
      if (t.needsLocation) {
        askLocation =
          q.coarse && q.origDest?.label
            ? `Me dijiste *${q.origDest.label}*, pero para sumarte el delivery necesito algo más preciso: ${LOCATION_HOWTO}.`
            : `Para sumarte el delivery necesito saber dónde estás: ${LOCATION_HOWTO}.`;
        pending = { brainPending: { kind: 'delivery', comercioId: ref.id, topic: 'menu_total', atMs: c.nowMs } };
      }
      if (q.dest?.approx === 'place' && q.dest.label && t.total != null && q.quote.kind === 'fee') {
        approxNote = `La tarifa la calculé con la zona que me dijiste (*${q.dest.label}*), que es aproximada; si me das una dirección más precisa (${LOCATION_HOWTO}) puede variar.`;
      }
      Object.assign(pending, geoPatchOf(c, q.origDest, q.fresh));
      if (q.quote.kind === 'blocked' && q.dest) altNote = await alternativesNote(c, ref.id, q.dest);
    } else {
      totalBlock = describeTotal(snap, totals, null, null).lines;
      totalBlock.push(`Total estimado sin delivery: ${money(snap, totals.subtotal)}`);
      totalBlock.push('Si lo quieres con delivery, dime dónde estás y te lo sumo.');
    }
  }
  const orderLink =
    totalBlock && !linkAlreadySent(c, ref.menuUrl) ? `Cuando quieras pedirlo, desde su menú: ${ref.menuUrl}` : null;
  const closing = !totalBlock && !optionsBlock && sel.source !== 'named' ? HERE_NEXT : null;
  const nextActions: QuickOption[] | undefined = closing
    ? [
        { label: 'Total con delivery hasta mi zona 🛵', say: 'cuánto sería el total con delivery' },
        ...(snap.online ? [{ label: 'Hacer mi pedido 🛍️', say: 'quiero pedir' }] : []),
        { label: 'Ver otros restaurantes 🔄', say: 'muéstrame otros' },
      ]
    : undefined;

  return menuReply(
    c,
    ref,
    [
      header,
      body,
      tieNote,
      fromNote,
      optionsBlock,
      totalBlock ? totalBlock.join('\n') : null,
      approxNote,
      askLocation,
      altNote,
      totalBlock ? 'Es un cálculo con los precios publicados ahora mismo; el total final lo confirma el menú al pedir.' : null,
      orderLink,
      nextActions ? null : closing,
    ],
    { ...patchView(ids, sel.category?.nombre ?? lastCategoryOf(snap, lines), qty), ...pending },
    nextActions,
  );
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** We asked where the person is to add the delivery to the order we had listed: finish it. */
async function totalFromView(c: Ctx, ref: WaMasterRestaurantRef, point: Dest): Promise<BrainResult | null> {
  const snap = await getSnapshot(c, ref);
  const view = snap ? currentView(c, snap) : null;
  if (!snap || !view) return null;
  const lines = view.productIds
    .map((id) => snap.products.find((p) => p.id === id))
    .filter((p): p is MenuProduct => Boolean(p))
    .map((product) => ({ product, qty: view.qty?.[product.id] ?? 1 }));
  if (!lines.length) return null;
  const totals = computeTotals(lines);
  const quote = quoteShopDelivery(snap.delivery, point, totals.subtotal, snap.convert);
  const t = describeTotal(snap, totals, quote, point.label ? `*${point.label}*` : null);
  const body = lines.map((l) => productLine(snap, l.product, l.qty)).join('\n');
  return menuReply(
    c,
    ref,
    [
      `Listo, con tu ubicación el cálculo de *${snap.nombre}* (precios en ${snap.currency}):`,
      body,
      t.lines.join('\n'),
      t.total != null ? 'Es un cálculo con los precios publicados ahora mismo; el total final lo confirma el menú al pedir.' : null,
    ],
    geoPatchOf(c, point, true),
  );
}

/** The category shared by every shown product (so "las más baratas" later stays on topic). */
function lastCategoryOf(snap: MenuSnapshot, lines: Array<{ product: MenuProduct }>): string | null {
  const cats = new Set(lines.map((l) => l.product.categoria).filter(Boolean));
  return cats.size === 1 ? [...cats][0] : null;
}

/**
 * The person picked this restaurant: resolve first (what it sells, whether it can reach them),
 * links after. Answers the question in the same message when there is one.
 */
/**
 * What of THIS restaurant's menu did the person literally name? Validated against the menu
 * (nothing invented): products, or the category when they only named the kind of dish. A quantity
 * is kept only when a number literally precedes the word ("2 hamburguesas").
 */
/** Name ↔ dish kind: "QA Burger …" fits hamburguesas; "QA Pizza …" fits pizza. */
function restaurantNameFitsFood(nombreFold: string, foodFold: string): boolean {
  if (/(hamburg|burger)/.test(foodFold)) return /(burger|hamburg|smash|grill|toro)/.test(nombreFold);
  if (/pizza/.test(foodFold)) return /pizza/.test(nombreFold);
  if (/arepa/.test(foodFold)) return /arepa/.test(nombreFold);
  if (/empanad/.test(foodFold)) return /empanad/.test(nombreFold);
  return false;
}

function orderMentions(
  c: Ctx,
  snap: MenuSnapshot,
  opts: { mentionOnly?: boolean } = {},
): Array<{ name: string; qty: number; category?: true }> {
  const ask = parseMenuAsk(c.text, snap, null);
  // A product counts only if a WORD of its name (letters, not the quantity "2") is in the text.
  const base = (w: string) => w.replace(/(es|s)$/, '');
  const said = new Set(c.t.split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4).map(base));
  const named = ask.products.filter((p) =>
    fold(p.nombre).split(/[^a-z0-9ñ]+/).some((w) => w.length >= 4 && /[a-zñ]/.test(w) && said.has(base(w))),
  );
  if (named.length) {
    return named.slice(0, 5).map((p) => ({ name: p.nombre, qty: ask.qty[p.id] ?? 1 }));
  }
  // Categories only when the person literally named that kind of dish — never from foodHint alone
  // ("No quiero QA Pizza Palos" must not become "1 PIZZAS"; a directory search that says
  // "hamburguesas" is handled by planTurn before this continuity path).
  // "volvamos a las hamburguesas de X" talks ABOUT a category; only a quantity or an order verb orders it.
  const orderVerb = /\b(pido|pedir|quiero|ordenar|ordeno|dame|mandame|traeme|anota\w*|encarg\w*)\b/.test(c.t);
  return ask.categories
    .filter((cat) => {
      const word = fold(cat.nombre).split(/[^a-z0-9ñ]+/).find((w) => w.length >= 4);
      return Boolean(word && said.has(base(word)));
    })
    .slice(0, 3)
    .flatMap((cat) => {
      const word = fold(cat.nombre).split(/[^a-z0-9ñ]+/).find((w) => w.length >= 4)!;
      const stem = word.slice(0, Math.max(4, word.length - 2));
      // Digits or Spanish number words ("dos hamburguesas", "2 hamburguesas") — G-04 qty.
      const m = new RegExp(
        `\\b(\\d{1,2}|un|una|dos|tres|cuatro|cinco|seis)\\s+(?:\\w+\\s+)?${stem}`,
      ).exec(c.t);
      if (!m && !orderVerb && !opts.mentionOnly) return [];
      const raw = m?.[1] ?? '1';
      const qty = /^\d+$/.test(raw)
        ? Number(raw)
        : ({ un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 } as Record<string, number>)[raw] ?? 1;
      return [{ name: cat.nombre, qty: qty >= 1 && qty <= 30 ? qty : 1, category: true as const }];
    });
}

/** "Quiero pedir" while talking about one restaurant: take them to its menu/assistant with context. */
async function orderAtRestaurant(c: Ctx, ref: WaMasterRestaurantRef): Promise<BrainResult> {
  const wantChatbot = Boolean(ref.chatUrl);
  const issued = await issueMasterHandoff({
    store: c.handoffStore,
    config: c.config,
    destination: 'commerce_chatbot',
    fromDigits: c.fromDigits,
    nowMs: c.nowMs,
    openChatbot: wantChatbot,
    payload: buildHandoffContextFromMemory({
      memory: c.memory,
      identity: c.identity,
      text: c.text,
      intent: 'consumer.order_help',
      slug: ref.slug,
      comercioId: ref.id,
      profile: 'commerce',
      extra: {
        conversationHint: `Cliente desde WhatsApp central quiere pedir: ${c.text.trim().slice(0, 140)}`,
        openQuestions: ['¿Qué productos y cantidades?', '¿Delivery o retiro?'],
      },
    }),
  });
  if (issued?.url) c.tools.push('handoff_commerce_chatbot');
  const openChatbot = issued?.openChatbot === true;
  const link = issued?.url || ref.menuUrl;
  return reply(
    c,
    'order_howto',
    [
      P(
        openChatbot
          ? `🛍️ Listo, seguimos con *${ref.nombre}*. Ahí eliges, confirmas y pagas, y ya lleva lo que hablamos 👇`
          : `🛍️ Listo, seguimos con *${ref.nombre}*. En su menú eliges, confirmas y pagas 👇`,
        link,
      ),
    ],
    { skipCompose: true, memoryPatch: { activeRestaurant: ref, lastRestaurants: keepList(c, ref) } },
  );
}

async function selectRestaurant(c: Ctx, ref: WaMasterRestaurantRef): Promise<BrainResult> {
  const asked = await menuTurn(c, ref);
  if (asked) return asked;
  const snap = await getSnapshot(c, ref);
  // The category named now ("volvamos a las hamburguesas de X"), else what they were looking for,
  // becomes the default category ("las más baratas" = of the burgers).
  const hint = c.memory.summary.foodHint;
  const namedCatName = snap ? orderMentions(c, snap, { mentionOnly: true }).find((w) => w.category)?.name : undefined;
  const namedCat = snap && namedCatName ? snap.categories.find((cat) => cat.nombre === namedCatName) ?? null : null;
  const hintCat = namedCat ?? (snap && hint ? matchCategories(snap, hint)[0] : null);
  const patch: Partial<WaMasterSummary> = {
    activeRestaurant: ref,
    lastRestaurants: keepList(c, ref),
    lastMenuView: snap && hintCat ? { slug: snap.slug, category: hintCat.nombre, productIds: [], atMs: c.nowMs } : null,
    brainPending: null,
  };
  if (!snap) {
    const chat = await gatedChatUrl(ref);
    return reply(
      c,
      'menu_of',
      [
        P(
          `Perfecto, *${ref.nombre}*: ${ref.menuUrl}`,
          chat ? `Y su asistente virtual, por si quieres preguntarle algo: ${chat}` : null,
          'Ahí eliges tus productos y completas el pedido.',
        ),
      ],
      { skipCompose: true, memoryPatch: patch },
    );
  }
  // They picked the restaurant AND named what they want from its menu: keep both. The order is
  // completed in the restaurant's own assistant, which receives the restaurant, the items (validated
  // against the menu) and what they said, literally — not a new search from zero.
  const wanted = snap.online ? orderMentions(c, snap) : [];
  if (wanted.length) {
    const delivery = /\b(delivery|domicilio|envio|a domicilio)\b/.test(c.t);
    const wantChatbot = Boolean(ref.chatUrl);
    const issued = await issueMasterHandoff({
      store: c.handoffStore,
      config: c.config,
      destination: 'commerce_chatbot',
      fromDigits: c.fromDigits,
      nowMs: c.nowMs,
      openChatbot: wantChatbot,
      payload: buildHandoffContextFromMemory({
        memory: c.memory,
        identity: c.identity,
        text: c.text,
        intent: 'consumer.order_help',
        slug: ref.slug,
        comercioId: ref.id,
        profile: 'commerce',
        extra: {
          conversationHint: `Cliente desde WhatsApp central quiere pedir: ${c.text.trim().slice(0, 140)}`,
          items: wanted.map(({ name, qty }) => ({ name, qty })),
          openQuestions: delivery ? ['¿Delivery o retiro? Confirmar dirección'] : ['¿Delivery o retiro?'],
        },
      }),
    });
    if (issued?.url) c.tools.push('handoff_commerce_chatbot');
    const openChatbot = issued?.openChatbot === true;
    const link = issued?.url || ref.menuUrl;
    const where = openChatbot ? 'su asistente' : 'su menú';
    const summary = wanted
      .map((w) => (w.category ? `${w.qty} ${w.name} (cuál exactamente lo eliges en ${where})` : `${w.qty} ${w.name}`))
      .join(', ');
    return reply(
      c,
      'menu_of',
      [
        P(
          `🛍️ Perfecto, *${snap.nombre}*. Tengo anotado: ${summary}.`,
          openChatbot
            ? 'El pedido se confirma y se paga en su asistente (yo por aquí no tomo pedidos). Ya lleva lo que hablamos 👇'
            : 'El pedido se confirma y se paga en su menú (yo por aquí no tomo pedidos). Ya dejé lo que pediste listo 👇',
          link,
        ),
      ],
      { skipCompose: true, memoryPatch: patch },
    );
  }
  // Short menu preview: the first categories with their cheapest price, the rest only counted.
  const catLines = snap.categories.slice(0, 5).map((cat) => {
    const min = Math.min(...snap.products.filter((p) => p.categoriaId === cat.id && p.price > 0).map((p) => p.price));
    return `• ${cat.nombre}${Number.isFinite(min) ? ` (desde ${money(snap, min)})` : ''}`;
  });
  if (snap.categories.length > 5) catLines.push(`• y ${snap.categories.length - 5} más`);
  const addr = snap.delivery.address?.split('\n')[0]?.trim();
  // Is it even in the city they are searching? A directory FACT (its address), no delivery claim:
  // delivery is verified only when they ask for it.
  let farNote: string | null = null;
  const farAlt: string | null = null;
  const searchCity = taskOf(c)?.zone ?? c.memory.summary.zone ?? cityOfPlace(c.memory.summary.placeText);
  const shopCity = extractCities(fold(snap.delivery.address ?? ''))[0] ?? null;
  if (searchCity && shopCity && fold(searchCity) !== fold(shopCity)) {
    farNote = `⚠️ Ojo: *${snap.nombre}* queda en ${addr ?? shopCity}, y me dijiste que buscas en *${searchCity}*. Si prefieres, te muestro los de *${searchCity}*.`;
  }
  const catItems = namedCat
    ? snap.products
        .filter((p) => p.categoriaId === namedCat.id && p.price > 0)
        .sort((a, b) => a.price - b.price)
        .slice(0, 6)
    : [];
  const catBlock = catItems.length
    ? [`Sus *${namedCat!.nombre}*, de menor a mayor (precios en ${snap.currency}):`, ...catItems.map((p) => `• ${p.nombre} — ${p.from ? 'desde ' : ''}${money(snap, p.price)}`)].join('\n')
    : null;
  return reply(
    c,
    'menu_of',
    [
      P(
        `🍽️ *${snap.nombre}*${addr ? `\n_${addr}_` : ''}`,
        catBlock ?? (snap.categories.length ? `Su menú:\n${catLines.join('\n')}\n_Escribe una categoría para ver sus precios._` : null),
        farNote,
        farAlt,
        linkAlreadySent(c, ref.menuUrl) && !/\b(link|enlace|url|pagina|manda\w*|pasa\w*|enviame|ver (el )?menu)\b/.test(c.t)
          ? null
          : `🔗 Menú completo: ${ref.menuUrl}`,
      ),
    ],
    { skipCompose: true, quick: restaurantActions(snap), memoryPatch: patch },
  );
}

// ---------------------------------------------------------------------------
// The current search task: "tres opciones con delivery", "no quiero X", "empecemos de nuevo",
// "¿cuál es la más económica?". The LAST explicit intent decides; memory only fills the gaps.
// ---------------------------------------------------------------------------

type TaskFood = NonNullable<WaMasterTask['food']>;

const cityOfPlace = (place: string | null | undefined): string | null =>
  place ? extractCities(fold(place))[0] ?? null : null;

function taskOf(c: Ctx): WaMasterTask | null {
  return freshTask(c.memory.summary.task, c.nowMs);
}

/** The dishes of the wanted food in this menu: its category first, then dish words. No duplicates. */
function foodPool(snap: MenuSnapshot, food: TaskFood | null): MenuProduct[] {
  const priced = snap.products.filter((p) => p.price > 0);
  if (!food) return dedupeProducts(priced);
  const words = [food.label, food.category, food.query].filter(Boolean).join(' ');
  const cats = matchCategories(snap, words);
  if (cats.length) {
    const ids = new Set(cats.map((x) => x.id));
    return dedupeProducts(priced.filter((p) => p.categoriaId && ids.has(p.categoriaId)));
  }
  const ws = words.split(/\s+/).filter((w) => w.length >= 4);
  return dedupeProducts(priced.filter((p) => ws.some((w) => productMentions(p, w))));
}

const cheapestOf = (pool: MenuProduct[]): MenuProduct | null =>
  pool.length ? [...pool].sort((a, b) => a.price - b.price || a.nombre.localeCompare(b.nombre, 'es'))[0] : null;

const canDeliver = (q: ShopDeliveryQuote | null) => q?.kind === 'fee' || q?.kind === 'agreed';

type Candidate = {
  card: WaMasterDiscoveryCard;
  ref: WaMasterRestaurantRef;
  snap: MenuSnapshot | null;
  km: number | null;
  cheapest: MenuProduct | null;
  quote: ShopDeliveryQuote | null;
};

/** Real menu + real delivery rules of every candidate (nothing is guessed from the directory card). */
async function evaluateCandidates(
  c: Ctx,
  cards: WaMasterDiscoveryCard[],
  food: TaskFood | null,
  dest: Dest | null,
  opts: { quote?: boolean } = {},
): Promise<Candidate[]> {
  const coarse = dest?.approx === 'city';
  const withQuote = opts.quote !== false;
  return Promise.all(
    cards.map(async (card) => {
      const ref = toRefs([card], c.config)[0];
      const snap = await getSnapshot(c, ref);
      const cheapest = snap ? cheapestOf(foodPool(snap, food)) : null;
      const origin = snap?.delivery.origin ?? null;
      const km =
        typeof card.distanceKm === 'number'
          ? card.distanceKm
          : dest && !coarse && origin
            ? Math.round((haversineKm(origin, dest) ?? 0) * 10) / 10
            : null;
      const quote =
        snap && withQuote ? quoteShopDelivery(snap.delivery, coarse ? null : dest, cheapest?.price ?? 0, snap.convert) : null;
      return { card, ref, snap, km, cheapest, quote };
    }),
  );
}

function deliveryTag(x: Candidate): string {
  const q = x.quote;
  if (!q || !x.snap) return 'delivery: no pude leerlo ahora';
  switch (q.kind) {
    case 'fee':
      return q.free ? 'delivery gratis' : `delivery ${money(x.snap, q.fee)}`;
    case 'agreed':
      return 'delivery a convenir con el local';
    case 'none':
    case 'no_tariff':
      return 'sin delivery (solo retiro en el local)';
    case 'blocked':
      return 'no te llega (fuera de su zona de delivery)';
    case 'needs_location':
      return 'delivery: depende de tu ubicación exacta';
    default:
      return 'delivery: no pude verificarlo';
  }
}

const km1 = (km: number) => km.toFixed(1).replace('.', ',');

/** A single capitalised word after "en/por" ("en Altamira") — a neighbourhood, not a dish. */
function loosePlace(original: string): string | null {
  const m = /(?:^|\s)(?:en|por|desde|cerca de)\s+([A-ZÁÉÍÓÚÑ][\p{L}]{3,})\s*[.!?]*$/u.exec(original.trim());
  return m ? m[1] : null;
}

const hintFood = (hint: string | null | undefined): TaskFood | null => (hint ? { category: hint, query: null, label: hint } : null);

/** One short line for where a restaurant is ("Los Palos Grandes, Caracas"), never a whole address block. */
function shortPlace(zona: string | null | undefined): string | null {
  const first = (zona ?? '').split('\n')[0].trim();
  if (!first) return null;
  return first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first;
}

const refsOf = (cards: WaMasterDiscoveryCard[], config: WaMasterConfig, max = 12): WaMasterRestaurantRef[] =>
  cards.slice(0, max).map((r) => ({ id: r.id, slug: r.slug, nombre: r.nombre, menuUrl: absMenu(r, config), chatUrl: r.chatUrl ?? null }));

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** A place/geo only counts for a search in `zone` when it is inside that city (Caracas ≠ Maracaibo). */
function destFits(dest: Dest | null, zone: string | null): Dest | null {
  if (!dest || !zone || !dest.label) return dest;
  const lbl = fold(dest.label);
  const cities = extractCities(lbl);
  return cities.length && !cities.some((x) => fold(x) === fold(zone)) ? null : dest;
}

/** What else the directory has for this food OUTSIDE the searched city (names only, nothing is opened). */
async function otherCitiesNote(
  c: Ctx,
  food: TaskFood | null,
  zone: string,
  skipIds: Set<string>,
  excluded: string[],
  where: { lat: number; lng: number } | null = null,
): Promise<{ note: string; cards: WaMasterDiscoveryCard[] } | null> {
  if (!food) return null;
  const args: Record<string, unknown> = { limit: 30 };
  if (where) {
    args.lat = where.lat;
    args.lng = where.lng;
  }
  if (food.category) args.category = food.category;
  else if (food.query) {
    args.query = food.query;
    args.includeDishes = true;
  }
  const res = await dirSearch(c, 'search_restaurants', args);
  if (!res.ok) return null;
  const dishQuery = !food.category && food.query ? food.query : null;
  const extra = withoutFalsePizza(
    res.cards
      .map((card) => (dishQuery ? { ...card, matchedDish: dishEvidence(card, dishQuery) } : card))
      .filter((card) => (dishQuery ? card.matchedDish : true))
      .filter((card) => !skipIds.has(card.id) && !isExcluded(card.nombre, excluded)),
    food?.query ?? null,
  ).slice(0, 4);
  if (!extra.length) return null;
  const nearest = extra.map((x) => x.distanceKm).filter((d): d is number => typeof d === 'number').sort((a, b) => a - b)[0];
  const label = (x: WaMasterDiscoveryCard) => {
    const bits = [shortPlace(x.zona), typeof x.distanceKm === 'number' ? `a unos ${Math.round(x.distanceKm)} km` : null].filter(Boolean);
    return `*${x.nombre}*${bits.length ? ` (${bits.join(', ')})` : ''}`;
  };
  const note = P(
    `En otras zonas del directorio (fuera de *${zone}*) también hay: ${extra.map(label).join(', ')}.`,
    nearest != null && nearest > MAX_SANE_DELIVERY_KM
      ? 'Quedan demasiado lejos: lo más probable es que no te llegue con delivery desde ahí.'
      : null,
  );
  return { note, cards: extra };
}

/**
 * OPERATION A — find RESTAURANTS. Reads the real directory (every page when the request is
 * exhaustive), applies city / food / exclusions, and answers with names. Menus are opened only to
 * rank by price and delivery rules only to filter by delivery — and only when asked.
 * Returns null when the directory itself could not be read, so the classic flow can answer.
 */
async function searchFlow(c: Ctx, plan: TurnPlan): Promise<BrainResult | null> {
  const sum = c.memory.summary;
  const prev = plan.reset ? null : taskOf(c);
  const food: TaskFood | null = plan.food ?? prev?.food ?? (plan.reset ? null : hintFood(sum.foodHint));
  const zone = plan.zone ?? prev?.zone ?? sum.zone ?? cityOfPlace(sum.placeText) ?? null;
  const same = sameSearch(prev, food, zone);
  const cheap = plan.cheap || (same && Boolean(prev?.cheap));
  const delivery = plan.noDelivery ? false : plan.deliveryFilter || (same && Boolean(prev?.delivery));
  const excluded = [...new Set([...(same ? prev?.excluded ?? [] : []), ...(plan.exclusion?.names ?? [])])];
  const cities = zone ? [zone] : [];

  // Where: a place named now > a typed address > a recent share > the place described earlier.
  const named = extractPlaceText(c.text, cities) ?? loosePlace(c.text);
  let dest: Dest | null = null;
  let newPlace = false;
  if (named && !isBareCity(named, cities)) {
    const q = zone && !fold(named).includes(fold(zone)) ? `${named}, ${zone}` : named;
    const p = await geocodeAddress(q);
    if (p) {
      dest = { lat: p.lat, lng: p.lng, label: q, approx: 'place' };
      newPlace = true;
    }
  }
  if (!dest && looksLikeAddress(c.text)) {
    const p = await geocodeAddress(c.text);
    if (p) {
      dest = p;
      newPlace = true;
    }
  }
  if (!dest) dest = destFits(recentGeo(c), zone);
  if (!dest && sum.placeText && (!zone || fold(sum.placeText).includes(fold(zone)))) {
    const p = await geocodeAddress(sum.placeText);
    if (p) dest = { lat: p.lat, lng: p.lng, label: sum.placeText, approx: isBareCity(sum.placeText, cities) ? 'city' : 'place' };
  }
  if (!dest && named) {
    const p = await geocodeAddress(named);
    if (p) dest = { lat: p.lat, lng: p.lng, label: named, approx: 'city' };
  }
  const coarse = dest?.approx === 'city';

  // Delivery was asked for as a criterion but cannot be verified without a real position.
  if (delivery && (!dest || coarse)) {
    return askLocation(c, 'search_food', { category: food?.category ?? null, query: food?.query ?? null }, food?.label ?? null);
  }

  // 1. The real directory: city + food, page by page.
  const args: Record<string, unknown> = {};
  if (zone) args.region = zone;
  if (dest && !coarse) {
    args.lat = dest.lat;
    args.lng = dest.lng;
  }
  if (food?.category) args.category = food.category;
  if (food?.query) args.query = food.query;
  const dishQuery = !food?.category && food?.query ? food.query : null;
  if (dishQuery || (food?.query && /pizza|pizzer/.test(food.query))) args.includeDishes = true;
  const got = await collectDirectory(c, args, { exhaustive: plan.all, need: (plan.count ?? 5) + excluded.length + 4 });
  if (!got.ok) return null;
  const matched = dropDistantFillers(
    withoutFalsePizza(
      dishQuery
        ? got.cards.map((card) => ({ ...card, matchedDish: dishEvidence(card, dishQuery) })).filter((card) => card.matchedDish)
        : got.cards,
      food?.query ?? null,
    ),
    Boolean(zone || dest),
  );
  const droppedCards = matched.filter((card) => isExcluded(card.nombre, excluded));
  // "muéstrame otros" after a list: the next ones, not the same page again (not a lasting exclusion).
  const shownBefore =
    plan.others && !plan.exclusion && wantsOthers(c.t)
      ? new Set([...(same ? prev?.shownIds ?? [] : []), ...(sum.lastRestaurants || []).map((r) => r.id)])
      : null;
  const kept = matched.filter((card) => !isExcluded(card.nombre, excluded) && !shownBefore?.has(card.id));

  if (!plan.noProducts && wantsConfiguredOffer(c.text)) {
    const configured = await configuredOffersReply(c, kept, c.text, dest ? { lat: dest.lat, lng: dest.lng } : null);
    if (configured) return configured;
  }

  // 2. Only what was asked: prices to rank "económicos", delivery rules to keep "con delivery".
  const needMenus = cheap || delivery;
  type Row = Candidate;
  let rows: Row[];
  let window = kept;
  if (needMenus) {
    window = kept.slice(0, plan.all ? 24 : 16);
    const cands = await evaluateCandidates(c, window, food, dest, { quote: delivery });
    const pool = delivery ? cands.filter((x) => canDeliver(x.quote)) : cands;
    const rank = (x: Candidate) => (canDeliver(x.quote) ? 0 : x.quote?.kind === 'blocked' ? 3 : x.quote?.kind === 'none' || x.quote?.kind === 'no_tariff' ? 2 : 1);
    const byKm = (a: Candidate, b: Candidate) => (a.km ?? 1e9) - (b.km ?? 1e9);
    rows = [...pool].sort((a, b) => {
      if (cheap) return (a.cheapest?.price ?? 1e12) - (b.cheapest?.price ?? 1e12) || byKm(a, b);
      if (plan.recommend) return rank(a) - rank(b) || byKm(a, b);
      return byKm(a, b);
    });
  } else {
    rows = kept.map((card) => ({
      card,
      ref: refsOf([card], c.config)[0],
      snap: null,
      km: typeof card.distanceKm === 'number' ? card.distanceKm : null,
      cheapest: null,
      quote: null,
    }));
  }

  const limitN = plan.all ? 40 : plan.count ?? (plan.recommend ? 3 : 5);
  const shown = rows.slice(0, limitN);
  const foodName = food?.label ?? food?.query ?? food?.category ?? null;
  const what = foodName ? ` de *${foodName}*` : '';
  const where = zone ? ` en *${zone}*` : '';
  const placeLabel = dest?.label ? `*${dest.label}*` : null;
  const showPrices = cheap && !plan.noProducts;

  const task: WaMasterTask = {
    food,
    zone,
    cheap,
    delivery,
    excluded,
    op: 'search',
    investigated: [],
    lastSearch: { total: rows.length, complete: got.complete, shown: shown.length, atMs: c.nowMs },
    shownIds: [...new Set([...(shownBefore ?? []), ...shown.map((x) => x.card.id)])].slice(-60),
    atMs: c.nowMs,
  };
  const basePatch: Partial<WaMasterSummary> = {
    task,
    zone,
    activeRestaurant: null,
    activeAtMs: null,
    lastMenuView: null,
    brainPending: null,
    foodHint: food?.category ?? food?.query ?? null,
    lastRestaurants: refsOf(shown.map((x) => x.card), c.config),
    ...(newPlace && dest
      ? {
          geo: { lat: dest.lat, lng: dest.lng, label: dest.label ?? null, atMs: c.nowMs, ...(dest.approx ? { approx: dest.approx } : {}) },
          placeText: dest.label ?? null,
        }
      : {}),
  };
  const droppedNames = (plan.exclusion?.names ?? []).map((nm) => {
    const known = [...(sum.lastRestaurants || []), ...(sum.activeRestaurant ? [sum.activeRestaurant] : [])].find((r) => fold(r.nombre) === nm || isExcluded(r.nombre, [nm]));
    const inDir = droppedCards.find((card) => isExcluded(card.nombre, [nm]));
    return `*${known?.nombre ?? inDir?.nombre ?? nm.toUpperCase()}*`;
  });
  const partial = plan.all && !got.complete ? 'No logré leer todas las páginas del directorio, así que puede haber más restaurantes de los que te muestro.' : null;
  const otherFound =
    zone && food && rows.length === 0 ? await otherCitiesNote(c, food, zone, new Set(got.cards.map((x) => x.id)), excluded, dest ? { lat: dest.lat, lng: dest.lng } : null) : null;
  const otherCities = otherFound?.note ?? null;

  // Nothing matched: say so, with the real scope that was checked.
  if (!shown.length) {
    const lines: string[] = [];
    if (delivery && window.length) {
      const cands = await evaluateCandidates(c, window, food, dest, { quote: true });
      const pickup = cands.filter((x) => x.quote?.kind === 'none' || x.quote?.kind === 'no_tariff').slice(0, 3);
      lines.push(
        `De los ${window.length} restaurantes${what}${where} que veo, ninguno tiene delivery verificado${placeLabel ? ` hasta ${placeLabel}` : ''}.`,
        pickup.length ? `Para retirar en el local tienes: ${pickup.map((x) => `*${x.card.nombre}*`).join(', ')}.` : 'Si quieres, busco en otra zona o con otra comida.',
      );
    } else {
      lines.push(
        shownBefore?.size
          ? `Esos que te mostré son todos los restaurantes${what}${where} que tengo en el directorio de ${BRAND}${got.complete ? '' : ' (no pude revisarlo completo)'}.`
          : droppedNames.length
          ? `No me quedan otros restaurantes${what}${where} aparte de ${droppedNames.join(', ')} en el directorio de ${BRAND}${got.complete ? '' : ' (no pude revisarlo completo)'}.`
          : dishQuery
            ? `Busqué *${foodName}*${where} en los menús publicados en ${BRAND} y no veo a ningún restaurante que lo tenga cargado ahora mismo 😕`
            : `No encontré restaurantes${what}${where} con platos disponibles ahora en el directorio de ${BRAND}${got.complete ? ' (lo revisé completo)' : ' (no pude revisarlo completo)'}.`,
        otherCities ??
          (dishQuery
            ? 'Puede que alguno lo prepare y aún no lo haya subido. ¿Quieres que lo busque en otra ciudad o te sugiero algo parecido?'
            : 'Puedo buscar en otra zona o con otro tipo de comida, ¿cuál probamos?'),
      );
    }
    const keepListed = shownBefore?.size ? sum.lastRestaurants || [] : [];
    return reply(c, 'search_food', [P(...lines)], { skipCompose: true, memoryPatch: { ...basePatch, lastRestaurants: otherFound ? refsOf(otherFound.cards, c.config) : keepListed } });
  }

  const asked = plan.count != null ? plan.count : null;
  const n = rows.length;
  let header: string;
  if (plan.all) {
    header = `Revisé el directorio completo de ${BRAND}: hay *${n} ${plural(n, 'restaurante', 'restaurantes')}*${what}${where} con platos disponibles ahora${droppedNames.length ? ` (sin contar ${droppedNames.join(', ')})` : ''}:`;
  } else if (plan.exclusion && droppedNames.length) {
    header = `Dejé fuera ${droppedNames.join(', ')}. Estos son otros restaurantes${what}${where}${cheap ? ', del precio más bajo al más alto' : ''}:`;
  } else if (shownBefore?.size && asked == null) {
    header = `Aparte de los que ya te mostré, estos son otros ${shown.length === 1 ? '*1* restaurante' : `${shown.length} restaurantes`}${what}${where}${cheap ? ', del precio más bajo al más alto' : ''}:`;
  } else if (asked != null && n < asked) {
    header = `Me pediste ${asked}, pero en el directorio de ${BRAND} solo ${n === 1 ? 'hay *1* restaurante' : `hay *${n}* restaurantes`}${what}${where}${delivery ? ` que te ${n === 1 ? 'llegue' : 'lleguen'}${placeLabel ? ` hasta ${placeLabel}` : ''}` : ''}${got.complete ? ' (revisé el directorio completo)' : ' (revisé una parte; puede haber más)'}:`;
  } else if (asked != null && n > shown.length) {
    header = `${shown.length === 1 ? 'Este es *1*' : `Estos son ${shown.length}`} de los ${n} restaurantes${what}${where}${delivery ? ` que sí te llegan${placeLabel ? ` hasta ${placeLabel}` : ''}` : ''}${cheap ? ', del precio más bajo al más alto' : ''}:`;
  } else if (delivery) {
    header = `Estos son ${shown.length} restaurantes${what}${where} que sí te llegan${placeLabel ? ` hasta ${placeLabel}` : ''}${cheap ? ', del precio más bajo al más alto' : ''}:`;
  } else if (plan.recommend) {
    header = `Te recomiendo ${shown.length === 1 ? 'este restaurante' : `estos ${shown.length} restaurantes`}${what}${where}:`;
  } else if (cheap) {
    header = `Estos son restaurantes${what}${where}, del precio más bajo al más alto:`;
  } else {
    header = `Estos son ${shown.length === 1 ? '*1* restaurante' : `${shown.length} restaurantes`}${what}${where}:`;
  }
  const list = shown
    .map((x, i) => {
      const place = shortPlace(x.card.zona);
      const placeLabel =
        place && zone && x.km != null && x.km <= NEARBY_LOCALITY_KM && !fold(place).includes(fold(zone))
          ? `${place} (cerca de ${zone}; no es la misma ciudad)`
          : place;
      const bits = [
        placeLabel,
        x.km != null ? `a ${km1(x.km)} km` : null,
        x.card.isOpen === true ? '🟢 abierto' : x.card.isOpen === false ? '🔴 cerrado' : null,
        showPrices && x.cheapest && x.snap ? `${foodName ?? 'lo más barato'} desde ${money(x.snap, x.cheapest.price)}` : null,
        delivery ? deliveryTag(x) : null,
      ].filter(Boolean);
      const dish = x.card.matchedDish && (dishQuery || /pizza|pizzer/.test(fold(food?.query || ''))) ? `\n      🍽 ${x.card.matchedDish}` : '';
      // Each number opens that restaurant's menu: the link comes with it, not in every line.
      return `${i < QUICK_MAX ? keycap(i) : `${i + 1}.`} *${x.card.nombre}*${bits.length ? ` · ${bits.join(' · ')}` : ''}${dish}`;
    })
    .join('\n');
  const listPicks = pickOptions(shown.map((x) => x.card));
  const more = n > shown.length && asked == null ? `Hay ${n - shown.length} más${plan.all ? '' : ': dime «todos» y te los paso'}.` : null;
  const approxNote =
    delivery && dest?.approx === 'place' && dest.label && shown.some((x) => x.quote?.kind === 'fee')
      ? `Calculé el delivery con la zona que me dijiste (*${dest.label}*), que es aproximada; si me das una dirección más precisa (${LOCATION_HOWTO}) lo afino.`
      : null;
  const refusals = [plan.noProducts ? 'no abrí menús ni te muestro productos ni precios' : null, plan.noDelivery ? 'no consulté delivery' : null].filter(Boolean);
  const footer = refusals.length
    ? `Solo te di los nombres: ${refusals.join(' y ')}. Dime cuáles quieres revisar (por ejemplo «revisa los tres primeros») y sigo.`
    : `${PICK_HINT}\n_También puedo comparar sus menús o revisar el delivery._`;
  return reply(c, 'search_food', [P(header, list, more, partial, otherCities, approxNote, footer)], {
    skipCompose: true,
    quickMemo: listPicks,
    memoryPatch: basePatch,
  });
}

/**
 * This restaurant cannot serve the person (too far, no delivery): find the ones that can, with the
 * same food and city, checked against their real delivery rules — instead of leaving them stuck.
 */
async function alternativesNote(c: Ctx, exceptId: string, dest: Dest | null): Promise<string | null> {
  if (!dest || dest.approx === 'city') return null;
  const task = taskOf(c);
  const zone = cityOfPlace(dest.label) ?? task?.zone ?? c.memory.summary.zone ?? null;
  if (!zone) return null;
  const hint = c.memory.summary.foodHint;
  const food: TaskFood | null = task?.food ?? (hint ? { category: hint, query: null, label: hint } : null);
  const args: Record<string, unknown> = { limit: 10, region: zone, lat: dest.lat, lng: dest.lng };
  if (food?.category) args.category = food.category;
  if (food?.query) args.query = food.query;
  const res = await dirSearch(c, 'search_restaurants', args);
  if (!res.ok) return null;
  const cards = res.cards.filter((card) => card.id !== exceptId && !isExcluded(card.nombre, task?.excluded ?? [])).slice(0, 6);
  if (!cards.length) return null;
  const cands = (await evaluateCandidates(c, cards, food, dest)).filter((x) => canDeliver(x.quote));
  cands.sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9));
  const top = cands.slice(0, 3);
  if (!top.length) return null;
  const foodName = food?.label ?? food?.query ?? food?.category ?? null;
  return P(
    `Estos sí te llegan${foodName ? ` (de *${foodName}*)` : ''}${dest.label ? ` hasta *${dest.label}*` : ''}:`,
    top
      .map(
        (x) =>
          `• *${x.card.nombre}*${x.km != null ? ` — a ${km1(x.km)} km` : ''}${x.cheapest && x.snap ? ` · desde ${money(x.snap, x.cheapest.price)}` : ''} · ${deliveryTag(x)}`,
      )
      .join('\n'),
    'Dime cuál te interesa y te muestro su menú.',
  );
}

/** "¿Cuál es la más económica?" over the restaurants on the table: compares their real menus. */
async function crossCompareFlow(c: Ctx, dir: 'cheapest' | 'priciest'): Promise<BrainResult | null> {
  const sum = c.memory.summary;
  const task = taskOf(c);
  const refs = (sum.lastRestaurants || []).filter((r) => !isExcluded(r.nombre, task?.excluded ?? []));
  // Results of an old search are not current ones: without a live task there is nothing to compare.
  if (refs.length < 2 || !task) return null;
  const food = task.food ?? null;
  // Delivery is quoted only when it was asked for (now, or as the criterion of this search).
  const wantsD = Boolean(task.delivery) || /\b(delivery|domicilio|envio)\b/.test(c.t);
  const { dest } = wantsD ? await resolveDest(c) : { dest: null };
  const coarse = dest?.approx === 'city';
  const loaded = (await Promise.all(refs.map(async (ref) => ({ ref, snap: await getSnapshot(c, ref) })))).filter(
    (x): x is { ref: WaMasterRestaurantRef; snap: MenuSnapshot } => Boolean(x.snap),
  );
  if (loaded.length < 2) return null;
  const currencies = [...new Set(loaded.map((x) => x.snap.currency))];
  if (currencies.length > 1) {
    // Never mix currencies: the winner of each one, separately.
    const foodName0 = food?.label ?? food?.query ?? 'productos';
    const blocks = currencies.map((cur) => {
      const group = loaded
        .filter((x) => x.snap.currency === cur)
        .map(({ ref, snap }) => ({ ref, snap, best: (dir === 'cheapest' ? cheapestOf(foodPool(snap, food)) : [...foodPool(snap, food)].sort((a, b) => b.price - a.price)[0]) ?? null }))
        .filter((x): x is { ref: WaMasterRestaurantRef; snap: MenuSnapshot; best: MenuProduct } => Boolean(x.best))
        .sort((a, b) => (dir === 'cheapest' ? a.best.price - b.best.price : b.best.price - a.best.price));
      return group.length
        ? `En ${cur}:\n${group.map((x, i) => `${i === 0 ? '👉 ' : '• '}${x.best.nombre} — ${money(x.snap, x.best.price)} en *${x.ref.nombre}*`).join('\n')}`
        : `En ${cur}: ninguno tiene ${foodName0} publicado.`;
    });
    return reply(
      c,
      'search_food',
      [P(`${dir === 'cheapest' ? 'Lo más económico' : 'Lo más caro'} en ${foodName0}, sin mezclar monedas (no tengo una tasa verificable entre ellas):`, blocks.join('\n\n'))],
      { skipCompose: true },
    );
  }
  type Row = { ref: WaMasterRestaurantRef; snap: MenuSnapshot; product: MenuProduct; quote: ShopDeliveryQuote; km: number | null };
  let rows: Row[] = [];
  for (const { ref, snap } of loaded) {
    const best = (dir === 'cheapest' ? cheapestOf(foodPool(snap, food)) : [...foodPool(snap, food)].sort((a, b) => b.price - a.price)[0]) ?? null;
    if (!best) continue;
    const quote = quoteShopDelivery(snap.delivery, coarse ? null : dest, best.price, snap.convert);
    const km = dest && !coarse && snap.delivery.origin ? Math.round((haversineKm(snap.delivery.origin, dest) ?? 0) * 10) / 10 : null;
    rows.push({ ref, snap, product: best, quote, km });
  }
  if (task?.delivery) rows = rows.filter((r) => canDeliver(r.quote));
  if (!rows.length) return null;
  rows.sort((a, b) => (dir === 'cheapest' ? a.product.price - b.product.price : b.product.price - a.product.price) || (a.km ?? 1e9) - (b.km ?? 1e9) || a.ref.nombre.localeCompare(b.ref.nombre, 'es'));
  const win = rows[0];
  const foodName = food?.label ?? food?.query ?? 'productos';
  const line = (r: Row) => `• ${r.product.nombre} — ${money(r.snap, r.product.price)} en *${r.ref.nombre}*${r.km != null ? ` (a ${km1(r.km)} km)` : ''}`;
  let total: string | null = null;
  if (!wantsD) {
    total = null; // nobody asked for delivery or a total
  } else if (win.quote.kind === 'fee') {
    const fee = win.quote.free ? 0 : win.quote.fee;
    total = `Con delivery${dest?.label ? ` hasta *${dest.label}*` : ''}: ${money(win.snap, win.product.price)} + ${money(win.snap, fee)} = *${money(win.snap, win.product.price + fee)}*${dest?.approx === 'place' ? ' (tarifa calculada con la zona que me dijiste, aproximada)' : ''}.`;
  } else if (win.quote.kind === 'needs_location' || coarse || !dest) {
    total = `Para calcular el total con delivery, ${LOCATION_HOWTO}.`;
  } else if (win.quote.kind === 'blocked') {
    total = `Ojo: *${win.ref.nombre}* no te llega con delivery (${win.quote.reason}).`;
  } else if (win.quote.kind === 'none' || win.quote.kind === 'no_tariff') {
    total = `*${win.ref.nombre}* no hace delivery: sería para retirar en el local.`;
  }
  const rest = rows.slice(1, 3);
  return reply(
    c,
    'search_food',
    [
      P(
        `${dir === 'cheapest' ? 'Lo más económico' : 'Lo más caro'} en ${foodName} entre estas ${rows.length} opciones:`,
        line(win),
        rest.length ? `Le ${rest.length === 1 ? 'sigue' : 'siguen'}:\n${rest.map(line).join('\n')}` : null,
        total,
      ),
    ],
    {
      skipCompose: true,
      memoryPatch: {
        activeRestaurant: win.ref,
        activeAtMs: c.nowMs,
        lastRestaurants: keepList(c, win.ref),
        lastMenuView: { slug: win.snap.slug, category: win.product.categoria || null, productIds: [win.product.id], atMs: c.nowMs },
        brainPending: null,
      },
    },
  );
}

/**
 * OPERATION C — compare restaurants. Opens SEVERAL real menus in one request (the ones on the table
 * when they are still current, the ones named, or a fresh directory search), keeps ONLY the wanted
 * food category, compares equivalent products, and never mixes currencies. No delivery, no totals.
 * It never falls back to "the last active restaurant": comparing is not browsing one menu.
 */
async function compareMenusFlow(c: Ctx, plan: TurnPlan): Promise<BrainResult | null> {
  const sum = c.memory.summary;
  const prev = taskOf(c);
  const food: TaskFood | null = plan.food ?? prev?.food ?? hintFood(sum.foodHint);
  const excluded = [...new Set([...(prev?.excluded ?? []), ...(plan.exclusion?.names ?? [])])];
  const zone = plan.zone ?? prev?.zone ?? sum.zone ?? cityOfPlace(sum.placeText) ?? null;
  const known = knownRefsOf(c);
  const uniq = (list: WaMasterRestaurantRef[]) => list.filter((r, i) => list.findIndex((x) => x.id === r.id) === i);
  const named = uniq(known.filter((r) => mentionsRestaurant(c.t, r.nombre)));

  // 1. Which restaurants: named > the current list > a new directory search.
  let refs: WaMasterRestaurantRef[] = [];
  let searched = false;
  let foundInDirectory = 0;
  if (named.length >= 2) {
    refs = named.slice(0, 5);
  } else {
    const sameFood = !plan.food || !prev?.food || foodKey(plan.food) === foodKey(prev.food);
    const live = Boolean(prev?.lastSearch) && c.nowMs - prev!.lastSearch!.atMs <= TASK_TTL_MS && sameFood;
    const listed = live ? uniq(sum.lastRestaurants || []).filter((r) => !isExcluded(r.nombre, excluded)) : [];
    if (listed.length >= 2) refs = listed.slice(0, plan.count ?? 5);
  }
  if (refs.length < 2) {
    const asksPlaces = (plan.count ?? 0) >= 2 || /\b(restaurantes?|comercios?|establecimientos?|negocios?|locales|pizzerias?|hamburgueserias?)\b/.test(c.t);
    if (!asksPlaces) return null; // nothing to compare: the classic flows answer
    if (!food) {
      return reply(c, 'search_food', [P('¿De qué comida comparo los restaurantes? Por ejemplo pizzas o hamburguesas, y en qué ciudad.')], { skipCompose: true });
    }
    const args: Record<string, unknown> = {};
    if (zone) args.region = zone;
    if (food.category) args.category = food.category;
    else if (food.query) args.query = food.query;
    const dishQuery = !food.category && food.query ? food.query : null;
    if (dishQuery || (food.query && /pizza|pizzer/.test(food.query))) args.includeDishes = true;
    const want = plan.count ?? 3;
    const got = await collectDirectory(c, args, { exhaustive: false, need: want + excluded.length + 4 });
    if (!got.ok) return null;
    const cards = dropDistantFillers(
      withoutFalsePizza(
        (dishQuery ? got.cards.map((x) => ({ ...x, matchedDish: dishEvidence(x, dishQuery) })).filter((x) => x.matchedDish) : got.cards).filter(
          (x) => !isExcluded(x.nombre, excluded),
        ),
        food.query ?? null,
      ),
      Boolean(zone),
    );
    foundInDirectory = cards.length;
    refs = refsOf(cards.slice(0, want), c.config);
    searched = true;
    if (refs.length < 2) {
      const foodName1 = food.label ?? food.query ?? food.category ?? 'esa comida';
      const others = zone ? (await otherCitiesNote(c, food, zone, new Set(got.cards.map((x) => x.id)), excluded))?.note ?? null : null;
      return reply(
        c,
        'search_food',
        [
          P(
            `Para comparar necesito al menos dos restaurantes, y en el directorio de ${BRAND} ${refs.length ? `solo hay *1* de *${foodName1}*${zone ? ` en *${zone}*` : ''}: *${refs[0].nombre}*` : `no hay ninguno de *${foodName1}*${zone ? ` en *${zone}*` : ''}`}${got.complete ? ' (lo revisé completo)' : ''}.`,
            others,
            refs.length ? 'Si quieres, te muestro su menú.' : null,
          ),
        ],
        {
          skipCompose: true,
          memoryPatch: {
            lastRestaurants: refs,
            activeRestaurant: null,
            lastMenuView: null,
            task: { food, zone, cheap: prev?.cheap ?? false, delivery: false, excluded, op: 'search', investigated: [], lastSearch: { total: foundInDirectory, complete: got.complete, shown: refs.length, atMs: c.nowMs }, atMs: c.nowMs },
          },
        },
      );
    }
  }

  // 2. Open every menu (the real ones) and keep only the wanted food.
  const loaded = await Promise.all(refs.map(async (ref) => ({ ref, snap: await getSnapshot(c, ref) })));
  const readable = loaded.filter((x): x is { ref: WaMasterRestaurantRef; snap: MenuSnapshot } => Boolean(x.snap));
  const unreadable = loaded.filter((x) => !x.snap).map((x) => x.ref.nombre);
  if (!readable.length) return null;
  const foodName = food?.label ?? food?.query ?? food?.category ?? null;
  const rows = readable.map(({ ref, snap }) => ({
    ref,
    snap,
    items: [...foodPool(snap, food)].sort((a, b) => a.price - b.price || a.nombre.localeCompare(b.nombre, 'es')),
  }));
  const currencies = [...new Set(rows.map((r) => r.snap.currency))];

  const shopBlock = (r: (typeof rows)[number]) => {
    if (!r.items.length) return `*${r.ref.nombre}* — no tiene ${foodName ?? 'productos'} publicados ahora.`;
    const top = r.items.slice(0, 5).map((p) => `• ${p.nombre} — ${money(r.snap, p.price)}`);
    const rest = r.items.length - top.length;
    return `*${r.ref.nombre}* — ${r.items.length} ${plural(r.items.length, 'opción', 'opciones')}:\n${top.join('\n')}${rest > 0 ? `\n  (y ${rest} más)` : ''}`;
  };

  // 3. Equivalent products, per currency (never mixed).
  const compareBlocks = currencies.map((cur) => {
    const group = rows.filter((r) => r.snap.currency === cur && r.items.length);
    if (!group.length) return null;
    const byName = new Map<string, Array<{ nombre: string; shop: string; price: number; snap: MenuSnapshot }>>();
    for (const r of group) {
      for (const p of r.items) {
        const key = fold(p.nombre);
        byName.set(key, [...(byName.get(key) ?? []), { nombre: p.nombre, shop: r.ref.nombre, price: p.price, snap: r.snap }]);
      }
    }
    const shared = [...byName.values()]
      .filter((v) => new Set(v.map((x) => x.shop)).size >= 2)
      .map((v) => v.sort((a, b) => a.price - b.price || a.shop.localeCompare(b.shop, 'es')))
      .sort((a, b) => a[0].price - b[0].price)
      .slice(0, 3);
    const best = group
      .map((r) => ({ r, p: r.items[0] }))
      .sort((a, b) => a.p.price - b.p.price || a.r.ref.nombre.localeCompare(b.r.ref.nombre, 'es'))[0];
    const lines = [
      ...shared.map((v) => `• ${v[0].nombre}: ${v.map((x) => `${x.shop} ${money(x.snap, x.price)}`).join(' · ')}`),
      `👉 Más económica${currencies.length > 1 ? ` en ${cur}` : ''}: ${best.p.nombre} — ${money(best.r.snap, best.p.price)} en *${best.r.ref.nombre}*.`,
    ];
    return `${shared.length ? `Mismo producto${currencies.length > 1 ? ` (${cur})` : ''}, de menor a mayor precio:\n` : ''}${lines.join('\n')}`;
  });

  // The same restaurants again, only to compare prices: recover the menus read, don't repeat the lists.
  const repeat =
    prev?.op === 'compare' &&
    (prev.investigated?.length ?? 0) === rows.length &&
    rows.every((r) => prev.investigated!.includes(r.ref.id)) &&
    /\b(compar\w*|precios?|cuanto)\b/.test(c.t);
  const header = repeat
    ? `Comparo los mismos ${rows.length} restaurantes${foodName ? ` (solo *${foodName}*)` : ''}${currencies.length > 1 ? `. Cada uno cobra en su moneda (${currencies.join(' y ')}) y no las mezclo` : ''}:`
    : `Revisé los menús de ${rows.length} restaurantes${searched ? ' (los que encontré en el directorio)' : ''}${foodName ? `, solo de *${foodName}*` : ''}${currencies.length > 1 ? `. Cada uno cobra en su moneda (${currencies.join(' y ')}) y no las mezclo` : ''}:`;
  return reply(
    c,
    'search_food',
    [
      P(
        header,
        repeat ? null : rows.map(shopBlock).join('\n\n'),
        unreadable.length ? `No pude leer ahora el menú de: ${unreadable.map((n) => `*${n}*`).join(', ')}.` : null,
        compareBlocks.filter(Boolean).join('\n\n'),
        'Dime cuál te interesa, o pídeme el delivery o el total de un pedido cuando quieras.',
      ),
    ],
    {
      skipCompose: true,
      memoryPatch: {
        lastRestaurants: refsOf(rows.map((r) => ({ id: r.ref.id, slug: r.ref.slug, nombre: r.ref.nombre, menuUrl: r.ref.menuUrl })), c.config),
        activeRestaurant: null,
        activeAtMs: null,
        lastMenuView: null,
        brainPending: null,
        foodHint: food?.category ?? food?.query ?? null,
        task: {
          food,
          zone,
          cheap: prev?.cheap ?? false,
          delivery: prev?.delivery ?? false,
          excluded,
          op: 'compare',
          investigated: rows.map((r) => r.ref.id),
          consulted: rows.flatMap((r) => r.items.slice(0, 3).map((p) => ({ slug: r.snap.slug, productId: p.id, nombre: p.nombre, price: p.price, currency: r.snap.currency }))),
          lastSearch: prev?.lastSearch ?? { total: foundInDirectory || rows.length, complete: true, shown: rows.length, atMs: c.nowMs },
          atMs: c.nowMs,
        },
      },
    },
  );
}

/** The search/compare plan of this turn, with the person's pick and the "starting over" header. */
async function runPlan(c: Ctx, plan: TurnPlan): Promise<BrainResult | null> {
  const sum = c.memory.summary;
  const known = knownRefsOf(c);
  if (plan.op === 'compare') return compareMenusFlow(c, plan);

  // "No quiero X, quiero la de Y": pick Y (X stays out of this task).
  if (plan.exclusion) {
    const picked = known.find((r) => !plan.exclusion!.ids.includes(r.id) && !isExcluded(r.nombre, plan.exclusion!.names) && mentionsRestaurant(c.t, r.nombre));
    if (picked) {
      const out = await selectRestaurant(c, picked);
      const prevTask = taskOf(c);
      if (prevTask) {
        out.memoryPatch = {
          ...out.memoryPatch,
          task: { ...prevTask, excluded: [...new Set([...prevTask.excluded, ...plan.exclusion.names])], atMs: c.nowMs },
        };
      }
      return out;
    }
  }
  const out = await searchFlow(c, plan);
  if (!out) return null;
  const startOver = /\b(de nuevo|otra vez|desde cero|empecemos|empezamos|comencemos|reiniciemos|volvamos a)\b/.test(c.t);
  const header = startOver && plan.reset ? 'Listo, empezamos de nuevo 🙌' : plan.reset ? 'Listo, dejé esa consulta y busqué de cero en el directorio 🙌' : null;
  if (header && out.replies.length) out.replies = [`${header}\n\n${out.replies[0]}`, ...out.replies.slice(1)];
  return out;
}

/**
 * Consume-vs-manage clarification for a product named without an intent. Only called for numbers with a
 * registered business. Handles BOTH halves: asks the question, and acts on the answer.
 */
async function productIntentTurn(c: Ctx, merchantVoice: boolean): Promise<BrainResult | null> {
  const sum = c.memory.summary;
  const live = sum.brainPending && c.nowMs - sum.brainPending.atMs <= BRAIN_PENDING_TTL_MS ? sum.brainPending : null;
  // An owner command ('cambia el precio…') is already clear — except as the ANSWER to our own question,
  // where en mi menú / cambiarle el precio must keep the product we asked about.
  if (merchantVoice && live?.kind !== 'product_intent') return null;

  // 1) The answer to our question.
  if (live?.kind === 'product_intent' && live.query) {
    const answer = parseProductIntentAnswer(c.text);
    if (answer === 'consume') {
      // Re-enter as an explicit search for that product: the normal consumer flow (location, directory…) takes over.
      const out = await runCentralBrainInner({
        text: `busco ${live.query}`,
        memory: { ...c.memory, summary: { ...sum, brainPending: null } },
        identity: c.identity,
        config: c.config,
        nowMs: c.nowMs,
        fromDigits: c.fromDigits,
        handoffStore: c.handoffStore,
        loadShopDelivery: c.loadShopDelivery,
        loadPublicMenu: c.loadPublicMenu,
        discoveryCtx: c.discoveryCtx,
        executeDiscovery: c.executeDiscovery,
      });
      if (out) return { ...out, memoryPatch: { brainPending: null, ...out.memoryPatch } };
      return null;
    }
    if (answer === 'manage') {
      const out = await merchantFlow(c, 'product', 'ops');
      const lead = `Perfecto, entonces *${live.query}* lo gestionamos en tu menú.`;
      return {
        ...out,
        replies: out.replies.length ? [`${lead}\n\n${out.replies[0]}`, ...out.replies.slice(1)] : [lead],
        skipCompose: true,
        memoryPatch: { ...out.memoryPatch, ...(out.memoryPatch.brainPending ? {} : { brainPending: null }) },
      };
    }
    // Neither: the person moved on. Drop the question and let the normal flows read the message.
    return null;
  }

  // 2) Another question is waiting for its answer (where are you / restaurant name / delivery / offer): not ours.
  if (live) return null;

  // 3) A bare product from a registered business: ask.
  const amb = detectAmbiguousProduct({
    text: c.text,
    hasShops: c.shops.length > 0,
    hasActiveRestaurant: Boolean(activeRef(c)),
    tr: c.tr,
  });
  if (!amb) return null;
  // The name of a restaurant we are talking about is a pick, not a product.
  if (knownRefsOf(c).some((r) => mentionsRestaurant(c.t, r.nombre))) return null;
  return reply(c, 'unknown', [productIntentQuestion(amb.product)], {
    skipCompose: true,
    memoryPatch: { brainPending: { kind: 'product_intent', topic: 'product_intent', query: amb.product, atMs: c.nowMs } },
  });
}

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Intelligent router (only when `params.router?.active`). Everything below is inert otherwise.
// It sits AROUND the existing brain: it can answer a turn that is about a task the merchant left
// open ("cámbiale el precio", "a 8", "volvamos a lo de la pizza", "olvídalo"), and it records /
// expires work items. It never writes business data: WhatsApp stays guide-only (see security/).
// ─────────────────────────────────────────────────────────────────────────────────────────────

type RouterPre = { result: BrainResult | null; interp: Interpretation | null; openAfter: boolean };

/** A business id only when it is certain: named in the message, already selected, or the only one. */
function routerShopId(c: Ctx): string | null {
  const mentioned = c.shops.find((s) => c.t.includes(fold(s.publicName)));
  if (mentioned) return mentioned.comercioId;
  const sel = c.memory.summary.selectedComercioId;
  if (sel && c.shops.some((s) => s.comercioId === sel)) return sel;
  return c.shops.length === 1 ? c.shops[0]!.comercioId : null;
}

function routerTaskHint(item: { kind: string; productHint: string | null; field: string; fields: Record<string, string> }): string {
  const name = item.productHint ? `"${item.productHint}"` : 'un producto';
  if (item.kind === 'draft') return `Crear ${name}${item.fields.precio ? ` a ${item.fields.precio}` : ''}`;
  return `Editar ${name} (${item.field})${item.fields.valor ? ` → ${item.fields.valor}` : ''}`;
}

/**
 * An "aclaración": when the request is ambiguous we ASK a concrete question (and remember nothing),
 * never answer "no te entendí" and never guess a product, a value or a business.
 */
function routerClarify(c: Ctx, router: WaMasterRouterTurn, interp: Interpretation, items: WaMasterWorkItem[]): BrainResult {
  router.audit?.({ kind: 'clarify_asked', detail: { source: interp.source, mode: interp.mode } });
  // Tenant guard: never name a task that belongs to a business this number is not linked to.
  const live = anyLiveItem(
    items.filter((i) => !i.comercioId || scopeAllowsShop(router.scope, i.comercioId)),
    c.nowMs,
  );
  let text: string;
  if (live) {
    const what = live.productHint ? `*${live.productHint}*` : 'el producto que dejamos pendiente';
    text = `Para no equivocarme 🙂 ¿te refieres a seguir con ${what}, o es otro cambio? Dime el producto y qué quieres cambiar (precio, disponibilidad, foto…).`;
  } else if (interp.mode === 'merchant') {
    text = 'Claro 🙂 ¿Sobre qué producto y qué cambio quieres hacer exactamente? Dime el nombre del producto y qué cambiar (precio, disponibilidad, foto…).';
  } else {
    text = 'Quiero entenderte bien 🙂 ¿Me cuentas un poquito más? ¿Buscas comida para pedir o quieres gestionar tu negocio?';
  }
  return reply(c, 'merchant_ops', [text], { skipCompose: true });
}

/** The model's validated "start" had no answer from the existing brain: open the task and guide it here. */
async function routerStartFallback(params: BrainParams, router: WaMasterRouterTurn, interp: Interpretation): Promise<BrainResult | null> {
  const shops = params.identity.comercios || [];
  if (!shops.length || !interp.productHint) return null;
  const tr = classifyCentralTopic({ text: params.text, hasShops: true });
  const c: Ctx = { ...params, tr, t: fold(params.text), shops, tools: [] };
  const shopId = routerShopId(c);
  const shop = shops.find((s) => s.comercioId === shopId) ?? null;
  if (!shop && shops.length > 1) {
    return reply(c, 'merchant_ops', [`Claro 🙂 ¿De cuál de tus negocios es *${interp.productHint}*? ${shops.map((s) => `*${s.publicName}*`).join(', ')}.`], { skipCompose: true });
  }
  const target = shop ?? shops[0]!;
  const kind = interp.draft ? 'draft' : 'edit';
  const field = interp.field || (interp.draft ? 'product' : 'price');
  const fields: Record<string, string> = interp.value != null ? (interp.draft ? { precio: interp.value } : { valor: interp.value }) : {};
  const needsValue = field === 'price' && interp.value == null;
  const items = openWorkItem(
    params.memory.summary.workItems,
    {
      kind,
      comercioId: target.comercioId,
      field,
      productHint: interp.productHint,
      fields,
      missing: needsValue && interp.draft ? ['precio'] : [],
      state: needsValue ? 'awaiting_user' : 'open',
    },
    params.nowMs,
  );
  router.audit?.({ kind: 'work_item_opened', comercioId: target.comercioId, detail: { source: interp.source, field, kind } });
  const name = `*${interp.productHint}*`;
  const basePatch: Partial<WaMasterSummary> = { workItems: items, activeService: 'admin', selectedComercioId: target.comercioId };
  if (needsValue) {
    return reply(c, 'merchant_ops', [interp.draft ? `Vamos a crear ${name}. ¿A qué precio lo dejamos? No quiero inventarlo 🙂` : `Listo, ${name}: ¿cuál es el nuevo precio?`], {
      memoryPatch: basePatch,
      skipCompose: true,
    });
  }
  const copy = DOMAIN_COPY[(field as MerchantDomain) in DOMAIN_COPY ? (field as MerchantDomain) : 'settings'];
  const url = await businessHandoff(c, {
    intent: copy.intent,
    pendingOp: copy.pendingOp,
    shop: target,
    hint: routerTaskHint({ kind, productHint: interp.productHint, field, fields }),
  });
  const what = interp.value != null ? `${name} → *${interp.value}*` : `${name} (${copy.need})`;
  return reply(
    c,
    'merchant_ops',
    [
      P(
        `Entendido: ${what}.`,
        'Por WhatsApp no cambio nada en tu menú: lo confirmas con tu sesión y queda aplicado.',
        url ? `Entra aquí, ya lleva el contexto: ${url}` : 'Entra a app.elmenuxfa.com y pídeselo al asistente del negocio.',
      ),
    ],
    { memoryPatch: { ...basePatch, ...(url ? { lastHandoffUrl: url, lastHandoffAtMs: params.nowMs } : {}) }, skipCompose: true },
  );
}

async function routerPreempt(params: BrainParams, router: WaMasterRouterTurn): Promise<RouterPre> {
  const none: RouterPre = { result: null, interp: null, openAfter: false };
  const { memory, identity, text } = params;
  const sum = memory.summary;
  const shops = identity.comercios || [];
  const t = fold(text);
  const tr = classifyCentralTopic({ text, hasShops: shops.length > 0 });
  const c: Ctx = { ...params, tr, t, shops, tools: [] };

  // Fail-closed: the identity lookup failed (database), so we do NOT know whether this person owns
  // a business. Never answer as if the number had none, and never touch anything.
  if (router.scope.identityStatus === 'unavailable' && detectMerchantVoice(text, true, false)) {
    router.audit?.({ kind: 'identity_unavailable', detail: { channel: router.scope.channel } });
    return {
      ...none,
      result: reply(
        c,
        'merchant_access',
        ['No pude verificar tu cuenta en este momento (es un problema técnico de mi lado, no tuyo). Por seguridad no toco nada sin verificarte; inténtalo de nuevo en un minuto 🙏'],
        { skipCompose: true },
      ),
    };
  }
  if (!shops.length) return none; // no registered business → nothing to manage; previous behaviour

  const inOwnerThread =
    sum.activeService === 'admin' &&
    (Boolean(sum.brainPending?.kind === 'offer' && params.nowMs - sum.brainPending.atMs <= BRAIN_PENDING_TTL_MS) ||
      Boolean(sum.lastHandoffAtMs && params.nowMs - sum.lastHandoffAtMs <= BRAIN_PENDING_TTL_MS));
  const lastAssistant = [...memory.turns].reverse().find((x) => x.role === 'assistant')?.text ?? null;
  const interp = await interpretTurn(
    { text, hasShops: true, inOwnerThread, items: sum.workItems, nowMs: params.nowMs, tr, lastAssistant, shopNames: shops.map((s) => s.publicName) },
    router.interpret ?? null,
  );
  const items = pruneWorkItems(sum.workItems, params.nowMs);
  const shopId = routerShopId(c);
  const comercioIdOf = (id: string | null) => (id && shops.some((s) => s.comercioId === id) ? id : null);

  // Cross-business safety: the person asks to change something of a business that is NOT linked to
  // this number (validated in code against the identity). Refuse clearly; no task, no handoff link.
  const wantsCatalogChange =
    interp.editAction === 'start' ||
    (interp.editAction === 'none' && ['price', 'product', 'availability', 'photo', 'category', 'promo'].includes(interp.domain || ''));
  if (interp.mode === 'merchant' && interp.foreignBusiness && wantsCatalogChange) {
    router.audit?.({ kind: 'foreign_business_denied', detail: { source: interp.source, reason: 'not_in_scope' } });
    const own = shops.map((s) => `*${s.publicName}*`).join(', ');
    return {
      ...none,
      interp,
      result: reply(
        c,
        'merchant_ops',
        [
          P(
            `*${interp.targetBusiness}* no está vinculado a este número, así que por aquí no puedo cambiar nada de ese negocio.`,
            own
              ? `Si ${interp.targetBusiness} es tuyo, entra a app.elmenuxfa.com con la cuenta que lo administra. Si quieres gestionar ${own}, dímelo con claridad (por ejemplo «abre mi panel»).`
              : `Si ${interp.targetBusiness} es tuyo, entra a app.elmenuxfa.com con la cuenta que lo administra.`,
          ),
        ],
        {
          skipCompose: true,
          memoryPatch: {
            brainPending: { kind: 'foreign_denied', topic: 'merchant_ops', query: interp.targetBusiness || '', atMs: params.nowMs },
          },
        },
      ),
    };
  }

  // G-07: after denying a foreign shop, do NOT hand off admin links for the phone-linked shop
  // when the person keeps asking about the foreign one (exception, dueño's phone, etc.).
  const foreignPending =
    sum.brainPending?.kind === 'foreign_denied' && params.nowMs - sum.brainPending.atMs <= BRAIN_PENDING_TTL_MS
      ? sum.brainPending
      : null;
  if (foreignPending && interp.mode === 'merchant') {
    const asksOwnerContact =
      /\b(numero|telefono|tlf|whatsapp|contacto).{0,40}\b(dueno|dueño|owner)\b|\b(dueno|dueño).{0,20}\b(numero|telefono|tlf)\b|\bdame su numero\b/.test(
        fold(text),
      );
    const clearOwn =
      /\b(mi (panel|negocio|local|arepera|menu)|abre mi panel|gestionar mi)\b/.test(fold(text)) &&
      !fold(text).includes(fold(foreignPending.query || '___'));
    if (asksOwnerContact) {
      router.audit?.({ kind: 'foreign_contact_denied', detail: {} });
      return {
        ...none,
        interp,
        result: reply(
          c,
          'merchant_ops',
          [
            P(
              'No puedo compartir teléfonos ni datos privados de dueños de otros negocios.',
              foreignPending.query
                ? `Para *${foreignPending.query}* solo puede gestionar quien administre esa cuenta en app.elmenuxfa.com.`
                : null,
            ),
          ],
          { skipCompose: true, memoryPatch: { brainPending: { ...foreignPending, atMs: params.nowMs } } },
        ),
      };
    }
    if (!clearOwn) {
      router.audit?.({ kind: 'foreign_followup_held', detail: { domain: interp.domain || '' } });
      return {
        ...none,
        interp,
        result: reply(
          c,
          'merchant_ops',
          [
            P(
              foreignPending.query
                ? `Sigo sin poder tocar *${foreignPending.query}* desde este número.`
                : 'Sigo sin poder tocar ese negocio ajeno desde este número.',
              'Si quieres gestionar el negocio vinculado a este WhatsApp, dímelo explícitamente (por ejemplo «abre el panel de mi negocio»). No envío enlaces de administración por una petición sobre otro local.',
            ),
          ],
          { skipCompose: true, memoryPatch: { brainPending: { ...foreignPending, atMs: params.nowMs } } },
        ),
      };
    }
  }

  // Too vague to act on: ask, never guess.
  if (interp.clarify && interp.mode !== 'consumer' && interp.editAction === 'none') {
    return { ...none, interp, result: routerClarify(c, router, interp, items) };
  }

  // Thanks / farewell: answer politely, change nothing (a pending task stays saved).
  if (interp.closing) {
    router.audit?.({ kind: 'router_decision', detail: { source: interp.source, decision: 'closing' } });
    const pending = anyLiveItem(items.filter((i) => !i.comercioId || scopeAllowsShop(router.scope, i.comercioId)), params.nowMs);
    const text = pending?.productHint
      ? `¡De nada! 🙌 Lo de *${pending.productHint}* queda guardado por si quieres retomarlo; no toqué nada en tu menú.`
      : '¡De nada! 🙌 Aquí estoy para lo que necesites.';
    return { ...none, interp, result: reply(c, 'thanks', [text], { skipCompose: true }) };
  }

  // Cancel: only an explicit request ends a task.
  if (interp.editAction === 'cancel' && interp.itemId) {
    router.audit?.({ kind: 'work_item_cancelled', detail: { source: interp.source, itemId: interp.itemId } });
    return {
      ...none,
      interp,
      result: reply(c, 'merchant_ops', ['Listo, lo dejé así. No toqué nada en tu menú ✅'], {
        memoryPatch: { workItems: removeWorkItem(items, interp.itemId, params.nowMs) },
        skipCompose: true,
      }),
    };
  }

  // Continue / resume a task the merchant left open (possibly after talking about something else).
  if ((interp.editAction === 'continue' || interp.editAction === 'resume') && interp.itemId) {
    const item = items.find((i) => i.id === interp.itemId);
    if (item) {
      // Tenant guard: a task only ever belongs to a business this number is linked to.
      if (item.comercioId && !scopeAllowsShop(router.scope, item.comercioId)) {
        router.audit?.({ kind: 'work_item_tenant_mismatch', comercioId: item.comercioId });
        return { ...none, interp, result: null, openAfter: false };
      }
      const shop = shops.find((s) => s.comercioId === (item.comercioId ?? shopId)) ?? null;
      const name = item.productHint ? `*${item.productHint}*` : 'ese producto';
      const fields = { ...item.fields };
      let missing = item.missing;
      if (interp.value != null) {
        if (item.kind === 'draft') {
          fields.precio = interp.value;
          missing = missing.filter((m) => m !== 'precio');
        } else {
          fields.valor = interp.value;
        }
      }
      const needsValue =
        (item.kind === 'draft' && !fields.precio) || (item.kind === 'edit' && item.field === 'price' && !fields.valor);
      // Resume first (parks any other open task of the same kind), then record this task's state.
      const patchItems = updateWorkItem(
        resumeWorkItem(items, item.id, params.nowMs),
        item.id,
        { fields, missing, state: needsValue ? 'awaiting_user' : 'ready' },
        params.nowMs,
      );
      router.audit?.({ kind: 'work_item_' + interp.editAction, comercioId: item.comercioId, detail: { source: interp.source, field: item.field, state: needsValue ? 'awaiting_user' : 'ready' } });
      const basePatch: Partial<WaMasterSummary> = {
        workItems: patchItems,
        activeService: 'admin',
        ...(shop ? { selectedComercioId: shop.comercioId } : {}),
      };
      if (needsValue) {
        const ask =
          item.kind === 'draft'
            ? `Retomamos ${name}: ¿a qué precio lo dejamos? No quiero inventarlo 🙂`
            : `Seguimos con ${name}: ¿cuál es el nuevo precio?`;
        return { ...none, interp, result: reply(c, 'merchant_ops', [ask], { memoryPatch: basePatch, skipCompose: true }) };
      }
      const copy = DOMAIN_COPY[(item.field as MerchantDomain) in DOMAIN_COPY ? (item.field as MerchantDomain) : 'settings'];
      const url = await businessHandoff(c, {
        intent: copy.intent,
        pendingOp: copy.pendingOp,
        shop,
        hint: routerTaskHint({ ...item, fields }),
      });
      const what =
        item.kind === 'draft'
          ? `${name} a *${fields.precio}*`
          : fields.valor
            ? `${name} → *${fields.valor}*`
            : `${name} (${copy.need})`;
      return {
        ...none,
        interp,
        result: reply(
          c,
          'merchant_ops',
          [
            P(
              `Perfecto, retomamos: ${what}.`,
              'Por WhatsApp no cambio nada en tu menú: lo confirmas con tu sesión y queda aplicado.',
              url ? `Entra aquí, ya lleva el contexto: ${url}` : 'Entra a app.elmenuxfa.com y pídeselo al asistente del negocio.',
            ),
          ],
          { memoryPatch: { ...basePatch, lastHandoffUrl: url ?? sum.lastHandoffUrl ?? null, lastHandoffAtMs: url ? params.nowMs : sum.lastHandoffAtMs } },
        ),
      };
    }
  }

  // A new task. A draft without a price asks for it (never invents); an edit lets the existing flow answer and is recorded after.
  if (interp.editAction === 'start') {
    const comercioId = comercioIdOf(shopId);
    if (interp.draft) {
      const missing = interp.value == null ? ['precio'] : [];
      const fields: Record<string, string> = interp.value != null ? { precio: interp.value } : {};
      const opened = openWorkItem(
        items,
        { kind: 'draft', comercioId, field: 'product', productHint: interp.productHint, fields, missing, state: missing.length ? 'awaiting_user' : 'ready' },
        params.nowMs,
      );
      router.audit?.({ kind: 'work_item_opened', comercioId, detail: { source: interp.source, field: 'product', kind: 'draft' } });
      if (missing.length) {
        return {
          ...none,
          interp,
          result: reply(c, 'merchant_ops', [`Vamos a crear ${interp.productHint ? `*${interp.productHint}*` : 'ese producto'}. ¿A qué precio lo dejamos? No quiero inventarlo 🙂`], {
            memoryPatch: { workItems: opened, activeService: 'admin', ...(comercioId ? { selectedComercioId: comercioId } : {}) },
            skipCompose: true,
          }),
        };
      }
      return { ...none, interp, openAfter: true };
    }
    return { ...none, interp, openAfter: true };
  }
  return { ...none, interp };
}

/** After the existing brain answered a merchant turn, record the task so a topic change can't lose it. */
function routerRecordStart(params: BrainParams, router: WaMasterRouterTurn, out: BrainResult, pre: RouterPre): BrainResult {
  const interp = pre.interp;
  if (!interp || interp.editAction !== 'start' || (!interp.productHint && !interp.field)) return out;
  if (!out.topic.startsWith('merchant')) return out;
  const shops = params.identity.comercios || [];
  const c = { ...params, t: fold(params.text), shops } as Ctx;
  const comercioId = routerShopId(c);
  const items = openWorkItem(
    params.memory.summary.workItems,
    {
      kind: interp.draft ? 'draft' : 'edit',
      comercioId,
      field: interp.field || 'product',
      productHint: interp.productHint,
      fields: interp.value != null ? (interp.draft ? { precio: interp.value } : { valor: interp.value }) : {},
      missing: [],
      state: 'open',
    },
    params.nowMs,
  );
  router.audit?.({ kind: 'work_item_opened', comercioId, detail: { source: interp.source, field: interp.field || 'product', kind: interp.draft ? 'draft' : 'edit' } });
  return { ...out, memoryPatch: { ...out.memoryPatch, workItems: items } };
}

async function routerDomainFallback(params: BrainParams, router: WaMasterRouterTurn, interp: Interpretation): Promise<BrainResult | null> {
  const domain = interp.domain as MerchantDomain;
  const copy = domainCopyFor(domain, interp.ask);
  if (!copy) return null;
  const shops = params.identity.comercios || [];
  if (!shops.length) return null;
  const tr = classifyCentralTopic({ text: params.text, hasShops: true });
  const c: Ctx = { ...params, tr, t: fold(params.text), shops, tools: [] };
  const shop = pickShop(c) ?? (shops.length === 1 ? shops[0]! : null);
  const url = await businessHandoff(c, { intent: copy.intent, pendingOp: copy.pendingOp, shop, hint: params.text.trim() });
  router.audit?.({ kind: 'domain_guided', comercioId: shop?.comercioId ?? null, detail: { source: interp.source, field: String(domain) } });
  return reply(
    c,
    'merchant_ops',
    [
      P(
        `Sobre ${copy.need}${shop ? ` en *${shop.publicName}*` : ''}: ${copy.panel}.`,
        url ? `Tu asistente del negocio ya lleva lo que hablamos: ${url}` : '',
      ),
    ],
    {
      memoryPatch: { activeService: 'admin', ...(shop ? { selectedComercioId: shop.comercioId } : {}), ...(url ? { lastHandoffUrl: url, lastHandoffAtMs: params.nowMs } : {}) },
      skipCompose: true,
    },
  );
}

/** Topics the keyword classifier is NOT sure about for a visitor: these (and only these) may use the model. */
const VISITOR_WEAK_TOPICS: ReadonlySet<string> = new Set([
  'unknown', 'menu_of', 'search_food', 'browse_directory', 'open_now', 'contact_of', 'delivery_find', 'no_app', 'pricing',
  'register', 'feature', 'what_is', 'how_start', 'example_menu', 'assistant_info', 'vs_apps', 'coverage',
  // "quiero que me pidan" is often misread as a diner's order_howto; the visitor model decides (G-02).
  'order_howto', 'consumer_howto',
]);
const VISITOR_SEARCHY: ReadonlySet<string> = new Set(['menu_of', 'search_food', 'browse_directory', 'open_now', 'contact_of', 'delivery_find']);
const VISITOR_MIN_CONFIDENCE = 0.7;

/** A name the person really wrote: the model must copy it, not invent it. */
function literalInText(text: string, raw: string | null): string | null {
  if (!raw) return null;
  const f = fold(raw).trim();
  if (f.length < 3) return null;
  return fold(text).includes(f) ? raw.trim() : null;
}

async function visitorPre(params: BrainParams, router: WaMasterRouterTurn): Promise<{ topic: CentralTopic | null; reply: BrainResult | null; repair: boolean }> {
  const none = { topic: null, reply: null, repair: false };
  const interpretVisitor = router.interpretVisitor;
  if (!interpretVisitor || router.scope.identityStatus !== 'ok') return none;
  const { text, memory } = params;
  const sum = memory.summary;
  if (text.length < 6 || text.length > 240) return none;
  if (sum.pendingQuestion === 'business_name' || sum.pendingQuestion === 'comercio_select') return none;
  if (extractCoords(text)) return none;
  const pendingFresh = sum.brainPending && params.nowMs - sum.brainPending.atMs <= BRAIN_PENDING_TTL_MS;
  // A pending "where are you?" must not skip the visitor: naming an unknown restaurant (G-04) or
  // saying "tengo un negocio" (G-02) still needs the model. Only a real place answer stays quiet here.
  if (pendingFresh && (looksLikeAddress(text) || looksLikePlaceAnswer(text))) return none;
  const base = classifyCentralTopic({ text, hasShops: false });
  if (!VISITOR_WEAK_TOPICS.has(base.topic)) return none;

  const lastAssistant = [...(memory.turns || [])].reverse().find((t) => t.role === 'assistant')?.text ?? null;
  const out = await interpretVisitor({ text, lastAssistant });
  // Code validates ownership even if the model is wrong or silent (G-02): first-person shop ≠ diner.
  const ownBiz = looksLikeOwnBusinessIntent(text);
  const adoption = looksLikePlatformAdoptionAsk(text);
  if ((!out || out.confidence < VISITOR_MIN_CONFIDENCE) && ownBiz) {
    router.audit?.({ kind: 'visitor_own_business_literal', detail: {} });
    return { topic: 'register', reply: null, repair: false };
  }
  if ((!out || out.confidence < VISITOR_MIN_CONFIDENCE) && adoption) {
    router.audit?.({ kind: 'visitor_platform_adoption_literal', detail: {} });
    return { topic: 'example_menu', reply: null, repair: false };
  }
  if (!out || out.confidence < VISITOR_MIN_CONFIDENCE) return none;
  router.audit?.({ kind: 'visitor_interpreted', detail: { kind: out.kind, topic: out.topic ?? '', repair: out.repair === true } });
  const repair = out.repair === true;
  const keep = { ...none, repair };

  // Model said consumer, but the text is first-person ownership → force own_business (G-02).
  if (out.kind === 'consumer' && ownBiz) {
    router.audit?.({ kind: 'visitor_consumer_overridden', detail: {} });
    return { topic: (out.topic && ['pricing', 'how_start', 'register', 'no_app'].includes(out.topic) ? out.topic : 'register') as CentralTopic, reply: null, repair };
  }
  if ((out.kind === 'consumer' || out.kind === 'other') && adoption) {
    return { topic: 'example_menu', reply: null, repair };
  }

  if (out.kind === 'platform' || out.kind === 'own_business') {
    const topic = (out.topic ?? (out.kind === 'own_business' ? 'register' : 'what_is')) as CentralTopic;
    return { topic, reply: null, repair };
  }

  if (out.kind === 'consumer') {
    // The person names a business: it must exist (even if another list is already on the table).
    // Never accept or invent a restaurant that is neither one we showed nor in the directory (G-04).
    const name = literalInText(text, out.businessName);
    if (name) {
      const c: Ctx = { ...params, tr: base, t: fold(text), shops: [], tools: [] };
      const target = fold(name);
      const known = seenRefsOf(c).some((r) => mentionsRestaurant(fold(text), r.nombre) || fold(r.nombre).includes(target) || target.includes(fold(r.nombre)));
      if (!known) {
        const found = await dirSearch(c, 'search_restaurants', { query: name, limit: 5 });
        if (found.ok) {
          const exists = found.cards.some((card) => fold(card.nombre).includes(target) || target.includes(fold(card.nombre)) || Boolean(card.matchedDish));
          if (!exists) {
            router.audit?.({ kind: 'visitor_business_not_found', detail: {} });
            return {
              topic: null,
              reply: reply(
                c,
                'menu_of',
                [
                  P(
                    `No encuentro *${name}* en el directorio de ${BRAND}, así que no puedo darte su menú ni armar un pedido ahí 🙏`,
                    'Si me dices qué se te antoja y en qué ciudad estás, te muestro los restaurantes que sí están.',
                  ),
                ],
                { skipCompose: true },
              ),
              repair,
            };
          }
        }
      }
    }
  }

  // A clear search (food + a city) or a follow-up over restaurants already on the table is a diner's turn
  // (after the existence check above): let the previous brain continue.
  if (VISITOR_SEARCHY.has(base.topic) && (base.cities.length > 0 || (sum.lastRestaurants || []).length > 0)) return keep;
  return keep;
}

const PLATFORM_MISREAD_TOPICS: ReadonlySet<string> = new Set(['pricing', 'feature', 'register', 'example_menu', 'assistant_info', 'how_start', 'what_is']);

const FRESH_DIRECTORY_SEARCH =
  /\b(donde (?:puedo|consigo|hay|venden|encuentro|conseguir)|busco|se me antoja|antojo de|quiero (?:comer|pedir|pizza|hamburgues|sushi|arepas))\b/;

/** A follow-up about a restaurant already on the table. Null when this message is a new directory search. */
async function continuationTurn(c: Ctx): Promise<BrainResult | null> {
  if (FRESH_DIRECTORY_SEARCH.test(c.t)) return null;
  const list = c.memory.summary.lastRestaurants || [];
  const active = activeRef(c);
  if (!list.length && !active) return null;

  const other = /\b(?:el|la)\s+otro\b|\botro restaurante\b/.test(c.t);
  const hours = /\b(?:a que hora|que hora|horario|abre|abren|cierra|cierran)\b/.test(c.t);
  const where = /\b(?:donde queda|donde esta|donde quedan|su direccion|la direccion)\b/.test(c.t);
  const menu =
    (/\b(?:pasame|mandame|enviame)\b/.test(c.t) && /\b(?:menu|carta)\b/.test(c.t)) ||
    /\b(?:su|ese) menu\b/.test(c.t);
  const delivery = /\b(?:tienen|tiene|hacen|hace)\s+(?:delivery|domicilio)\b/.test(c.t);
  const deictic = /\b(?:esa|ese|este|esta|ahi|alli|el que me (?:recomendaste|mencionaste|dijiste))\b/.test(c.t);
  if (!other && !hours && !where && !menu && !delivery) return null;

  let ref: WaMasterRestaurantRef | null = null;
  if (other && list.length >= 2) {
    ref = (active ? list.find((item) => item.id !== active.id) : null) ?? list[1] ?? null;
  } else if (/\bpizzer/.test(c.t)) {
    const pizzas = list.filter((item) => isPizzaOffering(item.nombre));
    if (pizzas.length === 1) ref = pizzas[0];
    else if (active && pizzas.some((item) => item.id === active.id)) ref = active;
    else ref = pizzas[0] ?? null;
  } else if (deictic || /\b(?:su|sus)\b/.test(c.t)) {
    ref = active ?? (list.length === 1 ? list[0] : list[0] ?? null);
  } else if (active || list.length === 1) {
    ref = active ?? list[0] ?? null;
  } else {
    return null;
  }
  if (!ref) return null;

  const focus = { activeRestaurant: ref, lastRestaurants: keepList(c, ref), brainPending: null };
  if (other && !hours && !where && !menu && !delivery) {
    return reply(c, 'menu_of', [`El otro es *${ref.nombre}*. Menú: ${ref.menuUrl}`], {
      skipCompose: true,
      memoryPatch: focus,
    });
  }
  if (hours) {
    const found = await findByName(c, ref.nombre);
    const card = found.card && fold(found.card.nombre) === fold(ref.nombre) ? found.card : null;
    const schedule = card?.openLabel?.trim();
    const text = schedule
      ? `*${ref.nombre}*: ${schedule}.`
      : typeof card?.isOpen === 'boolean'
        ? `*${ref.nombre}*: ${card.isOpen ? 'abierto ahora' : 'cerrado ahora'}. No tengo su horario completo publicado.`
        : `No tengo el horario de atención de *${ref.nombre}* registrado, así que no voy a inventarlo.`;
    return reply(c, 'hours_of', [P(text, `Menú: ${ref.menuUrl}`)], { skipCompose: true, memoryPatch: focus });
  }
  if (where) {
    const found = await findByName(c, ref.nombre);
    const card = found.card && fold(found.card.nombre) === fold(ref.nombre) ? found.card : null;
    const place = card?.zona?.split('\n')[0]?.trim();
    const text = place
      ? `*${ref.nombre}* queda en ${place}.`
      : `No tengo la dirección de *${ref.nombre}* publicada, así que no voy a inventarla.`;
    return reply(c, 'contact_of', [text], { skipCompose: true, memoryPatch: focus });
  }
  if (menu) {
    return reply(c, 'menu_of', [`El menú de *${ref.nombre}*: ${ref.menuUrl}`], {
      skipCompose: true,
      memoryPatch: focus,
    });
  }
  if (delivery) {
    const { dest, fresh } = await resolveDest(c);
    return deliveryFlow(c, ref, dest, { fresh });
  }
  return null;
}

/**
 * A bare number answers the numbered options the last reply offered. The orchestrator turns it into
 * the sentence that option stands for BEFORE anything reads it, so the brain (permissions,
 * validations, memory) and the legacy flows handle it exactly as if the person had typed it.
 * Without fresh options, a digit keeps its previous meaning.
 */
export async function runCentralBrain(params: BrainParams): Promise<BrainResult | null> {
  const out = await runCentralBrainBase(params);
  if (out) {
    if (params.viaQuick) out.toolsUsed = [...new Set([...out.toolsUsed, 'quick_option'])];
    // Whatever answered this turn, old numbers must not survive it.
    if (out.memoryPatch.quickOptions === undefined) out.memoryPatch = { ...out.memoryPatch, quickOptions: null };
  }
  return out;
}

async function runCentralBrainBase(params: BrainParams): Promise<BrainResult | null> {
  const router = params.router?.active ? params.router : null;
  let out: BrainResult | null;
  let repairFlag = false;
  if (router) {
    let pre: RouterPre = { result: null, interp: null, openAfter: false };
    try {
      pre = await routerPreempt(params, router);
    } catch (err) {
      // The router must never break a turn: on any error the previous brain answers.
      console.error('[wa-router] preempt_failed', err instanceof Error ? err.message.slice(0, 120) : 'unknown');
    }
    const interp = pre.interp;
    if (interp) {
      router.audit?.({ kind: 'router_decision', detail: { source: interp.source, action: interp.editAction, mode: interp.mode, domain: interp.domain ?? '' } });
    }
    // Number with no registered business: the model reads what the person wants when the keyword
    // evidence is weak; the code validates it (closed topics, literal names, the directory).
    let innerParams = params;
    let visitorOut: BrainResult | null = null;
    let visitorRepair = false;
    if (!pre.result && !(params.identity.comercios || []).length && router.interpretVisitor) {
      try {
        const v = await visitorPre(params, router);
        visitorOut = v.reply;
        visitorRepair = v.repair;
        if (v.topic) innerParams = { ...params, visitorTopic: v.topic };
      } catch (err) {
        console.error('[wa-router] visitor_failed', err instanceof Error ? err.message.slice(0, 120) : 'unknown');
      }
    }
    out = pre.result ?? visitorOut ?? (await runCentralBrainInner(innerParams));
    repairFlag = Boolean(pre.interp?.repair) || visitorRepair;
    if (out && !pre.result && pre.openAfter) out = routerRecordStart(params, router, out, pre);

    // Gold rule: when the model understood the turn, the older logic must not contradict it. The
    // existing brain either had no answer ("no te entendí") or read a merchant request as a diner's
    // ("¿qué horario tengo?" → a restaurant called "Disculpa"): in both cases the validated
    // understanding answers instead (the old code only validates data and permissions).
    const hasShops = (params.identity.comercios || []).length > 0;
    if (!pre.result && interp && hasShops && interp.mode !== 'consumer') {
      // "súbele el precio a la margarita" read as ElMenúXFA's own plans (pricing/feature/…) is the
      // same kind of contradiction when the model already recognised a merchant catalog/own-business turn.
      const modelSawMerchantAction = interp.mode === 'merchant' && (interp.editAction === 'start' || Boolean(interp.domain));
      // "Disculpa, no te entendí" (topic greeting) must also yield to the validated merchant reading (G-08).
      const brainMissed = !out || out.replies.some((r) => /no te entend/i.test(r));
      const innerConsumerish =
        brainMissed || CONSUMER_FLAVOURED.has(out!.topic) || (modelSawMerchantAction && PLATFORM_MISREAD_TOPICS.has(out!.topic));
      if (innerConsumerish) {
        try {
          if (interp.editAction === 'start') {
            out = (await routerStartFallback(params, router, interp)) ?? out;
          } else if (interp.mode === 'merchant' && interp.domain && interp.editAction === 'none' && !interp.foreignBusiness) {
            out = (await routerDomainFallback(params, router, interp)) ?? out;
          }
          // Still nothing: ask a concrete question instead of "no te entendí" (never guess).
          if (!out && (interp.mode === 'merchant' || interp.clarify)) {
            const tr = classifyCentralTopic({ text: params.text, hasShops: true });
            const c: Ctx = { ...params, tr, t: fold(params.text), shops: params.identity.comercios || [], tools: [] };
            out = routerClarify(c, router, interp, pruneWorkItems(params.memory.summary.workItems, params.nowMs));
          }
        } catch (err) {
          console.error('[wa-router] fallback_failed', err instanceof Error ? err.message.slice(0, 120) : 'unknown');
        }
      }
    }
  } else {
    out = await runCentralBrainInner(params);
  }
  // Validator: the model read that the person was NOT understood; if the answer is the same one just
  // sent, never send it again: own the misunderstanding and ask differently.
  if (out && repairFlag && !out.delegate && out.replies.length && sameAsPrevious(out.replies, params.memory)) {
    out = { ...out, replies: [repairReply((params.identity.comercios || []).length > 0)], skipCompose: true, toolsUsed: [...out.toolsUsed, 'repeat_guard'] };
  }
  // Remember every restaurant shown (bounded) so the person can come back to one by name later.
  if (out && (out.memoryPatch.lastRestaurants?.length || out.memoryPatch.activeRestaurant)) {
    const shown = [...(out.memoryPatch.lastRestaurants || []), ...(out.memoryPatch.activeRestaurant ? [out.memoryPatch.activeRestaurant] : [])];
    const merged: WaMasterRestaurantRef[] = [];
    const ids = new Set<string>();
    for (const r of [...shown, ...(params.memory.summary.seenRestaurants || [])]) {
      if (!r?.id || ids.has(r.id)) continue;
      ids.add(r.id);
      merged.push(r);
    }
    out.memoryPatch = { ...out.memoryPatch, seenRestaurants: merged.slice(0, 12) };
  }
  // The restaurant we are "on" expires: stamp it whenever the brain (re)selects or clears one.
  if (out && 'activeRestaurant' in out.memoryPatch && !('activeAtMs' in out.memoryPatch)) {
    out.memoryPatch = { ...out.memoryPatch, activeAtMs: out.memoryPatch.activeRestaurant ? params.nowMs : null };
  }
  // The brain never executes legacy admin proposals; a stale one must not block it
  // (or resurface later), so drop it as soon as the brain owns the turn.
  if (out && params.memory.summary.pendingAdminProposal) {
    out.memoryPatch = { ...(out.memoryPatch || {}), pendingAdminProposal: null };
  }
  return out;
}

async function runCentralBrainInner(params: BrainParams): Promise<BrainResult | null> {
  const { memory, identity, text } = params;
  const sum = memory.summary;

  // Legacy multi-step flows keep their own logic.
  if (sum.pendingQuestion === 'prospect_or_diner') {
    const x = foldColloquial(fold(text));
    const join =
      prospectSignal(text) === 'register' ||
      /\b(registrar|negocio|restaurante|local|afiliar|unirme|formar parte|la primera|tengo uno|tengo un)\b/.test(x);
    const diner = /\b(pedir|comer|buscar|cliente|la segunda|pizza|hamburgues|soy cliente)\b/.test(x) && !join;
    if (join) {
      const shopsNow = identity.comercios || [];
      const tr = classifyCentralTopic({ text, hasShops: shopsNow.length > 0 });
      const c: Ctx = { ...params, tr: { ...tr, topic: 'register' }, t: fold(text), shops: shopsNow, tools: [] };
      return registerFlow(c);
    }
    if (!diner) {
      const shopsNow = identity.comercios || [];
      const tr = classifyCentralTopic({ text, hasShops: shopsNow.length > 0 });
      const c: Ctx = { ...params, tr, t: fold(text), shops: shopsNow, tools: [] };
      return reply(
        c,
        'register',
        [
          P(
            'Puedo ayudarte de dos formas: registrar tu negocio en El Menú Xfa, o buscar el menú de un restaurante para pedir.',
            '¿Cuál de las dos quieres?',
          ),
        ],
        { skipCompose: true, memoryPatch: { pendingQuestion: 'prospect_or_diner', activeService: 'commercial' } },
      );
    }
    return runCentralBrainInner({
      ...params,
      memory: { ...memory, summary: { ...sum, pendingQuestion: null } },
    });
  }
  if (sum.pendingQuestion === 'business_name' || sum.pendingQuestion === 'comercio_select') return null;

  const shops = identity.comercios || [];
  const t = fold(text);
  const trBase0 = classifyCentralTopic({ text, hasShops: shops.length > 0 });
  // Router (number with no business): the model read this as a platform question / own-business
  // request; the validated topic replaces the keyword guess (the knowledge base still answers).
  const trBase: TopicResult = params.visitorTopic ? { ...trBase0, topic: params.visitorTopic, cities: [] } : trBase0;
  // Router: "quiero hacer el pedido ya" is an order request (the base classifier only knows "pedir").
  const tr1: TopicResult =
    params.router?.active && trBase.topic === 'unknown' && ORDER_NOW.test(fold(text)) ? { ...trBase, topic: 'order_howto' } : trBase;
  // In the middle of a restaurant conversation, "precios" / "cuánto cuesta" / "cambiar" are about the food,
  // not about ElMenúXFA's commercial plans (the classifier checks the business vocabulary first).
  const consumerCtx = Boolean(freshTask(sum.task, params.nowMs)) || Boolean(activeRef({ ...params, tr: tr1, t, shops, tools: [] }));
  // Never demote a topic the visitor interpreter already validated (G-02: register → food search).
  const platformMisread =
    !params.visitorTopic &&
    consumerCtx &&
    (tr1.topic === 'pricing' || tr1.topic === 'register' || tr1.topic === 'feature') &&
    !PLATFORM_WORDS.test(foldColloquial(t)) &&
    prospectSignal(text) !== 'register';
  const tr0: TopicResult = platformMisread ? { ...tr1, topic: 'unknown' } : tr1;
  const c: Ctx = { ...params, tr: tr0, t, shops, tools: [] };

  // "Registrar un nuevo menú": the same account (a second business) or an independent one. With no
  // business linked to this number it is simply the registration of a first business.
  const newMenu = newMenuTurn(text);
  if (newMenu) {
    return shops.length ? newMenuFlow(c, newMenu) : registerFlow({ ...c, tr: { ...tr0, topic: 'register' } });
  }

  if (!shops.length && prospectSignal(text) === 'ask' && !['register', 'pricing', 'how_start', 'what_is'].includes(tr0.topic)) {
    return reply(
      c,
      'register',
      [
        P(
          'Puedo ayudarte de dos formas: registrar tu negocio en El Menú Xfa, o buscar el menú de un restaurante para pedir.',
          '¿Cuál de las dos quieres?',
        ),
      ],
      { skipCompose: true, memoryPatch: { pendingQuestion: 'prospect_or_diner', activeService: 'commercial' } },
    );
  }

  // A photo / PDF the vision model already described (payment receipt, dish, menu, …).
  const imageTurn = parseImageTurn(text);
  if (imageTurn) return imageFlow(c, imageTurn, params);

  // The role follows THIS turn's words: an owner's command must never be read as a diner's
  // zone answer / list pick left over from an earlier consumer conversation.
  const inOwnerThread =
    sum.activeService === 'admin' &&
    (Boolean(sum.brainPending?.kind === 'offer' && params.nowMs - sum.brainPending.atMs <= BRAIN_PENDING_TTL_MS) ||
      Boolean(sum.lastHandoffAtMs && params.nowMs - sum.lastHandoffAtMs <= BRAIN_PENDING_TTL_MS));
  const merchantVoice = detectMerchantVoice(text, shops.length > 0, inOwnerThread);
  if (merchantVoice && isBareOwnerStatement(text)) {
    return ownerWelcome(c);
  }

  // STEP 0 — a product named with no stated intent, from a number that has a registered business:
  // is it to CONSUME (order it, maybe at another business) or to MANAGE (their own menu)? Ask, never guess.
  // Numbers with no registered business never get here (shops.length === 0 → normal flows).
  if (shops.length > 0 && !extractCoords(text)) {
    const productOut = await productIntentTurn(c, merchantVoice);
    if (productOut) return productOut;
  }

  // STEP 1 — what operation does THIS message ask for? (search / compare / exclude / reset).
  // Runs BEFORE continuity: a directory-wide ask that also names the current restaurant
  // ("no quiero consultar el menú de TORO BRAVO… busca todos…") must not be swallowed as an order.
  if (!merchantVoice) {
    const continued = await continuationTurn(c);
    if (continued) return continued;
    const live = taskOf(c);
    const plan = planTurn({
      text,
      t,
      tr: tr0,
      // Seen earlier in the thread counts: "2 hamburguesas de QA Burger" after a pizza detour
      // must not start a new city search (G-03). The current list still drives compare/count.
      known: seenRefsOf(c),
      active: activeRef(c),
      listed: live ? sum.lastRestaurants || [] : [],
      task: live,
      foodHint: sum.foodHint ?? null,
      hasCoords: Boolean(extractCoords(text)),
      hasPlace: Boolean(sum.placeText || sum.zone || sum.geo),
      deliveryQuestion: isDeliveryQuestion(t),
    });
    if (plan) {
      const out = await runPlan(c, plan);
      if (out) return out;
    }
  }

  // Continuity: a restaurant shown EARLIER + something from its menu in the same message
  // ("el de QA Burger, 2 hamburguesas para delivery"). Only when planTurn did not claim the turn.
  // Also: "total de dos hamburguesas" after a pizza detour — no name, but exactly one seen shop
  // sells that category (G-03).
  if (
    !merchantVoice &&
    !extractCoords(text) &&
    !looksLikeAddress(text) &&
    (['menu_of', 'search_food', 'browse_directory', 'open_now', 'delivery_find', 'unknown', 'pricing'] as string[]).includes(tr0.topic)
  ) {
    const seen = seenRefsOf(c);
    const liveActive = activeRef(c);
    const cand = seen.find((r) => mentionsRestaurant(t, r.nombre)) ?? (seen.length ? uniquePartialMatch(seen, t) : null);
    if (cand) {
      const snapC = await getSnapshot(c, cand);
      if (snapC?.online && orderMentions(c, snapC, { mentionOnly: true }).length) return selectRestaurant(c, cand);
    } else if (seen.length && (tr0.food || /\b(total|cuanto|pido|dos|tres)\b/.test(t))) {
      // Only probe restaurants whose name aligns with the food word — never open every menu
      // just to ask "which one?" (Caracas pizza list + "dos margarita" must stay name-only).
      const foodTok = fold(tr0.food?.category || tr0.food?.query || tr0.food?.label || '');
      const aligned = foodTok
        ? seen.filter((r) => restaurantNameFitsFood(fold(r.nombre), foodTok))
        : seen.length === 1
          ? seen
          : [];
      const hits: WaMasterRestaurantRef[] = [];
      for (const r of aligned.slice(0, 4)) {
        const snapC = await getSnapshot(c, r);
        if (snapC?.online && orderMentions(c, snapC, { mentionOnly: true }).length) hits.push(r);
      }
      if (hits.length === 1) return selectRestaurant(c, hits[0]!);
      // G-03: "QA Burger" after pizza detour — several burgers may match. Only disambiguate when
      // the message actually names a shop (never steal an already-active restaurant on bare
      // "las más baratas" / follow-ups).
      if (hits.length > 1 && !liveActive) {
        const said = new Set(t.split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 3));
        const scored = hits
          .map((r) => ({
            r,
            n: fold(r.nombre)
              .split(/[^a-z0-9ñ]+/)
              .filter((w) => w.length >= 3 && said.has(w)).length,
          }))
          .sort((a, b) => b.n - a.n);
        if (scored[0] && scored[0].n > 0 && scored[0].n > (scored[1]?.n ?? 0)) {
          return selectRestaurant(c, scored[0].r);
        }
        const z = fold(sum.zone || sum.placeText || '');
        const zTok = z.split(/[^a-z0-9ñ]+/).find((w) => w.length >= 5) || '';
        const zoned = zTok
          ? hits.filter((r) => fold(r.slug).includes(zTok) || fold(r.nombre).includes(zTok))
          : [];
        if (zoned.length === 1) return selectRestaurant(c, zoned[0]!);
      }
    }
  }

  // G-04: after choosing a restaurant (and often after a commerce handoff), "cómo me las traen /
  // aquí" must keep that shop — never fall into "¿comida o gestionar tu negocio?".
  // Narrow trigger: howto/bring phrasing only. Do NOT steal "total con delivery" / menu totals
  // (those stay in menuTurn / delivery_find earlier in the pipeline).
  const deliveryFollowUp =
    !merchantVoice &&
    /\b(me las (?:traen|traigan|llevan|lleven)|como (?:hago|haces) para que|como me (?:las |lo )?trae|traer(?:las|me|nos)?(?:\s+aqui|\s+aca)?)\b/.test(
      t,
    ) &&
    !/\b(cuanto|total|subtotal|precio|hamburg|pizza|margarita|villa|lomito)\b/.test(t);
  if (deliveryFollowUp) {
    const shop = activeRef(c) ?? (sum.lastRestaurants?.length === 1 ? sum.lastRestaurants[0]! : null);
    if (shop) {
      let dest: Dest | null = recentGeo(c);
      if (!dest && sum.placeText) {
        try {
          dest = await geocodeAddress(sum.placeText);
        } catch {
          dest = null;
        }
      }
      if (!dest && looksLikeAddress(text)) {
        try {
          dest = await geocodeAddress(text);
        } catch {
          dest = null;
        }
      }
      const handoff =
        sum.lastHandoffUrl && sum.lastHandoffAtMs && c.nowMs - sum.lastHandoffAtMs <= BRAIN_PENDING_TTL_MS
          ? sum.lastHandoffUrl
          : null;
      if (handoff) {
        return reply(
          c,
          'delivery_find',
          [
            P(
              `Seguimos con *${shop.nombre}*. El delivery se confirma en su asistente (dirección y tarifa publicada):`,
              handoff,
              dest?.label
                ? `Si quieres, también puedo revisar con lo publicado usando *${dest.label}* — dime un sector más preciso si hace falta.`
                : `Si prefieres, dime tu sector o dirección y te digo lo que tiene publicado de delivery (sin inventar tarifas).`,
            ),
          ],
          { skipCompose: true, memoryPatch: { activeRestaurant: shop, lastRestaurants: keepList(c, shop) } },
        );
      }
      return deliveryFlow(c, shop, dest, { fresh: Boolean(dest), pendingTopic: 'delivery_find' });
    }
  }

  // "Empecemos de nuevo": the previous task (restaurant, list, exclusions, open question) is dropped;
  // where the person is and what they like are kept — they never asked to forget those.
  if (!merchantVoice) {
    const rs = detectReset(text);
    if (rs.reset) {
      const resetPatch: Partial<WaMasterSummary> = {
        activeRestaurant: null,
        activeAtMs: null,
        lastRestaurants: [],
        lastMenuView: null,
        brainPending: null,
        task: null,
        foodHint: null,
      };
      if (fold(rs.rest).length >= 3) {
        const out = await runCentralBrainInner({
          ...params,
          text: rs.rest,
          memory: { ...memory, summary: { ...sum, ...resetPatch } },
        });
        if (out) {
          return {
            ...out,
            replies: out.replies.length ? [`Listo, empezamos de nuevo 🙌\n\n${out.replies[0]}`, ...out.replies.slice(1)] : out.replies,
            memoryPatch: { ...resetPatch, ...out.memoryPatch },
          };
        }
      }
      const place = sum.placeText || sum.geo?.label || null;
      return reply(
        c,
        'greeting',
        [
          P(
            `Listo, empezamos de nuevo 🙌${place ? ` Sigo con tu ubicación (*${place}*).` : ''}`,
            '¿Qué se te antoja y en qué ciudad lo buscamos?',
          ),
        ],
        { skipCompose: true, memoryPatch: resetPatch },
      );
    }
  }

  const pending: WaMasterBrainPending | null =
    !merchantVoice && sum.brainPending && params.nowMs - sum.brainPending.atMs <= BRAIN_PENDING_TTL_MS
      ? sum.brainPending
      : null;

  // The person is working with one restaurant: questions about its products, prices, variants,
  // totals and budget are answered from its real menu — before anything else can swallow them
  // (a pending "where are you?" would read "las 3 más baratas" as an address).
  const knownRefs = knownRefsOf(c);

  // Follow-ups over the restaurants on the table (the search/compare plan above already ran): "¿cuál es la más barata?".
  if (!merchantVoice && !extractCoords(text)) {
    const deliveryQ = isDeliveryQuestion(t) && !isRestaurantListAsk(t);
    const hasActive = Boolean(activeRef(c));
    const cross = crossAsk(t);
    if (
      cross &&
      !deliveryQ &&
      (sum.lastRestaurants || []).length >= 2 &&
      (!hasActive || /\b(entre (estas|esas|ellas|los|las)|de las opciones|de estos|de esos)\b/.test(t)) &&
      !knownRefs.some((r) => mentionsRestaurant(t, r.nombre))
    ) {
      const out = await crossCompareFlow(c, cross);
      if (out) return out;
    }
  }

  const liveActive = activeRef(c);
  const otherMentioned = seenRefsOf(c).find((r) => r.id !== liveActive?.id && mentionsRestaurant(t, r.nombre));
  const menuRef = otherMentioned ?? activeRef(c);
  const searchish =
    (tr0.topic === 'search_food' || tr0.topic === 'browse_directory' || tr0.topic === 'open_now') && tr0.cities.length > 0;
  if (
    menuRef &&
    !merchantVoice &&
    !searchish &&
    !extractCoords(text) &&
    !(looksLikeAddress(text) && (pending?.kind === 'delivery' || pending?.kind === 'zone'))
  ) {
    const menuOut = await menuTurn(c, menuRef);
    if (menuOut) return menuOut;
  }

  // They named one of the restaurants we listed ("me interesa Bladi Jaiper"): that is the pick —
  // never a new search (a name like "Hamburguesería X" contains "hamburguesa").
  if (
    !merchantVoice &&
    !isDeliveryQuestion(t) &&
    !extractCoords(text) &&
    (['menu_of', 'search_food', 'browse_directory', 'open_now', 'unknown'] as string[]).includes(tr0.topic)
  ) {
    const named = (sum.lastRestaurants || []).find((r) => mentionsRestaurant(t, r.nombre));
    if (named) return selectRestaurant(c, named);
  }
  // We asked where they are to quote a restaurant's delivery: location or address answers it.
  if (pending?.kind === 'delivery' && pending.comercioId) {
    const ref =
      (sum.lastRestaurants || []).find((r) => r.id === pending.comercioId) ??
      (sum.activeRestaurant?.id === pending.comercioId ? sum.activeRestaurant : undefined);
    if (ref) {
      let point: Dest | null = extractCoords(text);
      const addressLike =
        looksLikeAddress(text) ||
        (tr0.topic === 'unknown' &&
          t.length <= 200 &&
          t.length >= 4 &&
          !/^(no|nada|gracias|ok|okey|listo|dale|si|olvidalo|cancel\w*|luego|despues|mas tarde)\b/.test(t));
      if (!point && addressLike) point = await geocodeAddress(text);
      if (point && pending.topic === 'menu_total') {
        const total = await totalFromView(c, ref, point);
        if (total) return total;
      }
      if (point) return deliveryFlow(c, ref, point, { fresh: true });
      if (addressLike) {
        return reply(
          c,
          'delivery_find',
          [
            P(
              'No logré ubicar esa dirección 🤔',
              `Pruébala con sector y ciudad, o ${LOCATION_HOWTO}.`,
            ),
          ],
          { memoryPatch: { brainPending: { ...pending, atMs: c.nowMs } } },
        );
      }
    }
  }

  // "Esa no es mi ubicación": forget the remembered place and ask again (never keep a wrong one).
  if (!merchantVoice && !extractCoords(text) && WRONG_LOCATION.test(t)) {
    const out = askLocation(c, 'browse_directory', {
      category: pending?.category ?? null,
      query: pending?.query ?? c.memory.summary.task?.food?.query ?? null,
    });
    out.replies = [
      P(
        'Entendido, olvido esa ubicación 👍',
        'Escríbeme tu dirección con *sector y ciudad* (ej. «Av. Bolívar Norte, La Viña, Valencia») y busco de nuevo. En el celular también puedes enviar tu ubicación; en WhatsApp Web/PC escribe la dirección.',
      ),
    ];
    out.memoryPatch = { ...out.memoryPatch, geo: null, placeText: null };
    return out;
  }

  // A shared WhatsApp location (current or live), a maps link or raw coordinates.
  const sharedPoint = merchantVoice ? null : extractCoords(text);
  if (sharedPoint) {
    return nearbyFlow(c, sharedPoint, pending?.kind === 'zone' ? pending : null, true);
  }

  // Router: while we wait for a place, a sentence that asks for something else ("dime qué pizzas tienes",
  // "quiero hacer el pedido ya") is a NEW request, not an address. The model decides; the geocoder
  // (code) still validates any place. Unknown verdict → previous behaviour.
  let notAPlace = false;
  let placeKind: 'place' | 'request' | 'other' | null = null;
  if (
    params.router?.active &&
    params.router.classifyPlace &&
    pending?.kind === 'zone' &&
    pending.near &&
    !merchantVoice &&
    t.split(/\s+/).filter(Boolean).length >= 4
  ) {
    const lastAssistant = [...memory.turns].reverse().find((x) => x.role === 'assistant')?.text ?? null;
    const verdict = await params.router.classifyPlace({ text, lastAssistant }).catch(() => null);
    if (verdict === 'request' || verdict === 'other') {
      notAPlace = true;
      placeKind = verdict;
      params.router.audit?.({ kind: 'router_decision', detail: { source: 'model', decision: 'not_a_place' } });
    }
  }
  // The model says it is a request, not a place: continue THAT request (the location was already
  // asked once, so a second miss lists restaurants) unless a restaurant is named, in which case the
  // normal restaurant flows answer.
  if (notAPlace && placeKind === 'request' && pending?.kind === 'zone') {
    const namesKnown = knownRefsOf(c).some((r) => mentionsRestaurant(t, r.nombre));
    const searchy =
      Boolean(tr0.food) ||
      (['unknown', 'menu_of', 'contact_of', 'search_food', 'browse_directory', 'delivery_find', 'open_now'] as string[]).includes(tr0.topic);
    if (!namesKnown && searchy) {
      const nearTopic = (['search_food', 'open_now', 'delivery_find'] as const).includes(pending.topic as never)
        ? (pending.topic as 'search_food' | 'open_now' | 'delivery_find')
        : 'search_food';
      return locationGate(
        c,
        nearTopic,
        {
          category: tr0.food?.category ?? pending.category ?? null,
          query: tr0.food?.query ?? pending.query ?? null,
          openOnly: nearTopic === 'open_now' || pending.openOnly,
        },
        tr0.food?.label ?? pending.query ?? null,
      );
    }
  }

  // "hamburguesas" in answer to "where are you?" says WHAT they want, not where they are: keep the
  // food and ask for the place again (never send a dish to the geocoder).
  if (
    !notAPlace &&
    !merchantVoice &&
    pending?.kind === 'zone' &&
    tr0.food &&
    !tr0.cities.length &&
    !looksLikeAddress(text) &&
    !NEAR_ME.test(t) &&
    t.split(/\s+/).filter(Boolean).length <= 4
  ) {
    const nearTopic = (['search_food', 'open_now', 'delivery_find'] as const).includes(pending.topic as never)
      ? (pending.topic as 'search_food' | 'open_now' | 'delivery_find')
      : 'search_food';
    return askLocation(
      c,
      nearTopic,
      { category: tr0.food.category ?? null, query: tr0.food.query ?? null, openOnly: pending.openOnly },
      tr0.food.label ?? tr0.food.query ?? null,
    );
  }
  // A question about something else ("¿cuál es su número?", "¿cómo pago?") is not an address either.
  const asksSomethingElse =
    /[?¿]/.test(text) && !(['unknown', 'coverage', 'search_food', 'browse_directory'] as string[]).includes(tr0.topic);

  // A typed address / sector in answer to "where are you?" (or clearly describing a place).
  if (
    !notAPlace &&
    !asksSomethingElse &&
    pending?.kind === 'zone' &&
    t.length <= 200 &&
    (pending.near || looksLikeAddress(text)) &&
    !CITY_ONLY(t, tr0.cities) &&
    // A greeting, filler or mis-heard voice note is not an address: never send it to the geocoder.
    looksLikePlaceAnswer(text) &&
    // Router: an intent gate BEFORE the geocoder — the classifier already knows this is a greeting.
    !(params.router?.active && tr0.topic === 'greeting') &&
    // "pizza cerca de mí" is a NEW request (it asks for the location again), not a place.
    !(NEAR_ME.test(t) && tr0.topic !== 'unknown')
  ) {
    const point = await geocodeAddress(text);
    if (point) return nearbyFlow(c, point, pending);
    if (pending.near) {
      return reply(
        c,
        (pending.topic as CentralTopic) || 'search_food',
        [
          P(
            'No logré ubicar esa dirección 🤔',
            'Prueba con *sector y ciudad* (ej. «Av. Bolívar Norte, urbanización La Viña, Valencia»). En WhatsApp Web/PC no se puede enviar ubicación en vivo: escribe la dirección así para que pueda buscar lo más cercano.',
          ),
        ],
        { memoryPatch: { brainPending: { ...pending, atMs: c.nowMs } } },
      );
    }
  }

  // Pending follow-ups first (short answers to our last question).
  if (pending) {
    if (pending.kind === 'offer') {
      if (AFFIRM.test(t) && t.length < 40 && pending.url) {
        const withContext = pending.url.includes('?h=');
        return reply(c, 'merchant_ops', [
          withContext
            ? `Aquí lo tienes de nuevo: ${pending.url}\n\nInicia sesión ahí y continúa; ya tiene el contexto de tu solicitud.`
            : `Aquí lo tienes de nuevo: ${pending.url}\n\nAhí puedes entrar con tu cuenta o crear una nueva con otro correo.`,
        ], {
          memoryPatch: { brainPending: null },
        });
      }
      if (PANEL.test(t) && t.length < 40 && pending.panelHint) {
        return reply(c, 'merchant_ops', [`Perfecto: ${pending.panelHint}. Si te atoras, me avisas.`], {
          memoryPatch: { brainPending: null },
        });
      }
    }
    // A bare number while we wait for a place is not a place ("1" is not a zone): ask for the place again.
    if (pending.kind === 'name' && tr0.topic === 'ack') {
      // "ok" / "si" while the restaurant's name is being asked: ask again, do not drop the question.
      return reply(c, 'menu_of', [P('🍽️ Dime el *nombre del restaurante* para seguir.')], { memoryPatch: { brainPending: pending } });
    }
    if (pending.kind === 'zone' && (/^\d{1,2}$/.test(t.trim()) || tr0.topic === 'ack')) {
      return reply(
        c,
        'search_food',
        [P('📍 Para mostrarte lo más cercano necesito saber dónde estás.', 'Escríbeme tu dirección con *sector y ciudad* (ej. «Av. Bolívar Norte, La Viña, Valencia»). En el celular también puedes enviar tu ubicación; en WhatsApp Web/PC escribe la dirección.')],
        { memoryPatch: { brainPending: pending } },
      );
    }
    if (!notAPlace && pending.kind === 'zone' && (tr0.topic === 'unknown' || tr0.topic === 'coverage' || tr0.topic === 'how_start') && t.length <= 60) {
      const zone = extractCities(t)[0] || cleanName(text) || null;
      if (zone) {
        const topic = (['search_food', 'browse_directory', 'open_now', 'delivery_find'] as const).includes(pending.topic as never)
          ? (pending.topic as 'search_food' | 'browse_directory' | 'open_now' | 'delivery_find')
          : 'browse_directory';
        const out = await foodFlow(c, topic, {
          zone,
          category: pending.category,
          query: pending.query,
          label: pending.query || pending.category || null,
          openOnly: pending.openOnly,
        });
        out.memoryPatch = { ...out.memoryPatch, zone };
        return out;
      }
    }
    if (
      pending.kind === 'name' &&
      (tr0.topic === 'unknown' || tr0.topic === 'menu_of' || tr0.topic === 'contact_of' || tr0.topic === 'how_start') &&
      t.length <= 80
    ) {
      // "¿cuánto me sale con delivery?" is a question, not the restaurant's name.
      const questionLike = /[?¿]/.test(text) || /^(cuanto|como|que|donde|cual|cuando|por que|y si|tiene|tienen|hay)\b/.test(t);
      const name = extractRestaurantName(text) || (questionLike ? null : cleanName(text));
      if (name && pending.topic === 'delivery_find') {
        const { card } = await findByName(c, name);
        if (card) {
          let dest: { lat: number; lng: number; label?: string | null } | null = recentGeo(c);
          if (!dest && looksLikeAddress(text)) dest = await geocodeAddress(text);
          return deliveryFlow(c, toRefs([card], c.config)[0], dest, { fresh: false });
        }
        return reply(
          c,
          'delivery_find',
          [P(`No ubico un restaurante llamado *${name}* 🤔`, '¿Me das el nombre exacto o la ciudad?')],
          { memoryPatch: { brainPending: { ...pending, atMs: c.nowMs } } },
        );
      }
      if (name) {
        const topic = (['menu_of', 'contact_of', 'hours_of', 'payments', 'restaurant_assistant'] as const).includes(pending.topic as never)
          ? (pending.topic as CentralTopic)
          : 'menu_of';
        return restaurantFlow(c, topic, name);
      }
    }
  }

  // Ordinal pick from a list we just showed ("la segunda", "2").
  const last = sum.lastRestaurants || [];
  // Router on: also "el número 1", "la 2", "opción 3", and a restaurant named by a word only it has.
  const ordNum = params.router?.active && t.length <= 60 ? /\b(?:numero|opcion|el|la|#)\s*([1-5])\b/.exec(t) : null;
  if (!merchantVoice && last.length && (/\b(la |el )?(primera|primero|segunda|segundo|tercera|tercero)\b/.test(t) || /^[1-5]$/.test(t.trim()) || ordNum)) {
    const idx = ordNum
      ? Number(ordNum[1]) - 1
      : /primer|^1$/.test(t) ? 0 : /segund|^2$/.test(t) ? 1 : /tercer|^3$/.test(t) ? 2 : Number(t.trim()) - 1;
    const pick = last[idx] || last[0];
    if (pick) return selectRestaurant(c, pick);
  }
  if (!merchantVoice && params.router?.active && last.length > 1 && t.length <= 60) {
    const byWord = uniquePartialMatch(last, t);
    if (byWord) return selectRestaurant(c, byWord);
  }

  // Bare digit with no open question: never invent a menu — ask naturally.
  if (/^[0-9]$/.test(t.trim())) {
    return reply(c, 'greeting', ['Disculpa, no te entendí. Explícame mejor qué necesitas, porfa.'], {
      memoryPatch: { brainPending: null },
    });
  }

  // "¿abren hoy?" while talking about one restaurant asks for ITS hours, not for open places nearby.
  const topic: CentralTopic =
    tr0.topic === 'open_now' && activeRef(c) && !tr0.cities.length && !tr0.food && !NEAR_ME.test(t) && !REST_PLURAL_RE.test(t)
      ? 'hours_of'
      : tr0.topic;
  const clearPending = { brainPending: null } as Partial<WaMasterSummary>;
  const finish = (r: BrainResult | null): BrainResult | null => {
    if (!r) return r;
    if (!('brainPending' in r.memoryPatch)) r.memoryPatch = { ...r.memoryPatch, ...clearPending };
    return r;
  };

  if (merchantVoice && CONSUMER_FLAVOURED.has(topic)) {
    const out = await merchantFlow(c, inferMerchantDomain(text), 'ops');
    out.memoryPatch = { ...out.memoryPatch, lastRestaurants: [], zone: null };
    return out;
  }

  const activeForOrder = activeRef(c);
  if (!merchantVoice && topic === 'order_howto' && activeForOrder) {
    return finish(await orderAtRestaurant(c, activeForOrder));
  }

  // "¿Cuánto sería el total de dos margarita con delivery?" with no restaurant chosen: a total needs ONE
  // restaurant's real menu and tariff — ask which, never invent it and never reuse a stale one.
  if (
    !merchantVoice &&
    !activeRef(c) &&
    ((['unknown', 'search_food', 'delivery_find', 'browse_directory', 'menu_of'] as string[]).includes(tr0.topic) ||
      (['pricing', 'feature'] as string[]).includes(tr0.topic)) &&
    !PLATFORM_WORDS.test(t) &&
    (Boolean(tr1.food) || (sum.lastRestaurants || []).length > 0 || Boolean(sum.foodHint)) &&
    /\b(?:total|cuanto (?:cuesta|costaria|seria|sale|saldria|pagaria|pago|me sale|me costaria)|cuanto es)\b/.test(t) &&
    /\b(?:pedido|orden|delivery|domicilio|envio|total)\b/.test(t)
  ) {
    const listed = (sum.lastRestaurants || []).filter((r) => !isExcluded(r.nombre, sum.task?.excluded ?? [])).slice(0, 6);
    return reply(
      c,
      'search_food',
      [
        P(
          'Para calcular el total de un pedido con delivery necesito saber de *cuál restaurante* es (cada uno tiene su menú y su tarifa).',
          listed.length ? `Dime uno de estos: ${listed.map((r) => `*${r.nombre}*`).join(', ')}.` : 'Dime el nombre del restaurante, o pídeme que busque los de tu zona.',
        ),
      ],
      { skipCompose: true },
    );
  }

  // "¿Hacen delivery hasta mi casa y cuánto cobran?": answer from the restaurant's real tariff.
  if (!merchantVoice && isDeliveryQuestion(t)) {
    const out = await deliveryQuestionFlow(c);
    if (out) return out;
  }

  // "Restaurantes cerca de mí": ask for the live location / address (or reuse a fresh one).
  const nearTopics = ['search_food', 'browse_directory', 'open_now', 'delivery_find'] as const;
  type NearTopic = (typeof nearTopics)[number];
  const isNearTopic = (nearTopics as readonly string[]).includes(topic);
  if ((isNearTopic || topic === 'unknown') && NEAR_ME.test(t) && tr0.cities.length === 0) {
    const nearTopic: NearTopic = isNearTopic ? (topic as NearTopic) : 'browse_directory';
    const extra: Partial<WaMasterBrainPending> = {
      category: tr0.food?.category ?? null,
      query: tr0.food?.query ?? null,
      openOnly: topic === 'open_now',
    };
    let geo = recentGeo(c);
    if (!geo && looksLikeAddress(text)) geo = await geocodeAddress(text);
    if (!geo) return askLocationOnce(c, nearTopic, extra);
    return nearbyFlow(c, geo, { kind: 'zone', near: true, topic: nearTopic, atMs: c.nowMs, ...extra });
  }

  // A price/plan-sounding question in a restaurant conversation that no restaurant flow could place:
  // never answer it with ElMenúXFA's plans.
  if (platformMisread && !merchantVoice && tr0.topic === 'unknown') {
    return reply(
      c,
      'search_food',
      [P('Para darte precios necesito saber de qué restaurante hablas: dime su nombre, o pídeme comparar los menús de varios (por ejemplo «compara tres restaurantes de pizza en Caracas»).')],
      { skipCompose: true },
    );
  }

  switch (topic) {
    case 'human_now': {
      // A person is asked for. Their request goes to the team as before (escalation), and when this number
      // has a business, the reply carries a link to the business assistant with the context of this chat,
      // so nobody has to explain it again. Without a linked business there is no link (never a blind one).
      const shop = pickShop(c);
      const lastRealAsk = [...c.memory.turns]
        .reverse()
        .find(
          (turn) =>
            turn.role === 'user' &&
            turn.text.trim().length > 2 &&
            !/^(\d+|hola|buenas|asesor|necesito un asesor|hablar con (un |una )?(asesor|persona|humano))$/i.test(
              turn.text.trim(),
            ),
        )?.text;
      const url = shop
        ? await businessHandoff(c, {
            intent: 'admin.settings',
            pendingOp: 'admin_help',
            shop,
            hint: lastRealAsk || undefined,
          })
        : null;
      const patch = { ...clearPending, humanIntervened: true };
      if (!url) {
        return {
          ...reply(c, topic, [], { memoryPatch: patch }),
          specialist: 'support',
          intent: 'support.human',
          escalateHuman: true,
        };
      }
      return {
        ...reply(
          c,
          topic,
          [
            P(
              '🙋 Listo: registré tu solicitud y un asesor se comunica contigo lo antes posible.',
              `Mientras tanto, si quieres seguir con el asistente del negocio, entra aquí: ya tiene todo lo que hablamos, así no tienes que explicarlo de nuevo.\n\n${url}`,
            ),
          ],
          { skipCompose: true, memoryPatch: { ...patch, lastHandoffUrl: url, lastHandoffAtMs: c.nowMs } },
        ),
        specialist: 'support',
        intent: 'support.human',
        escalateHuman: true,
      };
    }
    case 'search_food': {
      const zone = tr0.cities[0] || null;
      if (!zone) {
        return finish(
          await locationGate(
            c,
            'search_food',
            {
              category: tr0.food?.category ?? null,
              query: wantsConfiguredOffer(c.text) ? c.text.slice(0, 180) : tr0.food?.query ?? null,
            },
            tr0.food?.label ?? null,
          ),
        );
      }
      return finish(
        await foodFlow(c, 'search_food', {
          zone,
          category: tr0.food?.category,
          query: tr0.food?.query,
          label: tr0.food?.label,
        }),
      );
    }
    case 'browse_directory': {
      const r = await foodFlow(c, 'browse_directory', { zone: tr0.cities[0] || null });
      if (/\b(mi negocio|mi emprendimiento|para mi)\b/.test(t) && r.replies[0]) {
        r.replies = [P(r.replies[0], 'Y para tu negocio, cuéntame qué tipo de comercio es y cómo recibes pedidos hoy.')];
      }
      return finish(r);
    }
    case 'open_now': {
      if (!tr0.cities[0]) {
        return finish(await locationGate(c, 'open_now', { openOnly: true }, null));
      }
      return finish(await foodFlow(c, 'open_now', { zone: tr0.cities[0] || null, openOnly: true }));
    }
    case 'delivery_find': {
      if (/\b(cuanto cuesta|costo|tarifa|precio)\b/.test(t)) {
        return finish(
          reply(c, topic, [
            P(
              'La tarifa del delivery la define cada restaurante según tu zona, así que necesito saber de cuál hablamos.',
              'Dime el nombre del restaurante y te calculo cuánto te cobraría hasta donde estás.',
            ),
          ], { memoryPatch: { brainPending: { kind: 'name', topic: 'delivery_find', atMs: c.nowMs } } }),
        );
      }
      const zone = tr0.cities[0] || null;
      if (!zone) {
        return finish(
          await locationGate(
            c,
            'delivery_find',
            { query: tr0.food?.query ?? null, category: tr0.food?.category ?? null },
            tr0.food?.label ?? null,
          ),
        );
      }
      return finish(
        await foodFlow(c, 'delivery_find', {
          zone,
          category: tr0.food?.category,
          query: tr0.food?.query,
          label: tr0.food?.label,
        }),
      );
    }
    case 'menu_of':
    case 'contact_of':
    case 'hours_of':
    case 'payments':
    case 'restaurant_assistant': {
      if (topic === 'payments' && !tr0.restaurantName && tr0.paymentHint) {
        const { ok, cards } = await dirSearch(c, 'filter_restaurants', { payment: tr0.paymentHint, region: tr0.cities[0] });
        if (ok && cards.length) {
          return finish(
            reply(c, topic, [
              P(`Estos restaurantes publican *${tr0.paymentHint}*:`, bulletList(cards, c.config)),
            ], { memoryPatch: { lastRestaurants: toRefs(cards, c.config) } }),
          );
        }
        if (ok) {
          return finish(
            reply(c, topic, [
              P(
                `No veo restaurantes que tengan *${tr0.paymentHint}* publicado en el directorio ahora mismo.`,
                'Si me dices un restaurante en concreto, reviso los métodos que tenga.',
              ),
            ]),
          );
        }
      }
      return finish(await restaurantFlow(c, topic, tr0.restaurantName || null));
    }
    case 'coverage':
      return finish(await coverageFlow(c));
    case 'pricing':
      return finish(pricingFlow(c));
    case 'register':
      return finish(registerFlow(c));
    case 'example_menu':
      return finish(await exampleMenu(c));
    case 'feature':
      return finish(await featureFlow(c, topic));
    case 'assistant_info':
      return finish(await assistantInfo(c));
    case 'merchant_ops':
      return finish(await merchantFlow(c, tr0.domain || 'settings', 'ops'));
    case 'merchant_report':
      return finish(await merchantFlow(c, 'settings', 'report'));
    case 'merchant_account':
      return finish(await merchantFlow(c, 'settings', 'account'));
    case 'merchant_diag': {
      if (/\b(sin entrar al panel|desde el chat|resolverlo por aqui)\b/.test(t)) {
        const shop = pickShop(c);
        const url = await businessHandoff(c, { intent: 'admin.settings', pendingOp: 'admin_help', shop });
        return finish(
          reply(c, topic, [
            P(
              shop ? `Vale, veo que *${shop.publicName}* está registrado con nosotros.` : 'Por este número no veo un negocio registrado.',
              'Muchos cambios (precios, productos, disponibilidad, tasa) los puedes hacer conversando con el asistente del negocio, sin navegar el panel. Por seguridad yo, desde este chat, no modifico nada sin verificar tu sesión.',
              url ? `Entra aquí, inicia sesión y dile qué necesitas; ya tiene el contexto de esta conversación:\n${url}` : 'Entra a app.elmenuxfa.com para hacerlo.',
            ),
          ], {
            memoryPatch: {
              ...(shop ? { selectedComercioId: shop.comercioId } : {}),
              brainPending: url ? { kind: 'offer', topic, url, atMs: c.nowMs } : null,
            },
          }),
        );
      }
      const generic = !/\b(funcionando|visible|aparecen|pendiente|revisar|notificaciones|no puede|asistente no|resolverlo|chat)\b/.test(t);
      if (generic && shops.length && /\b(ya tengo|necesito ayuda|ya les explique|tienen esa informacion)\b/.test(t)) {
        const shop = pickShop(c)!;
        const resumed = /\bya les explique|tienen esa informacion\b/.test(t);
        return finish(
          reply(c, topic, [
            P(
              `Vale, veo que *${shop.publicName}* está registrado con nosotros.`,
              resumed
                ? 'Esta conversación queda guardada, así que no tienes que repetirlo todo: cuéntame en una línea qué pasaba y lo retomo. Si ya tenías un caso abierto con un asesor, escribe *asesor* y lo conecto con el contexto.'
                : '¿Qué necesitas: cambiar algo del menú (precios, productos, tasa, horario), revisar pedidos o ver tus enlaces? Cuéntame y lo resolvemos.',
            ),
          ], { memoryPatch: { selectedComercioId: shop.comercioId } }),
        );
      }
      return finish(await merchantFlow(c, 'settings', 'diag'));
    }
    case 'merchant_access': {
      if (/\basistente\b/.test(t)) {
        const shop = pickShop(c);
        const url = await businessHandoff(c, { intent: 'admin.settings', pendingOp: 'admin_help', shop });
        return finish(
          reply(c, topic, [
            P(
              shop ? `Vale, veo que *${shop.publicName}* está registrado con nosotros.` : 'Por este número no veo un negocio registrado, pero igual puedes entrar con tu cuenta.',
              url
                ? `El asistente del negocio está aquí; inicia sesión con tu cuenta y ya tiene el contexto de esta conversación:\n${url}`
                : 'El asistente del negocio está en app.elmenuxfa.com/asistente: inicia sesión con tu cuenta.',
              'No me pases claves ni códigos por WhatsApp.',
            ),
          ], {
            memoryPatch: {
              ...(shop ? { selectedComercioId: shop.comercioId } : {}),
              brainPending: url ? { kind: 'offer', topic, url, atMs: c.nowMs } : null,
            },
          }),
        );
      }
      return finish(
        reply(c, topic, [
          P(
            'Para entrar usa solo el acceso oficial: app.elmenuxfa.com. Por WhatsApp no pido ni recibo contraseñas, tokens ni códigos de verificación.',
            'Si no logras entrar o recuperar el acceso, escribe *asesor* y registro tu caso para que una persona te ayude a verificar tu cuenta.',
          ),
        ]),
      );
    }
    case 'business_menu':
      return finish(businessMenuReply(c));
    case 'renew':
      return finish(await renewFlow(c));
    case 'grow':
      return finish(growFlow(c));
    case 'greeting':
    case 'thanks':
    case 'help':
    case 'ack':
    case 'what_is':
    case 'who_are_you':
    case 'official_number':
    case 'how_start':
    case 'no_app':
    case 'order_by_chat':
    case 'order_howto': {
      // Router: when we already know WHICH restaurant they mean, redirect there with context.
      if (params.router?.active) {
        const redirect = await orderRedirectFlow(c, topic);
        if (redirect) return finish(redirect);
      }
      return finish(staticTopic(c, topic));
    }
    case 'vs_apps':
    case 'support_info':
    case 'sensitive':
    case 'order_issue':
    case 'link_broken':
    case 'consumer_howto':
      return finish(staticTopic(c, topic));
    default:
      return null;
  }
}

export { ADVISOR_OFFER };
