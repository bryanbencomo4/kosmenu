/**
 * Validate Wasender sessionId / receptor digits → comercioId (1:1).
 * Never derive comercio from consumer fromDigits or ambiguous memory.
 */

import { digitsOnly } from '../../wa-entry/_lib/contract';

export type WaSessionComercioBinding = {
  comercioId: string;
  wasenderSessionId: string;
  receptorDigits: string | null;
};

export function normalizeWasenderSessionId(raw: string | null | undefined): string | null {
  const id = String(raw || '').trim();
  if (!id || id.toLowerCase() === 'unknown') return null;
  if (id.length > 120) return null;
  return id;
}

export function normalizeReceptorDigits(raw: string | null | undefined): string | null {
  const d = digitsOnly(String(raw || ''));
  if (d.length < 10 || d.length > 15) return null;
  return d;
}

export function sanitizeWaSessionBindingWrite(input: {
  wasenderSessionId?: unknown;
  receptorDigits?: unknown;
}):
  | {
      ok: true;
      wasenderSessionId: string;
      receptorDigits: string | null;
    }
  | { ok: false; error: string } {
  const session = normalizeWasenderSessionId(
    typeof input.wasenderSessionId === 'string' ? input.wasenderSessionId : '',
  );
  if (!session) {
    return { ok: false, error: 'wasender_session_id_required' };
  }
  let receptor: string | null = null;
  if (input.receptorDigits != null && String(input.receptorDigits).trim() !== '') {
    receptor = normalizeReceptorDigits(
      typeof input.receptorDigits === 'string' ? input.receptorDigits : '',
    );
    if (!receptor) {
      return { ok: false, error: 'receptor_digits_invalid' };
    }
  }
  return { ok: true, wasenderSessionId: session, receptorDigits: receptor };
}
