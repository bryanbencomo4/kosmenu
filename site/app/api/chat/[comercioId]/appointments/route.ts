import { NextResponse } from 'next/server';

import { loadPublicMenuByIdentifier } from '../../../menu/_lib/load-public-menu';
import { resolveAssistantServiceConfig } from '../../_lib/assistant-service-config';
import {
  buildAppointmentRequestCopy,
  claimsPrematureAppointmentConfirmation,
} from '../../_lib/spa-appointments';
import {
  cancelSpaAppointmentByConsumer,
  createSpaAppointmentRequest,
} from '../../_lib/load-spa-appointments';
import { getServiceSupabaseClient } from '../../../_lib/supabase-server';
import { consumeRateLimit, getClientIp } from '../../../_lib/rate-limit';

export const runtime = 'nodejs';

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

async function resolveSpaComercio(pathId: string): Promise<
  | {
      ok: true;
      comercioId: string;
      menuProducts: Array<{ id?: string; nombre?: string | null }>;
    }
  | { ok: false; error: string; status: number }
> {
  try {
    const menu = await loadPublicMenuByIdentifier(pathId);
    if (!menu?.resolvedComercioId) {
      return { ok: false, error: 'comercio_not_found', status: 404 };
    }
    const comercioId = menu.resolvedComercioId;
    const menuProducts = Array.isArray(menu.productos)
      ? (menu.productos as Array<{ id?: string; nombre?: string | null }>)
      : [];

    const sb = getServiceSupabaseClient();
    const { data: shop } = await sb
      .from('comercios')
      .select(
        'id,assistant_operation_template,assistant_enabled_components,assistant_custom_instructions,assistant_welcome_message',
      )
      .eq('id', comercioId)
      .maybeSingle();
    if (!shop) return { ok: false, error: 'comercio_not_found', status: 404 };
    const cfg = resolveAssistantServiceConfig(shop);
    if (!cfg.isServicesTemplate || cfg.template !== 'spa') {
      return { ok: false, error: 'spa_only', status: 403 };
    }
    if (!cfg.components.includes('appointment_request')) {
      return { ok: false, error: 'appointment_request_disabled', status: 403 };
    }
    return { ok: true, comercioId, menuProducts };
  } catch {
    return { ok: false, error: 'load_failed', status: 502 };
  }
}

/**
 * POST /api/chat/[comercioId]/appointments
 * Public Spa chat: create a pending appointment REQUEST (never auto-confirms).
 */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ comercioId: string }> },
) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`chat:appointments:post:${ip}`, 20, 60_000);
  if (!rl.ok) return json({ ok: false, error: 'rate_limited' }, 429);

  const { comercioId: rawId } = await ctx.params;
  const pathId = String(rawId || '').trim();
  if (!pathId) return json({ ok: false, error: 'missing_comercio' }, 400);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'invalid_body' }, 400);
  }

  const resolved = await resolveSpaComercio(pathId);
  if (resolved.ok === false) {
    return json({ ok: false, error: resolved.error }, resolved.status);
  }
  const { comercioId, menuProducts } = resolved;

  let serviceProductId =
    typeof body.serviceProductId === 'string' ? body.serviceProductId : null;
  let serviceName =
    typeof body.serviceName === 'string' ? body.serviceName.trim() : '';
  if (serviceProductId) {
    const hit = menuProducts.find((p) => String(p.id) === serviceProductId);
    if (!hit) {
      return json({ ok: false, error: 'service_not_in_catalog' }, 400);
    }
    if (!serviceName) {
      serviceName = String(hit.nombre || '').trim();
    }
  } else if (serviceName) {
    const norm = serviceName.toLowerCase();
    const hit = menuProducts.find((p) =>
      String(p.nombre || '')
        .toLowerCase()
        .includes(norm),
    );
    if (hit?.id) serviceProductId = String(hit.id);
  }

  const created = await createSpaAppointmentRequest({
    comercioId,
    input: {
      serviceName,
      serviceProductId,
      preferredStartAt: body.preferredStartAt,
      durationMinutes: body.durationMinutes,
      customerName: body.customerName,
      customerPhone: body.customerPhone,
      customerEmail: body.customerEmail,
      customerNotes: body.customerNotes,
      consumerSessionId: body.sessionId || body.consumerSessionId,
    },
  });

  if (created.ok === false) {
    return json(
      {
        ok: false,
        error: created.error,
        missing: created.missing || [],
      },
      created.status,
    );
  }

  const reply = buildAppointmentRequestCopy(created.appointment, {
    appointmentUrl: created.appointmentUrl,
    businessName: created.businessName,
  });
  if (claimsPrematureAppointmentConfirmation(reply)) {
    return json({ ok: false, error: 'copy_guard' }, 500);
  }

  return json({
    ok: true,
    appointment: {
      id: created.appointment.id,
      status: created.appointment.status,
      serviceName: created.appointment.serviceName,
      serviceProductId: created.appointment.serviceProductId,
      preferredStartAt: created.appointment.preferredStartAt,
      customerName: created.appointment.customerName,
      customerPhone: created.appointment.customerPhone,
      businessName: created.businessName,
    },
    businessName: created.businessName,
    reply,
    bookingsAvailable: false,
  });
}

/**
 * PATCH /api/chat/[comercioId]/appointments
 * Consumer cancel of their own pending request (session-bound).
 */
export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ comercioId: string }> },
) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`chat:appointments:patch:${ip}`, 20, 60_000);
  if (!rl.ok) return json({ ok: false, error: 'rate_limited' }, 429);

  const { comercioId: rawId } = await ctx.params;
  const pathId = String(rawId || '').trim();
  if (!pathId) return json({ ok: false, error: 'missing_comercio' }, 400);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'invalid_body' }, 400);
  }

  const action = String(body.action || '').trim().toLowerCase();
  if (action !== 'cancel') {
    return json({ ok: false, error: 'unsupported_action' }, 400);
  }

  const resolved = await resolveSpaComercio(pathId);
  if (resolved.ok === false) {
    return json({ ok: false, error: resolved.error }, resolved.status);
  }

  const cancelled = await cancelSpaAppointmentByConsumer({
    comercioId: resolved.comercioId,
    appointmentId: String(body.appointmentId || ''),
    consumerSessionId: String(body.sessionId || body.consumerSessionId || ''),
  });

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
