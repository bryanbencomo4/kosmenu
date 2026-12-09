import {
  parsePaymentMethodFields,
  paymentBrandLogoSrc,
  paymentMethodIconKindFromText,
  paymentMethodLabelFromRow,
  type PaymentMethodIconKind,
} from '../../../../_lib/payment-method-display';

export type ChatPaymentMethod = {
  id: string;
  label: string;
  kind: PaymentMethodIconKind;
  /** Explicit currency only — never a menu-wide fallback (avoids labeling everything USD). */
  currency: string | null;
  /** Short line under the label (banco · teléfono…), already clamped. */
  summary: string | null;
  /** Known brand mark under /payments, or null → Lucide fallback. */
  logoSrc?: string | null;
};

type PaymentRowLike = {
  id: string;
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
  moneda?: string | null;
  currency?: string | null;
  moneda_codigo?: string | null;
};

/** "cómo pago", "métodos de pago", "formas de pago", "pago móvil", "efectivo al retirar"… */
export const PAYMENT_INTENT_RE =
  /como (pago|pagar)|metodos?( de pago)?|formas?( de pago)?|medios?( de pago)?|pago movil|transferencia|con que pago|aceptan (pago|transfer|efectivo|tarjeta)|efectivo( al retirar| contra entrega)?|pago en (efectivo|dolares|bolivares)|vuelto|comprobante( de pago)?|capture( del pago)?|captura( del pago| de pago movil)?/i;

export const CANCEL_POLICY_INTENT_RE =
  /\b(cancelar|cambiar|modificar)\b.*\b(pedido|orden)\b|\b(puedo|se puede)\s+(cancelar|cambiar|modificar)\b|\buna vez\s+(en\s+)?(el\s+)?horno\b/i;

function fold(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchPaymentIntent(text: string | null | undefined): boolean {
  const raw = (text ?? '').trim();
  if (!raw) return false;
  const norm = fold(raw)
    .replace(/[¿?¡!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;
  if (norm.split(' ').length > 18) return false;
  return PAYMENT_INTENT_RE.test(norm);
}

export function matchCancelPolicyIntent(text: string | null | undefined): boolean {
  const raw = (text ?? '').trim();
  if (!raw) return false;
  const norm = fold(raw)
    .replace(/[¿?¡!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm || norm.split(' ').length > 20) return false;
  return CANCEL_POLICY_INTENT_RE.test(norm);
}

export function buildCancelPolicyReplyText(hasWhatsApp: boolean): string {
  return hasWhatsApp
    ? 'Para cambiar o cancelar un pedido ya enviado, escribe al local por WhatsApp: ellos confirman según el estado real de la cocina. Yo no tengo una política automática de “hasta que entre al horno” publicada en el menú.'
    : 'Para cambiar o cancelar un pedido ya enviado, contacta al local: ellos confirman según el estado real. Yo no invento una política de cocina si no está publicada en el menú.';
}

/** One-shot FAQ answer from published methods (+ optional FX note). */
export function buildPaymentFaqReplyText(
  methods: ChatPaymentMethod[],
  opts?: { rateLabel?: string | null; askCash?: boolean; askPagoMovil?: boolean },
): string {
  if (!methods.length) {
    return 'Por ahora no tengo métodos de pago publicados. Puedes verlos en el checkout o preguntar al restaurante.';
  }
  const cash = methods.filter((m) => m.kind === 'cash');
  const pagoMovil = methods.filter((m) => m.kind === 'pago_movil');
  const lines: string[] = [];
  const askPagoMovil = opts?.askPagoMovil === true;
  const askCash = opts?.askCash === true;

  if (askPagoMovil && pagoMovil.length) {
    const currencies = [...new Set(pagoMovil.map((m) => m.currency).filter(Boolean))];
    lines.push(
      `Sí: *Pago Móvil*${currencies.length ? ` en ${currencies.join('/')}` : ''}. Los datos exactos salen en el checkout.`,
    );
    if (opts?.rateLabel) {
      lines.push(
        `Tasa referencial ahora: ${opts.rateLabel}. *Puede cambiar*; la definitiva se confirma al pagar en el checkout.`,
      );
    } else {
      lines.push(
        'La tasa en bolívares se confirma en el checkout al momento de pagar (puede variar).',
      );
    }
    lines.push(
      'Cuando pagues, envía el *comprobante/capture por WhatsApp* del local; el personal lo verifica manualmente (yo no confirmo el pago solo).',
    );
  } else if (askPagoMovil && !pagoMovil.length) {
    lines.push(
      'No veo *Pago Móvil* publicado en este menú. Confirma en el checkout o por WhatsApp.',
    );
  }

  if (askCash) {
    if (cash.length) {
      const currencies = [...new Set(cash.map((m) => m.currency).filter(Boolean))];
      const currencyBit = currencies.length
        ? ` en ${currencies.join(' o ')}`
        : ' (moneda según lo publicado en el menú)';
      lines.push(
        `Sí puedes pagar en *efectivo al retirar*${currencyBit}. No es obligatorio pagar por adelantado si eliges retiro.`,
      );
      const vueltoFromMenu = cash
        .map((m) => m.summary)
        .find((s) => s && /vuelto/i.test(s));
      if (vueltoFromMenu) {
        lines.push(`Sobre *vuelto*: ${vueltoFromMenu}`);
      } else {
        lines.push(
          'Si pagas en dólares, el *vuelto* (si aplica) lo define el local al entregar; no tengo una regla de vuelto automática en el menú. También puedes completar con Pago Móvil si está publicado.',
        );
      }
    } else {
      lines.push(
        'No veo *efectivo* publicado en los métodos del menú. Confirma en el checkout o por WhatsApp con el local.',
      );
    }
  }

  if (!lines.length) {
    lines.push('Estos son los métodos de pago disponibles:');
  }
  return lines.join(' ');
}

export function buildComprobanteReplyText(hasWhatsApp: boolean): string {
  return hasWhatsApp
    ? 'Sí: después de pagar por Pago Móvil (u otra transferencia), envía el *capture/comprobante por WhatsApp* del local. El personal lo revisa manualmente; yo no marco el pago como confirmado. Los datos de pago también están en el checkout.'
    : 'Sí: envía el *capture/comprobante* al canal de pago que indique el checkout. El local verifica el pago manualmente; yo no lo confirmo solo.';
}

export function detectPaymentFaqFocus(text: string): {
  askCash: boolean;
  askPagoMovil: boolean;
  askComprobante: boolean;
} {
  const norm = fold(text)
    .replace(/[¿?¡!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ');
  return {
    askCash: /\befectivo\b|\bvuelto\b|\bal retirar\b|\bdolares?\b/.test(norm),
    askPagoMovil: /\bpago movil\b|\bbolivares?\b|\bbs\b|\bves\b/.test(norm),
    askComprobante:
      /\bcomprobante\b|\bcapture\b|\bcaptura\b|\brecibo\b/.test(norm),
  };
}

/** Only return a currency when the method itself declares one (no USD fallback). */
export function currencyOfPaymentRow(row: PaymentRowLike): string | null {
  const explicit = (row.moneda_codigo || row.currency || row.moneda || '')
    .toString()
    .trim();
  if (explicit) return explicit.toUpperCase();

  const tipo = (row.tipo ?? '').toString().trim().toLowerCase();
  // tipo sometimes encodes currency (e.g. "transfer_ves", "usd_cash").
  const tipoMatch = tipo.match(/\b(usd|ves|cop|eur|pen|mxn|ars|brl|clp)\b/i);
  if (tipoMatch?.[1]) return tipoMatch[1].toUpperCase();

  const detalles = (row.detalles ?? '').toString().trim();
  if (detalles.startsWith('{')) {
    try {
      const parsed = JSON.parse(detalles) as Record<string, unknown>;
      const detailCurrency = (
        parsed.currency ??
        parsed.moneda ??
        parsed.currency_code ??
        parsed.moneda_codigo ??
        ''
      )
        .toString()
        .trim();
      if (detailCurrency) return detailCurrency.toUpperCase();
    } catch {
      /* ignore */
    }
  }
  return null;
}

function summaryOf(row: PaymentRowLike): string | null {
  const { fields, note } = parsePaymentMethodFields(row);
  if (fields.length > 0) {
    return fields
      .slice(0, 2)
      .map((f) => f.value)
      .join(' · ');
  }
  // Cash tips live in `nota` / `descripcion` — keep them so duplicates still match.
  if (note) return note;
  const bits = [row.banco, row.telefono || row.numero, row.titular]
    .map((v) => (v ?? '').toString().trim())
    .filter(Boolean);
  return bits.length ? bits.slice(0, 2).join(' · ') : null;
}

/**
 * Collapse identical payment rows (e.g. 3× "Efectivo" with the same tip).
 * Fingerprint: kind + label + summary + currency (when known).
 */
export function dedupeChatPaymentMethods(
  methods: ChatPaymentMethod[],
): ChatPaymentMethod[] {
  const seen = new Set<string>();
  const out: ChatPaymentMethod[] = [];
  for (const m of methods) {
    const key = [
      m.kind,
      fold(m.label),
      fold(m.summary || ''),
      (m.currency || '').toUpperCase(),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

/**
 * Slim payment methods for chat UI.
 * Currency badges only appear when the method declares a currency — never
 * inherit the menu base currency (that made everything look like USD).
 */
export function toChatPaymentMethods(
  rows: PaymentRowLike[] | null | undefined,
  _fallbackCurrency = 'USD',
): ChatPaymentMethod[] {
  if (!rows?.length) return [];
  const mapped = rows.map((row) => {
    const label = paymentMethodLabelFromRow(row);
    return {
      id: row.id,
      label,
      kind: paymentMethodIconKindFromText(row.nombre, row.tipo, row.banco, label),
      currency: currencyOfPaymentRow(row),
      summary: summaryOf(row),
      logoSrc: paymentBrandLogoSrc({
        nombre: row.nombre,
        tipo: row.tipo,
        banco: row.banco,
        label,
        detalles: row.detalles,
        fields: parsePaymentMethodFields(row).fields,
      }),
    };
  });
  return dedupeChatPaymentMethods(mapped);
}
