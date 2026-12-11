import { NextResponse } from 'next/server';

import {
  parseEncargoCommerceConfig,
  type EncargoCommerceConfig,
} from '../../../_lib/encargo-config';
import { appCorsPreflight, withAppCors } from '../../_lib/app-cors';
import { consumeRateLimit, getClientIp } from '../../_lib/rate-limit';
import { requireMerchantConversationAccess } from '../conversaciones/_lib/auth';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';

export const runtime = 'nodejs';

/** CORS: Flutter web on app.elmenuxfa.com → elmenuxfa.com API. */
const CORS = {
  methods: 'GET, PUT, OPTIONS',
  headers: 'authorization, content-type, accept',
};

export async function OPTIONS(request: Request) {
  return appCorsPreflight(request, CORS);
}

function json(request: Request, body: unknown, status = 200) {
  return withAppCors(request, NextResponse.json(body, { status }), CORS);
}

function readComercioId(request: Request, body?: Record<string, unknown>) {
  const url = new URL(request.url);
  return (
    (body?.comercioId ?? body?.comercio_id ?? url.searchParams.get('comercioId') ?? '')
      .toString()
      .trim() || ''
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * GET /api/panel/encargo-config?comercioId=
 * PUT /api/panel/encargo-config  { comercioId, encargo }
 */
export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`panel:encargo-config:get:${ip}`, 60, 60_000);
  if (!rl.ok) return json(request, { ok: false, error: 'rate_limited' }, 429);

  const comercioId = readComercioId(request);
  if (!comercioId) return json(request, { ok: false, error: 'missing_comercio' }, 400);

  const access = await requireMerchantConversationAccess(request, comercioId);
  if ('error' in access) return json(request, { ok: false, error: access.error }, access.status);

  const sb = getServiceSupabaseClient();
  const { data, error } = await sb
    .from('comercios')
    .select('id,branding_ia')
    .eq('id', access.comercioId)
    .maybeSingle();
  if (error) return json(request, { ok: false, error: 'load_failed' }, 502);
  if (!data) return json(request, { ok: false, error: 'comercio_not_found' }, 404);

  const branding = asRecord(data.branding_ia);
  const config = asRecord(branding.config_negocio);
  const encargo = parseEncargoCommerceConfig(config.encargo);
  return json(request, { ok: true, comercioId: access.comercioId, encargo });
}

export async function PUT(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`panel:encargo-config:put:${ip}`, 20, 60_000);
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
  if ('error' in access) return json(request, { ok: false, error: access.error }, access.status);
  if (access.role !== 'administrador') {
    return json(request, { ok: false, error: 'forbidden_role' }, 403);
  }

  const encargo: EncargoCommerceConfig = parseEncargoCommerceConfig(body.encargo);
  const sb = getServiceSupabaseClient();
  const { data: current, error: loadError } = await sb
    .from('comercios')
    .select('id,branding_ia')
    .eq('id', access.comercioId)
    .maybeSingle();
  if (loadError) return json(request, { ok: false, error: 'load_failed' }, 502);
  if (!current) return json(request, { ok: false, error: 'comercio_not_found' }, 404);

  const branding = asRecord(current.branding_ia);
  const configNegocio = {
    ...asRecord(branding.config_negocio),
    encargo,
  };
  const nextBranding = { ...branding, config_negocio: configNegocio };

  const { error: saveError } = await sb
    .from('comercios')
    .update({ branding_ia: nextBranding })
    .eq('id', access.comercioId);
  if (saveError) return json(request, { ok: false, error: 'save_failed' }, 502);

  return json(request, { ok: true, comercioId: access.comercioId, encargo });
}
