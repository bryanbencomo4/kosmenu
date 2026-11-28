/**
 * Authorized export of redacted QA WA captures (Preview only).
 *
 * GET /api/wa-entry/qa-captures?sinceMs=&limit=
 * Header: x-qa-capture-token: <QA_CAPTURE_EXPORT_TOKEN>
 *
 * Never enabled on Production. Never returns raw phones. Service-role read only.
 * Does not activate WhatsApp / router / Wasender.
 */
import { createClient } from '@supabase/supabase-js';
import { timingSafeEqual } from 'node:crypto';

import {
  assertPreviewSupabaseForCaptures,
  createSupabaseQaWaCaptureStore,
  qaWaCapturePersistAllowed,
} from '../../_lib/qa-wa-capture-store';
import { isQaIsolationMode } from '../../_lib/qa-isolation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function tokenOk(provided: string | null, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function GET(req: Request) {
  const env = process.env;
  const vercelEnv = (env.VERCEL_ENV || '').trim().toLowerCase();

  if (vercelEnv === 'production') {
    return Response.json({ ok: false, error: 'production_forbidden' }, { status: 403 });
  }
  if (vercelEnv && vercelEnv !== 'preview') {
    return Response.json({ ok: false, error: 'preview_only' }, { status: 403 });
  }
  if (!isQaIsolationMode(env)) {
    return Response.json({ ok: false, error: 'isolation_required' }, { status: 403 });
  }
  // Export allowed when capture mode is on OR explicit export token is configured
  // (pull may run after turns were captured).
  const exportToken = (env.QA_CAPTURE_EXPORT_TOKEN || '').trim();
  if (!exportToken) {
    return Response.json({ ok: false, error: 'export_token_unset' }, { status: 503 });
  }
  const hdr = req.headers.get('x-qa-capture-token');
  if (!tokenOk(hdr, exportToken)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  const url = (env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  try {
    assertPreviewSupabaseForCaptures(url, env);
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message.slice(0, 80) : 'bad_supabase' },
      { status: 403 },
    );
  }
  if (!key) {
    return Response.json({ ok: false, error: 'service_role_missing' }, { status: 503 });
  }

  const u = new URL(req.url);
  const sinceMs = Number(u.searchParams.get('sinceMs') || Date.now() - 14 * 86_400_000);
  const limit = Math.min(500, Math.max(1, Number(u.searchParams.get('limit') || 200)));

  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const store = createSupabaseQaWaCaptureStore(client);
  const captures = await store.listSince(Number.isFinite(sinceMs) ? sinceMs : 0, limit);

  return Response.json({
    ok: true,
    count: captures.length,
    persistGate: qaWaCapturePersistAllowed(env),
    retentionDays: 14,
    captures,
  });
}
