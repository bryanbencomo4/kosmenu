/**
 * A person who sends many messages in a row gets ONE answer to what they said, not one per message,
 * and a hard ceiling stops anything that still gets through.
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { loadWaEntryConfig } from '../app/api/wa-entry/_lib/config';
import {
  FLOOD_MAX_PER_MINUTE,
  burstOptionsFromEnv,
  coalesceBurst,
  floodVerdict,
  joinBurstTexts,
  resetBurstState,
  withSenderTurn,
} from '../app/api/wa-entry/_lib/burst';
import { processWaEntryEvent } from '../app/api/wa-entry/_lib/process';
import { createSimWaEntrySender } from '../app/api/wa-entry/_lib/sender';
import { createMemoryWaEntryStore } from '../app/api/wa-entry/_lib/store';
import { createMemoryWaMasterStore, WA_MASTER_IDENTITY_FIXTURES } from '../app/api/wa-master/_lib';

const PILOT = '584140821633';

beforeEach(() => resetBurstState());

describe('joinBurstTexts', () => {
  it('joins what was said, in order, without repeating', () => {
    expect(joinBurstTexts(['quiero cambiar mi tasa', 'me ayudas?', 'me ayudas?'])).toBe('quiero cambiar mi tasa. me ayudas');
  });
  it('a last message that is only a menu choice stands alone', () => {
    expect(joinBurstTexts(['hola', 'quiero comer', '2'])).toBe('2');
    expect(joinBurstTexts(['hola', '0'])).toBe('0');
  });
  it('a flood never becomes a giant text', () => {
    const many = Array.from({ length: 500 }, (_, i) => `mensaje numero ${i} con bastante texto de relleno`);
    expect(joinBurstTexts(many).length).toBeLessThanOrEqual(700);
  });
});

describe('coalesceBurst', () => {
  function clock() {
    let t = 1_000_000;
    return { now: () => t, advance: (ms: number) => { t += ms; } };
  }

  it('the first message after a quiet period is answered at once, with no wait', async () => {
    const c = clock();
    let slept = 0;
    const v = await coalesceBurst('a', 'hola', { gapMs: 8000, quietMs: 2500, maxWaitMs: 12000, now: c.now, sleep: async (ms) => { slept += ms; } });
    expect(v).toEqual({ go: true, text: 'hola', merged: 1 });
    expect(slept).toBe(0);
  });

  it('ten messages in a row produce one more answer, carrying all of them', async () => {
    const c = clock();
    const opts = { gapMs: 8000, quietMs: 2500, maxWaitMs: 12000, now: c.now, sleep: () => new Promise<void>((r) => setTimeout(r, 30)) };
    const first = await coalesceBurst('b', 'hola', opts);
    expect(first.go).toBe(true);
    const verdicts = await Promise.all(
      Array.from({ length: 10 }, (_, i) => {
        c.advance(200);
        return coalesceBurst('b', `mensaje ${i + 1}`, opts);
      }),
    );
    const answering = verdicts.filter((v) => v.go);
    expect(answering).toHaveLength(1);
    const winner = answering[0] as { go: true; text: string; merged: number };
    expect(winner.merged).toBe(10);
    expect(winner.text).toContain('mensaje 1');
    expect(winner.text).toContain('mensaje 10');
  });

  it('a long stream still gets an answer (max wait)', async () => {
    const c = clock();
    const opts = { gapMs: 8000, quietMs: 2500, maxWaitMs: 12000, now: c.now, sleep: async () => { c.advance(2500); } };
    await coalesceBurst('c', 'hola', opts);
    // A message every 2 s for a minute: someone must answer before the stream ends.
    const results: boolean[] = [];
    for (let i = 0; i < 30; i += 1) {
      const p = coalesceBurst('c', `m${i}`, opts);
      c.advance(2000);
      results.push((await p).go);
    }
    expect(results.some(Boolean)).toBe(true);
  });

  it('turns of the same sender never overlap', async () => {
    const order: string[] = [];
    const slow = withSenderTurn('d', async () => {
      order.push('a:start');
      await new Promise((r) => setTimeout(r, 40));
      order.push('a:end');
    });
    const quick = withSenderTurn('d', async () => {
      order.push('b:start');
      order.push('b:end');
    });
    await Promise.all([slow, quick]);
    expect(order).toEqual(['a:start', 'a:end', 'b:start', 'b:end']);
  });
});

describe('floodVerdict / options', () => {
  it('limits after the per-minute ceiling and clears when the window passes', () => {
    const now = 10_000_000;
    const recent = Array.from({ length: FLOOD_MAX_PER_MINUTE }, (_, i) => now - 1000 * i);
    expect(floodVerdict(recent, now)).toEqual({ limited: true, window: 'minute' });
    expect(floodVerdict(recent, now + 61_000).limited).toBe(false);
    expect(floodVerdict([now - 1000], now).limited).toBe(false);
  });
  it('is off under Vitest and when the quiet window is set to 0', () => {
    expect(burstOptionsFromEnv({ VITEST: 'true' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(burstOptionsFromEnv({ PLATFORM_WA_BURST_QUIET_MS: '0' } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(burstOptionsFromEnv({} as unknown as NodeJS.ProcessEnv)?.quietMs).toBe(2500);
  });
});

describe('the WhatsApp entry with burst control on', () => {
  const config = {
    ...loadWaEntryConfig({
      PLATFORM_WA_INBOUND: '1',
      PLATFORM_WA_ROUTER: '1',
      PLATFORM_WA_ADAPTER: 'sim',
      PLATFORM_WA_MASTER: '1',
      PLATFORM_WA_MASTER_ALLOWLIST_DIGITS: PILOT,
    } as unknown as NodeJS.ProcessEnv),
    masterAssistantEnabled: true,
    masterAllowlistDigits: [PILOT],
    allowlistDigits: [PILOT],
  };

  function harness() {
    const store = createMemoryWaEntryStore();
    const memory = createMemoryWaMasterStore();
    const send = (text: string) => {
      const payload = {
        event: 'messages.upsert',
        sessionId: 'ELMENUXFA1',
        data: { message: { id: `wamid.burst.${Math.random().toString(36).slice(2, 10)}`, from: `${PILOT}@s.whatsapp.net`, fromMe: false, text, timestamp: Math.floor(Date.now() / 1000) } },
      };
      return processWaEntryEvent({
        config,
        store,
        sender: createSimWaEntrySender(store),
        rawBody: JSON.stringify(payload),
        payload,
        masterMemoryStore: memory,
        masterIdentityCatalog: WA_MASTER_IDENTITY_FIXTURES,
        burst: { gapMs: 8000, quietMs: 40, maxWaitMs: 5000 },
      });
    };
    return { send };
  }

  it('eight messages sent at once get two answers at most, and the last one answers all of them', async () => {
    const { send } = harness();
    const texts = ['hola', 'quiero cambiar mi tasa', 'me ayudas', 'ok', 'info', 'que haces', 'hola', 'ayuda'];
    const results = await Promise.all(texts.map((t, i) => new Promise<Awaited<ReturnType<typeof send>>>((resolve) => setTimeout(() => resolve(send(t)), i * 5))));
    const replies = results.flatMap((r) => r.replies);
    expect(replies.length).toBeGreaterThan(0);
    expect(replies.length).toBeLessThanOrEqual(2);
    expect(results.filter((r) => r.reason === 'coalesced_into_next').length).toBeGreaterThanOrEqual(5);
  });

  it('after the per-minute ceiling the assistant goes quiet instead of answering forever', async () => {
    const { send } = harness();
    const outcomes: string[] = [];
    for (const t of ['hola', 'ayuda', 'info', 'que haces', 'hola buenas noches', 'me ayudas', 'ayuda', 'info']) {
      const r = await send(t);
      outcomes.push(r.action === 'replied' ? 'replied' : r.reason);
    }
    expect(outcomes.filter((o) => o === 'replied')).toHaveLength(FLOOD_MAX_PER_MINUTE);
    expect(outcomes.slice(FLOOD_MAX_PER_MINUTE).every((o) => o === 'rate_limited')).toBe(true);
  });
});
