/**
 * Plan payment rules, ported 1:1 from the app (`lib/services/payment_catalog.dart`) so the chat and
 * the app accept and reject exactly the same payments. Pure: no network, no React.
 */

export type PaymentAccountField = { label: string; value: string; copyable: boolean };

export type PaymentMethod = {
  code: string;
  name: string;
  tagline: string;
  /** 'manual' needs a human/bank review; 'automatic' confirms by itself. */
  verification: string;
  kind: string;
  isActive: boolean;
  sortOrder: number;
  localCurrency: string | null;
  instructions: string | null;
  accountFields: PaymentAccountField[];
  requiresReference: boolean;
  requiresReceipt: boolean;
  requiresAdvisorCode: boolean;
  reviewSlaMinutes: number;
};

export type PlanOption = {
  code: 'menu_monthly' | 'menu_yearly';
  name: string;
  priceUsd: number;
  interval: 'month' | 'year';
};

export type PaymentSubmission = {
  id: string;
  methodCode: string;
  status: string;
  amountUsd: number;
  months: number;
  reference: string | null;
  reviewNote: string | null;
};

const text = (v: unknown) => String(v ?? '').trim();
const nullable = (v: unknown) => text(v) || null;

export function parseAccountFields(raw: unknown): PaymentAccountField[] {
  let value = raw;
  if (typeof value === 'string' && value.trim()) {
    try {
      value = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out: PaymentAccountField[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const label = text(row.label ?? row.name);
    const val = text(row.value);
    if (!label && !val) continue;
    out.push({ label, value: val, copyable: row.copyable !== false });
  }
  return out;
}

export function methodFromRow(row: Record<string, unknown>): PaymentMethod {
  const sort = Number(row.sort_order);
  const sla = Number(row.review_sla_minutes);
  return {
    code: text(row.code),
    name: text(row.name),
    tagline: text(row.tagline),
    verification: text(row.verification) || 'manual',
    kind: text(row.kind) || 'bank_transfer',
    isActive: row.is_active !== false,
    sortOrder: Number.isFinite(sort) ? sort : 100,
    localCurrency: nullable(row.local_currency),
    instructions: nullable(row.instructions),
    accountFields: parseAccountFields(row.account_fields),
    requiresReference: row.requires_reference === true,
    requiresReceipt: row.requires_receipt === true,
    requiresAdvisorCode: row.requires_advisor_code === true,
    reviewSlaMinutes: Number.isFinite(sla) && sla > 0 ? sla : 240,
  };
}

export const isPagoMovil = (m: PaymentMethod) => m.code === 'pago_movil';
export const isGiftCard = (m: PaymentMethod) => m.kind === 'gift_card';

/**
 * Methods the chat can complete without leaving it: Pago Móvil (manual review / bank match) and
 * gift cards (instant). Binance Pay needs an external checkout, so it stays in the app.
 */
export function chatPaymentMethods(rows: PaymentMethod[]): PaymentMethod[] {
  return rows
    .filter((m) => m.isActive && (isPagoMovil(m) || isGiftCard(m)))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/** The app's fallback when the catalog table is empty (account fields stay empty on purpose). */
export function fallbackMethods(): PaymentMethod[] {
  return [
    {
      code: 'pago_movil',
      name: 'Pago Móvil',
      tagline: 'Paga desde tu banco de Venezuela. Revisamos tu comprobante.',
      verification: 'manual',
      kind: 'bank_transfer',
      isActive: true,
      sortOrder: 30,
      localCurrency: 'VES',
      instructions:
        'Transfiere el monto exacto en bolívares (tasa BCV del día). Sube el comprobante e indica el número de referencia. Te avisamos por correo cuando lo verifiquemos.',
      accountFields: [],
      requiresReference: true,
      requiresReceipt: true,
      requiresAdvisorCode: false,
      reviewSlaMinutes: 240,
    },
    {
      code: 'gift_card',
      name: 'Tarjeta de regalo',
      tagline: 'Canjea tu código y se activa al instante',
      verification: 'automatic',
      kind: 'gift_card',
      isActive: true,
      sortOrder: 20,
      localCurrency: null,
      instructions: 'Escribe el código de tu tarjeta de regalo. Se activa al instante y no necesitas enviar comprobante.',
      accountFields: [],
      requiresReference: false,
      requiresReceipt: false,
      requiresAdvisorCode: false,
      reviewSlaMinutes: 5,
    },
  ];
}

export function planFromRow(row: Record<string, unknown>): PlanOption | null {
  const code = text(row.code);
  if (code !== 'menu_monthly' && code !== 'menu_yearly') return null;
  const price = Number(row.price_amount);
  if (!Number.isFinite(price) || price <= 0) return null;
  return {
    code,
    name: text(row.name) || (code === 'menu_yearly' ? 'Menú Digital Anual' : 'Menú Digital Mensual'),
    priceUsd: price,
    interval: code === 'menu_yearly' ? 'year' : 'month',
  };
}

export function submissionFromRow(row: Record<string, unknown>): PaymentSubmission {
  const months = Number(row.months);
  const amount = Number(row.amount_usd);
  return {
    id: text(row.id),
    methodCode: text(row.method_code),
    status: text(row.status) || 'pending',
    amountUsd: Number.isFinite(amount) ? amount : 0,
    months: Number.isFinite(months) && months > 0 ? months : 1,
    reference: nullable(row.reference),
    reviewNote: nullable(row.review_note),
  };
}

export function pagoMovilTail(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function vesAmountFromUsd(usd: number, bcvRate: number | null): number | null {
  if (bcvRate == null || !(bcvRate > 0) || usd < 0) return null;
  return Math.round(usd * bcvRate * 100) / 100;
}

/** "Bs. 1.234,50" — same as the app. */
export function formatBolivares(amount: number): string {
  const [whole = '0', cents = '00'] = amount.toFixed(2).split('.');
  return `Bs. ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${cents}`;
}

export function formatUsd(amount: number): string {
  return `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

export type ManualPaymentDraft = {
  months: number;
  reference: string;
  receiptPath: string | null;
  advisorCode?: string;
};

/** Same checks the app runs before calling `submit_manual_payment`. */
export function validateManualPayment(method: PaymentMethod, draft: ManualPaymentDraft): string | null {
  if (draft.months < 1 || draft.months > 24) return 'Elige entre 1 y 24 meses.';
  if (method.requiresReference) {
    const ref = draft.reference.trim();
    if (isPagoMovil(method)) {
      if (pagoMovilTail(ref).length < 4) {
        return 'Escribe el número de referencia del Pago Móvil (al menos 4 dígitos).';
      }
    } else if (ref.length < 4) {
      return 'Escribe el número de referencia de la transferencia.';
    }
  }
  if (method.requiresReceipt && !draft.receiptPath) {
    return 'Sube el comprobante de pago para que podamos verificarlo.';
  }
  if (method.requiresAdvisorCode && (draft.advisorCode ?? '').trim().length < 4) {
    return 'Escribe el código que te dio el asesor de venta autorizado.';
  }
  return null;
}

/** Postgres exception codes → the sentence the owner sees (same map as the app). */
export function mapBillingError(error: unknown): string {
  const raw =
    error && typeof error === 'object' && 'message' in error ? String((error as { message?: unknown }).message) : String(error ?? '');
  const code = /\b([A-Z]{3,}(?:_[A-Z0-9]+)*)\b/.exec(raw)?.[1];
  switch (code) {
    case 'NOT_AUTHENTICATED':
      return 'Tu sesión venció 🔐 Vuelve a entrar y seguimos.';
    case 'NOT_BUSINESS_OWNER':
      return 'Esta cuenta no es la dueña de este negocio.';
    case 'TOO_MANY_ATTEMPTS':
      return 'Demasiados intentos. Espera 10 minutos antes de volver a canjear.';
    case 'GIFT_CARD_NOT_FOUND':
      return 'Ese código no existe. Revisa que lo hayas escrito bien.';
    case 'GIFT_CARD_ALREADY_REDEEMED':
      return 'Esa tarjeta de regalo ya fue canjeada.';
    case 'GIFT_CARD_VOID':
      return 'Esa tarjeta de regalo fue anulada.';
    case 'GIFT_CARD_EXPIRED':
      return 'Esa tarjeta de regalo ya venció.';
    case 'METHOD_NOT_AVAILABLE':
      return 'Este método de pago no está disponible ahora.';
    case 'METHOD_NOT_MANUAL':
      return 'Este método se confirma solo. No envíes comprobante.';
    case 'REFERENCE_REQUIRED':
      return 'Falta el número de referencia.';
    case 'RECEIPT_REQUIRED':
      return 'Falta el comprobante de pago.';
    case 'RECEIPT_NOT_FOUND':
      return 'No encontramos el comprobante. Vuelve a subirlo e intenta de nuevo.';
    case 'ADVISOR_CODE_INVALID':
      return 'Ese código de asesor no es válido. Pídelo de nuevo al asesor autorizado.';
    case 'SUBMISSION_ALREADY_PENDING':
      return 'Ya tienes un pago en revisión. Espera la respuesta o cancélalo para enviar otro.';
    case 'REFERENCE_ALREADY_USED':
      return 'Esa referencia ya fue usada. Si pagaste de nuevo, usa el número nuevo.';
    case 'SUBMISSION_NOT_FOUND':
      return 'No encontramos esa solicitud de pago.';
    case 'PLAN_NOT_FOUND':
      return 'El plan no está disponible en este momento.';
    case 'INVALID_MONTHS':
      return 'Elige entre 1 y 24 meses.';
    default:
      return 'No se pudo completar el pago 😅 Intenta de nuevo o escríbenos por WhatsApp.';
  }
}

/** Strips separators so `EMX-ABCD-EFGH-IJKL` and `emxabcdefghijkl` match. */
export function normalizeGiftCode(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export function isPlausibleGiftCode(raw: string): boolean {
  const n = normalizeGiftCode(raw);
  return n.length >= 12 && n.length <= 24;
}

export function slaLabel(minutes: number): string {
  if (minutes < 60) return 'unos minutos';
  const hours = Math.ceil(minutes / 60);
  return hours === 1 ? 'alrededor de 1 hora' : `alrededor de ${hours} horas`;
}
