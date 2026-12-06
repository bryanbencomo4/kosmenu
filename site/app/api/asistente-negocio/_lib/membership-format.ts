import type { BusinessShop } from './auth';
import type { BusinessToolResult } from './tools';

export type MembershipMode = 'status' | 'renew';

function daysUntil(iso: string | null | undefined, now = new Date()): number | null {
  if (!iso) return null;
  const end = new Date(iso);
  if (Number.isNaN(end.getTime())) return null;
  const ms = end.getTime() - now.getTime();
  return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

function formatDateEs(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('es-VE', {
      timeZone: 'America/Caracas',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(d);
  } catch {
    return iso.slice(0, 10);
  }
}

export function planPaymentPayload(
  shop: BusinessShop,
  purpose: 'activate' | 'renew',
): NonNullable<BusinessToolResult['showPlanPayment']> {
  return {
    comercioId: shop.comercioId,
    nombre: shop.nombre,
    slug: shop.slug ?? null,
    purpose,
  };
}

/** Pure membership reply + optional in-chat payment card. */
export function formatMembershipText(
  shop: BusinessShop,
  sub: Record<string, unknown>,
  plan: Record<string, unknown> | null,
  mode: MembershipMode = 'status',
): BusinessToolResult {
  const status = String(sub.status || 'pending');
  const periodEnd = sub.current_period_end != null ? String(sub.current_period_end) : null;
  const graceEnd = sub.grace_period_end != null ? String(sub.grace_period_end) : null;
  const days = daysUntil(periodEnd);
  const planName = plan?.name ? String(plan.name) : 'tu plan';
  const price =
    plan?.price_amount != null && Number.isFinite(Number(plan.price_amount))
      ? `${plan.price_amount} ${plan.price_currency || 'USD'}`
      : null;
  const interval = plan?.billing_interval ? String(plan.billing_interval) : 'month';

  const statusLabel =
    status === 'active'
      ? '🟢 activa'
      : status === 'past_due'
        ? '🟠 pago pendiente'
        : status === 'suspended'
          ? '🔴 suspendida'
          : status === 'cancelled'
            ? '⚪️ cancelada'
            : `⚪️ ${status}`;

  const lines = [
    `Membresía de *${shop.nombre}*`,
    '',
    `• Plan: *${planName}*${price ? ` (${price}/${interval === 'year' ? 'año' : 'mes'})` : ''}`,
    `• Estado: ${statusLabel}`,
  ];

  if (periodEnd) {
    lines.push(`• Próximo corte: *${formatDateEs(periodEnd)}*`);
    if (days != null) {
      if (days > 1) lines.push(`• Te quedan *${days} días* para el próximo pago ⏳`);
      else if (days === 1) lines.push(`• Te queda *1 día* para el próximo pago ⏳`);
      else if (days === 0) lines.push(`• El corte es *hoy* ⏰`);
      else lines.push(`• El período venció hace *${Math.abs(days)} día(s)*`);
    }
  } else {
    lines.push('• Aún no tengo fecha de corte cargada.');
  }

  if (graceEnd && status !== 'active') {
    lines.push(`• Gracia hasta: *${formatDateEs(graceEnd)}*`);
  }
  if (sub.cancel_at_period_end === true) {
    lines.push('• Se cancelará al final del período actual.');
  }

  const isOwner = shop.role === 'owner';
  const inactive = status !== 'active';
  const renewSoon = status === 'active' && days != null && days <= 14;
  const showPay = isOwner && (mode === 'renew' || inactive || renewSoon);
  const payPurpose: 'activate' | 'renew' = status === 'active' ? 'renew' : 'activate';

  if (showPay) {
    if (status === 'active') {
      lines.push('', 'Puedes *renovar o extender* tu plan aquí mismo, en la tarjeta de abajo 👇');
    } else {
      lines.push('', 'Puedes pagar y activarla aquí mismo, en la tarjeta de abajo 👇');
    }
  } else {
    lines.push(
      '',
      isOwner
        ? 'Si quieres renovar antes, dime *renovar mi membresía* y te abro el pago aquí 💳'
        : '¿Algo más? Pedidos, menú, precios… aquí mismo 💬',
    );
  }

  return {
    text: lines.join('\n'),
    ...(showPay ? { showPlanPayment: planPaymentPayload(shop, payPurpose) } : {}),
  };
}
