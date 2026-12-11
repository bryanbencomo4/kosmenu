import { NextResponse } from 'next/server';

import { consumeRateLimit, getClientIp } from '../../_lib/rate-limit';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import {
  cancelSpaAppointmentByPublicLink,
} from '../../chat/_lib/load-spa-appointments';
import {
  formatSpaDateTime,
  type SpaAppointmentStatus,
} from '../../chat/_lib/spa-appointments';
import { digitsOnlyPhone } from '../../../_lib/whatsapp-href';

export const runtime = 'nodejs';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STATUS_LABEL: Record<SpaAppointmentStatus, string> = {
  pending: 'Pendiente de confirmación',
  confirmed: 'Confirmada',
  rejected: 'No aceptada',
  reschedule_proposed: 'Reagendar',
  cancelled: 'Cancelada',
};

function maskPhone(raw: string | null | undefined): string | null {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.length < 6) return null;
  return `***${digits.slice(-4)}`;
}

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status });
}

/**
 * GET /api/cita/[appointmentId]
 * Public read-only summary for cliente + negocio (UUID is the capability).
 */
export async function GET(
  request: Request,
  ctx: { params: Promise<{ appointmentId: string }> },
) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`public:cita:get:${ip}`, 60, 60_000);
  if (!rl.ok) {
    return json({ ok: false, error: 'rate_limited' }, 429);
  }

  const { appointmentId: rawId } = await ctx.params;
  const appointmentId = String(rawId || '').trim();
  if (!UUID_RE.test(appointmentId)) {
    return json({ ok: false, error: 'not_found' }, 404);
  }

  try {
    const sb = getServiceSupabaseClient();
    const { data, error } = await sb
      .from('spa_appointment_requests')
      .select(
        'id,comercio_id,service_name,preferred_start_at,preferred_end_at,duration_minutes,customer_name,customer_phone,status,merchant_note,created_at',
      )
      .eq('id', appointmentId)
      .maybeSingle();

    if (error || !data) {
      return json({ ok: false, error: 'not_found' }, 404);
    }

    const { data: shop } = await sb
      .from('comercios')
      .select('nombre,slug,whatsapp')
      .eq('id', data.comercio_id)
      .maybeSingle();

    const status = data.status as SpaAppointmentStatus;
    const waDigits = digitsOnlyPhone(shop?.whatsapp);
    return json({
      ok: true,
      appointment: {
        id: data.id,
        serviceName: data.service_name,
        preferredStartAt: data.preferred_start_at,
        preferredEndAt: data.preferred_end_at,
        whenLabel: formatSpaDateTime(data.preferred_start_at),
        durationMinutes: data.duration_minutes || 60,
        customerName: data.customer_name,
        customerPhoneMasked: maskPhone(data.customer_phone),
        status,
        statusLabel: STATUS_LABEL[status] || status,
        merchantNote: data.merchant_note,
        createdAt: data.created_at,
        businessName: shop?.nombre ? String(shop.nombre) : null,
        businessSlug: shop?.slug ? String(shop.slug) : null,
        businessWhatsappDigits: waDigits.length >= 10 ? waDigits : null,
      },
    });
  } catch {
    return json({ ok: false, error: 'unavailable' }, 502);
  }
}

/**
 * PATCH /api/cita/[appointmentId]
 * Public cancel via the appointment UUID link (capability token).
 */
export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ appointmentId: string }> },
) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`public:cita:patch:${ip}`, 20, 60_000);
  if (!rl.ok) return json({ ok: false, error: 'rate_limited' }, 429);

  const { appointmentId: rawId } = await ctx.params;
  const appointmentId = String(rawId || '').trim();
  if (!UUID_RE.test(appointmentId)) {
    return json({ ok: false, error: 'not_found' }, 404);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const action = String(body.action || '').trim().toLowerCase();
  if (action !== 'cancel') {
    return json({ ok: false, error: 'unsupported_action' }, 400);
  }

  const cancelled = await cancelSpaAppointmentByPublicLink({ appointmentId });
  if (cancelled.ok === false) {
    return json({ ok: false, error: cancelled.error }, cancelled.status);
  }

  return json({
    ok: true,
    appointment: {
      id: cancelled.appointment.id,
      status: cancelled.appointment.status,
      serviceName: cancelled.appointment.serviceName,
      preferredStartAt: cancelled.appointment.preferredStartAt,
      customerName: cancelled.appointment.customerName,
      businessName: cancelled.businessName,
    },
  });
}
