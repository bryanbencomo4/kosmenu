/**
 * Payment methods grouped by currency for the in-chat payments card.
 * Pure (no Supabase) so it can be unit-tested; rows come from `metodos_pago`.
 */
import { currencyLabel, normalizeCurrency } from './fx';

export type PaymentMethodRow = {
  id: unknown;
  nombre: unknown;
  tipo: unknown;
  descripcion?: unknown;
  detalles?: unknown;
};

export type BusinessPaymentMethod = {
  id: string;
  name: string;
  kind: 'efectivo' | 'digital';
  details: Array<{ label: string; value: string }>;
};

export type BusinessPaymentsView = {
  shopName: string;
  total: number;
  groups: Array<{ currency: string; label: string; methods: BusinessPaymentMethod[] }>;
};

const SECRET_RE = /token|password|contrase|secret|otp|api[_-]?key|clave api/i;
const CURRENCY_ORDER = ['USD', 'COP', 'VES', 'EUR'];

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function parseTipo(raw: unknown): { kind: 'efectivo' | 'digital'; currency: string } {
  const parts = String(raw || '')
    .toLowerCase()
    .split('__');
  const kind = parts[0]?.startsWith('efectivo') ? 'efectivo' : 'digital';
  return { kind, currency: normalizeCurrency(parts[1] || '') };
}

function parseDetails(raw: unknown): { name: string; details: Array<{ label: string; value: string }> } {
  const out = { name: '', details: [] as Array<{ label: string; value: string }> };
  if (raw == null) return out;
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return out;
    try {
      parsed = JSON.parse(s);
    } catch {
      if (SECRET_RE.test(s)) return out;
      if (s.startsWith('{') || s.startsWith('[') || s.includes('__') || s.length > 120) return out;
      out.details.push({ label: 'Nota', value: s });
      return out;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
  const obj = parsed as { name?: unknown; fields?: unknown };
  if (typeof obj.name === 'string') out.name = obj.name.trim().slice(0, 60);
  const fields = Array.isArray(obj.fields) ? obj.fields : [];
  for (const f of fields.slice(0, 6)) {
    if (!f || typeof f !== 'object') continue;
    const { label, value, type } = f as { label?: unknown; value?: unknown; type?: unknown };
    const l = typeof label === 'string' ? label.trim() : '';
    const v = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
    const ty = typeof type === 'string' ? type.trim() : '';
    if (!v || SECRET_RE.test(`${l} ${ty} ${v}`)) continue;
    out.details.push({ label: (l || capitalize(ty) || 'Dato').slice(0, 40), value: v.slice(0, 120) });
  }
  return out;
}

function displayName(nombre: string, detailName: string, kind: 'efectivo' | 'digital'): string {
  const stripped = nombre.replace(/^pago\s+digital\s*:?\s*/i, '').trim();
  if (stripped) return stripped.slice(0, 60);
  if (detailName) return detailName;
  return kind === 'efectivo' ? 'Efectivo' : 'Pago digital';
}

export function buildPaymentsView(
  shopName: string,
  rows: PaymentMethodRow[],
  fallbackCurrency?: string | null,
): BusinessPaymentsView {
  const fallback = normalizeCurrency(fallbackCurrency || '') || 'USD';
  const byCurrency = new Map<string, BusinessPaymentMethod[]>();
  const seen = new Set<string>();
  for (const row of rows) {
    const { kind, currency: rawCurrency } = parseTipo(row.tipo);
    const currency = rawCurrency || fallback;
    const parsed = parseDetails(row.detalles);
    const nombre = String(row.nombre || '').trim();
    const name = displayName(nombre, parsed.name, kind);
    const key = `${currency}|${kind}|${name.toLowerCase()}|${JSON.stringify(parsed.details)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const list = byCurrency.get(currency) || [];
    list.push({ id: String(row.id ?? key), name, kind, details: parsed.details });
    byCurrency.set(currency, list);
  }
  const rank = (c: string) => {
    if (c === fallback) return -1;
    const i = CURRENCY_ORDER.indexOf(c);
    return i === -1 ? CURRENCY_ORDER.length : i;
  };
  const groups = [...byCurrency.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([currency, methods]) => ({
      currency,
      label: capitalize(currencyLabel(currency)),
      methods: methods.sort(
        (a, b) =>
          (a.kind === 'efectivo' ? 0 : 1) - (b.kind === 'efectivo' ? 0 : 1) ||
          a.name.localeCompare(b.name, 'es'),
      ),
    }));
  return {
    shopName,
    total: groups.reduce((n, g) => n + g.methods.length, 0),
    groups,
  };
}

/** Short text companion for the card (also what stays in stored threads). */
export function paymentsSummaryText(view: BusinessPaymentsView): string {
  const lines = view.groups.map(
    (g) => `• *${g.currency}*: ${g.methods.map((m) => m.name).join(', ')}`,
  );
  return [`Métodos de pago de *${view.shopName}* 💳 — por moneda:`, '', ...lines].join('\n');
}
