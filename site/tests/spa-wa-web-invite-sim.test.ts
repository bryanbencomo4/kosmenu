/**
 * Sim-only validation of Spa WA → web invite (no Wasender, no real queue).
 * Comercio comes ONLY from injected session binding; SITE_URL fails closed in QA.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadWaEntryConfig } from '../app/api/wa-entry/_lib/config';
import { processWaEntryEvent } from '../app/api/wa-entry/_lib/process';
import { createSimWaEntrySender } from '../app/api/wa-entry/_lib/sender';
import { createMemoryWaEntryStore } from '../app/api/wa-entry/_lib/store';
import {
  createMemoryWaMasterAuthGate,
  createMemoryWaMasterStore,
  WA_MASTER_IDENTITY_FIXTURES,
} from '../app/api/wa-master/_lib';
import { createEmptyMemory } from '../app/api/wa-master/_lib/memory';
import { resolveAssistantServiceConfig } from '../app/api/chat/_lib/assistant-service-config';
import type { SpaWaWebInviteTarget } from '../app/api/wa-master/_lib/spa-wa-web-invite';

const PILOT = '584140821633';
const SPA_ID = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const SPA_SLUG = 'qa-chatbot-2026-trueno';
const SPA_SESSION = 'ELMENUXFA1-SIM-SPA-INVITE';
const SPA_WELCOME =
  'Bienvenido a nuestro spa. ¿Qué ritual o masaje te gustaría conocer?';
const PREVIEW_ORIGIN = 'https://preview.example.test';

const loadSpaWaWebInviteTarget = vi.fn();

vi.mock('../app/api/wa-master/_lib/load-spa-wa-web-invite', () => ({
  loadSpaWaWebInviteTarget: (...args: unknown[]) =>
    loadSpaWaWebInviteTarget(...args),
}));

// Avoid server-only DB loader; sim injects spaWaResolveComercioFromSession.
vi.mock('../app/api/wa-master/_lib/load-wa-session-comercio-binding', () => ({
  loadComercioIdFromWaSessionBinding: async () => null,
  loadWaSessionBindingForComercio: async () => ({ ok: true, binding: null }),
  upsertWaSessionBindingForComercio: async () => ({
    ok: false,
    error: 'sim',
    status: 503,
  }),
  deleteWaSessionBindingForComercio: async () => ({
    ok: false,
    error: 'sim',
    status: 503,
  }),
}));

function spaTarget(
  overrides?: Partial<SpaWaWebInviteTarget>,
): SpaWaWebInviteTarget {
  return {
    comercioId: SPA_ID,
    slug: SPA_SLUG,
    nombre: 'Piedra Luna Calm',
    config: resolveAssistantServiceConfig({
      assistant_operation_template: 'spa',
      assistant_welcome_message: SPA_WELCOME,
      assistant_enabled_components: [
        'business_info',
        'catalog',
        'wa_web_invite',
      ],
    }),
    ...overrides,
  };
}

function spaTargetInviteOff(): SpaWaWebInviteTarget {
  return spaTarget({
    config: resolveAssistantServiceConfig({
      assistant_operation_template: 'spa',
      assistant_welcome_message: SPA_WELCOME,
      assistant_enabled_components: ['business_info', 'catalog'],
    }),
  });
}

describe('spa wa_web_invite sim adapter', () => {
  beforeEach(() => {
    loadSpaWaWebInviteTarget.mockReset();
    process.env.PLATFORM_WA_AUTO_REPLY_DIGITS = PILOT;
    process.env.VITEST = 'true';
    delete process.env.SITE_URL;
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.NEXT_PUBLIC_PUBLIC_SITE_URL;
  });

  async function runTurn(opts: {
    text: string;
    memorySeed?: ReturnType<typeof createEmptyMemory>;
    siteUrl?: string | null;
    from?: string;
    sessionId?: string;
    /** null = unbound session; string = mapped comercio */
    boundComercioId?: string | null;
  }) {
    const entryStore = createMemoryWaEntryStore();
    const from = opts.from || PILOT;
    const memMap = new Map<string, ReturnType<typeof createEmptyMemory>>();
    if (opts.memorySeed) memMap.set(from, opts.memorySeed);
    const mem = createMemoryWaMasterStore(memMap);
    const auth = createMemoryWaMasterAuthGate();
    const sessionId = opts.sessionId || SPA_SESSION;

    const env: NodeJS.ProcessEnv = {
      PLATFORM_WA_INBOUND: '1',
      PLATFORM_WA_ROUTER: '1',
      PLATFORM_WA_ADAPTER: 'sim',
      PLATFORM_WA_ALLOW_REAL_WASENDER: '0',
      PLATFORM_WA_MASTER: '1',
      PLATFORM_WA_MASTER_ALLOWLIST_DIGITS: PILOT,
      PLATFORM_WA_AUTO_REPLY_DIGITS: PILOT,
      PLATFORM_WA_CHATBOT_SIMULATE_GEMINI: '1',
      CHATBOT_SIMULATE_GEMINI: '1',
      VITEST: 'true',
      QA_ISOLATION_MODE: '1',
    };

    if (opts.siteUrl) {
      env.SITE_URL = opts.siteUrl;
      env.NEXT_PUBLIC_SITE_URL = opts.siteUrl;
      process.env.SITE_URL = opts.siteUrl;
      process.env.NEXT_PUBLIC_SITE_URL = opts.siteUrl;
    } else {
      delete env.SITE_URL;
      delete env.NEXT_PUBLIC_SITE_URL;
      delete process.env.SITE_URL;
      delete process.env.NEXT_PUBLIC_SITE_URL;
    }

    const config = {
      ...loadWaEntryConfig(env),
      masterAssistantEnabled: true,
      masterAllowlistDigits: [PILOT],
      allowlistDigits: [PILOT],
      adapter: 'sim' as const,
    };

    const payload = {
      event: 'messages.upsert',
      sessionId,
      data: {
        message: {
          id: `wamid.sim.spa.${Math.random().toString(36).slice(2, 10)}`,
          from: `${from}@s.whatsapp.net`,
          fromMe: false,
          text: opts.text,
          timestamp: Math.floor(Date.now() / 1000),
        },
      },
    };

    const bound =
      opts.boundComercioId === undefined ? SPA_ID : opts.boundComercioId;

    const result = await processWaEntryEvent({
      config,
      store: entryStore,
      sender: createSimWaEntrySender(entryStore),
      rawBody: JSON.stringify(payload),
      payload,
      masterMemoryStore: mem,
      masterIdentityCatalog: WA_MASTER_IDENTITY_FIXTURES,
      masterAuthGate: auth,
      masterOrchestratorDeps: {
        forceSimulateAgent: true,
      },
      spaWaResolveComercioFromSession: async (sid) => {
        if (!bound) return null;
        if (String(sid || '').trim() !== sessionId) return null;
        return bound;
      },
    });

    return { result, mem, outbound: entryStore.snapshot().outbound };
  }

  it('1) Spa mapped by session: welcome + preview /v/{slug}/chat', async () => {
    loadSpaWaWebInviteTarget.mockResolvedValue(spaTarget());
    const memory = createEmptyMemory(PILOT, Date.now(), 86_400_000);
    // Memory must NOT be used to resolve commerce — leave selectedComercioId empty.

    const { result } = await runTurn({
      text: 'Hola',
      memorySeed: memory,
      siteUrl: PREVIEW_ORIGIN,
      boundComercioId: SPA_ID,
    });

    expect(result.action).toBe('replied');
    const text = result.replies.map((r) => r.text).join('\n');
    expect(text).toContain(SPA_WELCOME);
    expect(text).toContain(`${PREVIEW_ORIGIN}/v/${SPA_SLUG}/chat`);
    expect(text.toLowerCase()).toMatch(/no confirma agenda/);
    expect(loadSpaWaWebInviteTarget).toHaveBeenCalledWith(SPA_ID);
    expect(text).not.toMatch(/trycloudflare|loca\.lt|serveo|elmenuxfa\.com/i);
  });

  it('2) later message in same session does not duplicate the invite', async () => {
    loadSpaWaWebInviteTarget.mockResolvedValue(spaTarget());
    const memory = createEmptyMemory(PILOT, Date.now(), 86_400_000);

    const first = await runTurn({
      text: 'Hola',
      memorySeed: memory,
      siteUrl: PREVIEW_ORIGIN,
      boundComercioId: SPA_ID,
    });
    expect(first.result.action).toBe('replied');
    expect(first.result.replies[0]?.text).toContain('/chat');

    const saved = await first.mem.get(PILOT);
    expect(saved?.summary.spaWaWebInviteSentFor).toBe(SPA_ID);

    loadSpaWaWebInviteTarget.mockClear();
    loadSpaWaWebInviteTarget.mockResolvedValue(spaTarget());

    const second = await runTurn({
      text: 'Quiero un masaje',
      memorySeed: saved!,
      siteUrl: PREVIEW_ORIGIN,
      boundComercioId: SPA_ID,
    });
    expect(second.result.action).toBe('replied');
    const text2 = second.result.replies.map((r) => r.text).join('\n');
    expect(text2).not.toContain(SPA_WELCOME);
    expect(text2).not.toMatch(
      new RegExp(`preview\\.example\\.test/v/${SPA_SLUG}/chat`),
    );
  });

  it('3a) component off → no invite', async () => {
    loadSpaWaWebInviteTarget.mockResolvedValue(spaTargetInviteOff());
    const memory = createEmptyMemory(PILOT, Date.now(), 86_400_000);

    const { result } = await runTurn({
      text: 'Hola',
      memorySeed: memory,
      siteUrl: PREVIEW_ORIGIN,
      boundComercioId: SPA_ID,
    });
    expect(result.action).toBe('replied');
    const text = result.replies.map((r) => r.text).join('\n');
    expect(text).not.toContain(SPA_WELCOME);
    expect(text).not.toContain(`/v/${SPA_SLUG}/chat`);
  });

  it('3b) no session→comercio association → loader never called, no invite', async () => {
    loadSpaWaWebInviteTarget.mockResolvedValue(spaTarget());
    const memory = createEmptyMemory(PILOT, Date.now(), 86_400_000);
    // Even if memory had a commerce, invite must ignore it.
    memory.summary.selectedComercioId = SPA_ID;

    const { result } = await runTurn({
      text: 'Hola',
      memorySeed: memory,
      siteUrl: PREVIEW_ORIGIN,
      boundComercioId: null,
    });
    expect(result.action).toBe('replied');
    expect(loadSpaWaWebInviteTarget).not.toHaveBeenCalled();
    const text = result.replies.map((r) => r.text).join('\n');
    expect(text).not.toContain(`/v/${SPA_SLUG}/chat`);
  });

  it('4) restaurant path unchanged (no spa invite copy/link)', async () => {
    loadSpaWaWebInviteTarget.mockResolvedValue(null);
    const memory = createEmptyMemory(PILOT, Date.now(), 86_400_000);

    const { result } = await runTurn({
      text: 'Hola, quiero información',
      memorySeed: memory,
      siteUrl: PREVIEW_ORIGIN,
      boundComercioId: null,
    });
    expect(result.action).toBe('replied');
    const text = result.replies.map((r) => r.text).join('\n');
    expect(text).toMatch(/menú digital|pedir comida|comida para pedir|restaurantes/i);
    expect(text).not.toContain('Piedra Luna Calm');
    expect(text).not.toContain(SPA_WELCOME);
    expect(text).not.toMatch(/\/v\/qa-chatbot-2026-trueno\/chat/);
  });

  it('5) missing preview SITE_URL → fail closed (no prod elmenuxfa link)', async () => {
    loadSpaWaWebInviteTarget.mockResolvedValue(spaTarget());
    const memory = createEmptyMemory(PILOT, Date.now(), 86_400_000);

    const { result } = await runTurn({
      text: 'Hola',
      memorySeed: memory,
      siteUrl: null,
      boundComercioId: SPA_ID,
    });
    expect(result.action).toBe('replied');
    const text = result.replies.map((r) => r.text).join('\n');
    expect(text).not.toContain(`https://elmenuxfa.com/v/${SPA_SLUG}/chat`);
    expect(text).not.toContain(SPA_WELCOME);
    expect(text).not.toContain(`/v/${SPA_SLUG}/chat`);
  });
});
