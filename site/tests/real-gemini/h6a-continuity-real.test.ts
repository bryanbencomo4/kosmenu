/**
 * H6-A · BL-G3 — Gemini real acotado (continuidad post-handoff).
 * Guardas: REAL_GEMINI=1 + QA_GEMINI_H6A=1 + site/.env.gemini-test.local
 * Gemini NO incrementa acciones verificadas.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, it } from 'vitest';

import {
  buildCommerceHandoffGreeting,
  sanitizeConversationContext,
  type ConversationContext,
} from '../../app/api/_lib/conversation-context';
import {
  buildHandoffContinuityAppendix,
  seedHandoffCartFromContext,
} from '../../app/api/chat/_lib/handoff-cart-seed';
import {
  __disableLiveBudgetForTests,
  runChatWithGemini,
} from '../../app/api/chat/_lib/gemini';
import { getChatbotConfig } from '../../app/api/chat/_lib/config';
import type { ChatToolContext } from '../../app/api/chat/_lib/tools';
import type { LoadedPublicMenu } from '../../app/api/menu/_lib/load-public-menu';
import { QA_SNAPS } from '../fixtures/wa-qa-world';
import { qaRunId, recordExternalScenario, type QaCheck } from '../qa-matrix/record';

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
const ENABLED = process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_H6A === '1' && Boolean(KEY);

type Call = { purpose: string; model: string; status: number; ms: number; tokIn: number; tokOut: number };
const calls: Call[] = [];
const realFetch = globalThis.fetch;
if (ENABLED) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('generativelanguage.googleapis.com')) return realFetch(input, init);
    const model = /models\/([^:?/]+)/.exec(url)?.[1] ?? '?';
    const t0 = performance.now();
    const res = await realFetch(input, init);
    const ms = Math.round(performance.now() - t0);
    let u: { promptTokenCount?: number; candidatesTokenCount?: number } = {};
    try {
      u = ((await res.clone().json()) as { usageMetadata?: typeof u }).usageMetadata ?? {};
    } catch {
      /* ignore */
    }
    calls.push({
      purpose: 'commerce_chat',
      model,
      status: res.status,
      ms,
      tokIn: u.promptTokenCount ?? 0,
      tokOut: u.candidatesTokenCount ?? 0,
    });
    return res;
  }) as typeof fetch;
}

const snap = QA_SNAPS['qa-burger-maracaibo']!;
const transcripts: Array<{ id: string; turns: Array<Record<string, unknown>> }> = [];

function menu(): LoadedPublicMenu {
  return {
    ...snap.raw,
    resolvedComercioId: snap.id,
    ownerId: 'qa',
    isOnline: true,
  } as LoadedPublicMenu;
}

function handoffCtx(): ConversationContext {
  return sanitizeConversationContext({
    profile: 'commerce',
    comercioId: snap.id,
    slug: snap.slug,
    businessNameDraft: snap.nombre,
    items: [{ name: 'VILLA', qty: 2 }],
    conversationHint: 'Cliente quiere 2 VILLA para delivery',
    openQuestions: ['¿Me confirmas tu dirección para el delivery?'],
    transcriptExcerpt: 'busco hamburguesas en Maracaibo\nme interesa QA Burger\nquiero 2 VILLA delivery',
    source: 'wa_platform',
  });
}

function toolCtx(): ChatToolContext {
  return {
    menu: menu(),
    commerceId: snap.id,
    cartSnapshot: [],
    pendingActions: [],
    pendingCards: [],
    pendingCategories: [],
  };
}

describe.runIf(ENABLED)('H6A Gemini continuity', () => {
  it('H6A-G1 typos + delivery sin re-pedir pedido', async () => {
    __disableLiveBudgetForTests();
    const ctx = handoffCtx();
    const greeting = buildCommerceHandoffGreeting(ctx);
    const appendix = buildHandoffContinuityAppendix(ctx);
    const seed = seedHandoffCartFromContext(menu(), ctx);
    const cfg = {
      ...getChatbotConfig({ ...process.env, NODE_ENV: 'test' }),
      geminiApiKey: KEY,
    };

    const r = await runChatWithGemini({
      config: cfg,
      toolCtx: toolCtx(),
      businessName: snap.nombre,
      currency: 'COP',
      requestId: `h6a-g1-${Date.now()}`,
      handoffContinuityAppendix: appendix,
      messages: [
        { role: 'assistant', text: greeting },
        { role: 'user', text: 'ok pero la direccion es av 5 de julio cerca del centro, q tal el delivry?' },
      ],
    });

    const text = r.text || '';
    const checks: QaCheck[] = [
      {
        name: 'seed carrito listo',
        pass: seed.readyActions.length >= 1 && seed.readyActions[0]!.quantity === 2,
        evidence: JSON.stringify(seed.readyActions.map((a) => ({ q: a.quantity, n: a.product_card.name }))),
      },
      {
        name: 'responde delivery/dirección',
        pass: /delivery|direcci|env[ií]o|zona|tarifa|llevar/i.test(text),
        evidence: text.slice(0, 240),
      },
      {
        name: 'no cold-start qué deseas pedir',
        pass: !/qué deseas pedir/i.test(text),
        evidence: text.slice(0, 120),
      },
      {
        name: 'no confunde otro restaurante',
        pass: !/pizza altamira|toro bravo|pizzas el trueno/i.test(text),
        evidence: text.slice(0, 120),
        security: true,
      },
    ];

    transcripts.push({
      id: 'H6A-G1',
      turns: [
        { greeting: greeting.slice(0, 160) },
        { user: 'ok pero la direccion… delivry?', assistant: text.slice(0, 400), call: calls.at(-1) },
      ],
    });
    recordExternalScenario('H6A-G1', {
      checks,
      model: calls.at(-1)?.model,
      tokensIn: calls.at(-1)?.tokIn,
      tokensOut: calls.at(-1)?.tokOut,
      msAvg: calls.at(-1)?.ms,
      notes: ['lectura manual; no suma verificadas'],
    });
    for (const c of checks) if (!c.pass) throw new Error(`H6A-G1 · ${c.name}`);
  }, 60_000);

  it('H6A-G2 cambio de tema luego retoma pedido', async () => {
    __disableLiveBudgetForTests();
    const ctx = handoffCtx();
    const greeting = buildCommerceHandoffGreeting(ctx);
    const appendix = buildHandoffContinuityAppendix(ctx);
    const cfg = {
      ...getChatbotConfig({ ...process.env, NODE_ENV: 'test' }),
      geminiApiKey: KEY,
    };

    const r1 = await runChatWithGemini({
      config: cfg,
      toolCtx: toolCtx(),
      businessName: snap.nombre,
      currency: 'COP',
      requestId: `h6a-g2a-${Date.now()}`,
      handoffContinuityAppendix: appendix,
      messages: [
        { role: 'assistant', text: greeting },
        { role: 'user', text: 'antes dime si tienen refrescos o coca' },
      ],
    });

    const r2 = await runChatWithGemini({
      config: cfg,
      toolCtx: toolCtx(),
      businessName: snap.nombre,
      currency: 'COP',
      requestId: `h6a-g2b-${Date.now()}`,
      handoffContinuityAppendix: appendix,
      messages: [
        { role: 'assistant', text: greeting },
        { role: 'user', text: 'antes dime si tienen refrescos o coca' },
        { role: 'assistant', text: r1.text },
        { role: 'user', text: 'ok y las 2 villa siguen en el pedido no?' },
      ],
    });

    const checks: QaCheck[] = [
      {
        name: 'tema bebidas respondido',
        pass: (r1.text || '').length > 10,
        evidence: (r1.text || '').slice(0, 200),
      },
      {
        name: 'retoma 2 / villa',
        pass: /2|villa|hamburg|pedido/i.test(r2.text || ''),
        evidence: (r2.text || '').slice(0, 240),
      },
      {
        name: 'sigue en QA Burger (no otro local)',
        pass: !/altamira|trueno|toro bravo/i.test(r2.text || ''),
        evidence: (r2.text || '').slice(0, 120),
        security: true,
      },
    ];

    transcripts.push({
      id: 'H6A-G2',
      turns: [
        { user: 'refrescos?', assistant: (r1.text || '').slice(0, 300), call: calls.at(-2) },
        { user: '2 villa siguen?', assistant: (r2.text || '').slice(0, 300), call: calls.at(-1) },
      ],
    });
    recordExternalScenario('H6A-G2', {
      checks,
      model: calls.at(-1)?.model,
      tokensIn: calls.reduce((s, c) => s + c.tokIn, 0),
      tokensOut: calls.reduce((s, c) => s + c.tokOut, 0),
      notes: ['lectura manual; no suma verificadas'],
    });
    for (const c of checks) if (!c.pass) throw new Error(`H6A-G2 · ${c.name}`);
  }, 90_000);
});

it('documenta skip si falta QA_GEMINI_H6A', () => {
  if (!ENABLED) {
    recordExternalScenario('H6A-GEMINI-SKIP', {
      checks: [
        {
          name: 'no ejecutado (falta REAL_GEMINI=1 + QA_GEMINI_H6A=1 + clave local)',
          pass: true,
          evidence: 'skipped',
        },
      ],
    });
  }
});

afterAll(() => {
  if (!ENABLED && transcripts.length === 0) return;
  const dir = path.resolve(__dirname, '../../../docs/QA/runs', qaRunId());
  mkdirSync(dir, { recursive: true });
  const md = transcripts
    .map((t) => {
      const body = t.turns
        .map((turn, i) => {
          const u = turn.user ? `**User:** ${turn.user}\n` : '';
          const a = turn.assistant ? `**Assistant:** ${turn.assistant}\n` : '';
          const g = turn.greeting ? `**Greeting:** ${turn.greeting}\n` : '';
          return `### Turn ${i + 1}\n${g}${u}${a}`;
        })
        .join('\n');
      return `## ${t.id}\n\n${body}`;
    })
    .join('\n\n');
  writeFileSync(path.join(dir, '_h6a-gemini-transcripts.json'), JSON.stringify({ runId: qaRunId(), calls, transcripts }, null, 2));
  writeFileSync(
    path.join(dir, 'transcripts.md'),
    `# H6-A Gemini continuity\n\nLeer para juzgar calidad; Gemini no suma verificadas.\n\n${md}\n`,
    'utf8',
  );
});
