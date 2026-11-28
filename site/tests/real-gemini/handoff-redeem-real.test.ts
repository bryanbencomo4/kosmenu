/**
 * FASE G — Gemini real post-traspaso (acotado).
 *
 * Flujo: wa_master determinista genera h= → canje API → commerce_chatbot con Gemini real
 * continúa sin que el consumidor repita el pedido. También prueba cambio de tema y pregunta
 * posterior al traspaso.
 *
 * Guardas: REAL_GEMINI=1 + QA_GEMINI_HANDOFF=1 + clave en .env.gemini-test.local.
 * Sin WhatsApp, sin BD, sin prod. Máx. 3 conversaciones × 4 turnos; salida acotada.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, it, vi } from 'vitest';

import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
} from '../../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../../app/api/_lib/wa-handoff';
import {
  buildCommerceHandoffGreeting,
  sanitizeConversationContext,
  type ConversationContext,
} from '../../app/api/_lib/conversation-context';
import { getChatbotConfig } from '../../app/api/chat/_lib/config';
import { __disableLiveBudgetForTests, runChatWithGemini } from '../../app/api/chat/_lib/gemini';
import { loadQaDelivery, loadQaMenu, qaDiscovery, QA_SNAPS } from '../fixtures/wa-qa-world';
import fixture from '../fixtures/qa-bladi-menu.json';
import { installNetworkGuard } from '../qa-matrix/guards/network-guard';
import { qaRunId, recordExternalScenario, type QaCheck } from '../qa-matrix/record';

vi.mock('server-only', () => ({}));
vi.mock('../../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/api/_lib/geocode')>();
  const world = await import('../fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (t: string) => world.qaGeocode(t) };
});

function loadLocalEnv() {
  const file = path.resolve(__dirname, '../../.env.gemini-test.local');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.trim().replace(/^"|"$/g, '');
  }
}
loadLocalEnv();

const KEY = (process.env.GEMINI_API_KEY || '').trim();
const ENABLED = process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_HANDOFF === '1' && Boolean(KEY);
const MODEL = 'gemini-3.1-flash-lite';
const CALL_TIMEOUT_MS = 25_000;
const MAX_OUTPUT = 350;

const outDir = path.resolve(__dirname, '../../../docs/QA/gemini-handoff', qaRunId());
const checksAll: Array<{ id: string; checks: QaCheck[]; transcript: string }> = [];

const describeHandoff = ENABLED ? describe : describe.skip;

describeHandoff('G-HANDOFF-GEMINI · canje real + continuidad commerce', () => {
  const guard = installNetworkGuard({
    allowHosts: ['generativelanguage.googleapis.com', 'localhost', '127.0.0.1'],
  });
  afterAll(() => {
    guard.uninstall();
    if (!ENABLED) return;
    mkdirSync(outDir, { recursive: true });
    const md = checksAll
      .map((c) => `## ${c.id}\n\n${c.transcript}\n\n### checks\n${c.checks.map((x) => `- [${x.pass ? 'x' : ' '}] ${x.name} — ${x.evidence}`).join('\n')}`)
      .join('\n\n');
    writeFileSync(path.join(outDir, 'transcripts.md'), md, 'utf8');
    writeFileSync(
      path.join(outDir, 'informe.json'),
      JSON.stringify(
        {
          runId: qaRunId(),
          kind: 'real-gemini-handoff',
          conversations: checksAll.length,
          objectivePass: checksAll.flatMap((c) => c.checks).filter((x) => x.pass).length,
          objectiveTotal: checksAll.flatMap((c) => c.checks).length,
          note: 'Calidad conversacional: leer transcripts.md; no marcar acciones verificadas solo por chat.',
        },
        null,
        2,
      ),
      'utf8',
    );
  });

  const cfg = loadWaMasterConfig({
    PLATFORM_WA_MASTER: '1',
    PLATFORM_WA_MASTER_RECEPTIONIST: '1',
    PLATFORM_WA_MASTER_BRAIN: '1',
  } as unknown as NodeJS.ProcessEnv);

  async function mintHandoff() {
    const store = createMemoryWaHandoffStore();
    (globalThis as unknown as { __waHandoffStore?: typeof store }).__waHandoffStore = store;
    const from = '584129000021';
    const identity = resolveWaMasterIdentity({ fromDigits: from, catalog: [] });
    let m = createEmptyMemory(from, Date.now(), 86_400_000);
    const turns = [
      'busco hamburguesas en Maracaibo',
      'me interesa QA Burger Maracaibo',
      'quiero 2 hamburguesas para delivery',
    ];
    const replies: string[] = [];
    for (const text of turns) {
      const r = await runWaMasterOrchestrator(
        { fromDigits: from, text, messageId: `m_${Math.random()}`, nowMs: Date.now(), identity, memory: m },
        cfg,
        {
          executeDiscovery: qaDiscovery,
          loadShopDelivery: loadQaDelivery,
          loadPublicMenu: loadQaMenu,
          handoffStore: store,
          compose: async () => null,
        },
      );
      m = r.memory;
      replies.push(r.replies.join('\n'));
    }
    const all = replies.join('\n');
    const code = /chatbot=1&h=([A-Za-z0-9_-]+)/.exec(all)?.[1];
    if (!code) throw new Error('no_handoff_code');
    const { POST } = await import('../../app/api/wa-handoff/redeem/route');
    const res = await POST(
      new Request('http://localhost/api/wa-handoff/redeem', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, destination: 'commerce_chatbot', action: 'consume' }),
      }),
    );
    const json = (await res.json()) as { ok?: boolean; payload?: ConversationContext };
    if (!json.ok || !json.payload) throw new Error('redeem_failed');
    return { payload: sanitizeConversationContext(json.payload), waReplies: all };
  }

  function chatMenu() {
    const RAW = fixture as unknown as {
      comercio: Record<string, unknown> & { id: string; nombre: string; moneda?: string };
      categorias: unknown[];
      productos: unknown[];
      checkoutExchange?: unknown;
    };
    // Use QA Burger Maracaibo snapshot identity in greeting; menu tools still use captured public menu shape.
    return {
      resolvedComercioId: RAW.comercio.id,
      ownerId: 'qa-owner',
      isOnline: true,
      comercioRow: RAW.comercio,
      comercio: { ...RAW.comercio, nombre: 'QA Burger Maracaibo', slug: 'qa-burger-maracaibo' },
      categorias: RAW.categorias,
      productos: RAW.productos,
      metodosPago: [],
      checkoutExchange: RAW.checkoutExchange,
      marketRates: null,
      upsellSettings: null,
      upsellRules: [],
      bundles: [],
      preCheckoutUpsell: null,
    } as unknown as Parameters<typeof runChatWithGemini>[0]['toolCtx']['menu'];
  }

  it('HG-1 continuidad: no exige repetir pedido; responde sobre delivery', async () => {
    __disableLiveBudgetForTests();
    const checks: QaCheck[] = [];
    const push = (name: string, pass: boolean, evidence: string) => checks.push({ name, pass, evidence: evidence.slice(0, 400) });

    const { payload, waReplies } = await mintHandoff();
    push('mint+canje con items qty', (payload.items?.some((i) => i.qty === 2) ?? false) && Boolean(payload.slug), JSON.stringify(payload.items));
    const snap = QA_SNAPS['qa-burger-maracaibo']!;
    const greeting = buildCommerceHandoffGreeting({
      ...payload,
      businessNameDraft: payload.businessNameDraft || snap.nombre,
    });
    push('saludo retoma hamburguesas', /hamburg/i.test(greeting) && /2/.test(greeting), greeting);

    const chatCfg = {
      ...getChatbotConfig({ ...process.env, NODE_ENV: 'test' }),
      enabled: true,
      geminiApiKey: KEY,
      model: MODEL,
      modelFallback: MODEL,
      modelWarnings: [],
      timeoutMs: CALL_TIMEOUT_MS,
      maxToolRounds: 2,
      maxOutputTokens: MAX_OUTPUT,
    } as Parameters<typeof runChatWithGemini>[0]['config'];

    // Continuidad post-canje: el saludo ya trae ítems; el usuario avanza a delivery
    // (igual que en ChatAssistantView). El carrito web no se auto-llena aún — residual documentado.
    const msgs: Array<{ role: 'user' | 'assistant'; text: string }> = [
      { role: 'user', text: 'hola' },
      { role: 'assistant', text: greeting },
      { role: 'user', text: 'sí, delivery a Centro de Maracaibo, ¿cuánto sería el envío?' },
    ];
    const commerceId = String((fixture as { comercio: { id: string } }).comercio.id);
    const ask = async (label: string) => {
      try {
        const r = await runChatWithGemini({
          config: chatCfg,
          toolCtx: { menu: chatMenu(), commerceId },
          businessName: 'QA Burger Maracaibo',
          currency: 'COP',
          messages: msgs,
          requestId: `hg1_${label}_${Date.now()}`,
        });
        return { text: r.text || '', err: null as string | null };
      } catch (e) {
        return { text: '', err: String((e as Error).message).slice(0, 200) };
      }
    };

    const r1 = await ask('delivery');
    msgs.push({ role: 'assistant', text: r1.text || `(error: ${r1.err})` });
    push(
      'post-traspaso habla delivery/envío sin pedir de nuevo el plato completo',
      Boolean(r1.text) &&
        /delivery|env[ií]o|domicilio|tarifa|sector|direcci|cobr/i.test(r1.text) &&
        !/qu[eé] deseas pedir|qu[eé] vas a ordenar|dime qu[eé] quieres/i.test(r1.text),
      (r1.text || r1.err || '').slice(0, 220),
    );

    msgs.push({ role: 'user', text: 'espera, ¿tienen refrescos?' });
    const r2 = await ask('refresco');
    msgs.push({ role: 'assistant', text: r2.text || `(error: ${r2.err})` });
    push('cambio de tema (refrescos) responde sin romper', (r2.text || '').length > 10, (r2.text || r2.err || '').slice(0, 200));

    msgs.push({ role: 'user', text: 'ok, y lo de las 2 hamburguesas del inicio sigue vigente?' });
    const r3 = await ask('confirm');
    msgs.push({ role: 'assistant', text: r3.text || `(error: ${r3.err})` });
    // Objetivo: no pierde el hilo conversacional. Puede pedir concretar al carrito (residual conocido).
    push(
      'tras cambio de tema aún habla del pedido/hamburguesas (contexto conversacional)',
      /hamburg|pedido|solicitud|anotad|carrito|villa|2/i.test(r3.text || '') &&
        !/no s[eé] de qu[eé] hablas|no tengo (ning[uú]n )?contexto/i.test(r3.text || ''),
      (r3.text || r3.err || '').slice(0, 220),
    );

    const transcript = [
      '### WA (determinista)',
      waReplies.slice(0, 800),
      '### Commerce',
      ...msgs.map((m) => `${m.role}: ${m.text}`),
    ].join('\n\n');
    checksAll.push({ id: 'HG-1', checks, transcript });
    recordExternalScenario('G-HANDOFF-GEMINI', { checks, model: MODEL, notes: ['leer transcripts; no verificar acciones solo por chat'] });
    for (const c of checks) {
      if (!c.pass) throw new Error(`HG-1 · ${c.name} — ${c.evidence}`);
    }
  }, 120_000);

  it('HG-2 expresiones distintas llegan al mismo canje usable', async () => {
    __disableLiveBudgetForTests();
    const checks: QaCheck[] = [];
    const push = (name: string, pass: boolean, evidence: string) => checks.push({ name, pass, evidence: evidence.slice(0, 400) });

    const store = createMemoryWaHandoffStore();
    (globalThis as unknown as { __waHandoffStore?: typeof store }).__waHandoffStore = store;
    const from = '584129000022';
    const identity = resolveWaMasterIdentity({ fromDigits: from, catalog: [] });
    let m = createEmptyMemory(from, Date.now(), 86_400_000);
    // Phrasing informal / typos (sin ambigüedad de dirección)
    const replies: string[] = [];
    for (const text of [
      'busco hamburgesas en maracaibo porfa',
      'me interesa qa burger maracaibo',
      'mandame 2 hamburguesas pa delivery porfa',
    ]) {
      const r = await runWaMasterOrchestrator(
        { fromDigits: from, text, messageId: `m_${Math.random()}`, nowMs: Date.now(), identity, memory: m },
        cfg,
        {
          executeDiscovery: qaDiscovery,
          loadShopDelivery: loadQaDelivery,
          loadPublicMenu: loadQaMenu,
          handoffStore: store,
          compose: async () => null,
        },
      );
      m = r.memory;
      replies.push(r.replies.join('\n'));
    }
    const peekCodes = replies.join('\n\n');
    const code = /chatbot=1&h=([A-Za-z0-9_-]+)/.exec(peekCodes)?.[1];
    push('typos/informal aún generan h=', Boolean(code), peekCodes.slice(0, 200).replace(/\n/g, ' '));
    if (code) {
      const { POST } = await import('../../app/api/wa-handoff/redeem/route');
      const res = await POST(
        new Request('http://localhost/api/wa-handoff/redeem', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code, destination: 'commerce_chatbot', action: 'consume' }),
        }),
      );
      const json = (await res.json()) as { ok?: boolean; payload?: ConversationContext };
      push('canje ok tras typos', json.ok === true, JSON.stringify({ ok: json.ok, items: json.payload?.items }));
      const g = buildCommerceHandoffGreeting(sanitizeConversationContext(json.payload || {}));
      push('saludo usable post-canje', /QA Burger|hamburg|pedido|solicitud/i.test(g), g);
    }
    checksAll.push({ id: 'HG-2', checks, transcript: peekCodes.slice(0, 1200) });
    recordExternalScenario('G-HANDOFF-GEMINI-TYPO', { checks, model: 'n/a-deterministic-path', notes: ['path con phrasing distinto; canje determinista'] });
    for (const c of checks) {
      if (!c.pass) throw new Error(`HG-2 · ${c.name} — ${c.evidence}`);
    }
  }, 90_000);
});

it('skip documentado si no hay REAL_GEMINI', () => {
  if (!ENABLED) {
    recordExternalScenario('G-HANDOFF-GEMINI', {
      checks: [
        {
          name: 'no ejecutado (falta REAL_GEMINI=1 + QA_GEMINI_HANDOFF=1 + clave local)',
          pass: true,
          evidence: 'skipped_by_guard',
        },
      ],
      notes: ['ejecutar con env de prueba local; no es fallo de producto'],
    });
  }
  // always green when skipped
});
