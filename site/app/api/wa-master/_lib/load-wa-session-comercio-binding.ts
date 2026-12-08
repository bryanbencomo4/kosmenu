import 'server-only';

import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import {
  normalizeReceptorDigits,
  normalizeWasenderSessionId,
  type WaSessionComercioBinding,
} from './wa-session-comercio-binding';

/**
 * Resolve comercioId from Wasender sessionId (preferred) or validated receptor digits.
 * Returns null when unbound / table missing / ambiguous.
 */
export async function loadComercioIdFromWaSessionBinding(input: {
  sessionId?: string | null;
  receptorDigits?: string | null;
}): Promise<WaSessionComercioBinding | null> {
  const sessionId = normalizeWasenderSessionId(input.sessionId);
  const receptorDigits = normalizeReceptorDigits(input.receptorDigits);

  if (!sessionId && !receptorDigits) return null;

  try {
    const sb = getServiceSupabaseClient();
    if (sessionId) {
      const { data, error } = await sb
        .from('comercio_wa_session_bindings')
        .select('comercio_id,wasender_session_id,receptor_digits')
        .eq('wasender_session_id', sessionId)
        .maybeSingle();
      if (error) {
        if (/comercio_wa_session_bindings|does not exist|schema cache/i.test(error.message)) {
          return null;
        }
        return null;
      }
      if (!data?.comercio_id) return null;
      return {
        comercioId: String(data.comercio_id),
        wasenderSessionId: String(data.wasender_session_id),
        receptorDigits:
          typeof data.receptor_digits === 'string' ? data.receptor_digits : null,
      };
    }

    if (receptorDigits) {
      const { data, error } = await sb
        .from('comercio_wa_session_bindings')
        .select('comercio_id,wasender_session_id,receptor_digits')
        .eq('receptor_digits', receptorDigits)
        .maybeSingle();
      if (error || !data?.comercio_id) return null;
      return {
        comercioId: String(data.comercio_id),
        wasenderSessionId: String(data.wasender_session_id),
        receptorDigits:
          typeof data.receptor_digits === 'string' ? data.receptor_digits : null,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export async function loadWaSessionBindingForComercio(
  comercioId: string,
): Promise<
  | { ok: true; binding: WaSessionComercioBinding | null }
  | { ok: false; error: 'migration_pending' | 'load_failed' }
> {
  const id = (comercioId || '').trim();
  if (!id) return { ok: true, binding: null };
  try {
    const sb = getServiceSupabaseClient();
    const { data, error } = await sb
      .from('comercio_wa_session_bindings')
      .select('comercio_id,wasender_session_id,receptor_digits')
      .eq('comercio_id', id)
      .maybeSingle();
    if (error) {
      if (/comercio_wa_session_bindings|does not exist|schema cache/i.test(error.message)) {
        return { ok: false, error: 'migration_pending' };
      }
      return { ok: false, error: 'load_failed' };
    }
    if (!data) return { ok: true, binding: null };
    return {
      ok: true,
      binding: {
        comercioId: String(data.comercio_id),
        wasenderSessionId: String(data.wasender_session_id),
        receptorDigits:
          typeof data.receptor_digits === 'string' ? data.receptor_digits : null,
      },
    };
  } catch {
    return { ok: false, error: 'load_failed' };
  }
}

export async function upsertWaSessionBindingForComercio(input: {
  comercioId: string;
  wasenderSessionId: string;
  receptorDigits?: string | null;
  createdBy?: string | null;
}): Promise<
  | { ok: true; binding: WaSessionComercioBinding }
  | { ok: false; error: string; status: number }
> {
  const comercioId = (input.comercioId || '').trim();
  const sessionId = normalizeWasenderSessionId(input.wasenderSessionId);
  if (!comercioId || !sessionId) {
    return { ok: false, error: 'invalid_binding', status: 400 };
  }
  const receptorDigits = normalizeReceptorDigits(input.receptorDigits);

  try {
    const sb = getServiceSupabaseClient();
    const row = {
      comercio_id: comercioId,
      wasender_session_id: sessionId,
      receptor_digits: receptorDigits,
      updated_at: new Date().toISOString(),
      created_by: input.createdBy || null,
    };
    const { data, error } = await sb
      .from('comercio_wa_session_bindings')
      .upsert(row, { onConflict: 'comercio_id' })
      .select('comercio_id,wasender_session_id,receptor_digits')
      .maybeSingle();

    if (error) {
      if (/comercio_wa_session_bindings|does not exist|schema cache/i.test(error.message)) {
        return { ok: false, error: 'migration_pending', status: 503 };
      }
      if (/unique|duplicate/i.test(error.message)) {
        return { ok: false, error: 'binding_conflict', status: 409 };
      }
      return { ok: false, error: 'save_failed', status: 502 };
    }
    if (!data) return { ok: false, error: 'save_failed', status: 502 };
    return {
      ok: true,
      binding: {
        comercioId: String(data.comercio_id),
        wasenderSessionId: String(data.wasender_session_id),
        receptorDigits:
          typeof data.receptor_digits === 'string' ? data.receptor_digits : null,
      },
    };
  } catch {
    return { ok: false, error: 'save_failed', status: 502 };
  }
}

export async function deleteWaSessionBindingForComercio(
  comercioId: string,
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const id = (comercioId || '').trim();
  if (!id) return { ok: false, error: 'missing_comercio', status: 400 };
  try {
    const sb = getServiceSupabaseClient();
    const { error } = await sb
      .from('comercio_wa_session_bindings')
      .delete()
      .eq('comercio_id', id);
    if (error) {
      if (/comercio_wa_session_bindings|does not exist/i.test(error.message)) {
        return { ok: false, error: 'migration_pending', status: 503 };
      }
      return { ok: false, error: 'delete_failed', status: 502 };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'delete_failed', status: 502 };
  }
}
