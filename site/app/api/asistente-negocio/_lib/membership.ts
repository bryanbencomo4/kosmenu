import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import type { BusinessShop } from './auth';
import { formatMembershipText, planPaymentPayload, type MembershipMode } from './membership-format';
import type { BusinessToolResult } from './tools';

export type MembershipReadOpts = {
  /** Explicit renew/pay from the merchant — always open the payment card for owners. */
  mode?: MembershipMode;
};

export { formatMembershipText } from './membership-format';

/**
 * Membership snapshot for the business assistant.
 * Owners can activate or renew from the in-chat payment card.
 */
export async function readMembership(
  shop: BusinessShop,
  opts: MembershipReadOpts = {},
): Promise<BusinessToolResult> {
  const mode: MembershipMode = opts.mode === 'renew' ? 'renew' : 'status';
  const sb = getServiceSupabaseClient();
  try {
    const { data: commerce } = await sb
      .from('comercios')
      .select('billing_exempt')
      .eq('id', shop.comercioId)
      .maybeSingle();

    if (commerce?.billing_exempt === true) {
      return {
        text: [
          `Tu negocio *${shop.nombre}* está *exento de cobro* ✨`,
          '',
          'No tienes fecha de corte de membresía. ¿Quieres ver el menú, pedidos o algo más?',
        ].join('\n'),
      };
    }

    const { data: sub, error } = await sb
      .from('subscriptions')
      .select(
        'id,status,current_period_start,current_period_end,grace_period_end,cancel_at_period_end,plan_id',
      )
      .eq('business_id', shop.comercioId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !sub) {
      if (shop.role === 'owner') {
        return {
          text: [
            mode === 'renew'
              ? `Vamos a *activar* la membresía de *${shop.nombre}* 💳`
              : `Aún no veo una membresía registrada para *${shop.nombre}* 📋`,
            '',
            'Actívala aquí mismo, sin salir del chat: elige tu plan y paga en la tarjeta de abajo 👇',
            '',
            'Cuando se active te digo cuántos días faltan para el próximo pago.',
          ].join('\n'),
          showPlanPayment: planPaymentPayload(shop, 'activate'),
        };
      }
      return {
        text: [
          `Aún no veo una membresía registrada para *${shop.nombre}* 📋`,
          '',
          'Cuando el dueño la active te digo cuántos días faltan para el próximo pago.',
        ].join('\n'),
      };
    }

    let plan: Record<string, unknown> | null = null;
    const planId = sub.plan_id != null ? String(sub.plan_id) : '';
    if (planId) {
      const { data: planRow } = await sb
        .from('plans')
        .select('code,name,price_amount,price_currency,billing_interval')
        .eq('id', planId)
        .maybeSingle();
      if (planRow) plan = planRow as Record<string, unknown>;
      else {
        const byCode = await sb
          .from('plans')
          .select('code,name,price_amount,price_currency,billing_interval')
          .eq('code', planId)
          .maybeSingle();
        if (byCode.data) plan = byCode.data as Record<string, unknown>;
      }
    }

    return formatMembershipText(shop, sub as Record<string, unknown>, plan, mode);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'membership_error';
    return {
      text: `No pude leer tu membresía ahora 😅 (${msg})\n\n¿Lo intentamos de nuevo? Si sigue fallando, dime *hablar con un humano*.`,
    };
  }
}
