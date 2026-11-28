/**
 * Tiny durable key-value used by the security layer (confirmations + audit).
 *
 * Why not module memory (what the web assistant does today): a Vercel function has many instances
 * and each cold start forgets everything, so a "used once" confirmation could be replayed on another
 * instance and an audit line could vanish. This store is shared and atomic.
 *
 * NO MIGRATION: it reuses the existing `wa_master_threads` table under a reserved key namespace
 * (`__sec__:…`). Real memory rows are keyed by phone digits and never collide. If Bitech later
 * approves a dedicated table, only `createSupabaseSecurityKv` changes.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

export const SECURITY_KEY_PREFIX = '__sec__:';

export type SecurityValue = Record<string, unknown> & { status?: string };

export interface WaSecurityKv {
  /** Creates the key. Returns false if it already exists (atomic). */
  insertOnce(key: string, value: SecurityValue, expiresAtMs: number): Promise<boolean>;
  get(key: string): Promise<{ value: SecurityValue; expiresAtMs: number } | null>;
  /** Atomically flips `status` from→to. Exactly one concurrent caller wins (returns true). */
  claim(key: string, from: string, to: string): Promise<boolean>;
}

export function createMemorySecurityKv(): WaSecurityKv & { dump(): Map<string, { value: SecurityValue; expiresAtMs: number }> } {
  const rows = new Map<string, { value: SecurityValue; expiresAtMs: number }>();
  return {
    async insertOnce(key, value, expiresAtMs) {
      if (rows.has(key)) return false;
      rows.set(key, { value: { ...value }, expiresAtMs });
      return true;
    },
    async get(key) {
      const r = rows.get(key);
      return r ? { value: { ...r.value }, expiresAtMs: r.expiresAtMs } : null;
    },
    async claim(key, from, to) {
      const r = rows.get(key);
      if (!r || r.value.status !== from) return false;
      r.value = { ...r.value, status: to };
      return true;
    },
    dump: () => rows,
  };
}

export function createSupabaseSecurityKv(client: SupabaseClient): WaSecurityKv {
  const k = (key: string) => `${SECURITY_KEY_PREFIX}${key}`;
  return {
    async insertOnce(key, value, expiresAtMs) {
      const { error } = await client.from('wa_master_threads').insert({
        from_digits: k(key),
        summary_json: value,
        updated_at_ms: Date.now(),
        expires_at_ms: expiresAtMs,
      });
      if (!error) return true;
      // 23505 = unique violation: the key already exists.
      if ((error as { code?: string }).code === '23505') return false;
      throw new Error(`security_kv_insert:${String(error.message).slice(0, 120)}`);
    },
    async get(key) {
      const { data, error } = await client
        .from('wa_master_threads')
        .select('summary_json,expires_at_ms')
        .eq('from_digits', k(key))
        .maybeSingle();
      if (error) throw new Error(`security_kv_get:${String(error.message).slice(0, 120)}`);
      if (!data) return null;
      return {
        value: (data.summary_json as SecurityValue) || {},
        expiresAtMs: Number(data.expires_at_ms) || 0,
      };
    },
    async claim(key, from, to) {
      const cur = await this.get(key);
      if (!cur || cur.value.status !== from) return false;
      const { data, error } = await client
        .from('wa_master_threads')
        .update({ summary_json: { ...cur.value, status: to }, updated_at_ms: Date.now() })
        .eq('from_digits', k(key))
        .eq('summary_json->>status', from)
        .select('from_digits');
      if (error) throw new Error(`security_kv_claim:${String(error.message).slice(0, 120)}`);
      return Array.isArray(data) && data.length === 1;
    },
  };
}
