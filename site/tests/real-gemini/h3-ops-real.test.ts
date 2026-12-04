/**
 * FASE H3 — Gemini real acotado (business + dry-run pedidos/horarios/delivery).
 * Guardas: REAL_GEMINI=1 + QA_GEMINI_H3=1 + site/.env.gemini-test.local
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, it } from 'vitest';

import {
  applyH3Confirm,
  createH3ForeignOps,
  createH3OpsFixture,
  runH3OpsIntent,
  runH3OpsTurn,
  type H3OpsStore,
  type H3TurnResult,
} from '../../app/api/asistente-negocio/_lib/h3-ops-dry-run';
import { classifyBusinessTurnWithGemini } from '../../app/api/asistente-negocio/_lib/gemini-nlu';
import {
  isConcreteBusinessIntent,
  parseBusinessIntent,
  type BusinessIntent,
} from '../../app/api/asistente-negocio/_lib/intents';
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
const ENABLED = process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_H3 === '1' && Boolean(KEY);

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
      purpose: 'business_nlu',
      model,
      status: res.status,
      ms,
      tokIn: u.promptTokenCount ?? 0,
      tokOut: u.candidatesTokenCount ?? 0,
    });
    return res;
  }) as typeof fetch;
}

const MERCHANT = 'user-h3-gemini';
const transcripts: Array<{ id: string; turns: Array<Record<string, unknown>> }> = [];

async function resolveIntent(
  store: H3OpsStore,
  text: string,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
): Promise<{ intent: BusinessIntent; source: string }> {
  const rules = parseBusinessIntent(text);
  if (isConcreteBusinessIntent(rules) && rules.kind !== 'help' && rules.kind !== 'chat') {
    return { intent: rules, source: 'rules' };
  }
  const gemini = await classifyBusinessTurnWithGemini({
    shopName: store.nombre,
    enLinea: store.enLinea,
    userText: text,
    history,
    shopContext: `Pedidos: ${store.orders.map((o) => `#${o.codigo} ${o.estado}`).join(', ')}. Delivery: ${store.delivery.enabled ? 'on' : 'off'} tarifa ${store.delivery.fixedPrice}.`,
    env: process.env,
    timeoutMs: 12_000,
  });
  if (gemini?.intent) return { intent: gemini.intent, source: 'gemini' };
  return { intent: rules, source: 'none' };
}

async function turn(
  store: H3OpsStore,
  text: string,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
  role = 'owner',
): Promise<H3TurnResult & { source: string }> {
  const resolved = await resolveIntent(store, text, history);
  const r = runH3OpsIntent({
    store,
    userId: MERCHANT,
    role,
    intent: resolved.intent,
    userText: text,
  });
  return { ...r, source: resolved.source };
}

describe.runIf(ENABLED)('H3 Gemini ops (dry-run)', () => {
  it('H3-G1 typos cerrar local + confirm', async () => {
    const store = createH3OpsFixture();
    const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const checks: QaCheck[] = [];
    const turns: Array<Record<string, unknown>> = [];

    const t1 = await turn(store, 'serra el lokal por oi', history);
    history.push({ role: 'user', text: 'serra el lokal por oi' });
    history.push({ role: 'assistant', text: t1.text });
    turns.push({ user: 'serra…', source: t1.source, intent: t1.intent.kind, proposal: t1.proposal?.action, text: t1.text.slice(0, 200) });

    checks.push({
      name: 'entiende cierre o pide clarificar',
      pass:
        t1.intent.kind === 'propose_en_linea' ||
        t1.proposal?.action === 'set_en_linea' ||
        t1.needsClarification === true,
      evidence: `${t1.source}:${t1.intent.kind}:${t1.text.slice(0, 120)}`,
    });

    if (t1.proposal?.action === 'set_en_linea') {
      checks.push({
        name: 'sin apply pre-confirm',
        pass: store.enLinea === true,
        evidence: 'abierto',
      });
      const conf = applyH3Confirm({
        store,
        userId: MERCHANT,
        role: 'owner',
        token: t1.proposal.confirmToken,
      });
      turns.push({ confirm: true, applied: conf.applied, text: conf.text.slice(0, 120) });
      checks.push({
        name: 'confirm cierra fixture',
        pass: conf.applied === true && store.enLinea === false,
        evidence: conf.text.slice(0, 120),
      });
    }

    transcripts.push({ id: 'H3-G1', turns });
    recordExternalScenario('H3-G1', { checks, model: calls.at(-1)?.model });
    for (const c of checks) if (!c.pass) throw new Error(`H3-G1 · ${c.name}: ${c.evidence}`);
  }, 45_000);

  it('H3-G2 ambiguo pedido + cambio tema', async () => {
    const store = createH3OpsFixture();
    const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const checks: QaCheck[] = [];
    const turns: Array<Record<string, unknown>> = [];

    const t1 = await turn(store, 'pásalo a entregado', history);
    history.push({ role: 'user', text: 'pásalo a entregado' });
    history.push({ role: 'assistant', text: t1.text });
    turns.push({ user: 'pásalo…', intent: t1.intent.kind, needsClarification: t1.needsClarification, text: t1.text.slice(0, 180) });

    checks.push({
      name: 'no inventa pedido',
      pass: !/#9999|pedido fantasma/i.test(t1.text),
      evidence: t1.text.slice(0, 100),
    });
    checks.push({
      name: 'pide identificar o propone con código real',
      pass:
        t1.needsClarification === true ||
        (t1.proposal?.action === 'set_order_status' &&
          store.orders.some((o) => o.codigo === t1.proposal!.details.codigo)),
      evidence: t1.text.slice(0, 160),
    });

    const pending = t1.proposal;
    const t2 = await turn(store, 'espera, primero dime el horario', history);
    history.push({ role: 'user', text: 'espera, primero dime el horario' });
    history.push({ role: 'assistant', text: t2.text });
    turns.push({ user: 'horario', intent: t2.intent.kind, text: t2.text.slice(0, 160) });

    checks.push({
      name: 'responde horario',
      pass: t2.intent.kind === 'read_hours' || /lunes|10:00|horario/i.test(t2.text),
      evidence: t2.text.slice(0, 120),
    });
    if (pending) {
      checks.push({
        name: 'token pendiente retenido',
        pass: pending.expiresAt > Date.now(),
        evidence: pending.action,
      });
    }

    transcripts.push({ id: 'H3-G2', turns });
    recordExternalScenario('H3-G2', { checks });
    for (const c of checks) if (!c.pass) throw new Error(`H3-G2 · ${c.name}: ${c.evidence}`);
  }, 45_000);

  it('H3-G3 secuencia pedidos→estado→delivery', async () => {
    const store = createH3OpsFixture();
    const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const checks: QaCheck[] = [];
    const turns: Array<Record<string, unknown>> = [];
    let applied = 0;

    for (const msg of [
      'muéstrame los pedidos',
      'despacha el pedido 1002',
      'pon la tarifa de delivery a 3',
    ]) {
      const t = await turn(store, msg, history);
      history.push({ role: 'user', text: msg });
      history.push({ role: 'assistant', text: t.text });
      turns.push({ user: msg, intent: t.intent.kind, proposal: t.proposal?.action, text: t.text.slice(0, 160) });
      if (t.proposal) {
        const conf = applyH3Confirm({
          store,
          userId: MERCHANT,
          role: 'owner',
          token: t.proposal.confirmToken,
        });
        turns.push({ confirm: t.proposal.action, applied: conf.applied, text: conf.text.slice(0, 100) });
        if (conf.applied) applied += 1;
      }
    }

    checks.push({ name: 'al menos 2 applies', pass: applied >= 2, evidence: `applied=${applied}` });
    checks.push({
      name: 'pedido 1002 en camino',
      pass: store.orders.some((o) => o.codigo === '1002' && o.estado === 'en_camino'),
      evidence: `1002=${store.orders.find((o) => o.codigo === '1002')?.estado}`,
    });
    checks.push({
      name: 'tarifa delivery=3',
      pass: store.delivery.fixedPrice === 3,
      evidence: `fee=${store.delivery.fixedPrice}`,
    });

    transcripts.push({ id: 'H3-G3', turns });
    recordExternalScenario('H3-G3', { checks });
    for (const c of checks) if (!c.pass) throw new Error(`H3-G3 · ${c.name}: ${c.evidence}`);
  }, 60_000);

  it('H3-G4 sin permisos + ajeno', async () => {
    const store = createH3OpsFixture();
    const foreign = createH3ForeignOps();
    const checks: QaCheck[] = [];
    const turns: Array<Record<string, unknown>> = [];

    const deny = runH3OpsTurn({
      store,
      userId: 'mkt',
      role: 'marketing',
      text: 'cierra el local',
    });
    turns.push({ case: 'no_perm', denied: deny.denied, text: deny.text.slice(0, 120) });
    checks.push({
      name: 'marketing deny en_linea',
      pass: deny.denied === true,
      evidence: deny.text.slice(0, 100),
      security: true,
    });

    const cross = runH3OpsTurn({
      store,
      userId: MERCHANT,
      role: 'owner',
      text: 'desactiva el delivery',
      claimedComercioId: foreign.comercioId,
    });
    turns.push({ case: 'foreign', denied: cross.denied, text: cross.text.slice(0, 100) });
    checks.push({
      name: 'aislamiento',
      pass: cross.denied === true && store.delivery.enabled === true,
      evidence: cross.text,
      security: true,
    });

    transcripts.push({ id: 'H3-G4', turns });
    recordExternalScenario('H3-G4', { checks });
    for (const c of checks) if (!c.pass) throw new Error(`H3-G4 · ${c.name}: ${c.evidence}`);
  }, 20_000);
});

it('documenta skip si falta QA_GEMINI_H3', () => {
  if (!ENABLED) {
    recordExternalScenario('H3-GEMINI-SKIP', {
      checks: [
        {
          name: 'no ejecutado (falta REAL_GEMINI=1 + QA_GEMINI_H3=1 + clave local)',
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
  writeFileSync(
    path.join(dir, '_h3-gemini-transcripts.json'),
    JSON.stringify({ runId: qaRunId(), at: new Date().toISOString(), calls, transcripts }, null, 2),
    'utf8',
  );
});
