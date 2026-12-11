import { NextResponse } from 'next/server';

import {
  appCorsPreflight,
  withAppCors,
} from '../../_lib/app-cors';
import { consumeRateLimit, getClientIp } from '../../_lib/rate-limit';
import { requireMerchantConversationAccess } from '../conversaciones/_lib/auth';
import { parseBusinessSchedule } from '../../_lib/business-hours';
import {
  createMerchantSpaAppointment,
  decideSpaAppointmentRequest,
  listSpaAppointmentNotifications,
  listSpaAppointmentRequests,
} from '../../chat/_lib/load-spa-appointments';
import {
  listSpaAvailabilitySlots,
  resolveSpaServiceTiming,
  SPA_APPOINTMENT_MERCHANT_ACTIONS,
  SPA_REMINDER_OFFSET_PRESETS,
  type SpaAppointmentMerchantAction,
  type SpaAppointmentStatus,
} from '../../chat/_lib/spa-appointments';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';

export const runtime = 'nodejs';

/** CORS: Flutter web on app.elmenuxfa.com → elmenuxfa.com API. */
const CORS = {
  methods: 'GET, POST, PATCH, OPTIONS',
  headers: 'authorization, content-type, accept',
};

export async function OPTIONS(request: Request) {
  return appCorsPreflight(request, CORS);
}

function json(request: Request, data: unknown, status = 200) {
  return withAppCors(request, NextResponse.json(data, { status }), CORS);
}

function readComercioId(request: Request, body?: { comercioId?: unknown }) {
  const url = new URL(request.url);
  const fromQuery = (url.searchParams.get('comercioId') || '').trim();
  if (fromQuery) return fromQuery;
  return body && typeof body.comercioId === 'string'
    ? body.comercioId.trim()
    : '';
}

/**
 * GET /api/panel/citas?comercioId=&status=
 * Merchant inbox of Spa appointment requests + recent sim notifications.
 */
export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`panel:citas:get:${ip}`, 60, 60_000);
  if (!rl.ok) return json(request, { ok: false, error: 'rate_limited' }, 429);

  const url = new URL(request.url);
  const comercioId = readComercioId(request);
  if (!comercioId) return json(request, { ok: false, error: 'missing_comercio' }, 400);

  const access = await requireMerchantConversationAccess(request, comercioId);
  if ('error' in access) {
    return json(request, { ok: false, error: access.error }, access.status);
  }

  const statusRaw = (url.searchParams.get('status') || '').trim();
  const status = statusRaw
    ? (statusRaw as SpaAppointmentStatus)
    : null;

  const listed = await listSpaAppointmentRequests({
    comercioId: access.comercioId,
    status,
  });
  if (listed.ok === false) {
    return json(request, 
      {
        ok: false,
        error: listed.error,
        migrationPending: listed.error === 'migration_pending',
      },
      listed.status,
    );
  }

  const notifs = await listSpaAppointmentNotifications({
    comercioId: access.comercioId,
    limit: 30,
  });

  // Optional verified slots for a day (?day=YYYY-MM-DD&durationMinutes=60).
  let availability: {
    day: string;
    slots: Array<{ startAt: string; endAt: string }>;
  } | null = null;
  const day = (url.searchParams.get('day') || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    try {
      const sb = getServiceSupabaseClient();
      const { data: comercio } = await sb
        .from('comercios')
        .select('horarios')
        .eq('id', access.comercioId)
        .maybeSingle();
      const schedule = parseBusinessSchedule(comercio?.horarios);
      const weekdayKeys = [
        'sunday',
        'monday',
        'tuesday',
        'wednesday',
        'thursday',
        'friday',
        'saturday',
      ] as const;
      // Approximate weekday from UTC noon of that date (Caracas-friendly enough for panel hints).
      const probe = new Date(`${day}T12:00:00.000Z`);
      const key = weekdayKeys[probe.getUTCDay()];
      const daySched = schedule.days[key];
      const timing = resolveSpaServiceTiming({
        durationMinutes: url.searchParams.get('durationMinutes'),
      });
      const confirmed = listed.appointments
        .filter((a) => a.status === 'confirmed')
        .map((a) => ({
          id: a.id,
          status: a.status,
          startAt: a.preferredStartAt,
          endAt: a.preferredEndAt,
        }));
      availability = {
        day,
        slots:
          daySched?.open && daySched.ranges.length
            ? listSpaAvailabilitySlots({
                dayIsoDate: day,
                openRanges: daySched.ranges,
                durationMinutes: timing.durationMinutes,
                bufferMinutes: timing.bufferMinutes,
                confirmed,
                timeZone: schedule.timezone || 'America/Caracas',
              })
            : [],
      };
    } catch {
      availability = { day, slots: [] };
    }
  }

  return json(request, {
    ok: true,
    comercioId: access.comercioId,
    canWrite: access.role === 'administrador' || access.role === 'caja',
    appointments: listed.appointments,
    notifications:
      notifs.ok === true
        ? notifs.notifications
        : [],
    availability,
    reminderOffsetPresets: [...SPA_REMINDER_OFFSET_PRESETS],
    channelNote:
      'Notificaciones: WhatsApp real si el destinatario está en allowlist; si no, sim. El bot no confirma citas solo. Slots = opciones verificadas (horario + citas confirmadas); confirmar sigue siendo manual.',
  });
}

/**
 * POST /api/panel/citas
 * Merchant creates a confirmed cita + reminder offsets (customer/owner).
 */
export async function POST(request: Request) {
  try {
    const ip = getClientIp(request);
    const rl = consumeRateLimit(`panel:citas:post:${ip}`, 30, 60_000);
    if (!rl.ok) return json(request, { ok: false, error: 'rate_limited' }, 429);

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return json(request, { ok: false, error: 'invalid_body' }, 400);
    }

    const comercioId = readComercioId(request, body);
    if (!comercioId) {
      return json(request, { ok: false, error: 'missing_comercio' }, 400);
    }

    const access = await requireMerchantConversationAccess(request, comercioId);
    if ('error' in access) {
      return json(request, { ok: false, error: access.error }, access.status);
    }
    if (!['administrador', 'caja'].includes(access.role)) {
      return json(request, { ok: false, error: 'forbidden_role' }, 403);
    }

    const created = await createMerchantSpaAppointment({
      comercioId: access.comercioId,
      decidedBy: access.user?.id || null,
      merchantNote:
        typeof body.merchantNote === 'string' ? body.merchantNote : null,
      customerNotifyMode: body.customerNotifyMode,
      notifyCustomer: body.notifyCustomer !== false,
      notifyOwner: body.notifyOwner !== false,
      customerOffsetsMinutes: body.customerOffsetsMinutes,
      ownerOffsetsMinutes: body.ownerOffsetsMinutes,
      input: {
        serviceName: body.serviceName,
        serviceProductId: body.serviceProductId,
        preferredStartAt: body.preferredStartAt,
        durationMinutes: body.durationMinutes,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        customerEmail: body.customerEmail,
        customerNotes: body.customerNotes,
      },
    });

    if (created.ok === false) {
      return json(
        request,
        {
          ok: false,
          error: created.error,
          missing: created.missing,
        },
        created.status,
      );
    }

    return json(request, {
      ok: true,
      appointment: created.appointment,
      remindersQueued: created.remindersQueued,
      customerNotify: created.customerNotify,
      note:
        'Cita creada y confirmada. Notificación inmediata según modo (auto/manual/none). Recordatorios programados aparte.',
    });
  } catch {
    // Always return CORS-wrapped JSON — an uncaught 500 without ACAO looks like
    // "Failed to fetch" in the Flutter web app on app.elmenuxfa.com.
    return json(request, { ok: false, error: 'server_error' }, 500);
  }
}

/**
 * PATCH /api/panel/citas
 * Body: { comercioId, appointmentId, action, proposedStartAt?, merchantNote? }
 */
export async function PATCH(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`panel:citas:patch:${ip}`, 40, 60_000);
  if (!rl.ok) return json(request, { ok: false, error: 'rate_limited' }, 429);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json(request, { ok: false, error: 'invalid_body' }, 400);
  }

  const comercioId = readComercioId(request, body);
  if (!comercioId) return json(request, { ok: false, error: 'missing_comercio' }, 400);

  const access = await requireMerchantConversationAccess(request, comercioId);
  if ('error' in access) {
    return json(request, { ok: false, error: access.error }, access.status);
  }
  if (!['administrador', 'caja'].includes(access.role)) {
    return json(request, { ok: false, error: 'forbidden_role' }, 403);
  }

  const appointmentId =
    typeof body.appointmentId === 'string' ? body.appointmentId.trim() : '';
  if (!appointmentId) {
    return json(request, { ok: false, error: 'missing_appointment' }, 400);
  }

  const actionRaw =
    typeof body.action === 'string' ? body.action.trim() : '';
  if (
    !(SPA_APPOINTMENT_MERCHANT_ACTIONS as readonly string[]).includes(
      actionRaw,
    )
  ) {
    return json(request, { ok: false, error: 'invalid_action' }, 400);
  }

  const decided = await decideSpaAppointmentRequest({
    comercioId: access.comercioId,
    appointmentId,
    action: actionRaw as SpaAppointmentMerchantAction,
    proposedStartAt:
      typeof body.proposedStartAt === 'string' ? body.proposedStartAt : null,
    durationMinutes:
      body.durationMinutes != null ? Number(body.durationMinutes) : null,
    merchantNote:
      typeof body.merchantNote === 'string' ? body.merchantNote : null,
    decidedBy: access.user?.id || null,
  });

  if (decided.ok === false) {
    return json(request, { ok: false, error: decided.error }, decided.status);
  }

  return json(request, {
    ok: true,
    appointment: decided.appointment,
    note: 'Estado actualizado. Notificación registrada (WA real allowlist / sim en resto).',
  });
}
