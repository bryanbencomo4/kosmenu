import { NextResponse } from 'next/server';

import {
  ASSISTANT_COMPONENT_KEYS,
  ASSISTANT_COMPONENT_META,
  ASSISTANT_INSTRUCTIONS_MAX,
  ASSISTANT_OPERATION_TEMPLATES,
  ASSISTANT_TEMPLATE_META,
  ASSISTANT_WELCOME_MAX,
  resolveAssistantServiceConfig,
  sanitizeAssistantConfigWrite,
  toPublicAssistantSurface,
} from '../../chat/_lib/assistant-service-config';
import {
  appCorsPreflight,
  withAppCors,
} from '../../_lib/app-cors';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import { consumeRateLimit, getClientIp } from '../../_lib/rate-limit';
import { requireMerchantConversationAccess } from '../conversaciones/_lib/auth';

export const runtime = 'nodejs';

/** CORS: Flutter web on app.elmenuxfa.com → elmenuxfa.com API. */
const CORS = {
  methods: 'GET, PUT, OPTIONS',
  headers: 'authorization, content-type, accept',
};

const SELECT_COLS =
  'id,nombre,slug,assistant_operation_template,assistant_custom_instructions,assistant_welcome_message,assistant_enabled_components';

function builderMeta() {
  return {
    templates: ASSISTANT_OPERATION_TEMPLATES,
    templateCatalog: Object.entries(ASSISTANT_TEMPLATE_META).map(
      ([key, meta]) => ({ key, ...meta }),
    ),
    components: ASSISTANT_COMPONENT_KEYS.map((key) => ({
      key,
      ...ASSISTANT_COMPONENT_META[key],
    })),
    limits: {
      instructionsMax: ASSISTANT_INSTRUCTIONS_MAX,
      welcomeMax: ASSISTANT_WELCOME_MAX,
    },
    bookingsAvailable: false as const,
    whatsappAutomationConnected: false as const,
    channelNote:
      'Este builder configura el demo web del asistente del comercio. No conecta ni envía mensajes por WhatsApp real.',
  };
}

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
 * GET /api/panel/asistente-config?comercioId=
 * Merchant-only. Returns editable assistant service config for that commerce.
 */
export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`panel:asistente-config:get:${ip}`, 60, 60_000);
  if (!rl.ok) return json(request, { ok: false, error: 'rate_limited' }, 429);

  const comercioId = readComercioId(request);
  if (!comercioId) {
    return json(request, { ok: false, error: 'missing_comercio' }, 400);
  }

  const access = await requireMerchantConversationAccess(request, comercioId);
  if ('error' in access) {
    return json(request, { ok: false, error: access.error }, access.status);
  }

  const sb = getServiceSupabaseClient();
  const { data, error } = await sb
    .from('comercios')
    .select(SELECT_COLS)
    .eq('id', access.comercioId)
    .maybeSingle();

  if (error) {
    // Column missing until migration is applied — fail soft with restaurant defaults.
    if (/assistant_operation_template|column .* does not exist/i.test(error.message)) {
      const resolved = resolveAssistantServiceConfig(null);
      return json(request, {
        ok: true,
        comercioId: access.comercioId,
        role: access.role,
        canWrite: access.role === 'administrador',
        migrationPending: true,
        config: {
          template: resolved.template,
          instructions: '',
          welcomeMessage: '',
          components: resolved.components,
        },
        surface: toPublicAssistantSurface(resolved),
        meta: builderMeta(),
      });
    }
    return json(request, { ok: false, error: 'load_failed' }, 502);
  }

  if (!data) {
    return json(request, { ok: false, error: 'comercio_not_found' }, 404);
  }

  const resolved = resolveAssistantServiceConfig(data);
  return json(request, {
    ok: true,
    comercioId: access.comercioId,
    comercioNombre: data.nombre || null,
    comercioSlug: data.slug || null,
    role: access.role,
    canWrite: access.role === 'administrador',
    migrationPending: false,
    config: {
      template: resolved.template,
      instructions:
        typeof data.assistant_custom_instructions === 'string'
          ? data.assistant_custom_instructions
          : '',
      welcomeMessage:
        typeof data.assistant_welcome_message === 'string'
          ? data.assistant_welcome_message
          : '',
      components: resolved.components,
    },
    surface: toPublicAssistantSurface(resolved),
    meta: builderMeta(),
  });
}

/**
 * PUT /api/panel/asistente-config
 * Body: { comercioId, template, instructions, welcomeMessage, components }
 * Admin/owner only. Never accepts another commerce without membership check.
 */
export async function PUT(request: Request) {
  const ip = getClientIp(request);
  const rl = consumeRateLimit(`panel:asistente-config:put:${ip}`, 20, 60_000);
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

  const sanitized = sanitizeAssistantConfigWrite({
    template: body.template,
    instructions: body.instructions,
    welcomeMessage: body.welcomeMessage,
    components: body.components,
  });
  if (sanitized.ok === false) {
    return json(
      request,
      {
        ok: false,
        error: sanitized.error,
        rejected: sanitized.rejected || [],
      },
      400,
    );
  }

  const sb = getServiceSupabaseClient();
  const { data, error } = await sb
    .from('comercios')
    .update(sanitized.row)
    .eq('id', access.comercioId)
    .select(SELECT_COLS)
    .maybeSingle();

  if (error) {
    if (/assistant_operation_template|column .* does not exist/i.test(error.message)) {
      return json(
        request,
        {
          ok: false,
          error: 'migration_pending',
          message:
            'La migración de configuración del asistente aún no está aplicada en esta base.',
        },
        503,
      );
    }
    return json(request, { ok: false, error: 'save_failed' }, 502);
  }
  if (!data) {
    return json(request, { ok: false, error: 'comercio_not_found' }, 404);
  }

  const resolved = resolveAssistantServiceConfig(data);
  return json(request, {
    ok: true,
    comercioId: access.comercioId,
    config: {
      template: resolved.template,
      instructions:
        typeof data.assistant_custom_instructions === 'string'
          ? data.assistant_custom_instructions
          : '',
      welcomeMessage:
        typeof data.assistant_welcome_message === 'string'
          ? data.assistant_welcome_message
          : '',
      components: resolved.components,
    },
    surface: toPublicAssistantSurface(resolved),
  });
}
