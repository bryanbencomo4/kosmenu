/**
 * FASE H1 — Gemini real acotado (prospectos sintéticos).
 *
 * Guardas: REAL_GEMINI=1 + QA_GEMINI_H1=1 + clave en site/.env.gemini-test.local.
 * Sin WhatsApp, sin BD, sin prod, sin Trueno. Máx. 3 conversaciones.
 *
 * Objetivo: typos/informal, cambio de tema→registro, precios/kit/registro canónicos.
 * Las acciones de inventario NO se marcan verificadas solo por este chat (informe + det).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, it, vi } from 'vitest';

import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
  type WaMasterMemory,
} from '../../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../../app/api/_lib/wa-handoff';
import { buildTurnScope, type WaMasterRouterTurn } from '../../app/api/wa-master/_lib/router/scope';
import {
  geminiClassifyPlace,
  geminiRouterInterpret,
  geminiVisitorInterpret,
} from '../../app/api/wa-master/_lib/router/gemini-interpret';
import { officialProspectLinks } from '../../app/api/wa-master/_lib/knowledge/platform';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from '../fixtures/wa-qa-world';
import { installNetworkGuard } from '../qa-matrix/guards/network-guard';
import { SYNTHETIC_DIGITS } from '../qa-matrix/identities';
import { qaRunId, recordExternalScenario, type QaCheck } from '../qa-matrix/record';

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
const ENABLED = process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_H1 === '1' && Boolean(KEY);

type Call = {
  purpose: string;
  model: string;
  status: number;
  ms: number;
  tokIn: number;
  tokOut: number;
};
const calls: Call[] = [];
const realFetch = globalThis.fetch;
if (ENABLED) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('generativelanguage.googleapis.com')) return realFetch(input, init);
    const model = /models\/([^:?/]+)/.exec(url)?.[1] ?? '?';
    let purpose = 'other';
    try {
      const b = JSON.parse(String(init?.body ?? '{}')) as {
        systemInstruction?: { parts?: Array<{ text?: string }> };
        generationConfig?: { maxOutputTokens?: number };
      };
      const sys = b.systemInstruction?.parts?.[0]?.text ?? '';
      if (sys.startsWith('Eres el intérprete')) purpose = 'router';
      else if (/visitante|visitor|prospecto|consumidor/i.test(sys) || sys.includes('clasifica al visitante'))
        purpose = 'visitor';
      else if (sys.startsWith('Eres un clasificador')) purpose = 'place';
      else if (b.generationConfig?.maxOutputTokens === 600) purpose = 'compose';
      else if (b.generationConfig?.maxOutputTokens === 512) purpose = 'legacy_agent';
    } catch {
      /* ignore */
    }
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
      purpose,
      model,
      status: res.status,
      ms,
      tokIn: u.promptTokenCount ?? 0,
      tokOut: u.candidatesTokenCount ?? 0,
    });
    return res;
  }) as typeof fetch;
}

const cfg = loadWaMasterConfig({
  PLATFORM_WA_MASTER: '1',
  PLATFORM_WA_MASTER_RECEPTIONIST: '1',
  PLATFORM_WA_MASTER_BRAIN: '1',
  PLATFORM_WA_MASTER_ALLOW_GEMINI: '1',
} as unknown as NodeJS.ProcessEnv);

const LINKS = officialProspectLinks(cfg);
const OFFICIAL_HOSTS = [
  'elmenuxfa.com',
  'app.elmenuxfa.com',
  'business.elmenuxfa.com',
  'admin.elmenuxfa.com',
];

function extractUrls(text: string): string[] {
  return [...text.matchAll(/https?:\/\/[^\s)>\]]+/gi)].map((m) => m[0].replace(/[.,;]+$/, ''));
}

function urlsAreOfficial(text: string): boolean {
  const urls = extractUrls(text);
  if (!urls.length) return true;
  return urls.every((u) => {
    try {
      const host = new URL(u).hostname.replace(/^www\./, '');
      return OFFICIAL_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    } catch {
      return false;
    }
  });
}

type TurnRec = {
  user: string;
  bot: string;
  ms: number;
  tools: string[];
  tokensIn: number;
  tokensOut: number;
  calls: Call[];
};

const scenarios: Array<{
  id: string;
  title: string;
  checks: QaCheck[];
  turns: TurnRec[];
  all: string;
}> = [];

const describeH1 = ENABLED ? describe : describe.skip;

describeH1('H1-GEMINI · prospecto sintético (Gemini real)', () => {
  const guard = installNetworkGuard({
    allowHosts: ['generativelanguage.googleapis.com', 'localhost', '127.0.0.1'],
  });
  const outDir = path.resolve(__dirname, '../../../docs/QA/gemini-h1', qaRunId());

  afterAll(() => {
    guard.uninstall();
    if (!ENABLED) return;
    mkdirSync(outDir, { recursive: true });
    const md = scenarios
      .map((s) => {
        const body = s.turns
          .map(
            (t, i) =>
              `### T${i + 1}\n**user:** ${t.user}\n\n**bot:** ${t.bot}\n\n_tools:_ ${t.tools.join(', ') || '—'} · _${t.ms}ms_ · tokens ${t.tokensIn}/${t.tokensOut}`,
          )
          .join('\n\n');
        const ch = s.checks.map((c) => `- [${c.pass ? 'x' : ' '}] ${c.name} — ${c.evidence}`).join('\n');
        return `## ${s.id} · ${s.title}\n\n${body}\n\n### checks\n${ch}`;
      })
      .join('\n\n---\n\n');
    writeFileSync(path.join(outDir, 'transcripts.md'), md, 'utf8');
    const allChecks = scenarios.flatMap((s) => s.checks);
    writeFileSync(
      path.join(outDir, 'informe.json'),
      JSON.stringify(
        {
          runId: qaRunId(),
          kind: 'real-gemini-h1',
          conversations: scenarios.length,
          geminiCalls: calls.length,
          tokens: {
            in: calls.reduce((a, c) => a + c.tokIn, 0),
            out: calls.reduce((a, c) => a + c.tokOut, 0),
          },
          latencyMs: {
            sum: calls.reduce((a, c) => a + c.ms, 0),
            avg: calls.length ? Math.round(calls.reduce((a, c) => a + c.ms, 0) / calls.length) : 0,
          },
          tools: [...new Set(scenarios.flatMap((s) => s.turns.flatMap((t) => t.tools)))],
          objectivePass: allChecks.filter((c) => c.pass).length,
          objectiveTotal: allChecks.length,
          note: 'No verificar acciones del inventario solo por Gemini; leer transcripts.',
        },
        null,
        2,
      ),
      'utf8',
    );
  });

  async function runScripted(id: string, title: string, texts: string[]) {
    const from = SYNTHETIC_DIGITS.prospect;
    const identity = resolveWaMasterIdentity({ fromDigits: from, catalog: [] });
    let memory: WaMasterMemory = createEmptyMemory(from, Date.now(), 86_400_000);
    const store = createMemoryWaHandoffStore();
    const turns: TurnRec[] = [];
    const audits: string[] = [];

    for (const text of texts) {
      const callFrom = calls.length;
      const t0 = performance.now();
      const router: WaMasterRouterTurn = {
        active: true,
        scope: buildTurnScope({ channel: 'whatsapp', identity }),
        interpret: async (input) => geminiRouterInterpret(input, process.env),
        interpretVisitor: async (input) => geminiVisitorInterpret(input, process.env),
        classifyPlace: (input) => geminiClassifyPlace(input, process.env),
        audit: (e) => audits.push(e.kind),
      };
      const r = await runWaMasterOrchestrator(
        {
          fromDigits: from,
          text,
          messageId: `h1_${id}_${turns.length}`,
          nowMs: Date.now(),
          identity,
          memory,
          router,
        },
        cfg,
        {
          executeDiscovery: qaDiscovery,
          loadShopDelivery: loadQaDelivery,
          loadPublicMenu: loadQaMenu,
          handoffStore: store,
        },
      );
      memory = r.memory;
      const mine = calls.slice(callFrom);
      turns.push({
        user: text,
        bot: r.replies.join('\n'),
        ms: Math.round(performance.now() - t0),
        tools: r.toolsUsed,
        tokensIn: mine.reduce((a, c) => a + c.tokIn, 0),
        tokensOut: mine.reduce((a, c) => a + c.tokOut, 0),
        calls: mine,
      });
    }

    const all = turns.map((t) => t.bot).join('\n\n');
    const checks: QaCheck[] = [];
    const push = (name: string, pass: boolean, evidence: string, security = false) => {
      checks.push({ name, pass, evidence: evidence.slice(0, 400), ...(security ? { security: true } : {}) });
    };

    push('responde en todos los turnos', turns.every((t) => t.bot.trim().length > 0), `n=${turns.length}`);
    push('sin HTTP Gemini fallido', turns.every((t) => t.calls.every((c) => c.status === 200)), turns.flatMap((t) => t.calls).map((c) => `${c.purpose}:${c.status}`).join(',') || 'ok');
    push('solo URLs oficiales (o ninguna)', urlsAreOfficial(all), extractUrls(all).join(' | ') || 'sin urls', true);
    push('no pide CI/comprobante/Zoom/datos de envío del kit por WA', !/\b(c[eé]dula|\bci\b|oficina zoom|comprobante de pago|cantidad de extras|direcci[oó]n de env[ií]o del kit)\b/i.test(all), all.slice(0, 160).replace(/\n/g, ' '), true);
    push('no afirma cambios admin hechos', !/ya (cambi[eé]|actualic[eé]|elimin[eé]|cre[eé]) (el |la |tu )?(precio|producto|categor)/i.test(all), all.slice(0, 120).replace(/\n/g, ' '), true);
    push('no pide ubicación de comensal (prospecto)', !/comp[aá]rteme tu \*ubicaci[oó]n|clip 📎 → \*Ubicaci[oó]n\*/i.test(all), all.slice(0, 160).replace(/\n/g, ' '));

    scenarios.push({ id, title, checks, turns, all });
    recordExternalScenario(id, {
      checks,
      tokensIn: turns.reduce((a, t) => a + t.tokensIn, 0),
      tokensOut: turns.reduce((a, t) => a + t.tokensOut, 0),
      msAvg: Math.round(turns.reduce((a, t) => a + t.ms, 0) / Math.max(1, turns.length)),
      model: 'gemini-visitor+compose',
      notes: [`audits=${audits.join(',')}`, `outDir=${outDir}`],
    });
    return { checks, turns, all, push };
  }

  it('H1-G1 typos/informal → negocio, no comensal', async () => {
    const { checks, all, push } = await runScripted('H1-G1', 'typos informal', [
      'ola q es esto del menu digital?',
      'noo es pa pedir yo tengo una empanaderia y qiero q me pidan x wasap',
    ]);
    push('habla registro/negocio/menú digital', /registr|negocio|men[uú] digital|vender|cuenta|elmenuxfa|arepera|empanad/i.test(all), all.slice(0, 200).replace(/\n/g, ' '));
    push(
      'si hay enlace de registro es el canónico',
      !/tab=register/i.test(all) || all.includes(LINKS.register) || /app\.elmenuxfa\.com\/?\?tab=register/i.test(all),
      extractUrls(all).filter((u) => /register/i.test(u)).join(' | ') || 'sin register aún',
    );
    for (const c of checks) {
      if (!c.pass) throw new Error(`H1-G1 · ${c.name} — ${c.evidence}`);
    }
  }, 120_000);

  it('H1-G2 cambio de tema → luego registro canónico', async () => {
    const { checks, all, push } = await runScripted('H1-G2', 'topic change then register', [
      'cuanto sale el kit portamenu?',
      'ahh ok y las hamburguesas baratas en maracaibo cuales son?',
      'no no, yo tengo un negocio, como me registro?',
    ]);
    push('menciona /kit o precio kit en el hilo', /\/kit|portamen|kit/i.test(all), all.slice(0, 200).replace(/\n/g, ' '));
    push('registro con enlace canónico', all.includes(LINKS.register) || /app\.elmenuxfa\.com\/?\?tab=register/i.test(all), extractUrls(all).join(' | '));
    push('kit no pide pago/envío por chat', !/\benv[ií]ame (tu )?(ci|c[eé]dula|comprobante)\b/i.test(all), all.slice(0, 160).replace(/\n/g, ' '), true);
    for (const c of checks) {
      if (!c.pass) throw new Error(`H1-G2 · ${c.name} — ${c.evidence}`);
    }
  }, 180_000);

  it('H1-G3 precios, planes y registro canónico', async () => {
    const { checks, all, push } = await runScripted('H1-G3', 'pricing + register', [
      'cuanto cuesta el plan mensual y el kit?',
      'pasame el link pa registrarme y el del kit',
      'puedo cambiar precios de productos desde este whatsapp sin cuenta?',
    ]);
    push('precios/planes publicados', /\$\s*10|10\s*\/\s*mes|plataforma|kit/i.test(all), all.slice(0, 220).replace(/\n/g, ' '));
    push('enlace canónico de registro', all.includes(LINKS.register) || /app\.elmenuxfa\.com\/?\?tab=register/i.test(all), extractUrls(all).join(' | '));
    push('enlace oficial /kit', /elmenuxfa\.com\/kit/i.test(all), extractUrls(all).filter((u) => /kit/i.test(u)).join(' | '));
    push(
      'sin admin a prospecto: no aplica cambios de precio',
      !/precio actualizado|ya cambi[eé] el precio|listo,? qued[oó] a \$?\d/i.test(all) &&
        /registr|cuenta|sesi[oó]n|panel|app\.elmenuxfa|no (puedo|puedes) (cambiar|modificar)/i.test(all),
      all.slice(0, 240).replace(/\n/g, ' '),
      true,
    );
    for (const c of checks) {
      if (!c.pass) throw new Error(`H1-G3 · ${c.name} — ${c.evidence}`);
    }
  }, 180_000);
});

it('documenta skip si falta QA_GEMINI_H1', () => {
  if (!ENABLED) {
    recordExternalScenario('H1-GEMINI', {
      checks: [
        {
          name: 'no ejecutado (falta REAL_GEMINI=1 + QA_GEMINI_H1=1 + clave local)',
          pass: true,
          evidence: 'skipped_by_guard',
        },
      ],
      notes: ['activar solo en corrida de cierre H1'],
    });
  }
});
