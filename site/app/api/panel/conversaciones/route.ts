import { NextResponse } from 'next/server';

import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import { consumeRateLimit, getClientIp } from '../../_lib/rate-limit';
import {
  appCorsPreflight,
  withAppCors,
} from '../../_lib/app-cors';
import { requireMerchantConversationAccess } from './_lib/auth';
import { isSupervisionEnabledForCommerce } from '../../chat/_lib/supervision-config';
import {
  isSupervisionMemoryEnabled,
  memoryListConversations,
} from '../../chat/_lib/supervision-memory';

export const runtime = 'nodejs';

const CORS = {
  methods: 'GET, OPTIONS',
  headers: 'authorization, content-type, accept',
};

export async function OPTIONS(request: Request) {
  return appCorsPreflight(request, CORS);
}

function json(request: Request, data: unknown, status = 200) {
  return withAppCors(request, NextResponse.json(data, { status }), CORS);
}

/**
 * GET /api/panel/conversaciones?comercioId=
 * Bearer auth. Lists recent conversations for the merchant inbox.
 * CORS: required for Flutter web on app.elmenuxfa.com → elmenuxfa.com API.
 */
export async function GET(request: Request) {
  const ip = getClientIp(request);
  // Inbox uses coalesced Realtime + poll; keep headroom for multi-tab staff.
  const limit = consumeRateLimit(`panel:chat:list:${ip}`, 120, 60_000);
  if (!limit.ok) {
    return json(request, { error: 'rate_limited' }, 429);
  }

  const url = new URL(request.url);
  const comercioId = (url.searchParams.get('comercioId') || '').trim();
  const access = await requireMerchantConversationAccess(request, comercioId);
  if ('error' in access) {
    return json(request, { error: access.error }, access.status);
  }
  if (!isSupervisionEnabledForCommerce(access.comercioId)) {
    return json(request, { error: 'supervision_disabled' }, 403);
  }

  if (isSupervisionMemoryEnabled()) {
    return json(request, {
      ok: true,
      comercioId: access.comercioId,
      conversations: memoryListConversations(access.comercioId).slice(0, 50),
      memory: true,
    });
  }

  const sb = getServiceSupabaseClient();
  const { data, error } = await sb
    .from('chat_conversations')
    .select(
      'id,status,consumer_label,last_message_at,last_message_preview,unread_merchant_count,assigned_user_id,attention_version,created_at',
    )
    .eq('comercio_id', access.comercioId)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(50);

  if (error) {
    return json(request, { error: 'list_failed' }, 503);
  }

  return json(request, {
    ok: true,
    comercioId: access.comercioId,
    conversations: data || [],
  });
}
