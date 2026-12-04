'use client';

import {
  menuAiFailureText,
  readMenuAiResponse,
  type MenuAiOutcome,
} from '../../api/asistente-negocio/onboarding/_lib/onboarding';
import { getBrowserSupabase } from '../../_lib/supabase-browser';

/** Supabase Edge Functions stop at 150 s; wait just past that before giving up. */
const MENU_AI_TIMEOUT_MS = 155_000;

/** Prefers the live Supabase session (auto-refreshed) over the stored bearer. */
export async function freshAccessToken(fallback: () => string | null): Promise<string | null> {
  try {
    const sb = getBrowserSupabase();
    const { data } = (await sb?.auth.getSession()) ?? { data: { session: null } };
    if (data.session?.access_token) return data.session.access_token;
  } catch {
    /* fall back to the stored bearer */
  }
  return fallback();
}

/**
 * Same call the app makes: `process-menu-gemini` with the owner's session, straight from the
 * device, so reading a long printed menu is never cut by a server time limit.
 */
export async function runMenuAi(params: {
  token: string;
  comercioId: string;
  catalogName: string;
  imageUrl?: string;
  text?: string;
}): Promise<MenuAiOutcome> {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const anon = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anon) return { ok: false, text: menuAiFailureText(500, null) };
  const body: Record<string, string> = { comercio_id: params.comercioId, catalog_name: params.catalogName };
  if (params.imageUrl) {
    body.file_url = params.imageUrl;
    body.image_url = params.imageUrl;
  } else {
    body.prompt_text = params.text || '';
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MENU_AI_TIMEOUT_MS);
  try {
    const res = await fetch(`${url}/functions/v1/process-menu-gemini`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.token}`,
        apikey: anon,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return readMenuAiResponse(res.status, data, params.catalogName);
  } catch (e) {
    const aborted = e instanceof DOMException && e.name === 'AbortError';
    return {
      ok: false,
      text: aborted
        ? menuAiFailureText(504, null)
        : 'Se cortó la conexión 😅 Toca “Ver menú” para revisar si tu carta ya quedó; si no, intenta de nuevo.',
    };
  } finally {
    clearTimeout(timer);
  }
}
