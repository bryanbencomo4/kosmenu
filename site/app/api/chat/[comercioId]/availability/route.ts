import { NextResponse } from 'next/server';

import { resolveAssistantServiceConfig } from '../../_lib/assistant-service-config';
import {
  loadSpaDayAvailabilitySlots,
  loadSpaNextOfferableSlot,
} from '../../_lib/load-spa-next-slot';
import { loadPublicMenuByIdentifier } from '../../../menu/_lib/load-public-menu';
import { getServiceSupabaseClient } from '../../../_lib/supabase-server';
import { consumeRateLimit, getClientIp } from '../../../_lib/rate-limit';

export const runtime = 'nodejs';

function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

/**
 * GET /api/chat/[comercioId]/availability?productId=
 * Optional: &date=YYYY-MM-DD → offerable slots that day (hours + busy + past).
 * Without date → next offerable request window (never guaranteed cups).
 * `comercioId` accepts UUID or public slug (same as other /api/chat routes).
 */
export async function GET(
  request: Request,
  ctx: { params: Promise<{ comercioId: string }> },
) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`chat:availability:get:${ip}`, 60, 60_000);
  if (!rl.ok) return json({ ok: false, error: 'rate_limited', state: 'error' }, 429);

  const { comercioId: rawId } = await ctx.params;
  const pathId = String(rawId || '').trim();
  if (!pathId) {
    return json({ ok: false, error: 'missing_comercio', state: 'error' }, 400);
  }

  const url = new URL(request.url);
  let productId = (url.searchParams.get('productId') || '').trim();
  const serviceName = (url.searchParams.get('serviceName') || '').trim();
  const dayIsoDate = (url.searchParams.get('date') || '').trim();

  let comercioId = pathId;
  try {
    const menu = await loadPublicMenuByIdentifier(pathId);
    if (!menu?.resolvedComercioId) {
      return json({ ok: false, error: 'comercio_not_found', state: 'error' }, 404);
    }
    comercioId = menu.resolvedComercioId;

    if (!productId && serviceName) {
      const want = serviceName.toLowerCase();
      const productos = Array.isArray(menu.productos) ? menu.productos : [];
      const asRow = (p: unknown) => p as { id?: unknown; nombre?: unknown };
      const hit =
        productos.find(
          (p) => String(asRow(p).nombre || '').trim().toLowerCase() === want,
        ) ||
        productos.find((p) =>
          String(asRow(p).nombre || '')
            .toLowerCase()
            .includes(want),
        ) ||
        productos.find((p) =>
          want.includes(String(asRow(p).nombre || '').toLowerCase()),
        );
      const hitId = hit ? asRow(hit).id : null;
      if (hitId) productId = String(hitId);
    }
    if (!productId) {
      return json({ ok: false, error: 'missing_product', state: 'error' }, 400);
    }

    const sb = getServiceSupabaseClient();
    const { data: shop } = await sb
      .from('comercios')
      .select(
        'id,assistant_operation_template,assistant_enabled_components,assistant_custom_instructions,assistant_welcome_message',
      )
      .eq('id', comercioId)
      .maybeSingle();
    if (!shop) {
      return json({ ok: false, error: 'comercio_not_found', state: 'error' }, 404);
    }
    const cfg = resolveAssistantServiceConfig(shop);
    if (!cfg.isServicesTemplate || cfg.template !== 'spa') {
      return json({ ok: false, error: 'spa_only', state: 'error' }, 403);
    }
    if (!cfg.components.includes('appointment_request')) {
      return json(
        { ok: false, error: 'appointment_request_disabled', state: 'error' },
        403,
      );
    }
  } catch {
    return json({ ok: false, error: 'load_failed', state: 'error' }, 502);
  }

  if (dayIsoDate) {
    const day = await loadSpaDayAvailabilitySlots({
      comercioId,
      productId,
      dayIsoDate,
    });
    if (day.ok === false) return json(day, 502);
    return json(day);
  }

  const result = await loadSpaNextOfferableSlot({
    comercioId,
    productId,
    daysToScan: 7,
  });

  if (result.ok === false) {
    return json(result, 502);
  }
  return json(result);
}
