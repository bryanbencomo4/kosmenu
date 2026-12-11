import { NextResponse } from 'next/server';

import {
  appCorsPreflight,
  withAppCors,
} from '../../_lib/app-cors';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import { consumeRateLimit, getClientIp } from '../../_lib/rate-limit';
import { requireMerchantConversationAccess } from '../conversaciones/_lib/auth';
import {
  deleteWaSessionBindingForComercio,
  loadWaSessionBindingForComercio,
  upsertWaSessionBindingForComercio,
} from '../../wa-master/_lib/load-wa-session-comercio-binding';
import { sanitizeWaSessionBindingWrite } from '../../wa-master/_lib/wa-session-comercio-binding';

export const runtime = 'nodejs';

/** CORS: Flutter web on app.elmenuxfa.com → elmenuxfa.com API. */
const CORS = {
  methods: 'GET, PUT, DELETE, OPTIONS',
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
  const fromBody =
    body && typeof body.comercioId === 'string' ? body.comercioId.trim() : '';
  return fromBody;
}

/**
 * GET /api/panel/asistente-wa-session?comercioId=
 * Owner/admin: current Wasender session → comercio binding (if any).
 */
export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`panel:asistente-wa-session:get:${ip}`, 60, 60_000);
  if (!rl.ok) return json(request, { ok: false, error: 'rate_limited' }, 429);

  const comercioId = readComercioId(request);
  if (!comercioId) {
    return json(request, { ok: false, error: 'missing_comercio' }, 400);
  }

  const access = await requireMerchantConversationAccess(request, comercioId);
  if ('error' in access) {
    return json(request, { ok: false, error: access.error }, access.status);
  }

  const loaded = await loadWaSessionBindingForComercio(access.comercioId);
  if (loaded.ok === false) {
    const err = loaded.error;
    return json(
      request,
      {
        ok: false,
        error: err,
        migrationPending: err === 'migration_pending',
        comercioId: access.comercioId,
        canWrite: access.role === 'administrador',
        binding: null,
      },
      err === 'migration_pending' ? 503 : 502,
    );
  }
  const binding = loaded.binding;
  return json(request, {
    ok: true,
    comercioId: access.comercioId,
    canWrite: access.role === 'administrador',
    migrationPending: false,
    binding: binding
      ? {
          wasenderSessionId: binding.wasenderSessionId,
          receptorDigits: binding.receptorDigits,
        }
      : null,
    note:
      'Asociación 1:1 sesión Wasender → comercio. Obligatoria para wa_web_invite. No usa el número del cliente.',
  });
}

/**
 * PUT /api/panel/asistente-wa-session
 * Body: { comercioId, wasenderSessionId, receptorDigits? }
 * Admin only. Uniqueness enforced in DB.
 */
export async function PUT(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`panel:asistente-wa-session:put:${ip}`, 20, 60_000);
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
  if (access.role !== 'administrador') {
    return json(request, { ok: false, error: 'forbidden_role' }, 403);
  }

  const sanitized = sanitizeWaSessionBindingWrite({
    wasenderSessionId: body.wasenderSessionId,
    receptorDigits: body.receptorDigits,
  });
  if (sanitized.ok === false) {
    return json(request, { ok: false, error: sanitized.error }, 400);
  }

  // Ensure comercio exists (membership already checked).
  try {
    const sb = getServiceSupabaseClient();
    const { data: shop } = await sb
      .from('comercios')
      .select('id')
      .eq('id', access.comercioId)
      .maybeSingle();
    if (!shop) {
      return json(request, { ok: false, error: 'comercio_not_found' }, 404);
    }
  } catch {
    /* proceed; upsert will fail closed */
  }

  const saved = await upsertWaSessionBindingForComercio({
    comercioId: access.comercioId,
    wasenderSessionId: sanitized.wasenderSessionId,
    receptorDigits: sanitized.receptorDigits,
    createdBy: access.user?.id || null,
  });
  if (saved.ok === false) {
    return json(request, { ok: false, error: saved.error }, saved.status);
  }

  return json(request, {
    ok: true,
    comercioId: access.comercioId,
    binding: {
      wasenderSessionId: saved.binding.wasenderSessionId,
      receptorDigits: saved.binding.receptorDigits,
    },
  });
}

/**
 * DELETE /api/panel/asistente-wa-session?comercioId=
 * Admin only. Removes session→comercio association.
 */
export async function DELETE(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(
    `panel:asistente-wa-session:delete:${ip}`,
    20,
    60_000,
  );
  if (!rl.ok) return json(request, { ok: false, error: 'rate_limited' }, 429);

  const comercioId = readComercioId(request);
  if (!comercioId) {
    return json(request, { ok: false, error: 'missing_comercio' }, 400);
  }

  const access = await requireMerchantConversationAccess(request, comercioId);
  if ('error' in access) {
    return json(request, { ok: false, error: access.error }, access.status);
  }
  if (access.role !== 'administrador') {
    return json(request, { ok: false, error: 'forbidden_role' }, 403);
  }

  const deleted = await deleteWaSessionBindingForComercio(access.comercioId);
  if (deleted.ok === false) {
    return json(request, { ok: false, error: deleted.error }, deleted.status);
  }
  return json(request, {
    ok: true,
    comercioId: access.comercioId,
    binding: null,
  });
}
