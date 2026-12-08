import { NextResponse } from 'next/server';

import { loadPublicMenuByIdentifier } from '../../../menu/_lib/load-public-menu';
import { resolveAssistantServiceConfig } from '../../_lib/assistant-service-config';
import {
  buildAppointmentRequestCopy,
  claimsPrematureAppointmentConfirmation,
} from '../../_lib/spa-appointments';
import { createSpaAppointmentRequest } from '../../_lib/load-spa-appointments';
import { getServiceSupabaseClient } from '../../../_lib/supabase-server';
import { consumeRateLimit, getClientIp } from '../../../_lib/rate-limit';

export const runtime = 'nodejs';

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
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
  const comercioId = String(rawId || '').trim();
  if (!comercioId) return json({ ok: false, error: 'missing_comercio' }, 400);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'invalid_body' }, 400);
  }

  // Spa + appointment_request only.
  try {
    const sb = getServiceSupabaseClient();
    const { data: shop } = await sb
      .from('comercios')
      .select(
        'id,assistant_operation_template,assistant_enabled_components,assistant_custom_instructions,assistant_welcome_message',
      )
      .eq('id', comercioId)
      .maybeSingle();
    if (!shop) return json({ ok: false, error: 'comercio_not_found' }, 404);
    const cfg = resolveAssistantServiceConfig(shop);
    if (!cfg.isServicesTemplate || cfg.template !== 'spa') {
      return json({ ok: false, error: 'spa_only' }, 403);
    }
    if (!cfg.components.includes('appointment_request')) {
      return json({ ok: false, error: 'appointment_request_disabled' }, 403);
    }
  } catch {
    return json({ ok: false, error: 'load_failed' }, 502);
  }

  // Optional: bind service name to catalog product.
  let serviceProductId =
    typeof body.serviceProductId === 'string' ? body.serviceProductId : null;
  let serviceName =
    typeof body.serviceName === 'string' ? body.serviceName.trim() : '';
  try {
    const menu = await loadPublicMenuByIdentifier(comercioId);
    type CatalogProduct = { id?: string; nombre?: string | null };
    const products: CatalogProduct[] = Array.isArray(menu?.productos)
      ? (menu.productos as CatalogProduct[])
      : [];
    if (serviceProductId) {
      const hit = products.find((p) => String(p.id) === serviceProductId);
      if (!hit) {
        return json({ ok: false, error: 'service_not_in_catalog' }, 400);
      }
      if (!serviceName) {
        serviceName = String(hit.nombre || '').trim();
      }
    } else if (serviceName) {
      const norm = serviceName.toLowerCase();
      const hit = products.find((p) =>
        String(p.nombre || '')
          .toLowerCase()
          .includes(norm),
      );
      if (hit?.id) serviceProductId = String(hit.id);
    }
  } catch {
    /* catalog soft — still allow named service */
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

  const reply = buildAppointmentRequestCopy(created.appointment);
  if (claimsPrematureAppointmentConfirmation(reply)) {
    return json({ ok: false, error: 'copy_guard' }, 500);
  }

  return json({
    ok: true,
    appointment: {
      id: created.appointment.id,
      status: created.appointment.status,
      serviceName: created.appointment.serviceName,
      preferredStartAt: created.appointment.preferredStartAt,
      customerName: created.appointment.customerName,
    },
    reply,
    bookingsAvailable: false,
    note: 'Solicitud pendiente. El spa debe confirmar; no hay WhatsApp real desde este endpoint.',
  });
}
