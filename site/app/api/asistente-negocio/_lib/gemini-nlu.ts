import { CHATBOT_PRIMARY_MODEL } from '../../chat/_lib/models';
import type { BusinessIntent, ListMenuFilter } from './intents';
import {
  FAKE_SALE_REGISTERED_REPLY,
  looksLikeFinancialAnalytics,
  looksLikeManualCashSale,
  manualCashSaleHonestText,
  membershipModeFromText,
  parseAnalyticsPeriodDays,
  wantsBusinessLogo,
  wantsCategoryCover,
  wantsFinancePdf,
  wantsHideFromMenu,
  wantsPermanentProductDelete,
} from './intents';
import { detectMentionedCurrencies, looksLikeFxConversion, parseLocaleNumber } from './fx';

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export type BusinessGeminiTurn = {
  intent: BusinessIntent;
  /** Present when Gemini answers conversationally (no tool). */
  reply?: string;
  source: 'gemini' | 'rules' | 'fallback';
};

type GeminiClassifyJson = {
  intent?: string;
  productHint?: string;
  newPrice?: number;
  available?: boolean;
  enLinea?: boolean;
  hoursText?: string;
  nameHint?: string;
  reply?: string;
  /** account mode: password | email | menu */
  mode?: string;
  /** orders filter / metrics focus */
  filter?: string;
  focus?: string;
  /** Generic numeric value (exchange rate, delivery fee…). */
  value?: number;
  /** ISO-ish currency code for rates (COP, VES, USD, EUR). */
  currency?: string;
  /** Enable/disable flag for toggles (delivery, promos). */
  enabled?: boolean;
  /** Ficha del producto: nueva descripción. */
  descripcion?: string;
  /** Ficha del producto: nombre de la categoría destino. */
  categoria?: string;
  /** Ficha del producto: precio tachado / de comparación. */
  precioTachado?: number;
  /** Partial kiosk home toggles for set_kiosk_home. */
  patch?: Record<string, unknown>;
  /** list_menu filter: category | no_image | price_desc | price_asc | search | count */
  menuFilter?: string;
};

const SPELLED_NUMBER =
  /\b(cero|un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|cientos?|mil)\b/;

/**
 * Code validates what the model returns (semantic first, code checks): a number the model proposes
 * must literally appear in the owner's message. Digits are compared by value ("5.000", "42,5");
 * when the message has no digits, a spelled-out number word ("doce dólares") is required. A number
 * with no support in the text is invented, so it is dropped and the assistant asks instead.
 */
export function numberIsLiteralInText(value: number, text: string): boolean {
  const source = text || '';
  const folded = source.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const tokens = folded.match(/\d[\d.,]*\d|\d/g) ?? [];
  if (!tokens.length) return SPELLED_NUMBER.test(folded);
  // "5 mil" / "2 millones" are the same amount as 5000 / 2000000.
  const scaled = [...folded.matchAll(/(\d[\d.,]*\d|\d)\s*(mil|millones?)\b/g)].map((m) => {
    const base = parseLocaleNumber(m[1]!);
    return base == null ? null : base * (m[2] === 'mil' ? 1_000 : 1_000_000);
  });
  if (scaled.some((n) => n != null && Math.abs(n - value) < 1e-9)) return true;
  return tokens.some((tok) => {
    const n = parseLocaleNumber(tok);
    return n != null && Math.abs(n - value) < 1e-9;
  });
}

function literalOrUndefined(value: number | undefined, userText?: string): number | undefined {
  if (value == null) return undefined;
  if (userText == null) return value;
  return numberIsLiteralInText(value, userText) ? value : undefined;
}

function parseListMenuFilterFromModel(raw: GeminiClassifyJson, userText: string): ListMenuFilter | undefined {
  const t = fold(userText);
  const mf = String(raw.menuFilter || '').toLowerCase();
  const filter: ListMenuFilter = {};

  if (mf.includes('no_image') || /\b(sin foto|sin imagen)\b/.test(t)) filter.noImage = true;
  if (
    mf.includes('agotad') ||
    mf.includes('out_of_stock') ||
    (/\b(agotad\w*|poco stock|sin stock|stock bajo|no disponibles?|ocultos?)\b/.test(t) &&
      /\b(producto|productos|que|cual|lista|ver|hay|tienen|estan)\b/.test(t) &&
      !/\b(agota(r)?|marca(r)?|pon(er)?)\s+(como\s+)?agotad/.test(t))
  ) {
    filter.agotadosOnly = true;
  }
  if (mf.includes('price_desc') || /\b(mas caro|más caro)\b/.test(t)) filter.sortPrice = 'desc';
  if (mf.includes('price_asc') || /\b(mas barato|más barato)\b/.test(t)) filter.sortPrice = 'asc';
  if (mf.includes('count') || /\bcuantas?\b/.test(t)) filter.countOnly = true;

  const cat = raw.categoria || raw.productHint;
  if (mf.includes('category') || /\b(solo|solamente)\b/.test(t)) {
    const solo = userText.match(/\b(solo|solamente)\s+(\w{3,24})\b/i);
    const countCat = userText.match(/\bcu[aá]ntas?\s+(\w{3,24})\s+tengo\b/i);
    filter.categoryHint = (solo?.[2] || countCat?.[1] || (cat ? String(cat) : undefined))?.slice(0, 40);
  }

  if (mf.includes('search') || /\b(busca|buscar|encuentra)\b/.test(t)) {
    const busca = userText.match(/\b(busca(r)?|encuentra)\s+(.+?)(?:[?.!]|$)/i);
    filter.searchHint = (busca?.[3] || raw.productHint || '').toString().slice(0, 80) || undefined;
  }

  // Agotados wins over a bogus searchHint like "agotados".
  if (filter.agotadosOnly) {
    delete filter.searchHint;
    delete filter.categoryHint;
  }

  if (Object.keys(filter).length === 0) return undefined;
  return filter;
}

const ALLOWED = new Set([
  'list_menu',
  'read_product',
  'list_categories',
  'propose_price',
  'propose_availability',
  'change_image',
  'read_hours',
  'propose_hours',
  'propose_en_linea',
  'recent_orders',
  'home_metrics',
  'customers',
  'order_detail',
  'currency',
  'update_product',
  'delete_product',
  'create_category',
  'update_category',
  'delete_category',
  'list_payments',
  'upsert_payment',
  'delete_payment',
  'read_delivery',
  'set_delivery',
  'create_promo',
  'list_promos',
  'toggle_promo',
  'delete_promo',
  'set_order_status',
  'list_staff',
  'invite_staff',
  'revoke_staff',
  'set_product_options',
  'set_featured',
  'set_upsell',
  'payment_examples',
  'update_profile',
  'membership',
  'account',
  'share_menu',
  'refuse_sensitive',
  'register',
  'add_product',
  'propose_cash_sale',
  'read_ai_credits',
  'read_kiosk',
  'set_kiosk_home',
  'read_notifications',
  'read_menu_pdf',
  'unsupported',
  'select_comercio',
  'list_shops',
  'escalate_human',
  'chat',
  'help',
]);

type Classifier = (input: {
  shopName: string;
  enLinea: boolean | null;
  userText: string;
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
}) => Promise<BusinessGeminiTurn | null>;

let testClassifier: Classifier | null = null;

/** Vitest hook — bypass network. */
export function __setBusinessGeminiClassifierForTests(fn: Classifier | null) {
  testClassifier = fn;
}

export function isBusinessGeminiEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.BUSINESS_ASSISTANT_GEMINI ?? '1').trim().toLowerCase();
  if (flag === '0' || flag === 'false' || flag === 'off' || flag === 'no') return false;
  return Boolean((env.GEMINI_API_KEY || '').trim());
}

export function geminiModel(env: NodeJS.ProcessEnv = process.env): string {
  return (
    (env.BUSINESS_ASSISTANT_GEMINI_MODEL || '').trim() ||
    (env.CHATBOT_GEMINI_MODEL || '').trim() ||
    CHATBOT_PRIMARY_MODEL
  );
}

function extractJsonObject(raw: string): GeminiClassifyJson | null {
  const trimmed = raw.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence?.[1]?.trim() || trimmed;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1)) as GeminiClassifyJson;
  } catch {
    return null;
  }
}

function sanitizeReply(raw: string | undefined, userText?: string): string | undefined {
  if (!raw) return undefined;
  let t = String(raw).trim().slice(0, 900);
  // Never push merchants out of chat toward the panel.
  t = t.replace(/https?:\/\/\S+/gi, '').replace(/\s{2,}/g, ' ').trim();
  if (!t) return undefined;
  if (userText && looksLikeManualCashSale(userText) && FAKE_SALE_REGISTERED_REPLY.test(t)) {
    return manualCashSaleHonestText;
  }
  return t;
}

/** Validator: manual cash sales must never return chat/help with fake “registered” replies. */
export function enforceCashSaleHonestyOnTurn(
  turn: BusinessGeminiTurn | null,
  userText?: string,
): BusinessGeminiTurn | null {
  if (!turn || !userText || !looksLikeManualCashSale(userText)) return turn;
  if (
    turn.intent.kind === 'chat' ||
    turn.intent.kind === 'help' ||
    turn.intent.kind === 'unsupported'
  ) {
    const reply = turn.intent.kind === 'chat' ? turn.intent.reply : turn.reply;
    if (!reply || FAKE_SALE_REGISTERED_REPLY.test(reply)) {
      return {
        intent: { kind: 'propose_cash_sale', raw: userText.slice(0, 200) },
        source: turn.source,
      };
    }
  }
  return turn;
}

/** Financial period questions must never map to recent_orders / order_detail (PII). */
export function enforceFinancialAnalyticsOnTurn(
  turn: BusinessGeminiTurn | null,
  userText?: string,
): BusinessGeminiTurn | null {
  if (!turn || !userText || !looksLikeFinancialAnalytics(userText)) return turn;
  if (turn.intent.kind === 'recent_orders' || turn.intent.kind === 'order_detail') {
    const periodDays = parseAnalyticsPeriodDays(userText);
    const u = fold(userText);
    const focus =
      /\b(horas?\s+pico|hora\s+pico)\b/.test(u)
        ? 'peak_hours'
        : /\b(mas vendido|más vendido|mejores productos)\b/.test(u)
          ? 'top_sellers'
          : /\b(compar|vs|semana anterior)\b/.test(u)
            ? 'period_compare'
            : 'analytics';
    return {
      intent: { kind: 'home_metrics', focus, periodDays },
      source: turn.source === 'gemini' ? 'gemini' : 'rules',
    };
  }
  if (turn.intent.kind === 'home_metrics') {
    const periodDays = parseAnalyticsPeriodDays(userText);
    const f = turn.intent.focus;
    if (f === 'all' || f === 'orders' || !f) {
      return {
        intent: {
          kind: 'home_metrics',
          focus: 'analytics',
          periodDays,
        },
        source: turn.source,
      };
    }
  }
  return turn;
}

export function enforceBusinessNluValidators(
  turn: BusinessGeminiTurn | null,
  userText?: string,
): BusinessGeminiTurn | null {
  return enforceFinancialAnalyticsOnTurn(enforceCashSaleHonestyOnTurn(turn, userText), userText);
}

export function mapGeminiClassifyToTurn(
  raw: GeminiClassifyJson,
  userText?: string,
): BusinessGeminiTurn | null {
  const kind = String(raw.intent || '').trim();
  if (!ALLOWED.has(kind)) return null;

  if (kind === 'chat') {
    if (userText && looksLikeManualCashSale(userText)) {
      return { intent: { kind: 'propose_cash_sale', raw: userText.slice(0, 200) }, source: 'gemini' };
    }
    const reply = sanitizeReply(raw.reply, userText);
    if (reply) return { intent: { kind: 'chat', reply }, reply, source: 'gemini' };
    // Empty chat → soft help in-chat, never auto-escalate.
    return { intent: { kind: 'help' }, source: 'gemini' };
  }
  if (kind === 'help') {
    // Soft help in-chat — do NOT auto-escalate unless model chose escalate_human.
    if (userText && looksLikeManualCashSale(userText)) {
      return { intent: { kind: 'propose_cash_sale', raw: userText.slice(0, 200) }, source: 'gemini' };
    }
    const reply = sanitizeReply(raw.reply, userText);
    if (reply) return { intent: { kind: 'chat', reply }, reply, source: 'gemini' };
    return { intent: { kind: 'help' }, source: 'gemini' };
  }

  switch (kind) {
    case 'propose_cash_sale': {
      const amount =
        typeof raw.value === 'number' && raw.value > 0
          ? raw.value
          : typeof raw.newPrice === 'number' && raw.newPrice > 0
            ? raw.newPrice
            : userText
              ? parseLocaleNumber(userText) ?? undefined
              : undefined;
      return {
        intent: {
          kind: 'propose_cash_sale',
          amount,
          productHint: raw.productHint ? String(raw.productHint).slice(0, 120) : undefined,
          raw: userText?.slice(0, 200),
        },
        source: 'gemini',
      };
    }
    case 'read_ai_credits':
      return { intent: { kind: 'read_ai_credits' }, source: 'gemini' };
    case 'read_kiosk':
      return { intent: { kind: 'read_kiosk' }, source: 'gemini' };
    case 'set_kiosk_home': {
      const patch: Extract<BusinessIntent, { kind: 'set_kiosk_home' }>['patch'] = {};
      const boolFrom = (v: unknown): boolean | undefined =>
        typeof v === 'boolean' ? v : undefined;
      const src = (raw.patch && typeof raw.patch === 'object'
        ? raw.patch
        : raw) as Record<string, unknown>;
      const map: Array<[keyof typeof patch, string[]]> = [
        ['delivery', ['delivery']],
        ['comerAqui', ['comerAqui', 'comer_aqui']],
        ['paraLlevar', ['paraLlevar', 'para_llevar']],
        ['verMenu', ['verMenu', 'ver_menu']],
        ['catalogo', ['catalogo']],
        ['calificacion', ['calificacion']],
        ['ubicacion', ['ubicacion']],
        ['redes', ['redes']],
        ['verMetodosPago', ['verMetodosPago', 'ver_metodos_pago']],
      ];
      for (const [key, aliases] of map) {
        for (const a of aliases) {
          const b = boolFrom(src[a]);
          if (b !== undefined) {
            patch[key] = b;
            break;
          }
        }
      }
      if (Object.keys(patch).length === 0 && typeof raw.enabled === 'boolean') {
        const u = fold(userText || '');
        const candidates: Array<
          [keyof typeof patch, RegExp]
        > = [
          ['delivery', /\b(delivery|domicilio|envio)\b/],
          ['comerAqui', /\b(comer aqui|dine.?in)\b/],
          ['paraLlevar', /\b(para llevar|pickup|takeaway)\b/],
          ['verMenu', /\b(ver menu)\b/],
          ['catalogo', /\b(catalogo)\b/],
          ['calificacion', /\b(calificacion|resenas)\b/],
          ['ubicacion', /\b(ubicacion|mapa|direccion)\b/],
          ['redes', /\b(redes|instagram|facebook|social)\b/],
          ['verMetodosPago', /\b(metodos? de pago|formas? de pago)\b/],
        ];
        const hits = candidates.filter(([, re]) => re.test(u));
        const hasOn = /\b(activa|activar|muestra|mostrar|pon|poner|habilita|habilitar)\b/.test(
          u,
        );
        const hasOff = /\b(desactiva|desactivar|apaga|apagar|quita|quitar|esconde|esconder)\b/.test(
          u,
        );
        const isKeeperNear = (re: RegExp) => {
          const m = re.exec(u);
          if (!m || m.index == null) return false;
          const around = u.slice(Math.max(0, m.index - 40), m.index + 28);
          if (
            /\b(dejalo|deja(lo)?|ya esta|se queda|no (lo )?toques|esta bien|no (lo )?cambies)\b/.test(
              around,
            )
          ) {
            return true;
          }
          // “pon atención al delivery” is not a toggle of delivery.
          if (
            /\bpon(?:er)?\s+atenci[oó]n\b/.test(u) &&
            /\b(delivery|domicilio|envio)\b/.test(around)
          ) {
            return true;
          }
          return false;
        };
        // Same polarity (or a single button): apply enabled to every hit.
        // Mixed on+off without a structured patch → leave empty (read_kiosk).
        // Skip keeper clauses (“el delivery se queda”).
        if (hits.length === 1 || (hits.length > 1 && !(hasOn && hasOff))) {
          for (const [key, re] of hits) {
            if (isKeeperNear(re)) continue;
            patch[key] = raw.enabled;
          }
        }
      }
      if (Object.keys(patch).length === 0) {
        return { intent: { kind: 'read_kiosk' }, source: 'gemini' };
      }
      return { intent: { kind: 'set_kiosk_home', patch }, source: 'gemini' };
    }
    case 'read_notifications':
      return { intent: { kind: 'read_notifications' }, source: 'gemini' };
    case 'read_menu_pdf':
      return { intent: { kind: 'read_menu_pdf' }, source: 'gemini' };
    case 'list_menu': {
      // Price question about a named dish must not dump the full menu.
      const t = fold(userText || '');
      const asksPrice = /\b(precio|cuesta|vale|cuanto)\b/.test(t);
      const mandatesChange =
        /\b(cambi|actualiz|modific|sub[ei]|baj[ae]|pon(?:le|la|me)?|dej[ae]|aument)\w*\b/.test(t);
      const namedBits = t
        .split(/\s+/)
        .filter(
          (w) =>
            w.length >= 4 &&
            !/^(precio|cuesta|vale|cuanto|cual|cuale|producto|plato|menu|carta|quiero|saber|list_menu)$/.test(
              w,
            ),
        );
      if (asksPrice && !mandatesChange && namedBits.length > 0) {
        return {
          intent: { kind: 'propose_price', productHint: userText },
          source: 'gemini',
        };
      }
      const filter = parseListMenuFilterFromModel(raw, userText || '');
      return { intent: { kind: 'list_menu', ...(filter ? { filter } : {}) }, source: 'gemini' };
    }
    case 'read_product':
      return {
        intent: {
          kind: 'read_product',
          productHint: raw.productHint
            ? String(raw.productHint).slice(0, 120)
            : userText?.slice(0, 120),
        },
        source: 'gemini',
      };
    case 'list_categories':
      return { intent: { kind: 'list_categories' }, source: 'gemini' };
    case 'list_promos':
      return { intent: { kind: 'list_promos' }, source: 'gemini' };
    case 'escalate_human': {
      const t = fold(userText || '');
      const explicitAsk =
        /\b(hablar con|pasar a|asesor|humano|soporte humano|atencion humana|atención humana|persona (de soporte|del equipo)|contactar soporte|me pueden llamar)\b/.test(
          t,
        );
      const venting =
        /\b(no sirve|no funciona|una mierda|inutil|inútil|pesimo|pésimo|horrible|esto (esta|está) mal|que malo|qué malo)\b/.test(
          t,
        );
      // E14: frustration alone must not open a support ticket.
      if (venting && !explicitAsk) {
        return {
          intent: {
            kind: 'chat',
            reply:
              'Entiendo la frustración 🙏 Dime qué intentabas hacer (precio, menú, pedidos, tasa…) y lo vemos aquí. Si quieres persona, escribe “hablar con un asesor”.',
          },
          source: 'gemini',
        };
      }
      // B44: translate menu ≠ ticket.
      if (/\b(traduc\w*|translate)\b/.test(t) && !explicitAsk) {
        return {
          intent: {
            kind: 'chat',
            reply:
              'No traduzco el menú entero aquí. Puedo ayudarte producto por producto en el panel, o escribe “hablar con un asesor” si quieres persona.',
          },
          source: 'gemini',
        };
      }
      return {
        intent: {
          kind: 'escalate_human',
          reason: raw.reply ? String(raw.reply).slice(0, 240) : undefined,
        },
        source: 'gemini',
      };
    }
    case 'propose_price': {
      // G-20: an opinion/suggestion ("creo que deberían bajar…", "si la ponen a 1$ venden más")
      // is NOT an instruction to change the price.
      if (looksLikePriceOpinion(userText || '')) {
        return {
          intent: {
            kind: 'chat',
            reply:
              'Entiendo la sugerencia sobre el precio 🙂 Si quieres que lo cambiemos de verdad, dímelo como instrucción (por ejemplo: «pon la torta de chocolate a 1 dólar») y te preparo la confirmación.',
          },
          source: 'gemini',
        };
      }
      // Keep 0 / negative so proposePrice can refuse with a clear message (V-004).
      const candidate =
        typeof raw.newPrice === 'number' && Number.isFinite(raw.newPrice) ? raw.newPrice : undefined;
      let newPrice = literalOrUndefined(candidate, userText);
      if (newPrice == null && userText) {
        const zero = userText.match(
          /(?:a|por|precio(?:\s+a)?|=)\s*\$?\s*(0(?:[.,]0+)?)\b|\b(0(?:[.,]0+)?)\s*(?:usd|\$)?\s*$/i,
        );
        if (zero) newPrice = 0;
      }
      return {
        intent: {
          kind: 'propose_price',
          productHint: raw.productHint ? String(raw.productHint).slice(0, 120) : undefined,
          newPrice,
        },
        source: 'gemini',
      };
    }
    case 'propose_availability': {
      // Availability belongs to a PRODUCT. Closing/opening the whole shop is propose_en_linea.
      // Without a product hint, never treat "available=false" as agotar un plato (G-17).
      if (!raw.productHint) {
        if (typeof raw.enLinea === 'boolean') {
          return { intent: { kind: 'propose_en_linea', enLinea: raw.enLinea }, source: 'gemini' };
        }
        const t = fold(userText || '');
        const closesShop = /\b(cerrar|cierro|cerremos|pausar|apagar)\b/.test(t) && /\b(local|negocio|pizzeria|restaurante|tienda|arepera|hamburgueseria|hoy)\b/.test(t);
        const opensShop = /\b(abrir|abro|abrimos|encender|activar)\b/.test(t) && /\b(local|negocio|pizzeria|restaurante|tienda|pedidos)\b/.test(t);
        if (closesShop) return { intent: { kind: 'propose_en_linea', enLinea: false }, source: 'gemini' };
        if (opensShop) return { intent: { kind: 'propose_en_linea', enLinea: true }, source: 'gemini' };
        // "quiero poner agotado un plato": about a dish that was not named → ask which, never close the shop.
        if (/\b(plato|platos|producto|productos|item|articulo|agotad[oa]s?|agotar|disponible)\b/.test(t)) {
          return {
            intent: { kind: 'propose_availability', available: raw.available !== false },
            source: 'gemini',
          };
        }
        // Never close the shop from a bare/ambiguous availability=false (E13 "fuera").
        if (raw.available === false) {
          const explicitClose =
            /\b(cerrar|cierra|cierro|cerremos|apagar|offline|fuera de linea|fuera de línea|cerrar caja|cerrar por hoy)\b/.test(
              t,
            );
          if (!explicitClose || /^(fuera|afuera)[!?.]*$/.test(t.trim())) {
            return {
              intent: {
                kind: 'chat',
                reply:
                  '¿Quieres *cerrar el local* o agotar un producto? Si es el local, dime “cerrar por hoy”; si es un plato, nómbralo.',
              },
              source: 'gemini',
            };
          }
          return { intent: { kind: 'propose_en_linea', enLinea: false }, source: 'gemini' };
        }
        if (raw.available === true) {
          return { intent: { kind: 'propose_en_linea', enLinea: true }, source: 'gemini' };
        }
        return null;
      }
      return {
        intent: {
          kind: 'propose_availability',
          productHint: String(raw.productHint).slice(0, 120),
          available: raw.available !== false,
        },
        source: 'gemini',
      };
    }
    case 'change_image':
      if (wantsBusinessLogo(userText || '')) {
        return { intent: { kind: 'update_profile' }, source: 'gemini' };
      }
      // Portada de categoría → same intent; tools open category cover picker (not a product).
      return {
        intent: {
          kind: 'change_image',
          productHint: (userText && wantsCategoryCover(userText)
            ? userText
            : raw.productHint
              ? String(raw.productHint)
              : undefined
          )?.slice(0, 120),
        },
        source: 'gemini',
      };
    case 'read_hours':
      return { intent: { kind: 'read_hours' }, source: 'gemini' };
    case 'propose_hours':
      return {
        intent: {
          kind: 'propose_hours',
          hoursText: raw.hoursText ? String(raw.hoursText).slice(0, 200) : undefined,
        },
        source: 'gemini',
      };
    case 'propose_en_linea': {
      const t = fold(userText || '');
      // E13: bare "fuera" is ambiguous — never close the shop on that alone.
      if (/^(fuera|afuera)[!?.]*$/.test(t.trim())) {
        return {
          intent: {
            kind: 'chat',
            reply:
              '¿Quieres *cerrar el local* (dejar de recibir pedidos) o era otra cosa? Si es cerrar, dime “cerrar por hoy”.',
          },
          source: 'gemini',
        };
      }
      const explicitClose =
        /\b(cerrar|cierra|cierro|cerremos|apagar|offline|fuera de linea|fuera de línea|cerrar caja|cerrar por hoy|pausar (el )?(local|negocio|pedidos))\b/.test(
          t,
        );
      // If there is user text, require an explicit close phrase (avoid false closes).
      // If userText is empty (classifier JSON only), trust enLinea=false from the model.
      if (raw.enLinea === false && t && !explicitClose) {
        return {
          intent: {
            kind: 'chat',
            reply:
              'Para cerrar el local dime “cerrar por hoy” o “ponerme fuera de línea”. Si era otra cosa, cuéntame.',
          },
          source: 'gemini',
        };
      }
      return {
        intent: {
          kind: 'propose_en_linea',
          enLinea: typeof raw.enLinea === 'boolean' ? raw.enLinea : undefined,
        },
        source: 'gemini',
      };
    }
    case 'recent_orders': {
      if (userText && looksLikeFinancialAnalytics(userText)) {
        const periodDays = parseAnalyticsPeriodDays(userText);
        return {
          intent: { kind: 'home_metrics', focus: 'period_compare', periodDays },
          source: 'gemini',
        };
      }
      const f = String(raw.filter || raw.mode || '').toLowerCase();
      const filter =
        f.includes('pend') ? 'pending' : f.includes('hoy') || f.includes('today') ? 'today' : 'all';
      return { intent: { kind: 'recent_orders', filter }, source: 'gemini' };
    }
    case 'home_metrics': {
      const f = String(raw.focus || raw.mode || raw.productHint || userText || '').toLowerCase();
      const u = fold(userText || '');
      const periodDays = userText ? parseAnalyticsPeriodDays(userText) : 7;
      const wantPdf = userText ? wantsFinancePdf(userText) : false;
      const focus = wantPdf
        ? 'analytics'
        : f.includes('pico') || /\b(horas?\s+pico)\b/.test(u)
        ? 'peak_hours'
        : f.includes('analytic') || /\b(ultimos|últimos)\s+\d+\s+d[ií]as\b/.test(u) || looksLikeFinancialAnalytics(userText || '')
          ? 'analytics'
          : f.includes('top') || /\b(mas vendido|más vendido)\b/.test(u)
            ? 'top_sellers'
            : f.includes('compar') && /\b(semana anterior|periodo|7\s+d[ií]as)\b/.test(u)
              ? 'period_compare'
              : f.includes('compar') || /\bayer\b/.test(u)
                ? 'compare'
                : f.includes('semana') || /\besta semana\b/.test(u)
                  ? 'week'
                  : f.includes('mes') || /\beste mes\b/.test(u)
                    ? 'month'
                    : f.includes('panorama') ||
                        f.includes('finanza') ||
                        f.includes('numero') ||
                        /\b(finanzas|mis numeros|panorama)\b/.test(u)
                      ? 'panorama'
                      : f.includes('client') || f.includes('customer')
                        ? 'customers'
                        : f.includes('venta') || f.includes('sale')
                          ? 'sales'
                          : f.includes('pedido') || f.includes('order')
                            ? 'orders'
                            : 'all';
      const needsPeriod =
        wantPdf ||
        focus === 'analytics' ||
        focus === 'period_compare' ||
        focus === 'peak_hours' ||
        focus === 'top_sellers';
      return {
        intent: {
          kind: 'home_metrics',
          focus,
          ...(needsPeriod ? { periodDays } : {}),
          ...(wantPdf ? { wantPdf: true } : {}),
        },
        source: 'gemini',
      };
    }
    case 'customers':
      return { intent: { kind: 'customers' }, source: 'gemini' };
    case 'order_detail': {
      const t = fold(userText || '');
      const hint = String(raw.productHint || raw.nameHint || userText || '').slice(0, 120);
      if (
        !/\b(pedido|orden|ref|numero|número|#)\b/.test(t) &&
        hint.length >= 2 &&
        !/\b[0-9a-f]{8,}\b/i.test(hint)
      ) {
        return {
          intent: {
            kind: /precio|cuesta|vale/.test(t) ? 'propose_price' : 'read_product',
            productHint: hint,
          },
          source: 'gemini',
        };
      }
      return {
        intent: {
          kind: 'order_detail',
          hint: hint || 'pedido',
        },
        source: 'gemini',
      };
    }
    case 'currency': {
      const value =
        typeof raw.value === 'number' && Number.isFinite(raw.value) && raw.value > 0
          ? raw.value
          : typeof raw.newPrice === 'number' && raw.newPrice > 0
            ? raw.newPrice
            : undefined;
      // The currency the person said (peso → COP, bolívar → VES…). Validated downstream against the
      // currencies this business really has enabled (`proposeSetTasa` → `resolveFxTarget`), and the
      // write itself is confirmation-gated. Code overrides a wrong COP when the text says bolívar (G-19).
      let cur = typeof raw.currency === 'string' && /^[A-Za-z]{3}$/.test(raw.currency.trim()) ? raw.currency.trim().toUpperCase() : undefined;
      const folded = String(userText || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      if (/\bbolivar(?:es)?\b|\bbs\b|\bves\b/.test(folded)) cur = 'VES';
      else if (/\bpesos?\b|\bcop\b/.test(folded) && !/\bdolar/.test(folded)) cur = cur ?? 'COP';
      // E94: "10 dólares en pesos cuánto es" is conversion, never set_tasa.
      if (looksLikeFxConversion(userText || '')) {
        const mentioned = detectMentionedCurrencies(userText || '');
        const convertFrom = mentioned[0];
        const convertTo = mentioned.find((c) => c !== convertFrom);
        const amount = literalOrUndefined(value, userText);
        return {
          intent: {
            kind: 'currency',
            ...(amount != null ? { convertAmount: amount } : {}),
            ...(convertFrom ? { convertFrom } : {}),
            ...(convertTo ? { convertTo } : {}),
          },
          source: 'gemini',
        };
      }
      return {
        intent: {
          kind: 'currency',
          setValue: literalOrUndefined(value, userText),
          ...(cur ? { currency: cur } : {}),
        },
        source: 'gemini',
      };
    }
    case 'delete_product': {
      const text = userText || '';
      if (wantsHideFromMenu(text)) {
        return {
          intent: {
            kind: 'propose_availability',
            productHint: raw.productHint ? String(raw.productHint).slice(0, 120) : text.slice(0, 120),
            available: false,
          },
          source: 'gemini',
        };
      }
      if (!wantsPermanentProductDelete(text)) {
        return {
          intent: {
            kind: 'propose_availability',
            productHint: raw.productHint ? String(raw.productHint).slice(0, 120) : text.slice(0, 120),
            available: false,
          },
          source: 'gemini',
        };
      }
      return {
        intent: {
          kind: 'delete_product',
          productHint: raw.productHint ? String(raw.productHint).slice(0, 120) : text.slice(0, 120),
        },
        source: 'gemini',
      };
    }
    case 'update_product': {
      const readOnly =
        !raw.descripcion &&
        !raw.categoria &&
        raw.precioTachado == null &&
        !raw.nameHint &&
        /\b(ficha|que lleva|descripcion|descripción|categor[ií]a)\b/.test(fold(userText || '')) &&
        !/\b(cambia|pon|actualiza|edita|mueve|pasa)\b/.test(fold(userText || ''));
      if (readOnly) {
        return {
          intent: {
            kind: 'read_product',
            productHint: raw.productHint ? String(raw.productHint).slice(0, 120) : userText?.slice(0, 120),
          },
          source: 'gemini',
        };
      }
      // Typo/ambiguous: "cambia el presio de X a 5" is a PRICE change, not rename.
      const priceInText = (() => {
        const m = String(userText || '').match(
          /(?:a|por|precio|presio|en|=)\s*\$?\s*(\d+(?:[.,]\d{1,2})?)/i,
        );
        if (!m?.[1]) return undefined;
        const n = Number(m[1].replace(',', '.'));
        return Number.isFinite(n) && n >= 0 ? n : undefined;
      })();
      const hasFichaField = Boolean(raw.descripcion || raw.categoria || raw.precioTachado != null);
      const looksPrice =
        priceInText != null &&
        !hasFichaField &&
        /\b(presio|precio|\$|usd|dolar|dólar|cambia|pon|dejar|sub|baj)\b/i.test(
          String(userText || ''),
        ) &&
        !/\b(renombra|nombre)\b/i.test(String(userText || ''));
      if (looksPrice) {
        return {
          intent: {
            kind: 'propose_price',
            productHint: raw.productHint
              ? String(raw.productHint).slice(0, 120)
              : String(userText || '').slice(0, 120),
            newPrice: priceInText,
          },
          source: 'gemini',
        };
      }
      const description =
        typeof raw.descripcion === 'string' && raw.descripcion.trim()
          ? raw.descripcion.trim().slice(0, 1000)
          : undefined;
      const category =
        typeof raw.categoria === 'string' && raw.categoria.trim()
          ? raw.categoria.trim().slice(0, 120)
          : undefined;
      const compareAtPrice = literalOrUndefined(
        typeof raw.precioTachado === 'number' && raw.precioTachado > 0 ? raw.precioTachado : undefined,
        userText,
      );
      return {
        intent: {
          kind: 'update_product',
          productHint: raw.productHint ? String(raw.productHint).slice(0, 120) : undefined,
          newName: raw.nameHint ? String(raw.nameHint).slice(0, 120) : undefined,
          raw: userText || '',
          description,
          category,
          compareAtPrice,
          available: typeof raw.available === 'boolean' ? raw.available : undefined,
        },
        source: 'gemini',
      };
    }
    case 'update_category':
      if (userText && wantsCategoryCover(userText) && !raw.nameHint) {
        return {
          intent: { kind: 'change_image', productHint: userText.slice(0, 120) },
          source: 'gemini',
        };
      }
      return {
        intent: {
          kind: 'update_category',
          categoryHint: raw.productHint ? String(raw.productHint).slice(0, 120) : undefined,
          newName: raw.nameHint ? String(raw.nameHint).slice(0, 120) : undefined,
          raw: userText || '',
        },
        source: 'gemini',
      };
    case 'create_category':
    case 'delete_category':
    case 'create_promo': {
      const t = fold(userText || '');
      if (
        kind === 'create_promo' &&
        (/^(promos?|promociones|promocion|ofertas?)$/.test(t) ||
          !/\b(crea|crear|agrega|añade|nueva|nuevo|pon)\b/.test(t))
      ) {
        return { intent: { kind: 'list_promos' }, source: 'gemini' };
      }
      // B20/B21: "elimina bebidas" without "categoría" must not delete the category.
      if (kind === 'delete_category' && !/\bcategor/.test(t)) {
        return {
          intent: {
            kind: 'chat',
            reply:
              '¿Quieres agotar productos de esa sección o *borrar la categoría*? Si es borrar, escribe “borra la categoría Bebidas”.',
          },
          source: 'gemini',
        };
      }
      return {
        intent: { kind, raw: userText || raw.productHint || raw.nameHint || '' } as BusinessIntent,
        source: 'gemini',
      };
    }
    case 'delete_promo':
    case 'set_order_status':
    case 'invite_staff':
    case 'revoke_staff':
    case 'set_product_options':
      return {
        intent: { kind, raw: userText || raw.productHint || raw.nameHint || '' } as BusinessIntent,
        source: 'gemini',
      };
    case 'toggle_promo':
      return {
        intent: { kind: 'toggle_promo', raw: userText || '', enabled: raw.enabled !== false },
        source: 'gemini',
      };
    case 'set_featured':
      return {
        intent: { kind: 'set_featured', raw: userText || '', clear: raw.enabled === false },
        source: 'gemini',
      };
    case 'list_payments':
    case 'payment_examples':
    case 'upsert_payment':
    case 'delete_payment': {
      const t = fold(userText || '');
      // "tasa de cambio" / "cambiar la tasa" must never land on payment methods.
      if (
        (/\btasa\b/.test(t) || /\b(cambi\w*|actualiz\w*|pon(?:er)?)\s+(la\s+)?tasa\b/.test(t)) &&
        !/\b(pago|zelle|metodo|método|efectivo|transferencia|pago\s*movil)\b/.test(t)
      ) {
        const setValue =
          typeof raw.value === 'number' && Number.isFinite(raw.value) && raw.value > 0
            ? raw.value
            : undefined;
        return {
          intent: { kind: 'currency', ...(setValue != null ? { setValue } : {}) },
          source: 'gemini',
        };
      }
      if (kind === 'payment_examples') {
        return { intent: { kind: 'payment_examples' }, source: 'gemini' };
      }
      if (kind === 'upsert_payment') {
        return { intent: { kind: 'upsert_payment', raw: userText || '' }, source: 'gemini' };
      }
      if (kind === 'delete_payment') {
        return { intent: { kind: 'delete_payment', raw: userText || '' }, source: 'gemini' };
      }
      return { intent: { kind: 'list_payments' }, source: 'gemini' };
    }
    case 'read_delivery':
      return { intent: { kind: 'read_delivery' }, source: 'gemini' };
    case 'list_staff':
      return { intent: { kind: 'list_staff' }, source: 'gemini' };
    case 'update_profile': {
      const text = userText || '';
      if (wantsBusinessLogo(text)) {
        return { intent: { kind: 'update_profile' }, source: 'gemini' };
      }
      const waMatch = text.match(/\bwhatsapp(?:\s+del\s+negocio)?\s*(?:a|en|:|es)?\s*(\+?\d[\d\s-]{6,18})/i);
      const nameMatch = text.match(/\bnombre(?:\s+del\s+negocio)?\s+(?:a|por)\s+[“"']?([^”"'\n]{2,80})[”"']?/i);
      const descMatch = text.match(/\bdescripci[oó]n(?:\s+del\s+negocio)?\s+(?:a|por)\s+[“"']?([^”"'\n]{2,200})[”"']?/i);
      return {
        intent: {
          kind: 'update_profile',
          whatsapp: waMatch?.[1]?.replace(/[\s-]+/g, '').trim(),
          nombre: nameMatch?.[1]?.trim(),
          descripcionVisual: descMatch?.[1]?.trim(),
        },
        source: 'gemini',
      };
    }
    case 'set_upsell':
      return { intent: { kind: 'set_upsell', enabled: raw.enabled !== false }, source: 'gemini' };
    case 'set_delivery': {
      const t = fold(userText || '');
      // B13: "entrega todos" ≠ activar delivery.
      if (
        /\b(entrega(r)?|despacha(r)?)\s+todos\b/.test(t) ||
        (/\btodos\s+(los\s+)?(pedidos|ordenes|órdenes)\b/.test(t) &&
          /\b(entrega|despach|marca)\w*\b/.test(t))
      ) {
        return {
          intent: {
            kind: 'chat',
            reply:
              'No marco todos los pedidos a la vez. Indica uno (ej. “el de jenni, entregado”) o usa el panel.',
          },
          source: 'gemini',
        };
      }
      if (!/\b(delivery|domicilio|envio|envío|zona|tarifa)\b/.test(t) && /\bentrega/.test(t)) {
        return {
          intent: {
            kind: 'chat',
            reply:
              'Si hablas de *estado de pedidos*, nómbralo. Si quieres *activar delivery*, dime “activa el delivery”.',
          },
          source: 'gemini',
        };
      }
      const fee =
        typeof raw.value === 'number' && Number.isFinite(raw.value) && raw.value >= 0 ? raw.value : undefined;
      return {
        intent: {
          kind: 'set_delivery',
          enabled: raw.enabled !== false,
          fixedPrice: fee,
          pricingType: fee != null ? 'fixed' : undefined,
        },
        source: 'gemini',
      };
    }
    case 'list_shops':
      return { intent: { kind: 'list_shops' }, source: 'gemini' };
    case 'register': {
      const t = fold(userText || '');
      // Negation / cancel must never reopen the Nuevo negocio form (only when there is user text).
      if (t) {
        if (
          /\b(no\s+quiero|cancela|olvid|solo\s+consult|no\s+abras|no\s+gracias)\b/.test(t) ||
          /\b(cuant[oa]s?\s+negocios?|negocios?\s+tengo|mis negocios)\b/.test(t)
        ) {
          if (/\b(cuant[oa]s?\s+negocios?|negocios?\s+tengo|mis negocios)\b/.test(t)) {
            return { intent: { kind: 'list_shops' }, source: 'gemini' };
          }
          return { intent: { kind: 'cancel_confirm' }, source: 'gemini' };
        }
        if (
          /\b(otros? tipos?|sirve para|puedo usar|funciona|ayuda con otros)\b/.test(t) &&
          !/\b(crear|crea|registrar|registra|abrir|nuevo negocio)\b/.test(t)
        ) {
          return {
            intent: {
              kind: 'chat',
              reply:
                'Sí sirve para varios tipos de restaurante; cada uno con su menú y plan. Si quieres *registrar otro negocio*, dímelo así.',
            },
            source: 'gemini',
          };
        }
        if (!/\b(crear|crea|registrar|registra|abrir|nuevo|otro|segundo)\b/.test(t)) {
          return { intent: { kind: 'list_shops' }, source: 'gemini' };
        }
      }
      return { intent: { kind: 'register' }, source: 'gemini' };
    }
    case 'membership':
      return {
        intent: { kind: 'membership', mode: membershipModeFromText(userText || '') },
        source: 'gemini',
      };
    case 'account': {
      const modeRaw = String(raw.mode || raw.productHint || '').toLowerCase();
      const mode =
        modeRaw.includes('email') || modeRaw.includes('correo')
          ? 'email'
          : modeRaw.includes('pass') || modeRaw.includes('contrase') || modeRaw.includes('clave')
            ? 'password'
            : 'menu';
      return { intent: { kind: 'account', mode }, source: 'gemini' };
    }
    case 'share_menu':
      return { intent: { kind: 'share_menu' }, source: 'gemini' };
    case 'refuse_sensitive':
      return { intent: { kind: 'refuse_sensitive' }, source: 'gemini' };
    case 'add_product': {
      // The model names the product; code keeps only what the person literally wrote.
      const said = fold(userText || '');
      const name = typeof raw.nameHint === 'string' ? raw.nameHint.trim().slice(0, 80) : '';
      const nameOk = name.length >= 2 && said.includes(fold(name));
      const price = typeof raw.newPrice === 'number' ? raw.newPrice : Number(raw.newPrice);
      const priceOk = Number.isFinite(price) && price > 0 && numberIsLiteralInText(price, userText || '');
      const cat = typeof raw.categoria === 'string' ? raw.categoria.trim().slice(0, 60) : '';
      const catOk = cat.length >= 2 && said.includes(fold(cat));
      return {
        intent: {
          kind: 'add_product',
          ...(nameOk ? { nameHint: name } : {}),
          ...(priceOk ? { price } : {}),
          ...(catOk ? { categoryHint: cat } : {}),
        },
        source: 'gemini',
      };
    }
    case 'unsupported': {
      const topicRaw = String(raw.mode || raw.productHint || raw.reply || '').toLowerCase();
      const u = fold(userText || '');
      const topic =
        topicRaw.includes('caja') ||
        topicRaw.includes('cash') ||
        topicRaw.includes('venta manual') ||
        looksLikeManualCashSale(userText || '')
          ? 'cash_sale'
          : topicRaw.includes('pago') || topicRaw.includes('zelle')
            ? 'payments'
            : topicRaw.includes('delivery') || topicRaw.includes('domicilio') || topicRaw.includes('envio')
              ? 'delivery'
              : topicRaw.includes('promo') || topicRaw.includes('2x1') || topicRaw.includes('descuento')
                ? 'promo'
                : topicRaw.includes('empleado') || topicRaw.includes('staff') || topicRaw.includes('trabajador')
                  ? 'staff'
                  : topicRaw.includes('categor')
                    ? 'category'
                    : topicRaw.includes('pedido') || topicRaw.includes('estado')
                      ? 'order_status'
                      : /\b(caja|venta manual)\b/.test(u)
                        ? 'cash_sale'
                        : 'variations';
      return { intent: { kind: 'unsupported', topic }, source: 'gemini' };
    }
    case 'select_comercio':
      return {
        intent: {
          kind: 'select_comercio',
          nameHint: String(raw.nameHint || raw.productHint || '').slice(0, 80) || 'negocio',
        },
        source: 'gemini',
      };
    default:
      return null;
  }
}

function buildSystemPrompt(
  shopName: string,
  enLinea: boolean | null,
  shopContext?: string,
): string {
  const status =
    enLinea === true ? 'en línea' : enLinea === false ? 'fuera de línea' : 'desconocido';
  return [
    'Eres el clasificador NLU del asistente de negocio de elmenuxfa.com (WhatsApp-style, español).',
    `Negocio actual: ${shopName} (${status}).`,
    shopContext ? `Contexto del negocio:\n${shopContext}` : '',
    'Devuelve SOLO un JSON compacto (sin markdown) con:',
    '{"intent":"...","productHint":"?","newPrice":?,"precioTachado":?,"descripcion":"?","categoria":"?","value":?,"currency":"?","enabled":?,"available":?,"enLinea":?,"hoursText":"?","nameHint":"?","mode":"?","patch":{"delivery":true,"catalogo":false},"reply":"?"}',
    'intents válidos: list_menu, read_product, list_categories, propose_price, propose_availability, change_image, read_hours, propose_hours, propose_en_linea, recent_orders, home_metrics, customers, order_detail, currency, update_product, delete_product, create_category, update_category, delete_category, list_payments, upsert_payment, delete_payment, read_delivery, set_delivery, list_promos, create_promo, toggle_promo, delete_promo, set_order_status, list_staff, invite_staff, revoke_staff, set_product_options, set_featured, set_upsell, payment_examples, update_profile, membership, account, share_menu, refuse_sensitive, register, list_shops, add_product, propose_cash_sale, read_ai_credits, read_kiosk, set_kiosk_home, read_notifications, read_menu_pdf, unsupported, select_comercio, escalate_human, chat, help',
    'Eres capaz de hacer en este chat TODO lo que el panel permite: precios, disponibilidad, horarios, abrir/cerrar, productos y categorías, métodos de pago, delivery, promos, equipo, pedidos, tasas de cambio y perfil. Siempre pide confirmación antes de escribir (eso lo hace el sistema, tú solo clasificas).',
    '- Tasa de cambio / chip "Tasa" / "tasa de cambio" / "ver tasa" / "qué tasa aplica al cobrar en bolívares" / "solo consultar la tasa" → currency SIN value (solo lectura). NUNCA list_payments. "quiero cambiar la tasa" / "cambiar la tasa" → currency (sin value si no dan número; el sistema pregunta el valor). "recibir el peso a 5000" / "el dólar a 45 bolívares" → currency con value=número y currency=COP|VES. NUNCA precio de producto ni métodos de pago.',
    '- Conversión de monto ≠ cambiar tasa: "si el cliente paga 10 dólares en pesos cuánto es" / "cuánto son 10 USD en COP" / "10 dólares a pesos" → currency SIN value (solo lectura/conversión). NUNCA pongas value ni propongas cambiar la tasa. Consulta informativa de tasa NUNCA es cambiarla.',
    '- Si el usuario responde corto ("5000", "en pesos", "sí") a una pregunta del asistente, usa el HISTORIAL para continuar esa tarea, no cambies de tema.',
    '- delivery: set_delivery (enabled true/false, value=tarifa fija) o read_delivery; métodos de pago: list_payments / upsert_payment / delete_payment; promos: list_promos (solo "promos"/"promociones"/"ver promos") / create_promo (solo con verbo crear + nombre distinto de "promos") / toggle_promo (enabled) / delete_promo; equipo: list_staff / invite_staff / revoke_staff; categorías: list_categories / create_category / update_category / delete_category; renombrar producto → update_product; estado de un pedido: set_order_status; destacar producto: set_featured (enabled=false para quitar); variantes/opciones: set_product_options.',
    '- unsupported SOLO si de verdad no encaja en nada anterior (mode=promo|variations).',
    'Reglas CRÍTICAS:',
    '- Nunca inventes que ya aplicaste un cambio.',
    '- Nunca pidas salir al panel web; todo es en el chat.',
    '- Pedir ver/enviar contraseña, token, OTP, API key o secretos → refuse_sensitive (NUNCA reveles). Cambiar email/contraseña propia → account.',
    '- Enlace del menú / QR / compartir menú → share_menu.',
    '- pedir métodos de pago "de ejemplo" / de muestra / demo (varios, para USD y bolívares) → payment_examples (NO upsert_payment, que es un solo método con datos reales).',
    '- "ventas sugeridas" / sugerir extras antes de pagar / venta adicional / "completa tu pedido" → set_upsell (enabled=false para desactivar). NO es set_featured (destacar un producto) ni create_promo.',
    '- list_menu SOLO si pide VER/mostrar el menú o productos actuales. NUNCA si habla de crear otro menú, otro negocio, otra cuenta, o capacidades futuras.',
    '- "cuántos clientes / ventas de hoy / resumen de hoy / cuántos pedidos hoy" → home_metrics (focus: customers|sales|orders|all). NO uses recent_orders para eso.',
    '- "finanzas" / "mis números" / "panorama" → home_metrics focus=panorama. "finanzas últimos 14 días" → analytics periodDays=14. "esta semana" / "el mes" → week|month. "compara con ayer" → compare.',
    '- "reporte de finanzas" / "informe financiero" / "pdf de ventas" → home_metrics focus=analytics wantPdf (el sistema genera PDF descargable). periodDays según el texto (7 por defecto).',
    '- "últimos 7 días" / "compara con la semana anterior" / análisis de periodo / ticket promedio histórico → home_metrics focus=analytics|period_compare (periodDays=7|14|30). NUNCA recent_orders ni order_detail.',
    '- "horas pico" → home_metrics focus=peak_hours. "mejores productos" / "qué se vendió más" en un periodo → top_sellers.',
    '- Registrar venta manual / caja / "cobré X por…" / "anota venta" → propose_cash_sale (value=monto si está en el texto). NUNCA chat diciendo que ya quedó registrada sin confirmación.',
    '- créditos IA / saldo IA / comprar o recargar créditos → read_ai_credits (SOLO consulta: no hay compra en chat ni botón activo en la app; no inventes packs ni cobros). Consultar kiosk → read_kiosk. Cambiar botones de inicio/kiosk (activa/quita delivery, catálogo, ubicación, redes, etc.) → set_kiosk_home con patch={botón:true|false} (o enabled + botón en el texto). notificaciones navegador → read_notifications. PDF del menú / imprimir carta QR → read_menu_pdf.',
    '- "mándalo a camino" / "ponlo en camino" / "a camino" → set_order_status (en_camino).',
    '- "nombres de clientes / quiénes pidieron" → customers.',
    '- pedidos / pedidos pendientes / pedidos de hoy → recent_orders (filter: all|pending|today).',
    '- detalle de un pedido → order_detail (hint con id o nombre).',
    '- Membresía / plan / cuánto falta o toca pagar / fecha de corte → membership mode=status. renovar / pagar plan / activar membresía / enviar comprobante → membership mode=renew (NO escalate).',
    '- Cambiar email / contraseña / mi cuenta → account (mode: password|email|menu).',
    '- "crear otro menú / otro negocio / segundo local" (con verbo crear/registrar) → register. "cuántos negocios tengo" / "mis negocios" / "solo consultar" / "no abrir el formulario" / "cancela el registro" → list_shops o cancel (NUNCA register ni formulario). Si niega o solo consulta cantidad, NUNCA invites a registrar otro.',
    '- Fechas de ventas: "ayer" → home_metrics periodDays=1. Fecha de calendario ("3 de diciembre") → chat admitiendo que aún no filtra por día concreto (NO inventes semana/hoy).',
    '- escalate_human SOLO si el usuario lo pide explícitamente (“hablar con un asesor/humano”). Frustración (“esto no sirve”, “no funciona”) → chat/help ofreciendo ayuda, NUNCA ticket ni escalate.',
    '- CERRAR o ABRIR EL NEGOCIO (el local, la pizzería, el restaurante, la tienda: "cerrar por hoy", "abrir ya", "pausar los pedidos") → propose_en_linea con enLinea=false (cerrar) o true (abrir). La sola palabra "fuera" NO cierra el local (pregunta). propose_availability es SOLO para UN PRODUCTO (agotar/activar/ocultar un plato) y exige productHint; sin producto nunca uses propose_availability. Cerrar con horas concretas ("cierro a las 8") → propose_hours.',
    '- "el de jenni" / "pedido de maría" / apodo de cliente → order_detail (hint=texto). NUNCA read_product ni ficha de producto.',
    '- Si el usuario quiere escribir (precio/horario/abrir/cerrar/disponibilidad), usa el intent de propuesta correspondiente.',
    '- Preguntar el precio actual de un producto ("¿cuál es el precio de la Campesina?", "cuánto cuesta la margarita") → propose_price con productHint del producto y SIN newPrice (el sistema lee el precio). NUNCA list_menu para eso.',
    '- Cambiar PRECIO (aunque haya typos: "presio", "preico", "arepa reyna") → propose_price con productHint + newPrice.',
    '- CREAR un producto nuevo → add_product con nameHint = SOLO el nombre del producto tal como lo escribió (sin verbos, sin "producto", sin la categoría, sin el precio), newPrice = el precio dicho y categoria = la categoría dicha. Ej: "crea un producto QA Temporal en PIZZAS a 35" → nameHint "QA Temporal", newPrice 35, categoria "PIZZAS".',
    '- Mensaje solo "promos" / "promociones" / "ofertas" → list_promos. NUNCA create_promo con nameHint="promos".',
    '- LEER ficha (sin cambiar): "ficha de la Campesina", "qué lleva…", "descripción de…", "en qué categoría está…" → read_product con productHint. NUNCA update_product si no hay verbo de cambio.',
    '- FICHA DEL PRODUCTO — ESCRIBIR (igual que el panel) → update_product. Puede llevar varios campos: nameHint, descripcion, categoria, precioTachado, available. productHint = el producto. Solo si el usuario pide CAMBIAR.',
    '- Inventario: "cuántas pizzas tengo", "solo bebidas", "sin foto", "más caros", "busca Carne Ahumada" → list_menu con menuFilter (count|category|no_image|price_desc|search) y productHint/categoria según el filtro. "productos agotados / poco stock / no disponibles" → list_menu menuFilter=agotados (sin search). NUNCA recent_orders ni order_detail para eso.',
    '- "sácala/sacala del menú" (ocultar) → propose_availability con available=false. delete_product SOLO si dice eliminar/borrar para siempre o del catálogo permanentemente.',
    '- Perfil del NEGOCIO (nombre, descripción, WhatsApp, logo) → update_profile (nameHint/descripcion en reply NO; usa campos del JSON). Logo → update_profile o change_image solo si NO es logo del negocio.',
    '- Portada / foto / imagen de una CATEGORÍA del menú (“portada de Bebidas”, “cambia la foto de la categoría Pizzas”, “quita la portada de Postres”) → change_image con productHint = el texto (el sistema abre el picker de portada de categoría). NUNCA update_product ni foto de un plato.',
    '- Nombre corto de producto sin "pedido" (ej. "Campesina", "el ahumado") → read_product o propose_price, NUNCA order_detail.',
    '- Si el usuario pide cambiar el precio Y otra cosa del mismo producto, usa update_product con esos campos y deja el precio fuera (o usa propose_price si es solo precio).',
    '- Usa los nombres EXACTOS de productos y categorías del contexto del negocio cuando se refiera a ellos (productHint / categoria). Si el nombre no aparece en el contexto, pon lo que dijo el usuario tal cual.',
    '- Si pide cambiar/agotar/eliminar/editar un producto SIN decir cuál ("¿puedo cambiar el precio?", "quiero cambiar el precio de un producto", "quiero poner agotado un plato", "quiero eliminar un producto"), usa ese intent (propose_price, propose_availability, delete_product, update_product) y OMITE productHint: el sistema le pregunta cuál. Nunca pongas en productHint palabras genéricas ("producto", "plato", "precio"). Agotar un plato NUNCA es cerrar el negocio.',
    '- Eliminar PERMANENTE del catálogo → delete_product. Quitar de la carta visible / "sácala del menú" → propose_availability available=false.',
    '- Si pregunta si puede cambiar el horario o pide cambiarlo sin decir las horas, usa propose_hours SIN hoursText (el sistema le muestra el actual y le pide el nuevo).',
    '- NUNCA inventes números: newPrice, precioTachado y value solo si el número aparece literalmente en el mensaje del usuario. Si no hay número, omítelo.',
    '- Opinión o sugerencia sobre un precio SIN orden explícita ("creo que deberían bajar…", "si la ponen a 1$ venden más", "te lo juro") → chat (no propose_price). propose_price SOLO con instrucción clara: "ponla a 8", "cámbiale el precio a 10", "quiero que bajes la margarita a 8 dólares".',
    '- chat: saludos, opiniones o preguntas triviales; reply corto y cálido. NO digas "hablar con un humano" si puedes ayudar.',
    '- help: orienta a la barra de opciones. No es escalate automático.',
  ].join('\n');
}

/** True when the person opines/suggests a price change but does not order it (G-20). */
export function looksLikePriceOpinion(text: string): boolean {
  const t = fold(text);
  if (t.length < 12) return false;
  const mandate =
    /\b(ponla|ponle|ponme|cambiala|cambiale|bajala|bajale|subela|subele|dejala en|dejale|quiero que (?:bajes|pongas|dejes|cambies)|cambia el precio|actualizar el precio|el nuevo precio)\b/.test(
      t,
    );
  if (mandate) return false;
  const opinion =
    /\b(creo que|deberia|deberias|deberian|conviene|seria bueno|que tal si|seguro venden|venden un monton|te lo juro|en mi opinion|yo (?:bajaria|pondria|subiria))\b/.test(
      t,
    ) || /\bsi la (?:ponen|ponen a|dejan a|bajan)\b/.test(t);
  const aboutPrice = /\b(precio|dolar|barat|baj|sub|cobr)\b/.test(t);
  return opinion && aboutPrice;
}

/** Test hook: the system instruction as the classifier receives it. */
export function buildBusinessSystemPromptForTests(shopName: string): string {
  return buildSystemPrompt(shopName, null);
}

/**
 * Gemini NLU for ambiguous turns. Failures return null → caller keeps rules/help.
 * Never applies writes; only classifies / drafts chat text.
 */
export async function classifyBusinessTurnWithGemini(input: {
  shopName: string;
  enLinea: boolean | null;
  userText: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  shopContext?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}): Promise<BusinessGeminiTurn | null> {
  if (testClassifier) {
    return testClassifier({
      shopName: input.shopName,
      enLinea: input.enLinea,
      userText: input.userText,
      history: input.history || [],
    });
  }

  const env = input.env || process.env;
  if (!isBusinessGeminiEnabled(env)) return null;
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;

  const model = geminiModel(env);
  const history = (input.history || []).slice(-6);
  const historyBlock = history
    .map((m) => `${m.role === 'user' ? 'Usuario' : 'Asistente'}: ${m.text.slice(0, 280)}`)
    .join('\n');

  const body = {
    systemInstruction: {
      parts: [{ text: buildSystemPrompt(input.shopName, input.enLinea, input.shopContext) }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: [
              historyBlock ? `Historial reciente:\n${historyBlock}\n` : '',
              `Mensaje actual del dueño:\n${input.userText.slice(0, 500)}`,
              '\nResponde solo JSON.',
            ].join('\n'),
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 400,
      responseMimeType: 'application/json',
    },
  };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? 8_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (json.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('\n')
      .trim();
    if (!text) return null;
    const parsed = extractJsonObject(text);
    if (!parsed) return null;
    return enforceBusinessNluValidators(mapGeminiClassifyToTurn(parsed, input.userText), input.userText);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
