import type { WaMasterConfig } from '../config';
import { phonesMatchDigits } from '../phone';
import type { WaSecurityKv } from '../security/kv';

/**
 * The router runs only when BOTH are true: the switch is on AND this number is in the router
 * allowlist (default: only Bitech's number). Anyone else always gets the previous behaviour.
 */
export function routerActiveFor(
  config: Pick<WaMasterConfig, 'routerEnabled' | 'routerDigits'>,
  fromDigits: string,
): boolean {
  if (!config.routerEnabled) return false;
  if (!fromDigits) return false;
  return config.routerDigits.some((d) => phonesMatchDigits(fromDigits, d));
}

/**
 * Runtime kill switch (no deploy, no env change): a row under the reserved security namespace
 * (`__sec__:router_kill` in `wa_master_threads`, key `router_kill`). While a non-expired row exists
 * the router is OFF for everyone and every turn uses the previous behaviour. Checked only for
 * allowlisted numbers (cheap: everyone else never reaches it), cached for a few seconds.
 *
 * Fail-closed: if the check itself errors, the router stays OFF for that turn.
 */
export const ROUTER_KILL_KEY = 'router_kill';
const KILL_CACHE_MS = 10_000;
let killCache: { at: number; killed: boolean } | null = null;

export function resetRouterKillCache(): void {
  killCache = null;
}

export async function routerKilled(kv: WaSecurityKv | undefined, nowMs: number): Promise<{ killed: boolean; reason: 'switch' | 'check_failed' | null }> {
  if (!kv) return { killed: false, reason: null }; // no durable store wired (tests / local)
  if (killCache && nowMs - killCache.at < KILL_CACHE_MS) {
    return { killed: killCache.killed, reason: killCache.killed ? 'switch' : null };
  }
  try {
    const row = await kv.get(ROUTER_KILL_KEY);
    const killed = Boolean(row && (row.expiresAtMs === 0 || row.expiresAtMs > nowMs));
    killCache = { at: nowMs, killed };
    return { killed, reason: killed ? 'switch' : null };
  } catch {
    return { killed: true, reason: 'check_failed' };
  }
}
