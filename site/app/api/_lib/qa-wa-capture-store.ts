/**
 * Persistent QA WA captures on Supabase Preview via reserved wa_master_threads keys.
 *
 * NO MIGRATION required (reuses wa_master_threads like __sec__: security KV).
 * Keys: __qa_cap__:<captureId>
 * Index row: __qa_cap_idx__:<yyyyMMdd> → { ids: string[] }
 *
 * Only Preview + QA isolation + QA_WA_CAPTURE. Never Production project ref.
 * Payload must already be redacted (callers use buildQaWaCapture).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

import type { QaWaCaptureTurn } from './qa-wa-capture';
import { isQaIsolationMode } from './qa-isolation';

export const QA_CAP_KEY_PREFIX = '__qa_cap__:';
export const QA_CAP_IDX_PREFIX = '__qa_cap_idx__:';
/** Default retention: 14 days. */
export const QA_CAP_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const PREVIEW_REF = 'gsfxqzvmyzjjgpigrste';
/** Legacy/blocked refs that must never be used for Preview captures. */
const BLOCKED_LEGACY_PROD_REF = 'mavjkoqhtdxvafmtlton';
/** Authoritative Production project ref (wa-entry). */
export const QA_CAP_PROD_PROJECT_REF = 'qqhberaayhohxlbbhdyi';

export type QaWaCaptureStore = {
  put(turn: QaWaCaptureTurn): Promise<boolean>;
  listSince(sinceMs: number, limit?: number): Promise<QaWaCaptureTurn[]>;
  get(captureId: string): Promise<QaWaCaptureTurn | null>;
};

function envFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  return ['1', 'true', 'yes'].includes((env[name] ?? '').trim().toLowerCase());
}

export function qaWaCapturePersistAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!envFlag(env, 'QA_WA_CAPTURE')) return false;
  const vercelEnv = (env.VERCEL_ENV || '').trim().toLowerCase();
  if (vercelEnv === 'production') {
    return envFlag(env, 'QA_WA_PROD_TEST_CAPTURE');
  }
  if (!isQaIsolationMode(env)) return false;
  // Local/dev may persist to memory/fs without Vercel preview mark.
  if (vercelEnv && vercelEnv !== 'preview') return false;
  return true;
}

export function assertPreviewSupabaseForCaptures(url: string, env: NodeJS.ProcessEnv = process.env): void {
  const u = String(url || '');
  if (!u) throw new Error('qa_cap_refused: missing supabase url');
  if (u.includes(BLOCKED_LEGACY_PROD_REF) || u.includes(QA_CAP_PROD_PROJECT_REF)) {
    throw new Error('qa_cap_refused: production supabase');
  }
  const expected = (env.QA_CAPTURE_PREVIEW_REF || PREVIEW_REF).trim();
  if (!u.includes(expected)) throw new Error(`qa_cap_refused: supabase ref ≠ ${expected}`);
}

/** Preview isolation OR Production test-capture (explicit flag). */
export function assertSupabaseTargetForCaptures(
  url: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const vercelEnv = (env.VERCEL_ENV || '').trim().toLowerCase();
  if (vercelEnv === 'production' && envFlag(env, 'QA_WA_PROD_TEST_CAPTURE')) {
    const u = String(url || '');
    if (!u) throw new Error('qa_cap_refused: missing supabase url');
    if (!u.includes(QA_CAP_PROD_PROJECT_REF)) {
      throw new Error(`qa_cap_refused: supabase ref ≠ ${QA_CAP_PROD_PROJECT_REF}`);
    }
    return;
  }
  assertPreviewSupabaseForCaptures(url, env);
}

function dayKey(atIso: string): string {
  return atIso.slice(0, 10).replace(/-/g, '');
}

export function createMemoryQaWaCaptureStore(): QaWaCaptureStore & {
  dump(): QaWaCaptureTurn[];
} {
  const byId = new Map<string, QaWaCaptureTurn>();
  return {
    async put(turn) {
      if (byId.has(turn.captureId)) return false;
      byId.set(turn.captureId, turn);
      return true;
    },
    async get(captureId) {
      return byId.get(captureId) || null;
    },
    async listSince(sinceMs, limit = 200) {
      return [...byId.values()]
        .filter((t) => Date.parse(t.at) >= sinceMs)
        .sort((a, b) => a.at.localeCompare(b.at))
        .slice(0, limit);
    },
    dump: () => [...byId.values()],
  };
}

export function createSupabaseQaWaCaptureStore(client: SupabaseClient): QaWaCaptureStore {
  const rowKey = (captureId: string) => `${QA_CAP_KEY_PREFIX}${captureId}`;
  const idxKey = (day: string) => `${QA_CAP_IDX_PREFIX}${day}`;

  return {
    async put(turn) {
      const now = Date.now();
      const expires = now + QA_CAP_TTL_MS;
      const { error } = await client.from('wa_master_threads').insert({
        from_digits: rowKey(turn.captureId),
        summary_json: { kind: 'qa_wa_capture', turn },
        updated_at_ms: now,
        expires_at_ms: expires,
      });
      if (error) {
        if ((error as { code?: string }).code === '23505') return false;
        throw new Error(`qa_cap_put:${String(error.message).slice(0, 120)}`);
      }
      // Best-effort day index (non-atomic; sync also scans prefix if needed).
      const dk = dayKey(turn.at);
      const ik = idxKey(dk);
      const { data: idxRow } = await client
        .from('wa_master_threads')
        .select('summary_json,expires_at_ms')
        .eq('from_digits', ik)
        .maybeSingle();
      const prevIds = Array.isArray((idxRow?.summary_json as { ids?: string[] } | null)?.ids)
        ? ([...(idxRow!.summary_json as { ids: string[] }).ids] as string[])
        : [];
      if (!prevIds.includes(turn.captureId)) prevIds.push(turn.captureId);
      if (idxRow) {
        await client
          .from('wa_master_threads')
          .update({
            summary_json: { kind: 'qa_wa_capture_idx', ids: prevIds.slice(-500) },
            updated_at_ms: now,
            expires_at_ms: expires,
          })
          .eq('from_digits', ik);
      } else {
        await client.from('wa_master_threads').insert({
          from_digits: ik,
          summary_json: { kind: 'qa_wa_capture_idx', ids: prevIds },
          updated_at_ms: now,
          expires_at_ms: expires,
        });
      }
      return true;
    },

    async get(captureId) {
      const { data, error } = await client
        .from('wa_master_threads')
        .select('summary_json,expires_at_ms')
        .eq('from_digits', rowKey(captureId))
        .maybeSingle();
      if (error) throw new Error(`qa_cap_get:${String(error.message).slice(0, 120)}`);
      if (!data) return null;
      if (Number(data.expires_at_ms) > 0 && Number(data.expires_at_ms) < Date.now()) return null;
      const turn = (data.summary_json as { turn?: QaWaCaptureTurn } | null)?.turn;
      return turn && turn.schemaVersion === 1 ? turn : null;
    },

    async listSince(sinceMs, limit = 200) {
      // Scan recent day indexes (today + 14 days back).
      const ids: string[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < 15; i++) {
        const d = new Date(Date.now() - i * 86_400_000);
        const dk = d.toISOString().slice(0, 10).replace(/-/g, '');
        const { data } = await client
          .from('wa_master_threads')
          .select('summary_json')
          .eq('from_digits', idxKey(dk))
          .maybeSingle();
        const list = (data?.summary_json as { ids?: string[] } | null)?.ids || [];
        for (const id of list) {
          if (seen.has(id)) continue;
          seen.add(id);
          ids.push(id);
        }
      }
      const out: QaWaCaptureTurn[] = [];
      for (const id of ids) {
        if (out.length >= limit) break;
        const turn = await this.get(id);
        if (!turn) continue;
        if (Date.parse(turn.at) < sinceMs) continue;
        out.push(turn);
      }
      return out.sort((a, b) => a.at.localeCompare(b.at));
    },
  };
}
