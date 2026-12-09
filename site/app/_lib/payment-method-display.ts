export type PaymentMethodDisplayInput = {
  nombre?: string | null;
  tipo?: string | null;
  banco?: string | null;
  titular?: string | null;
  cedula?: string | null;
  telefono?: string | null;
  numero?: string | null;
  alias?: string | null;
  descripcion?: string | null;
  detalles?: string | null;
  nota?: string | null;
};

export type PaymentFieldKind = 'phone' | 'document' | 'text';

export type PaymentDisplayField = {
  label: string;
  value: string;
  /** Optional hint from Flutter transfer JSON (`telefono`, `cedula`, …). */
  type?: string;
  kind?: PaymentFieldKind;
};

function foldPaymentText(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
}

function digitsOnly(value: string) {
  return value.replace(/\D+/g, '');
}

/**
 * Infer whether a payment field should be sanitized for bank paste.
 * Prefer explicit `type` from transfer JSON; fall back to label keywords.
 */
export function inferPaymentFieldKind(
  label: string,
  typeHint = '',
): PaymentFieldKind {
  const hay = foldPaymentText(`${label} ${typeHint}`);
  if (
    /\b(telf|tel\.?|telef|telefono|celular|whatsapp|phone|movil|mobile)\b/.test(hay) ||
    hay === 'tel'
  ) {
    return 'phone';
  }
  if (
    /\b(documento|cedula|rif|dni|nit|ci|identificacion|identification|doc)\b/.test(hay)
  ) {
    return 'document';
  }
  return 'text';
}

/**
 * Clipboard value for bank apps: display stays human-readable, copy is paste-safe.
 * - phone: digits only, strip common LatAm country codes (58, 57, …)
 * - document: digits only (drop V-/J-/E- prefixes)
 * - text: unchanged trim
 */
export function paymentClipboardValue(field: Pick<PaymentDisplayField, 'label' | 'value' | 'type' | 'kind'>): string {
  const raw = (field.value ?? '').trim();
  if (!raw) return '';

  const kind = field.kind ?? inferPaymentFieldKind(field.label, field.type ?? '');
  if (kind === 'text') return raw;

  const digits = digitsOnly(raw);
  if (!digits) return raw;

  if (kind === 'document') {
    return digits;
  }

  // phone
  return normalizePhoneForBankPaste(digits);
}

/**
 * Bank paste format for phones:
 * - strip 00 / country code when present
 * - Venezuela (58): national mobile becomes 04XXXXXXXXX (leading 0 required by banks)
 */
function normalizePhoneForBankPaste(digits: string) {
  let value = digits;

  // 00CC… international prefix
  if (value.startsWith('00') && value.length > 4) {
    value = value.slice(2);
  }

  if (value.startsWith('58') && value.length >= 12) {
    const national = value.slice(2);
    // 412… (10) or 0412… (11) after stripping +58
    if (/^0?4\d{9}$/.test(national)) {
      return national.startsWith('0') ? national : `0${national}`;
    }
    if (national.length >= 9 && national.length <= 11) {
      return national.startsWith('0') ? national : national;
    }
  }

  // Already local VE mobile without country code: 412… → 0412…
  if (/^4\d{9}$/.test(value)) {
    return `0${value}`;
  }
  if (/^04\d{9}$/.test(value)) {
    return value;
  }

  // Other LatAm country codes: digits only, no extra leading 0.
  const countryCodes = ['57', '56', '54', '51', '52', '55', '1'] as const;
  for (const code of countryCodes) {
    if (!value.startsWith(code)) continue;
    const national = value.slice(code.length);
    if (national.length >= 9 && national.length <= 11) {
      return national;
    }
  }

  return value;
}

const GENERIC_PAYMENT_DESCRIPTIONS = new Set([
  'cuenta de pago digital',
  'metodo de pago digital',
]);

function parseTransferAccountDetalles(raw: string): PaymentDisplayField[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const fieldsRaw = parsed.fields;
    if (!Array.isArray(fieldsRaw)) {
      return null;
    }

    const fields: PaymentDisplayField[] = [];
    for (const entry of fieldsRaw) {
      if (!entry || typeof entry !== 'object') continue;
      const map = entry as Record<string, unknown>;
      const label = (map.label ?? map.name ?? '').toString().trim();
      const value = (map.value ?? '').toString().trim();
      if (!value) continue;
      const type = (map.type ?? '').toString().trim();
      const kind = inferPaymentFieldKind(label || 'Dato', type);
      fields.push({
        label: label || 'Dato',
        value,
        ...(type ? { type } : {}),
        kind,
      });
    }

    return fields.length > 0 ? fields : null;
  } catch {
    return null;
  }
}

/**
 * Structured payment destination fields (ID, teléfono, banco…) for checkout UI.
 * Notes / tips are returned separately so they are not treated as copy targets.
 */
export function parsePaymentMethodFields(method: PaymentMethodDisplayInput): {
  fields: PaymentDisplayField[];
  note: string | null;
} {
  const fields: PaymentDisplayField[] = [];

  if (method.banco?.trim()) {
    fields.push({ label: 'Banco', value: method.banco.trim(), kind: 'text' });
  }
  if (method.titular?.trim()) {
    fields.push({ label: 'Titular', value: method.titular.trim(), kind: 'text' });
  }
  if (method.cedula?.trim()) {
    fields.push({
      label: 'Cédula',
      value: method.cedula.trim(),
      type: 'cedula',
      kind: 'document',
    });
  }
  if (method.telefono?.trim()) {
    fields.push({
      label: 'Teléfono',
      value: method.telefono.trim(),
      type: 'telefono',
      kind: 'phone',
    });
  }
  if (method.numero?.trim()) {
    fields.push({ label: 'Número', value: method.numero.trim(), kind: 'text' });
  }
  if (method.alias?.trim()) {
    fields.push({ label: 'Alias', value: method.alias.trim(), kind: 'text' });
  }

  const detallesRaw = (method.detalles ?? '').trim();
  const isCashea = isCasheaPaymentMethod(method);
  const casheaCfg = isCashea ? parseCasheaPaymentConfig(detallesRaw) : null;

  const parsedFields =
    isCashea ? null : detallesRaw ? parseTransferAccountDetalles(detallesRaw) : null;

  if (parsedFields) {
    fields.push(...parsedFields);
  } else if (!isCashea && detallesRaw && !detallesRaw.startsWith('{')) {
    fields.push({ label: 'Detalle', value: detallesRaw });
  }

  const descripcion = (method.descripcion ?? '').trim();
  const nota = (method.nota ?? '').trim();
  const genericDescription = GENERIC_PAYMENT_DESCRIPTIONS.has(descripcion.toLowerCase());

  let note: string | null = null;
  if (isCashea) {
    note = casheaCfg?.note?.trim() || CASHEA_DEFAULT_NOTE;
  } else if (nota) {
    note = nota;
  } else if (descripcion && !genericDescription && fields.length === 0) {
    note = descripcion;
  }

  return { fields, note };
}

/** Human-readable payment destination lines for checkout and order summaries. */
export function formatPaymentMethodDetails(method: PaymentMethodDisplayInput): string[] {
  const { fields, note } = parsePaymentMethodFields(method);
  const details = fields.map((field) =>
    field.label ? `${field.label}: ${field.value}` : field.value,
  );
  if (note) details.push(note);
  return details;
}

/** Strip redundant "Pago digital:" prefix so UI shows just the method name. */
export function cleanPaymentMethodLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  return trimmed.replace(/^pago\s*digital\s*:\s*/i, '').trim() || trimmed;
}

export function paymentMethodLabelFromRow(input: {
  nombre?: string | null;
  tipo?: string | null;
  banco?: string | null;
}): string {
  const raw = input.nombre?.trim() || input.tipo?.trim() || input.banco?.trim() || 'Metodo de pago';
  return cleanPaymentMethodLabel(raw);
}

export function isCashPaymentMethodLabel(label: string) {
  // Word boundaries matter: "Cashea" contains the substring "cash".
  return /\befectivo\b|\bcash\b/i.test(label);
}

/** Buy-now-pay-later (Cashea): no bank account fields, no payment proof. */
export function isCasheaPaymentMethod(input: {
  nombre?: string | null;
  tipo?: string | null;
  detalles?: string | null;
}): boolean {
  const tipo = String(input.tipo ?? '')
    .trim()
    .toLowerCase();
  if (tipo.startsWith('cashea__')) return true;
  const hay = `${input.nombre ?? ''} ${input.detalles ?? ''}`.toLowerCase();
  return /\bcashea\b/.test(hay);
}

export type CasheaPaymentConfig = {
  minAmount: number | null;
  minAmountCurrency: string | null;
  note: string | null;
  requiresProof: boolean;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Parse Cashea min / note from metodos_pago.detalles JSON. */
export function parseCasheaPaymentConfig(
  detalles: string | null | undefined,
): CasheaPaymentConfig {
  const raw = String(detalles ?? '').trim();
  if (!raw.startsWith('{')) {
    return { minAmount: null, minAmountCurrency: null, note: null, requiresProof: false };
  }
  try {
    const parsed = asRecord(JSON.parse(raw));
    if (!parsed) {
      return { minAmount: null, minAmountCurrency: null, note: null, requiresProof: false };
    }
    const minRaw = parsed.min_amount ?? parsed.minAmount ?? parsed.minimum;
    const minAmount =
      typeof minRaw === 'number'
        ? minRaw
        : Number.isFinite(Number(minRaw))
          ? Number(minRaw)
          : null;
    const currency = String(
      parsed.min_amount_currency ?? parsed.minAmountCurrency ?? parsed.currency ?? '',
    )
      .trim()
      .toUpperCase();
    const note = String(parsed.note ?? parsed.mensaje ?? '').trim() || null;
    return {
      minAmount: minAmount != null && minAmount > 0 ? minAmount : null,
      minAmountCurrency: currency || null,
      note,
      requiresProof: parsed.requires_proof === true || parsed.requiresProof === true,
    };
  } catch {
    return { minAmount: null, minAmountCurrency: null, note: null, requiresProof: false };
  }
}

/** True when the cart total meets Cashea's configured minimum (if any). */
export function isCasheaAvailableForTotal(params: {
  method: { nombre?: string | null; tipo?: string | null; detalles?: string | null };
  total: number;
  currency: string;
}): boolean {
  if (!isCasheaPaymentMethod(params.method)) return true;
  const cfg = parseCasheaPaymentConfig(params.method.detalles);
  if (cfg.minAmount == null) return true;
  const currency = String(params.currency || '')
    .trim()
    .toUpperCase();
  if (cfg.minAmountCurrency && currency && cfg.minAmountCurrency !== currency) {
    // Min is quoted in another currency — fail closed rather than show a misleading option.
    return false;
  }
  return Number(params.total) >= cfg.minAmount;
}

export type PaymentMethodIconKind =
  | 'cash'
  | 'cashea'
  | 'pago_movil'
  | 'binance'
  | 'transfer'
  | 'wallet'
  | 'card';

/** Lowercase, accent-insensitive text for payment brand matching. */
export function normalizePaymentMatchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type PaymentBrandLogoId =
  | 'cashea'
  | 'bancolombia'
  | 'nequi'
  | 'banco_de_venezuela'
  | 'binance'
  | 'zelle'
  | 'zinli'
  | 'provincial'
  | 'banesco'
  | 'bancamiga'
  | 'paypal'
  | 'efectivo';

/** Static brand marks under /public/payments (small PNGs, safe to cache). */
export const PAYMENT_BRAND_LOGO_SRC: Record<PaymentBrandLogoId, string> = {
  cashea: '/payments/cashea.png',
  bancolombia: '/payments/bancolombia.png',
  nequi: '/payments/nequi.png',
  banco_de_venezuela: '/payments/banco-de-venezuela.png',
  binance: '/payments/binance.png',
  zelle: '/payments/zelle.png',
  zinli: '/payments/zinli.png',
  provincial: '/payments/provincial.png',
  banesco: '/payments/banesco.png',
  bancamiga: '/payments/bancamiga.png',
  paypal: '/payments/paypal.png',
  efectivo: '/payments/efectivo.png',
};

export type PaymentBrandLogoInput = {
  nombre?: string | null;
  tipo?: string | null;
  banco?: string | null;
  label?: string | null;
  /** Raw detalles string and/or structured copy fields (Banco, Telf…). */
  detalles?: string | null;
  fields?: Array<{ label?: string | null; value?: string | null; type?: string | null }> | null;
};

type BrandSearchHaystacks = {
  /** nombre / tipo / banco column / UI label */
  primary: string;
  /** Explicit bank values (column + fields labeled Banco) */
  bank: string;
  /** All structured field values (phones/cedulas rarely match brand names) */
  fieldValues: string;
  /** Free-text / joined details line */
  details: string;
};

/** Build match haystacks so "Pago Móvil" + Banco: Venezuela still resolves BDV. */
export function paymentBrandSearchHaystacks(
  input: PaymentBrandLogoInput,
): BrandSearchHaystacks {
  const primary = normalizePaymentMatchText(
    [input.nombre, input.tipo, input.banco, input.label].filter(Boolean).join(' '),
  );

  let fields = Array.isArray(input.fields) ? input.fields : [];
  const detallesRaw = String(input.detalles ?? '').trim();
  if (fields.length === 0 && detallesRaw.startsWith('{')) {
    fields = parseTransferAccountDetalles(detallesRaw) ?? [];
  }

  const bankBits: string[] = [];
  const valueBits: string[] = [];
  if (input.banco?.trim()) bankBits.push(input.banco.trim());

  for (const field of fields) {
    const label = normalizePaymentMatchText(String(field.label ?? ''));
    const value = String(field.value ?? '').trim();
    if (!value) continue;
    valueBits.push(value);
    const type = String(field.type ?? '')
      .trim()
      .toLowerCase();
    if (type === 'banco' || type === 'bank' || /\bbanco\b|\bbank\b/.test(label)) {
      bankBits.push(value);
    }
  }

  // Human lines like "Banco: Venezuela · Telf: 0412…"
  const detailsNorm = normalizePaymentMatchText(detallesRaw);
  for (const match of detailsNorm.matchAll(/\bbanco\s+([a-z0-9][a-z0-9 ]{0,40})/g)) {
    const chunk = (match[1] ?? '').trim();
    if (chunk) bankBits.push(chunk);
  }

  return {
    primary,
    bank: normalizePaymentMatchText(bankBits.join(' ')),
    fieldValues: normalizePaymentMatchText(valueBits.join(' ')),
    details: detailsNorm,
  };
}

/**
 * Resolve a known payment brand logo for any comercio method.
 * Matching is case/accent insensitive across name, bank column, structured
 * fields (Banco), and details. Returns null → caller shows Lucide fallback.
 * Mercantil has no bundled mark yet (falls back to icon).
 */
export function resolvePaymentBrandLogoId(
  input: PaymentBrandLogoInput,
): PaymentBrandLogoId | null {
  const { primary, bank, fieldValues, details } = paymentBrandSearchHaystacks(input);
  if (!primary && !bank && !fieldValues && !details) return null;

  const inPrimary = (re: RegExp) => Boolean(primary && re.test(primary));
  const inBank = (re: RegExp) => Boolean(bank && re.test(bank));
  const inFields = (re: RegExp) => Boolean(fieldValues && re.test(fieldValues));
  const inDetails = (re: RegExp) => Boolean(details && re.test(details));
  const inAny = (re: RegExp) =>
    inPrimary(re) || inBank(re) || inFields(re) || inDetails(re);
  // Bare place names: only name/bank/field values labeled as bank — not address prose.
  const inNameOrBank = (re: RegExp) => inPrimary(re) || inBank(re);

  if (inAny(/\bcashea\b/)) return 'cashea';
  if (inAny(/\bbancolombia\b/)) return 'bancolombia';
  if (inAny(/\bbancamiga\b/)) return 'bancamiga';
  if (inAny(/\bbanesco\b/)) return 'banesco';
  if (inAny(/\bnequi\b/)) return 'nequi';
  if (inAny(/\bbinance(?:\s*pay)?\b/)) return 'binance';
  if (inAny(/\bpaypal\b/)) return 'paypal';
  if (inAny(/\bzelle\b/)) return 'zelle';
  if (inAny(/\bzinli\b/)) return 'zinli';
  if (inAny(/\bprovincial\b/) || inNameOrBank(/\bbbva\b/)) return 'provincial';
  if (
    inAny(/\bbanco\s+de\s+venezuela\b/) ||
    inAny(/\bbdv\b/) ||
    inAny(/\bbanvenez\b/) ||
    inNameOrBank(/(^|\s)venezuela(\s|$)/)
  ) {
    return 'banco_de_venezuela';
  }
  // After Cashea: "cash" must not steal Cashea.
  if (inPrimary(/\befectivo\b|\bcash\b/) || inDetails(/\befectivo\b/)) return 'efectivo';
  return null;
}

export function paymentBrandLogoSrc(input: PaymentBrandLogoInput): string | null {
  const id = resolvePaymentBrandLogoId(input);
  return id ? PAYMENT_BRAND_LOGO_SRC[id] : null;
}

export function paymentMethodIconKindFromText(
  ...parts: Array<string | null | undefined>
): PaymentMethodIconKind {
  const hay = normalizePaymentMatchText(parts.filter(Boolean).join(' '));
  if (/\bcashea\b/.test(hay)) return 'cashea';
  // Word boundary: "cashea" must not match as cash.
  if (/\befectivo\b|\bcash\b/.test(hay)) return 'cash';
  if (/\bbinance(?:\s*pay)?\b/.test(hay)) return 'binance';
  if (
    /\bnequi\b|\bzelle\b|\bzinli\b|\bpaypal\b|\bwallet\b|\bdigital\b/.test(hay)
  ) {
    return 'wallet';
  }
  if (/\bpago\s*movil\b|\bmovil\b/.test(hay)) return 'pago_movil';
  if (
    /\btransfer|\bcuenta\b|\bbanco\b|\bbancolombia\b|\bbanesco\b|\bbancamiga\b|\bprovincial\b|\bbbva\b|\bmercantil\b|\bbdv\b|\bvenezuela\b|\bbnc\b/.test(
      hay,
    )
  ) {
    return 'transfer';
  }
  if (/\btarjeta\b|\bcard\b|\bvisa\b|\bmastercard\b/.test(hay)) return 'card';
  return 'wallet';
}

export const CASHEA_LOGO_SRC = PAYMENT_BRAND_LOGO_SRC.cashea;
export const CASHEA_DEFAULT_NOTE =
  'El vendedor te enviará las instrucciones para pagar en cuotas.';
export const CASHEA_WHATSAPP_NOTE =
  'Cashea: el vendedor enviará al cliente las instrucciones para pagar en cuotas.';
/** Brand yellow used around the Cashea mark in checkout tiles. */
export const CASHEA_BRAND_YELLOW = '#FFFD01';
