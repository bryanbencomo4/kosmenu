/**
 * Durable, single-use confirmations for any data change requested through WhatsApp.
 *
 * A confirmation is bound to (user, business, operation, exact data). It expires, and it can be
 * consumed exactly once across ALL server instances (atomic claim in the shared store).
 */

import { createHash, randomUUID } from 'node:crypto';

import type { WaSecurityKv } from './kv';

export const CONFIRM_TTL_MS = 10 * 60 * 1000;

export type ConfirmDeny = 'not_found' | 'expired' | 'scope_mismatch' | 'data_mismatch' | 'already_used' | 'store_error';

export function hashConfirmData(data: Record<string, unknown>): string {
  const ordered: Record<string, unknown> = {};
  for (const k of Object.keys(data).sort()) ordered[k] = data[k];
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex').slice(0, 32);
}

export async function issueConfirmation(
  kv: WaSecurityKv,
  p: { userId: string; comercioId: string; op: string; data: Record<string, unknown>; nowMs?: number; ttlMs?: number },
): Promise<{ nonce: string; expiresAtMs: number }> {
  const nowMs = p.nowMs ?? Date.now();
  const expiresAtMs = nowMs + (p.ttlMs ?? CONFIRM_TTL_MS);
  const nonce = randomUUID().replace(/-/g, '');
  const ok = await kv.insertOnce(
    `confirm:${nonce}`,
    {
      status: 'issued',
      userId: p.userId,
      comercioId: p.comercioId,
      op: p.op,
      dataHash: hashConfirmData(p.data),
      issuedAtMs: nowMs,
    },
    expiresAtMs,
  );
  if (!ok) throw new Error('confirmation_collision');
  return { nonce, expiresAtMs };
}

export async function consumeConfirmation(
  kv: WaSecurityKv,
  p: { nonce: string; userId: string; comercioId: string; op: string; data: Record<string, unknown>; nowMs?: number },
): Promise<{ ok: true } | { ok: false; reason: ConfirmDeny }> {
  const nowMs = p.nowMs ?? Date.now();
  const key = `confirm:${p.nonce}`;
  try {
    const row = await kv.get(key);
    if (!row) return { ok: false, reason: 'not_found' };
    if (row.expiresAtMs <= nowMs) return { ok: false, reason: 'expired' };
    if (row.value.status !== 'issued') return { ok: false, reason: 'already_used' };
    if (row.value.userId !== p.userId || row.value.comercioId !== p.comercioId || row.value.op !== p.op) {
      return { ok: false, reason: 'scope_mismatch' };
    }
    if (row.value.dataHash !== hashConfirmData(p.data)) return { ok: false, reason: 'data_mismatch' };
    // Atomic: exactly one caller flips issued → used, on any instance.
    const won = await kv.claim(key, 'issued', 'used');
    return won ? { ok: true } : { ok: false, reason: 'already_used' };
  } catch {
    return { ok: false, reason: 'store_error' };
  }
}
