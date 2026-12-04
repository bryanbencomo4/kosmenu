/**
 * Staging isolation for chatbot live/media smokes.
 * When CHATBOT_STAGING_MODE=1 (local/dev NODE_ENV):
 * - Orders and mutating order APIs are server-blocked
 * - Supabase clients should be wrapped read-only (see supabase-server)
 *
 * On Vercel Preview, NODE_ENV is typically "production". Use QA_ISOLATION_MODE=1
 * (see qa-isolation.ts) for Preview-safe isolation; isEffectiveReadonlyMode()
 * ORs both signals so Preview does not silently skip staging guards.
 */

import { isQaIsolationMode } from './qa-isolation';

export function isChatbotStagingMode(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  if (nodeEnv === 'production') return false;
  return ['1', 'true', 'yes'].includes(
    (env.CHATBOT_STAGING_MODE ?? '').trim().toLowerCase(),
  );
}

/** Readonly / order-block effective on Preview (NODE_ENV=production) via QA isolation. */
export function isEffectiveReadonlyMode(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return isChatbotStagingMode(env) || isQaIsolationMode(env);
}

export function isChatbotOrdersBlocked(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (isEffectiveReadonlyMode(env)) return true;
  return ['1', 'true', 'yes'].includes(
    (env.CHATBOT_BLOCK_ORDERS ?? '').trim().toLowerCase(),
  );
}

export class StagingWriteBlockedError extends Error {
  code = 'staging_readonly_write_blocked';
  constructor(detail = 'Write blocked in chatbot staging mode') {
    super(detail);
    this.name = 'StagingWriteBlockedError';
  }
}
