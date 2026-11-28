/**
 * Router pilot safety: safe mode (breaker), runtime kill switch, per-turn telemetry. None of it may
 * affect anyone outside a router turn.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { geminiRouterInterpret } from '../app/api/wa-master/_lib/router/gemini-interpret';
import { ROUTER_KILL_KEY, resetRouterKillCache, routerKilled } from '../app/api/wa-master/_lib/router/flags';
import {
  BREAKER_FAILURES,
  modelCallAllowed,
  recordModelCall,
  resetRouterBreaker,
  routerBreakerState,
  runWithRouterTurn,
  summarizeCalls,
  type ModelCallRecord,
} from '../app/api/wa-master/_lib/router/metrics';
import { createMemorySecurityKv, type WaSecurityKv } from '../app/api/wa-master/_lib/security/kv';

const fail = (label = 'interpret'): ModelCallRecord => ({ label, model: 'm', ms: 5, tokensIn: null, tokensOut: null, ok: false, status: 503 });
const ok = (label = 'interpret'): ModelCallRecord => ({ label, model: 'm', ms: 5, tokensIn: 100, tokensOut: 10, ok: true, status: 200 });

beforeEach(() => {
  resetRouterBreaker();
  resetRouterKillCache();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('safe mode (circuit breaker)', () => {
  it('opens after consecutive failures, only inside a router turn', async () => {
    await runWithRouterTurn(async () => {
      for (let i = 0; i < BREAKER_FAILURES; i++) recordModelCall(fail());
    });
    expect(routerBreakerState().open).toBe(true);
    // A router turn is now short-circuited…
    const { result, skipped } = await runWithRouterTurn(async () => modelCallAllowed());
    expect(result).toBe(false);
    expect(skipped).toBe(1);
    // …but anyone outside a router turn is untouched.
    expect(modelCallAllowed()).toBe(true);
  });

  it('a success resets the failure count; the window closes by itself', async () => {
    await runWithRouterTurn(async () => {
      recordModelCall(fail());
      recordModelCall(fail());
      recordModelCall(ok());
      recordModelCall(fail());
    });
    expect(routerBreakerState().open).toBe(false);
    await runWithRouterTurn(async () => {
      for (let i = 0; i < BREAKER_FAILURES; i++) recordModelCall(fail(), 1_000);
    });
    expect(routerBreakerState(1_000).open).toBe(true);
    expect(routerBreakerState(1_000 + 121_000).open).toBe(false);
  });

  it('once open, the router model is not even called (no timeouts added to messages)', async () => {
    const fetchMock = vi.fn(async () => new Response('boom', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const env = { GEMINI_API_KEY: 'test-key-not-real', PLATFORM_WA_MASTER_ROUTER_MODEL: '1' } as unknown as NodeJS.ProcessEnv;
    const input = { text: 'cambia el precio', items: [], lastAssistant: null, shops: ['X'] };
    const calls: number[] = [];
    for (let i = 0; i < 4; i++) {
      const { result } = await runWithRouterTurn(() => geminiRouterInterpret(input, env));
      expect(result).toBeNull(); // failure → null → deterministic rules (previous behaviour)
      calls.push(fetchMock.mock.calls.length);
    }
    expect(routerBreakerState().open).toBe(true);
    const before = fetchMock.mock.calls.length;
    await runWithRouterTurn(() => geminiRouterInterpret(input, env));
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  it('outside a router turn the model call is never blocked or recorded', async () => {
    const fetchMock = vi.fn(async () => new Response('boom', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const env = { GEMINI_API_KEY: 'test-key-not-real' } as unknown as NodeJS.ProcessEnv;
    const input = { text: 'hola', items: [], lastAssistant: null, shops: ['X'] };
    for (let i = 0; i < 5; i++) await geminiRouterInterpret(input, env);
    expect(routerBreakerState().failures).toBe(0);
    expect(routerBreakerState().open).toBe(false);
  });
});

describe('telemetry', () => {
  it('summarises calls without any text', () => {
    const s = summarizeCalls([ok('interpret'), ok('compose'), fail('compose')]);
    expect(s).toMatchObject({ modelCalls: 3, modelFailures: 1, tokensIn: 200, tokensOut: 20 });
    expect(s.byLabel).toEqual({ interpret: 1, compose: 2 });
    expect(JSON.stringify(s)).not.toMatch(/key|text|reply/i);
  });
});

describe('runtime kill switch', () => {
  const now = 1_000_000;
  it('router stays on when no kill row exists', async () => {
    const kv = createMemorySecurityKv();
    expect(await routerKilled(kv, now)).toEqual({ killed: false, reason: null });
  });

  it('a kill row turns it off at once (cache aside), and an expired row does not', async () => {
    const kv = createMemorySecurityKv();
    await kv.insertOnce(ROUTER_KILL_KEY, { status: 'on' }, now + 3_600_000);
    expect((await routerKilled(kv, now)).killed).toBe(true);
    resetRouterKillCache();
    expect((await routerKilled(kv, now + 3_600_001)).killed).toBe(false);
  });

  it('a row with expiry 0 is permanent until deleted', async () => {
    const kv = createMemorySecurityKv();
    await kv.insertOnce(ROUTER_KILL_KEY, { status: 'on' }, 0);
    expect((await routerKilled(kv, now)).killed).toBe(true);
  });

  it('fails closed: if the check errors, the router is off for that turn', async () => {
    const broken: WaSecurityKv = {
      insertOnce: async () => true,
      claim: async () => false,
      get: async () => {
        throw new Error('db down');
      },
    };
    expect(await routerKilled(broken, now)).toEqual({ killed: true, reason: 'check_failed' });
  });

  it('no durable store wired (tests/local) → not killed', async () => {
    expect((await routerKilled(undefined, now)).killed).toBe(false);
  });
});
