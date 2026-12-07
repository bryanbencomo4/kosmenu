/**
 * Exchange-rate model shared by the business assistant (read + propose + apply).
 *
 * Mirrors what the panel (Configuración → Tasas y cobros) persists:
 *  - `comercios.moneda`                      primary currency of the menu (e.g. USD)
 *  - `comercios.exchange_rate_value/mode`    rate for the "quoted" currency
 *  - `comercios.exchange_rate_quote_currency` that quoted currency (null = primary)
 *  - `branding_ia.config_negocio.exchange_rates / exchange_rate_modes / checkout_currencies`
 *    per-currency rates when the shop accepts several currencies.
 */

export type ShopFx = {
  /** Primary menu currency (`moneda`). */
  primary: string;
  /** Quoted currency stored on the comercio row (null = none). */
  quote: string | null;
  /** Rate stored on the row for `quote`. */
  value: number | null;
  mode: string | null;
  /** Per-currency rates from config_negocio (plus the row value for `quote`). */
  rates: Record<string, number | null>;
  modes: Record<string, string>;
  /** Currencies the shop accepts at checkout (excluding none → [primary]). */
  currencies: string[];
};

export const CURRENCY_LABEL: Record<string, string> = {
  COP: 'pesos colombianos (COP)',
  VES: 'bolívares (VES)',
  USD: 'dólares (USD)',
  EUR: 'euros (EUR)',
};

export function currencyLabel(code: string): string {
  return CURRENCY_LABEL[code] ?? code;
}

export function normalizeCurrency(raw: unknown): string {
  const code = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (!code || code === 'SIN MONEDA') return '';
  if (code === 'BS' || code === 'BSS' || code === 'VEF') return 'VES';
  return code;
}

function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** "5.000" → 5000, "3.200,50" → 3200.5, "42,5" → 42.5, "42.5" → 42.5 */
export function parseLocaleNumber(raw: string): number | null {
  const s = raw.trim().replace(/\s+/g, '');
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  let normalized: string;
  if (hasDot && hasComma) {
    const decimalIsComma = s.lastIndexOf(',') > s.lastIndexOf('.');
    normalized = decimalIsComma ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (hasDot) {
    normalized = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : s;
  } else if (hasComma) {
    normalized = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  } else {
    normalized = s;
  }
  const n = Number(normalized);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Last meaningful number in a message ("pon la tasa en 5.000 pesos" → 5000). */
export function extractFxValue(text: string): number | null {
  const matches = [...text.matchAll(/\d[\d.,]*\d|\d/g)].map((m) => m[0]);
  for (let i = matches.length - 1; i >= 0; i--) {
    const n = parseLocaleNumber(matches[i]!);
    if (n != null) return n;
  }
  return null;
}

const CURRENCY_WORDS: Array<{ code: string; re: RegExp }> = [
  { code: 'COP', re: /\b(pesos?|cop|colombian[oa]s?)\b/ },
  { code: 'VES', re: /\b(bolivar(?:es)?|bs\.?|ves|bss)\b/ },
  { code: 'USD', re: /\b(dolar(?:es)?|usd|dollars?)\b|\$/ },
  { code: 'EUR', re: /\b(euros?|eur)\b/ },
];

/**
 * Currency mentioned in the text, preferring the one right after the number and
 * ignoring the primary currency (the rate is always quoted in the *other* one).
 */
export function detectFxCurrency(text: string, primary: string): string | null {
  const t = fold(text);
  const numMatch = t.match(/\d[\d.,]*/);
  if (numMatch && numMatch.index != null) {
    const tail = t.slice(numMatch.index + numMatch[0].length, numMatch.index + numMatch[0].length + 18);
    for (const { code, re } of CURRENCY_WORDS) {
      if (re.test(tail) && code !== primary) return code;
    }
  }
  const found = CURRENCY_WORDS.filter(({ re }) => re.test(t)).map((c) => c.code);
  return found.find((c) => c !== primary) ?? null;
}

export function formatRate(n: number): string {
  return new Intl.NumberFormat('es-VE', { maximumFractionDigits: 4 }).format(n);
}

/** Currencies on which a rate makes sense (everything except the primary one). */
export function rateCurrencies(fx: ShopFx): string[] {
  return fx.currencies.filter((c) => c !== fx.primary);
}

export type FxTarget =
  | { ok: true; currency: string }
  | { ok: false; reason: 'ambiguous' | 'not_enabled' | 'none'; options: string[] };

export function resolveFxTarget(fx: ShopFx, requested: string | null): FxTarget {
  const options = rateCurrencies(fx);
  if (requested) {
    if (requested === fx.primary) return { ok: false, reason: 'none', options };
    if (options.includes(requested) || requested === fx.quote) return { ok: true, currency: requested };
    return { ok: false, reason: 'not_enabled', options };
  }
  if (fx.quote) return { ok: true, currency: fx.quote };
  if (options.length === 1) return { ok: true, currency: options[0]! };
  return { ok: false, reason: options.length ? 'ambiguous' : 'none', options };
}

/** "1 USD = 3.200 COP" (VES menus quoting USD read "1 USD = X VES"). */
export function rateSentence(primary: string, currency: string, value: number): string {
  if (primary === 'VES' && currency === 'USD') return `1 USD = ${formatRate(value)} VES`;
  return `1 ${primary} = ${formatRate(value)} ${currency}`;
}

/** Human summary of the current rates — always as “1 PRIMARY = N QUOTE”, never a bare number. */
export function describeFx(fx: ShopFx): string {
  const lines = rateCurrencies(fx).map((c) => {
    const rate = fx.rates[c];
    const mode = fx.modes[c] === 'auto' ? 'automática' : fx.modes[c] === 'manual' ? 'manual' : null;
    return `• ${currencyLabel(c)}: ${rate != null ? `*${rateSentence(fx.primary, c, rate)}*` : 'sin tasa cargada'}${mode ? ` (${mode})` : ''}`;
  });
  return lines.length
    ? `Menú en *${fx.primary}*.\n${lines.join('\n')}`
    : `Ahora el menú solo muestra precios en *${fx.primary}* (sin tasa a otra moneda).`;
}

/**
 * True when the merchant wants to *change* the rate (write).
 * Consults (“qué tasa aplica…”, “solo consultar”) must return false.
 */
export function looksLikeFxRateWrite(text: string): boolean {
  const t = fold(text);
  if (
    /\b(solo\s+consult|sin\s+cambi|no\s+(cambies|modifiques|actualices)|unicamente|únicamente)\b/.test(
      t,
    )
  ) {
    return false;
  }
  if (
    /\b(pon(er)?\s+(la\s+)?tasa|cambi(a|ar)\s+(la\s+)?tasa|actualiz\w*\s+(la\s+)?tasa|deja(r)?\s+(la\s+)?tasa|establec\w*\s+(la\s+)?tasa|quiero\s+cambi\w*\s+(la\s+)?tasa|la tasa (a|en)\s*\d|recib(ir|o|e|iendo)\s+(el\s+)?(peso|dolar|bolivar)|cobr(ar|o|e)\s+(el\s+)?(peso|dolar|bolivar)\s+a\s*\d|multiplica(?:r)?(?:\s+la)?\s+tasa|duplica(?:r)?(?:\s+la)?\s+tasa)\b/.test(
      t,
    )
  ) {
    return true;
  }
  // Bare number + currency after an assistant asked for the new rate → write (follow-up).
  if (
    extractFxValue(text) != null &&
    /\b(peso|cop|bolivar|ves|dolar|usd|tasa)\b/.test(t) &&
    /\b(a|en|pon|deja|recib|cobr)\b/.test(t)
  ) {
    return true;
  }
  return false;
}

/** Read-only: “qué tasa aplica al cobrar en bolívares”, chip “tasa de cambio”, etc. */
export function looksLikeFxRateConsult(text: string): boolean {
  const t = fold(text);
  if (looksLikeFxRateWrite(text) || looksLikeFxConversion(text) || parseFxRateScale(text)) {
    return false;
  }
  if (
    /\b(que\s+tasa|qué\s+tasa|cual\s+(es\s+)?(la\s+)?tasa|cuál\s+(es\s+)?(la\s+)?tasa|tasa\s+(aplica|usan|tiene|configurad|actual)|al\s+cobrar|cobrar\s+en|solo\s+consult|tasa de cambio|ver tasa|a como|a cómo)\b/.test(
      t,
    )
  ) {
    return true;
  }
  // Mentions tasa / monedas without a new numeric rate → consult.
  if (
    /\b(tasa|bolivar(?:es)?|pesos?|divisa)\b/.test(t) &&
    extractFxValue(text) == null
  ) {
    return true;
  }
  return false;
}

/** Focused read reply for one quote currency, or the full describeFx. */
export function describeFxConsult(fx: ShopFx, focus?: string | null): string {
  const code = focus ? normalizeCurrency(focus) : '';
  if (code && code !== fx.primary) {
    const rate = fx.rates[code];
    if (rate != null && rate > 0) {
      const mode =
        fx.modes[code] === 'auto' ? 'automática' : fx.modes[code] === 'manual' ? 'manual' : null;
      return [
        `Para cobrar en *${currencyLabel(code)}* con precios en *${fx.primary}*, la tasa configurada es:`,
        `*${rateSentence(fx.primary, code, rate)}*${mode ? ` (${mode})` : ''}`,
        '',
        'Solo consulta — no cambié nada. Si quieres otra tasa, dime p. ej. “bolívares a 1.200”.',
      ].join('\n');
    }
    const others = describeFx(fx);
    return [
      `No veo una tasa cargada hacia *${currencyLabel(code)}* todavía.`,
      '',
      others,
      '',
      'Solo consulta — no cambié nada. Si quieres configurarla, dime p. ej. “bolívares a 1.200”.',
    ].join('\n');
  }
  return [
    `💱 Tasas configuradas (solo consulta):`,
    describeFx(fx),
    '',
    'No cambié nada. Si quieres *actualizar* alguna, dime el valor (ej. “pesos a 4.000” o “bolívares a 1.200”).',
  ].join('\n');
}

/** Currencies mentioned in text, in appearance order (USD, COP, VES, EUR). */
export function detectMentionedCurrencies(text: string): string[] {
  const t = fold(text);
  const hits: Array<{ code: string; index: number }> = [];
  for (const { code, re } of CURRENCY_WORDS) {
    const m = t.match(re);
    if (m && m.index != null) hits.push({ code, index: m.index });
  }
  hits.sort((a, b) => a.index - b.index);
  const out: string[] = [];
  for (const h of hits) {
    if (!out.includes(h.code)) out.push(h.code);
  }
  return out;
}

/**
 * True when the merchant is asking to *convert* an amount with the current rate
 * (e.g. "10 dólares en pesos cuánto es"), not to *change* the rate.
 */
export function looksLikeFxConversion(text: string): boolean {
  const t = fold(text);
  if (!/\d/.test(t)) return false;
  if (!CURRENCY_WORDS.some(({ re }) => re.test(t))) return false;
  // Explicit rate-write → set_tasa (even if they also say "cuánto").
  if (
    /\b(pon(er)?\s+(la\s+)?tasa|cambi(a|ar)\s+(la\s+)?tasa|actualiz\w*\s+(la\s+)?tasa|deja(r)?\s+(la\s+)?tasa|establec\w*\s+(la\s+)?tasa|la tasa (a|en)\s*\d|recib(ir|o|e|iendo)\s+(el\s+)?(peso|dolar|bolivar)|cobr(ar|o|e)\s+(el\s+)?(peso|dolar|bolivar)\s+a\s*\d)\b/.test(
      t,
    )
  ) {
    return false;
  }
  // “anota/registra venta de 10 dólares” is caja, not FX conversion.
  if (
    /\b(anota(r|me)?|registra(r|me)?|apunta(r|me)?|asienta(r|me)?|mete(r|me)?)\b/.test(t) &&
    /\b(venta|ventas|caja|ingreso|entrada)\b/.test(t)
  ) {
    return false;
  }
  // “Cambia/baja/pon <producto> a 5 USD” is a price edit: one currency, a price-write verb and
  // “a N” as the target value — no second currency to convert into.
  if (
    /\b(cambi\w*|baj[ae]\w*|sub[ei]\w*|pon(er|le|la|lo)?|dej[ae]\w*|actualiz\w*|aument\w*|rebaj\w*|modific\w*|coloc\w*)\b/.test(t) &&
    /\b(a|en)\s*(-|menos\s+)?\s*\$?\s*\d[\d.,]*\s*(dolares?|usd|dollars?|\$)?(\s|$|[.,!?])/.test(t) &&
    detectMentionedCurrencies(text).length <= 1 &&
    !/\b(tasa|cuant[oa]s?|equival|convert|pas[ae]me|pase a|pasar a)\b/.test(t)
  ) {
    return false;
  }
  // "N dólares/USD" as an amount (not "tasa a N") → convert, never set_tasa.
  if (
    /\d[\d.,]*\s*(dolares?|usd|dollars?)\b/.test(t) &&
    !/\b(tasa\s+(a|en|de)|recib|multiplica|duplica|divide)\b/.test(t)
  ) {
    return true;
  }
  if (
    /\b(cuant[oa]s?|equival|convert|pas[ae]me|pase a|pasar a|paga|pagan|cobr[oe]|cobrar|pido en|son\s+\d|vale\s+\d)\b/.test(
      t,
    )
  ) {
    return true;
  }
  // "10 dólares a pesos" / "10 usd en cop"
  if (
    /\d[\d.,]*\s*(dolares?|usd|dollars?|pesos?|cop|bolivar(?:es)?|bs\.?|ves|euros?|eur)\s+(a|en)\s+(pesos?|cop|bolivar(?:es)?|bs\.?|ves|dolares?|usd|dollars?|euros?|eur)\b/.test(
      t,
    )
  ) {
    return true;
  }
  return false;
}

/** "multiplica la tasa por 2" / "duplica la tasa" → scale current rate (never use the factor as the new rate). */
export function parseFxRateScale(text: string): { op: 'mul' | 'div'; factor: number } | null {
  const t = fold(text);
  if (/\bduplica(?:r)?(?:\s+la)?\s+tasa\b/.test(t)) return { op: 'mul', factor: 2 };
  const mul = t.match(/\bmultiplica(?:r)?(?:\s+la)?\s+tasa\s+(?:por\s+)?(\d[\d.,]*)/);
  if (mul) {
    const n = parseLocaleNumber(mul[1]!);
    if (n != null && n > 0) return { op: 'mul', factor: n };
  }
  const div = t.match(/\bdivid(?:e|ir)(?:\s+la)?\s+tasa\s+(?:entre|por)\s+(\d[\d.,]*)/);
  if (div) {
    const n = parseLocaleNumber(div[1]!);
    if (n != null && n > 0) return { op: 'div', factor: n };
  }
  return null;
}

/**
 * Convert `amount` from `from` into `to` using shop rates.
 * Rate model: rateCurrencies quote as `1 primary = N quote` (except VES menus quoting USD as `1 USD = N VES`).
 */
export function convertWithShopFx(
  fx: ShopFx,
  amount: number,
  from: string,
  to: string,
): { ok: true; result: number; rate: number; rateLabel: string } | { ok: false; reason: string } {
  if (!(amount > 0) || !Number.isFinite(amount)) {
    return { ok: false, reason: 'amount' };
  }
  const a = normalizeCurrency(from);
  const b = normalizeCurrency(to);
  if (!a || !b || a === b) return { ok: false, reason: 'same' };

  const findRate = (quote: string): number | null => {
    const r = fx.rates[quote];
    return r != null && r > 0 ? r : null;
  };

  // VES primary quoting USD: stored as 1 USD = N VES
  if (fx.primary === 'VES' && ((a === 'USD' && b === 'VES') || (a === 'VES' && b === 'USD'))) {
    const rate = findRate('USD') ?? (fx.quote === 'USD' ? fx.value : null);
    if (rate == null || rate <= 0) return { ok: false, reason: 'no_rate' };
    const result = a === 'USD' ? amount * rate : amount / rate;
    return { ok: true, result, rate, rateLabel: rateSentence(fx.primary, 'USD', rate) };
  }

  // Standard: 1 primary = N quote
  if (a === fx.primary) {
    const rate = findRate(b);
    if (rate == null) return { ok: false, reason: 'no_rate' };
    return { ok: true, result: amount * rate, rate, rateLabel: rateSentence(fx.primary, b, rate) };
  }
  if (b === fx.primary) {
    const rate = findRate(a);
    if (rate == null) return { ok: false, reason: 'no_rate' };
    return { ok: true, result: amount / rate, rate, rateLabel: rateSentence(fx.primary, a, rate) };
  }

  // Cross via primary: from→primary→to
  const rateFrom = findRate(a);
  const rateTo = findRate(b);
  if (rateFrom == null || rateTo == null) return { ok: false, reason: 'no_rate' };
  const inPrimary = amount / rateFrom;
  return {
    ok: true,
    result: inPrimary * rateTo,
    rate: rateTo / rateFrom,
    rateLabel: `${rateSentence(fx.primary, a, rateFrom)} · ${rateSentence(fx.primary, b, rateTo)}`,
  };
}

export function formatMoneyAmount(n: number): string {
  return new Intl.NumberFormat('es-VE', { maximumFractionDigits: 2 }).format(n);
}
