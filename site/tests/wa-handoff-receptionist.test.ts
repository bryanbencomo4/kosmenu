import { describe, expect, it } from 'vitest';

import {
  buildWaHandoffUrl,
  createMemoryWaHandoffStore,
  detectCommercialIntentFromText,
  hashWaHandoffDigits,
} from '../app/api/_lib/wa-handoff';
import { buildProspectPitch } from '../app/_lib/commercial-intent';
import { loadWaMasterConfig } from '../app/api/wa-master/_lib/config';
import { resolveWaMasterIdentity } from '../app/api/wa-master/_lib/identity';
import { createEmptyMemory } from '../app/api/wa-master/_lib/memory';
import { runWaMasterOrchestrator } from '../app/api/wa-master/_lib/orchestrator';

const PILOT = '584140821633';

function masterCfg(extra: Record<string, string> = {}) {
  return loadWaMasterConfig({
    PLATFORM_WA_MASTER: '1',
    PLATFORM_WA_MASTER_RECEPTIONIST: '1',
    PLATFORM_WA_MASTER_ALLOW_GEMINI: '0',
    PLATFORM_WA_MASTER_SIMULATE: '1',
    PLATFORM_WA_BUSINESS_ASSISTANT_URL: 'https://app.elmenuxfa.com/asistente',
    PLATFORM_WA_CONSUMER_URL: 'https://elmenuxfa.com/asistente?ref=wa',
    ...extra,
  } as unknown as NodeJS.ProcessEnv);
}

const mockDiscovery = async (name: string) => ({
  ok: true,
  tool: name,
  restaurants: [
    {
      id: '1',
      slug: 'demo',
      nombre: 'Demo Burger',
      menuUrl: 'https://elmenuxfa.com/v/demo',
    },
  ],
});

describe('wa handoff codes', () => {
  it('issues opaque code and redeems once', async () => {
    const store = createMemoryWaHandoffStore();
    const rec = await store.issue({
      destination: 'consumer_discovery',
      payload: { query: 'hamburguesas', zone: 'Caracas' },
      fromDigits: PILOT,
    });
    expect(rec.code.length).toBeGreaterThan(16);
    expect(rec.fromDigitsHash).toBe(hashWaHandoffDigits(PILOT));
    expect(rec.code.includes(PILOT)).toBe(false);

    const url = buildWaHandoffUrl({
      destination: 'consumer_discovery',
      code: rec.code,
      consumerBaseUrl: 'https://elmenuxfa.com/asistente?ref=wa',
      businessAssistantBaseUrl: 'https://app.elmenuxfa.com/asistente',
    });
    expect(url).toMatch(/\/asistente\?ref=wa#h=/);
    expect(url).not.toContain(PILOT);
    expect(url.includes('?h=') || url.includes('&h=')).toBe(false);

    const peek = await store.validate({ code: rec.code, destination: 'consumer_discovery' });
    expect(peek.ok).toBe(true);
    const peek2 = await store.validate({ code: rec.code });
    expect(peek2.ok).toBe(true);

    const ok = await store.redeem({ code: rec.code, destination: 'consumer_discovery' });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.record.payload.query).toBe('hamburguesas');

    const again = await store.redeem({ code: rec.code });
    expect(again.ok).toBe(false);
    if (again.ok === false) expect(again.error).toBe('consumed');

    const bizUrl = buildWaHandoffUrl({
      destination: 'business_assistant',
      code: 'abc',
      consumerBaseUrl: 'https://elmenuxfa.com/asistente',
      businessAssistantBaseUrl: 'https://app.elmenuxfa.com/asistente',
    });
    expect(bizUrl).toBe('https://app.elmenuxfa.com/asistente?h=abc');
  });

  it('rejects expired, revoked, mismatched destination, and peek-safe', async () => {
    const store = createMemoryWaHandoffStore();
    const now = Date.now();
    const expired = await store.issue({
      destination: 'business_assistant',
      payload: { intent: 'admin.edit_price' },
      ttlMs: 1,
      nowMs: now - 10_000,
    });
    const exp = await store.redeem({ code: expired.code, nowMs: now });
    expect(exp.ok).toBe(false);
    if (exp.ok === false) expect(exp.error).toBe('expired');

    const live = await store.issue({
      destination: 'business_assistant',
      payload: { intent: 'x' },
    });
    await store.revoke(live.code);
    const rev = await store.redeem({ code: live.code });
    expect(rev.ok).toBe(false);
    if (rev.ok === false) expect(rev.error).toBe('revoked');

    const consumer = await store.issue({
      destination: 'consumer_discovery',
      payload: { query: 'pizza' },
    });
    const mismatch = await store.redeem({
      code: consumer.code,
      destination: 'business_assistant',
    });
    expect(mismatch.ok).toBe(false);
    if (mismatch.ok === false) expect(mismatch.error).toBe('destination_mismatch');

    const unknown = await store.redeem({ code: 'not-a-real-code' });
    expect(unknown.ok).toBe(false);
  });
});

describe('Master receptionist handoff', () => {
  it('consumer search → directory options in WhatsApp (resolve-first)', async () => {
    const store = createMemoryWaHandoffStore();
    const identity = resolveWaMasterIdentity({ fromDigits: PILOT, catalog: [] });
    const out = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'Hola, quiero unas hamburguesas en Caracas',
        messageId: 'h1',
        nowMs: Date.now(),
        identity,
        memory: createEmptyMemory(PILOT, Date.now(), 86400000),
        forceDeterministic: true,
      },
      masterCfg(),
      { handoffStore: store, executeDiscovery: mockDiscovery, forceSimulateAgent: true },
    );
    expect(out.replies).toHaveLength(1);
    // Resolve-first: list real directory hits in WhatsApp; handoff only if empty / explicit.
    expect(out.replies[0]).toMatch(/Encontré|Demo Burger|TORO|opciones/i);
    expect(out.replies[0]).toMatch(/Caracas/i);
    expect(out.toolsUsed).toContain('search_restaurants');
    expect(out.replies[0]).not.toMatch(/password|contraseña/i);
  });

  it('memory recall answers directly without link spam', async () => {
    const identity = resolveWaMasterIdentity({ fromDigits: PILOT, catalog: [] });
    const memory = createEmptyMemory(PILOT, Date.now(), 86400000);
    memory.summary.signupDraft = {
      businessName: 'Pizza Nova Pilot',
      city: null,
      category: null,
      stage: 'waiting_panel',
    };
    const out = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: '¿Recuerdas cómo se llama el restaurante que te comenté?',
        messageId: 'h2',
        nowMs: Date.now(),
        identity,
        memory,
        forceDeterministic: true,
      },
      masterCfg(),
      { forceSimulateAgent: true, executeDiscovery: mockDiscovery },
    );
    expect(out.replies[0]).toMatch(/Pizza Nova Pilot/);
    expect(out.replies[0]).not.toMatch(/https:\/\//);
  });

  it('merchant price change → acknowledge shop + panel + assistant handoff', async () => {
    const store = createMemoryWaHandoffStore();
    const identity = resolveWaMasterIdentity({
      fromDigits: PILOT,
      catalog: [
        {
          comercioId: '0aa8c53b-1111-4111-8111-bbbbbbbbbbbb',
          publicName: 'Pizzería Demo',
          slug: 'demo',
          whatsapp: '+584140821633',
          telefonos: null,
          supervisionWhatsapp: null,
        },
      ],
    });
    const out = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'Necesito cambiar el precio de una pizza',
        messageId: 'h3',
        nowMs: Date.now(),
        identity,
        memory: createEmptyMemory(PILOT, Date.now(), 86400000),
        forceDeterministic: true,
      },
      masterCfg(),
      { handoffStore: store, forceSimulateAgent: true, executeDiscovery: mockDiscovery },
    );
    expect(out.replies[0]).toMatch(/Pizzería Demo|Revisé tu caso|registrado/i);
    expect(out.replies[0]).toMatch(/1️⃣|Asistente del negocio/i);
    expect(out.replies[0]).toMatch(/2️⃣|Panel/i);
    expect(out.replies[0]).toMatch(/app\.elmenuxfa\.com\/asistente\?h=/);
    expect(out.replies[0]).not.toMatch(/\bpassword\b|business\.elmenuxfa|usuario y contrase/i);
    expect(out.toolsUsed).toContain('handoff_business');
  });

  it('merchant FX change → tasa guide with context handoff', async () => {
    const store = createMemoryWaHandoffStore();
    const identity = resolveWaMasterIdentity({
      fromDigits: PILOT,
      catalog: [
        {
          comercioId: '0aa8c53b-1111-4111-8111-bbbbbbbbbbbb',
          publicName: 'Pizzas El Trueno',
          slug: 'pizzas-el-trueno',
          whatsapp: '+584140821633',
          telefonos: null,
          supervisionWhatsapp: null,
        },
      ],
    });
    const out = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'necesito cambiar la tasa',
        messageId: 'h3fx',
        nowMs: Date.now(),
        identity,
        memory: createEmptyMemory(PILOT, Date.now(), 86400000),
        forceDeterministic: true,
      },
      masterCfg(),
      { handoffStore: store, forceSimulateAgent: true },
    );
    expect(out.specialist).toBe('admin');
    expect(out.replies[0]).toMatch(/Pizzas El Trueno|Revisé tu caso|registrado/i);
    expect(out.replies[0]).toMatch(/tasa/i);
    expect(out.replies[0]).toMatch(/1️⃣|Asistente del negocio/i);
    expect(out.replies[0]).toMatch(/2️⃣|Tasas y cobros|Panel/i);
    expect(out.replies[0]).toMatch(/asistente\?h=/);
    expect(out.replies[0]).not.toMatch(/\bpassword\b|usuario y contrase|business\.elmenuxfa|error al escribir/i);
  });

  it('typo taza still routes to FX specialist handoff', async () => {
    const store = createMemoryWaHandoffStore();
    const identity = resolveWaMasterIdentity({
      fromDigits: PILOT,
      catalog: [
        {
          comercioId: '0aa8c53b-1111-4111-8111-bbbbbbbbbbbb',
          publicName: 'Pizzas El Trueno',
          slug: 'pizzas-el-trueno',
          whatsapp: '+584140821633',
          telefonos: null,
          supervisionWhatsapp: null,
        },
      ],
    });
    const out = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'nesesito kambiar la taza',
        messageId: 'h3typo',
        nowMs: Date.now(),
        identity,
        memory: createEmptyMemory(PILOT, Date.now(), 86400000),
        forceDeterministic: true,
      },
      masterCfg(),
      { handoffStore: store, forceSimulateAgent: true },
    );
    expect(out.specialist).toBe('admin');
    expect(out.replies[0]).toMatch(/tasa|especialista|asistente/i);
    expect(out.replies[0]).not.toMatch(/error al escribir/i);
  });

  it('prospect register → business assistant handoff', async () => {
    const store = createMemoryWaHandoffStore();
    const identity = resolveWaMasterIdentity({ fromDigits: PILOT, catalog: [] });
    const mem = createEmptyMemory(PILOT, Date.now(), 86400000);
    // First ask name
    const a = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'Quiero poner el menú de mi restaurante en la plataforma',
        messageId: 'h4a',
        nowMs: Date.now(),
        identity,
        memory: mem,
        forceDeterministic: true,
      },
      masterCfg(),
      { handoffStore: store, forceSimulateAgent: true, executeDiscovery: mockDiscovery },
    );
    expect(a.replies[0]).toMatch(/cómo se llama|Como se llama|se llama tu negocio/i);

    const b = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'Se llama Pizza Nova Pilot',
        messageId: 'h4b',
        nowMs: Date.now(),
        identity,
        memory: a.memory,
        forceDeterministic: true,
      },
      masterCfg(),
      { handoffStore: store, forceSimulateAgent: true, executeDiscovery: mockDiscovery },
    );
    expect(b.replies[0]).toMatch(/Pizza Nova Pilot/);
    expect(b.replies[0]).toMatch(/app\.elmenuxfa\.com\/asistente\?h=/);
  });

  it('receptionist flag off still resolves with directory search', async () => {
    const identity = resolveWaMasterIdentity({ fromDigits: PILOT, catalog: [] });
    const out = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'Quiero hamburguesas en Caracas',
        messageId: 'h5',
        nowMs: Date.now(),
        identity,
        memory: createEmptyMemory(PILOT, Date.now(), 86400000),
        forceDeterministic: true,
      },
      masterCfg({ PLATFORM_WA_MASTER_RECEPTIONIST: '0' }),
      { forceSimulateAgent: true, executeDiscovery: mockDiscovery },
    );
    expect(out.toolsUsed).toContain('search_restaurants');
    expect(out.replies[0]).toMatch(/Demo Burger|Encontré/i);
  });

  it('does not echo stale Caracas; correction clears assumed city', async () => {
    const identity = resolveWaMasterIdentity({ fromDigits: PILOT, catalog: [] });
    const memory = createEmptyMemory(PILOT, Date.now(), 86400000);
    memory.summary.zone = 'caracas';
    const stale = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'Quiero un delivery',
        messageId: 'z1',
        nowMs: Date.now(),
        identity,
        memory,
        forceDeterministic: true,
      },
      masterCfg({ PLATFORM_WA_MASTER_RECEPTIONIST: '0' }),
      { forceSimulateAgent: true, executeDiscovery: mockDiscovery },
    );
    expect(stale.replies[0]).not.toMatch(/caracas/i);

    const corrected = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'No estoy en Caracas, quiero pedir delivery',
        messageId: 'z2',
        nowMs: Date.now() + 1,
        identity,
        memory: stale.memory,
        forceDeterministic: true,
      },
      masterCfg({ PLATFORM_WA_MASTER_RECEPTIONIST: '0' }),
      { forceSimulateAgent: true, executeDiscovery: mockDiscovery },
    );
    expect(corrected.replies[0]).not.toMatch(/caracas/i);
    expect(corrected.memory.summary.zone).toBeNull();
  });

  it('leftover signupDraft does not trap "busco restaurante" into commercial', async () => {
    const identity = resolveWaMasterIdentity({ fromDigits: PILOT, catalog: [] });
    const memory = createEmptyMemory(PILOT, Date.now(), 86400000);
    memory.summary.signupDraft = {
      businessName: 'Pizza Nova Pilot',
      city: null,
      category: null,
      stage: 'waiting_panel',
    };
    const out = await runWaMasterOrchestrator(
      {
        fromDigits: PILOT,
        text: 'Busco un restaurante para pedir',
        messageId: 's1',
        nowMs: Date.now(),
        identity,
        memory,
        forceDeterministic: true,
      },
      masterCfg({ PLATFORM_WA_MASTER_RECEPTIONIST: '0' }),
      { forceSimulateAgent: true, executeDiscovery: mockDiscovery },
    );
    expect(out.specialist).toBe('consumer');
    expect(out.replies[0]).toMatch(/ciudad|zona|Encontré|Demo Burger|buscar/i);
    expect(out.replies[0]).not.toMatch(/registro|registrar/i);
  });
});

describe('Discovery commercial detection', () => {
  it('detects register / admin intents', () => {
    expect(detectCommercialIntentFromText('Quiero registrar mi restaurante').kind).toBe(
      'register',
    );
    expect(detectCommercialIntentFromText('Necesito editar mis productos').kind).toBe('admin');
    expect(detectCommercialIntentFromText('Quiero hamburguesas en Caracas').commercial).toBe(
      false,
    );
  });

  it('treats a prospect asking how it works / price as pricing, not admin', () => {
    expect(
      detectCommercialIntentFromText(
        'Hola, tengo una arepera y quiero tener mi menú digital con ustedes. ¿Cómo funciona y cuánto cuesta?',
      ).kind,
    ).toBe('pricing');
    expect(detectCommercialIntentFromText('¿Cuánto cuesta la plataforma?').kind).toBe('pricing');
    expect(detectCommercialIntentFromText('¿Cuánto cuesta una pizza?').commercial).toBe(false);
  });

  it('pitches with published prices and official links', () => {
    const text = buildProspectPitch('pricing');
    expect(text).toContain('$10');
    expect(text).toContain('$10/mes');
    expect(text).toContain('$90/año');
    expect(text).toContain('/v/demo');
    expect(text).toContain('/asistente-negocio');
    expect(text).toMatch(/https:\/\/wa\.me\/\d{8,}/);
    expect(text).not.toMatch(/\]\(/);
    expect(text).not.toMatch(/contexto de WhatsApp/);
  });
});
