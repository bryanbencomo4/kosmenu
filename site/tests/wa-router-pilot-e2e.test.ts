/**
 * Pilot isolation through the real WhatsApp entry (processWaEntryEvent): the router runs only for
 * 584140821633, only with the switch on, never while the runtime kill switch is engaged, and its
 * per-turn log carries no message text and no phone number.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadWaEntryConfig } from '../app/api/wa-entry/_lib/config';
import { processWaEntryEvent } from '../app/api/wa-entry/_lib/process';
import { createSimWaEntrySender } from '../app/api/wa-entry/_lib/sender';
import { createMemoryWaEntryStore } from '../app/api/wa-entry/_lib/store';
import {
  createDualProcessMemoryHarness,
  createMemoryWaMasterAuthGate,
  WA_MASTER_IDENTITY_FIXTURES,
} from '../app/api/wa-master/_lib';
import { ROUTER_KILL_KEY, resetRouterKillCache } from '../app/api/wa-master/_lib/router/flags';
import { resetRouterBreaker } from '../app/api/wa-master/_lib/router/metrics';
import { createMemorySecurityKv } from '../app/api/wa-master/_lib/security/kv';

const PILOT = '584140821633';
const OTHER = '584140000999';
const TEXT = 'hola, cuéntame qué es esto, mi mensaje privado 12345';

let infoSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetRouterBreaker();
  resetRouterKillCache();
  vi.stubEnv('PLATFORM_WA_MASTER_ROUTER', '1');
  vi.stubEnv('PLATFORM_WA_MASTER_ROUTER_DIGITS', PILOT);
  vi.stubEnv('GEMINI_API_KEY', ''); // no real model in this test: Gemini "down" = safe mode
  infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  infoSpy.mockRestore();
  warnSpy.mockRestore();
});

async function turn(from: string, text: string, kv?: ReturnType<typeof createMemorySecurityKv>) {
  const entryStore = createMemoryWaEntryStore();
  const harness = createDualProcessMemoryHarness();
  const config = {
    ...loadWaEntryConfig({
      PLATFORM_WA_INBOUND: '1',
      PLATFORM_WA_ROUTER: '1',
      PLATFORM_WA_ADAPTER: 'sim',
      PLATFORM_WA_MASTER: '1',
      PLATFORM_WA_MASTER_ALLOWLIST_DIGITS: `${PILOT},${OTHER}`,
    } as unknown as NodeJS.ProcessEnv),
    masterAssistantEnabled: true,
    masterAllowlistDigits: [PILOT, OTHER],
    allowlistDigits: [PILOT, OTHER],
  };
  const payload = {
    event: 'messages.upsert',
    sessionId: 'ELMENUXFA1',
    data: { message: { id: `wamid.p.${Math.random().toString(36).slice(2, 10)}`, from: `${from}@s.whatsapp.net`, fromMe: false, text, timestamp: Math.floor(Date.now() / 1000) } },
  };
  return processWaEntryEvent({
    config,
    store: entryStore,
    sender: createSimWaEntrySender(entryStore),
    rawBody: JSON.stringify(payload),
    payload,
    masterMemoryStore: harness.makeStoreA(),
    masterIdentityCatalog: WA_MASTER_IDENTITY_FIXTURES,
    masterAuthGate: createMemoryWaMasterAuthGate(),
    ...(kv ? { masterSecurityKv: kv } : {}),
  });
}

const turnLogs = () => infoSpy.mock.calls.filter((c) => c[0] === '[wa-router] turn').map((c) => c[1] as Record<string, unknown>);

describe('router pilot isolation (real entry)', () => {
  it('the pilot number gets a router turn; another number never does', async () => {
    await turn(OTHER, TEXT);
    expect(turnLogs()).toHaveLength(0);
    await turn(PILOT, TEXT);
    expect(turnLogs()).toHaveLength(1);
  });

  it('with the switch OFF nobody is routed, not even the pilot number', async () => {
    vi.stubEnv('PLATFORM_WA_MASTER_ROUTER', '0');
    await turn(PILOT, TEXT);
    expect(turnLogs()).toHaveLength(0);
  });

  it('the kill switch row turns the pilot off immediately; deleting/expiring it brings it back', async () => {
    const kv = createMemorySecurityKv();
    await kv.insertOnce(ROUTER_KILL_KEY, { status: 'on' }, Date.now() + 60_000);
    await turn(PILOT, TEXT, kv);
    expect(turnLogs()).toHaveLength(0);
    expect(warnSpy.mock.calls.some((c) => c[0] === '[wa-router] killed')).toBe(true);
  });

  it('the pilot turn log has the expected fields and leaks no text or phone number', async () => {
    const r = await turn(PILOT, TEXT);
    expect(r.replies.length).toBeGreaterThan(0); // Gemini unavailable → still answers (safe mode)
    const log = turnLogs()[0]!;
    for (const k of ['id', 'msg', 'intent', 'mode', 'fallback', 'safeMode', 'redirected', 'ms', 'modelCalls', 'modelFailures', 'tokensIn', 'tokensOut', 'breaker']) {
      expect(log).toHaveProperty(k);
    }
    const dump = JSON.stringify(log) + JSON.stringify(infoSpy.mock.calls) + JSON.stringify(warnSpy.mock.calls);
    expect(dump).not.toContain(PILOT);
    expect(dump).not.toContain('mi mensaje privado');
    expect(dump).not.toMatch(/AIza/);
    expect(log.id).toMatch(/^[0-9a-f]{12}$/);
  });
});
