/**
 * Per-turn model telemetry + a small circuit breaker for the router pilot.
 *
 * Scope: only turns that run inside `runWithRouterTurn` (i.e. router-active turns). Anyone else
 * never enters that context, so every function here is a no-op / "allowed" for them and their
 * behaviour (including timeouts) is exactly the previous one.
 *
 * Telemetry never records prompt text, replies, keys or phone numbers: only labels, model names,
 * latency, token counts and success flags.
 *
 * Breaker (safe mode): after BREAKER_FAILURES consecutive model failures, model calls are skipped
 * for BREAKER_OPEN_MS. Skipped calls return "no answer", which every caller already treats as
 * "use the deterministic path" — so a Gemini outage never adds 6–9 s timeouts to each message.
 * State is per serverless instance (best effort); it resets itself after the open window.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export type ModelCallRecord = {
  label: string;
  model: string;
  ms: number;
  tokensIn: number | null;
  tokensOut: number | null;
  ok: boolean;
  /** HTTP status when known (0 = network error / timeout). */
  status: number;
};

type TurnCtx = { calls: ModelCallRecord[]; skipped: number };

const als = new AsyncLocalStorage<TurnCtx>();

export const BREAKER_FAILURES = 3;
export const BREAKER_OPEN_MS = 120_000;

const breaker = { failures: 0, openUntil: 0 };

export function resetRouterBreaker(): void {
  breaker.failures = 0;
  breaker.openUntil = 0;
}

export function routerBreakerState(nowMs: number = Date.now()): { open: boolean; failures: number; openForMs: number } {
  const openForMs = Math.max(0, breaker.openUntil - nowMs);
  return { open: openForMs > 0, failures: breaker.failures, openForMs };
}

/** Runs one router turn collecting model telemetry. Returns the result and the calls made. */
export async function runWithRouterTurn<T>(fn: () => Promise<T>): Promise<{ result: T; calls: ModelCallRecord[]; skipped: number }> {
  const ctx: TurnCtx = { calls: [], skipped: 0 };
  const result = await als.run(ctx, fn);
  return { result, calls: ctx.calls, skipped: ctx.skipped };
}

export function inRouterTurn(): boolean {
  return als.getStore() !== undefined;
}

/** May a model call be made right now? Always true outside a router turn. */
export function modelCallAllowed(nowMs: number = Date.now()): boolean {
  const ctx = als.getStore();
  if (!ctx) return true;
  if (nowMs < breaker.openUntil) {
    ctx.skipped += 1;
    return false;
  }
  return true;
}

/** Records a model call (router turns only) and feeds the breaker. */
export function recordModelCall(call: ModelCallRecord, nowMs: number = Date.now()): void {
  const ctx = als.getStore();
  if (!ctx) return;
  ctx.calls.push(call);
  if (call.ok) {
    breaker.failures = 0;
    return;
  }
  breaker.failures += 1;
  if (breaker.failures >= BREAKER_FAILURES && nowMs >= breaker.openUntil) {
    breaker.openUntil = nowMs + BREAKER_OPEN_MS;
    console.warn('[wa-router] safe_mode_on', { failures: breaker.failures, openMs: BREAKER_OPEN_MS });
  }
}

export function summarizeCalls(calls: ModelCallRecord[]): {
  modelCalls: number;
  modelFailures: number;
  tokensIn: number;
  tokensOut: number;
  modelMs: number;
  byLabel: Record<string, number>;
} {
  const byLabel: Record<string, number> = {};
  let tokensIn = 0;
  let tokensOut = 0;
  let modelMs = 0;
  let modelFailures = 0;
  for (const c of calls) {
    byLabel[c.label] = (byLabel[c.label] ?? 0) + 1;
    tokensIn += c.tokensIn ?? 0;
    tokensOut += c.tokensOut ?? 0;
    modelMs += c.ms;
    if (!c.ok) modelFailures += 1;
  }
  return { modelCalls: calls.length, modelFailures, tokensIn, tokensOut, modelMs, byLabel };
}
