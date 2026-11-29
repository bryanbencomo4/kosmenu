/**
 * Persistence + allowlist isolation for QA WA captures (no real WA / Gemini).
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildQaWaCapture,
  qaWaCaptureEnabled,
  setQaWaCaptureStoreForTests,
  tryCaptureQaWaTurn,
} from '../../app/api/_lib/qa-wa-capture';
import {
  assertPreviewSupabaseForCaptures,
  createMemoryQaWaCaptureStore,
  qaWaCapturePersistAllowed,
  QA_CAP_TTL_MS,
} from '../../app/api/_lib/qa-wa-capture-store';
import { isPlatformWaAutoReplyAllowed } from '../../app/api/wa-entry/_lib/auto-reply-policy';
import { isAllowlisted, loadWaEntryConfig } from '../../app/api/wa-entry/_lib/config';
import { routerActiveFor } from '../../app/api/wa-master/_lib/router/flags';
import { loadWaMasterConfig } from '../../app/api/wa-master/_lib/config';

const PILOT = '584140821633';
const OTHER = '584199900099';

afterEach(() => {
  setQaWaCaptureStoreForTests(null);
});

describe('qa capture persist gates', () => {
  it('does not activate when QA_WA_CAPTURE unset', () => {
    expect(qaWaCaptureEnabled({ QA_ISOLATION_MODE: '1', VERCEL_ENV: 'preview' })).toBe(false);
    expect(
      tryCaptureQaWaTurn({
        fromDigits: PILOT,
        userMessage: 'hola',
        assistantReply: 'hi',
        env: { QA_ISOLATION_MODE: '1', VERCEL_ENV: 'preview' },
      }),
    ).toBeNull();
  });

  it('blocks persist on production vercel env', () => {
    expect(
      qaWaCapturePersistAllowed({
        QA_WA_CAPTURE: '1',
        QA_ISOLATION_MODE: '1',
        VERCEL_ENV: 'production',
      }),
    ).toBe(false);
  });

  it('allows persist only preview + isolation + capture', () => {
    expect(
      qaWaCapturePersistAllowed({
        QA_WA_CAPTURE: '1',
        QA_ISOLATION_MODE: '1',
        VERCEL_ENV: 'preview',
      }),
    ).toBe(true);
  });

  it('refuses production supabase ref', () => {
    expect(() =>
      assertPreviewSupabaseForCaptures('https://mavjkoqhtdxvafmtlton.supabase.co'),
    ).toThrow(/production/);
  });

  it('memory store dedupes by captureId and respects TTL constant', async () => {
    expect(QA_CAP_TTL_MS).toBe(14 * 24 * 60 * 60 * 1000);
    const store = createMemoryQaWaCaptureStore();
    setQaWaCaptureStoreForTests(store);
    const turn = buildQaWaCapture({
      fromDigits: PILOT,
      userMessage: 'busco pizza',
      assistantReply: 'ok',
      assistant: 'wa_master',
      source: 'fixture',
    });
    expect(await store.put(turn)).toBe(true);
    expect(await store.put(turn)).toBe(false);
    const listed = await store.listSince(0);
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed[0])).not.toContain(PILOT);
  });
});

describe('allowlist fail-closed (no hardcoded phones)', () => {
  it('auto-reply rejects everyone without explicit env list', () => {
    expect(isPlatformWaAutoReplyAllowed(PILOT, {})).toBe(false);
    expect(isPlatformWaAutoReplyAllowed(OTHER, {})).toBe(false);
  });

  it('auto-reply exact match only', () => {
    const env = { PLATFORM_WA_AUTO_REPLY_DIGITS: PILOT } as NodeJS.ProcessEnv;
    expect(isPlatformWaAutoReplyAllowed(PILOT, env)).toBe(true);
    expect(isPlatformWaAutoReplyAllowed(OTHER, env)).toBe(false);
  });

  it('router digits empty by default ⇒ inactive even if enabled flag imagined', () => {
    const c = loadWaMasterConfig({} as NodeJS.ProcessEnv);
    expect(c.routerDigits).toEqual([]);
    expect(routerActiveFor({ routerEnabled: true, routerDigits: [] }, PILOT)).toBe(false);
  });

  it('wa-entry enforce allowlist empty ⇒ refuse all', () => {
    const cfg = loadWaEntryConfig({
      PLATFORM_WA_ENFORCE_ALLOWLIST: '1',
      PLATFORM_WA_ALLOWLIST_DIGITS: '',
    } as unknown as NodeJS.ProcessEnv);
    expect(isAllowlisted(cfg, PILOT)).toBe(false);
    expect(isAllowlisted(cfg, OTHER)).toBe(false);
  });

  it('wa-entry enforce off + empty allowlist ⇒ still refuse all (no public fallback)', () => {
    const cfg = loadWaEntryConfig({
      PLATFORM_WA_ENFORCE_ALLOWLIST: '0',
      PLATFORM_WA_ALLOWLIST_DIGITS: '',
      PLATFORM_WA_ADAPTER: 'sim',
    } as unknown as NodeJS.ProcessEnv);
    expect(isAllowlisted(cfg, PILOT)).toBe(false);
    expect(isAllowlisted(cfg, OTHER)).toBe(false);
  });

  it('wa-entry allowlist exact match', () => {
    const cfg = loadWaEntryConfig({
      PLATFORM_WA_ENFORCE_ALLOWLIST: '1',
      PLATFORM_WA_ALLOWLIST_DIGITS: PILOT,
    } as unknown as NodeJS.ProcessEnv);
    expect(isAllowlisted(cfg, PILOT)).toBe(true);
    expect(isAllowlisted(cfg, OTHER)).toBe(false);
  });
});
