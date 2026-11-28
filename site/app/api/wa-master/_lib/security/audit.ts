/**
 * Durable audit for the router and for any WhatsApp data change.
 * - Always logs a structured line (Vercel logs).
 * - Also writes a row to the shared store when one is available (survives cold starts / instances).
 * - Never blocks the turn and never stores message text, tokens, passwords or full phone numbers.
 */

import { createHash, randomUUID } from 'node:crypto';

import type { WaSecurityKv } from './kv';

export const AUDIT_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export type WaAuditEvent = {
  kind: string;
  comercioId?: string | null;
  detail?: Record<string, unknown>;
};

export function hashDigits(digits: string): string {
  return createHash('sha256').update(String(digits || '')).digest('hex').slice(0, 12);
}

const SAFE_DETAIL_KEYS = new Set(['op', 'reason', 'field', 'action', 'state', 'itemId', 'kind', 'source', 'channel', 'principal', 'status', 'ok', 'mode', 'domain', 'decision']);

function safeDetail(detail: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(detail || {})) {
    if (!SAFE_DETAIL_KEYS.has(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 60);
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

export function createAuditSink(params: {
  fromDigits: string;
  kv?: WaSecurityKv | null;
  nowMs?: () => number;
}): (event: WaAuditEvent) => void {
  const who = hashDigits(params.fromDigits);
  return (event) => {
    const at = (params.nowMs ?? Date.now)();
    const row = {
      kind: String(event.kind).slice(0, 40),
      who,
      comercioId: event.comercioId ?? null,
      at,
      ...safeDetail(event.detail),
    };
    console.info('[wa-audit]', row);
    if (!params.kv) return;
    // Fire and forget: audit IO must never delay or fail the reply.
    void params.kv
      .insertOnce(`audit:${at}:${randomUUID().slice(0, 8)}`, { status: 'logged', ...row }, at + AUDIT_TTL_MS)
      .catch((err) => console.warn('[wa-audit] store_failed', err instanceof Error ? err.message.slice(0, 80) : 'unknown'));
  };
}
