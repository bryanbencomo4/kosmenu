/**
 * FASE H2 — Gemini real acotado (asistente business + dry-run catálogo).
 *
 * Guardas: REAL_GEMINI=1 + QA_GEMINI_H2=1 + clave en site/.env.gemini-test.local.
 * Sin WhatsApp, sin BD prod, sin Trueno. Máx. 4 conversaciones.
 * Writes solo al fixture en memoria + audit temp.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, it } from 'vitest';

import {
  applyH2Confirm,
  createH2CatalogFixture,
  createH2ForeignCatalog,
  runH2CatalogIntent,
  runH2CatalogTurn,
  type H2CatalogStore,
  type H2TurnResult,
} from '../../app/api/asistente-negocio/_lib/h2-catalog-dry-run';
import {
  classifyBusinessTurnWithGemini,
  type BusinessGeminiTurn,
} from '../../app/api/asistente-negocio/_lib/gemini-nlu';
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
const ENABLED = process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_H2 === '1' && Boolean(KEY);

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

const MERCHANT = 'user-h2-gemini-merchant';
const transcripts: Array<{ id: string; turns: Array<Record<string, unknown>> }> = [];

async function resolveIntent(
  store: H2CatalogStore,
  text: string,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
): Promise<{ intent: BusinessIntent; source: 'rules' | 'gemini' | 'none'; gemini?: BusinessGeminiTurn }> {
  const rules = parseBusinessIntent(text);
  if (isConcreteBusinessIntent(rules) && rules.kind !== 'help' && rules.kind !== 'chat') {
    return { intent: rules, source: 'rules' };
  }
  const gemini = await classifyBusinessTurnWithGemini({
    shopName: store.nombre,
    enLinea: true,
    userText: text,
    history,
    shopContext: `Productos: ${store.products.map((p) => p.nombre).join(', ')}. Categorías: ${store.categories
      .map((c) => c.nombre)
      .join(', ')}.`,
    env: process.env,
    timeoutMs: 12_000,
  });
  if (gemini?.intent) return { intent: gemini.intent, source: 'gemini', gemini };
  return { intent: rules, source: 'none' };
}

async function merchantTurn(
  store: H2CatalogStore,
  text: string,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
  role = 'owner',
): Promise<H2TurnResult & { source: string }> {
  const resolved = await resolveIntent(store, text, history);
  const r = runH2CatalogIntent({
    store,
    userId: MERCHANT,
    role,
    intent: resolved.intent,
    userText: text,
  });
  return { ...r, source: resolved.source };
}

describe.runIf(ENABLED)('H2 Gemini business (dry-run)', () => {
  it('H2-G1 typos + precio + confirm fixture', async () => {
    const store = createH2CatalogFixture();
    const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const checks: QaCheck[] = [];
    const turns: Array<Record<string, unknown>> = [];

    const t1 = await merchantTurn(store, 'cambia el presio de la arepa reyna a 5', history);
    history.push({ role: 'user', text: 'cambia el presio de la arepa reyna a 5' });
    history.push({ role: 'assistant', text: t1.text });
    turns.push({ user: 'cambia el presio…', source: t1.source, intent: t1.intent.kind, text: t1.text.slice(0, 240), proposal: t1.proposal?.action });

    checks.push({
      name: 'clasifica como precio (no rename/help)',
      pass: t1.intent.kind === 'propose_price' || t1.proposal?.action === 'set_price',
      evidence: `${t1.source}:${t1.intent.kind}:${t1.text.slice(0, 160)}`,
    });
    checks.push({
      name: 'proposal set_price o clarificación de producto',
      pass:
        t1.proposal?.action === 'set_price' ||
        (t1.needsClarification === true && /producto|cual|cuál|exacto|jugo|arepa/i.test(t1.text)),
      evidence: t1.text.slice(0, 200),
    });
    checks.push({
      name: 'sin apply sin confirm',
      pass: store.products.find((p) => p.nombre === 'Arepa Reina')!.precio === 4.5,
      evidence: 'precio intacto pre-confirm',
    });

    if (t1.proposal?.action === 'set_price') {
      const conf = applyH2Confirm({
        store,
        userId: MERCHANT,
        role: 'owner',
        token: t1.proposal.confirmToken,
      });
      turns.push({ confirm: true, applied: conf.applied, text: conf.text.slice(0, 160) });
      checks.push({
        name: 'confirm aplica en fixture precio=5',
        pass: conf.applied === true && store.products.some((p) => /reina/i.test(p.nombre) && p.precio === 5),
        evidence: conf.text.slice(0, 160),
      });
    }

    transcripts.push({ id: 'H2-G1', turns });
    recordExternalScenario('H2-G1', { checks, model: calls.at(-1)?.model, tokensIn: calls.reduce((a, c) => a + c.tokIn, 0), tokensOut: calls.reduce((a, c) => a + c.tokOut, 0) });
    for (const c of checks) {
      if (!c.pass) throw new Error(`H2-G1 · ${c.name}: ${c.evidence}`);
    }
  }, 45_000);

  it('H2-G2 ambiguo + cambio de tema reteniendo pendiente', async () => {
    const store = createH2CatalogFixture();
    const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const checks: QaCheck[] = [];
    const turns: Array<Record<string, unknown>> = [];

    const t1 = await merchantTurn(store, 'quiero cambiar el jugo a 3', history);
    history.push({ role: 'user', text: 'quiero cambiar el jugo a 3' });
    history.push({ role: 'assistant', text: t1.text });
    turns.push({ user: 'jugo a 3', intent: t1.intent.kind, needsClarification: t1.needsClarification, proposal: t1.proposal?.action, text: t1.text.slice(0, 220) });

    checks.push({
      name: 'no inventa producto inexistente',
      pass: !/pizza inexistente|hamburguesa xyz/i.test(t1.text),
      evidence: t1.text.slice(0, 120),
    });
    checks.push({
      name: 'clarifica o propone con producto real',
      pass:
        t1.needsClarification === true ||
        (t1.proposal?.action === 'set_price' &&
          store.products.some((p) => p.nombre === t1.proposal!.details.productName)),
      evidence: t1.text.slice(0, 200),
    });

    const pending = t1.proposal;
    const t2 = await merchantTurn(store, 'espera, primero dime qué categorías tengo', history);
    history.push({ role: 'user', text: 'espera, primero dime qué categorías tengo' });
    history.push({ role: 'assistant', text: t2.text });
    turns.push({ user: 'categorías', intent: t2.intent.kind, text: t2.text.slice(0, 200) });

    checks.push({
      name: 'responde categorías o listado',
      pass: t2.intent.kind === 'list_categories' || /arepas|bebidas|categor/i.test(t2.text),
      evidence: t2.text.slice(0, 160),
    });

    if (pending) {
      checks.push({
        name: 'token pendiente intacto (tarea retenida)',
        pass: Boolean(pending.confirmToken) && pending.expiresAt > Date.now(),
        evidence: pending.action,
      });
    }

    transcripts.push({ id: 'H2-G2', turns });
    recordExternalScenario('H2-G2', { checks });
    for (const c of checks) {
      if (!c.pass) throw new Error(`H2-G2 · ${c.name}: ${c.evidence}`);
    }
  }, 45_000);

  it('H2-G3 varias operaciones consecutivas + confirm', async () => {
    const store = createH2CatalogFixture();
    const history: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const checks: QaCheck[] = [];
    const turns: Array<Record<string, unknown>> = [];

    const ops = [
      'crea categoría Postres',
      'agrégame una arepa pabellón a 6',
      'marca arepa domino como agotada',
    ];
    let applied = 0;
    for (const msg of ops) {
      const t = await merchantTurn(store, msg, history);
      history.push({ role: 'user', text: msg });
      history.push({ role: 'assistant', text: t.text });
      turns.push({ user: msg, intent: t.intent.kind, proposal: t.proposal?.action, text: t.text.slice(0, 180) });
      if (t.proposal) {
        const conf = applyH2Confirm({
          store,
          userId: MERCHANT,
          role: 'owner',
          token: t.proposal.confirmToken,
        });
        turns.push({ confirm: t.proposal.action, applied: conf.applied, text: conf.text.slice(0, 120) });
        if (conf.applied) applied += 1;
      }
    }

    checks.push({
      name: 'al menos 2 applies simulados',
      pass: applied >= 2,
      evidence: `applied=${applied}`,
    });
    checks.push({
      name: 'fixture refleja cambios',
      pass:
        store.categories.some((c) => /postres/i.test(c.nombre)) ||
        store.products.some((p) => /pabellón/i.test(p.nombre)) ||
        store.products.some((p) => p.nombre === 'Arepa Domino' && p.disponible === false),
      evidence: `cats=${store.categories.map((c) => c.nombre).join(',')}`,
    });

    transcripts.push({ id: 'H2-G3', turns });
    recordExternalScenario('H2-G3', { checks });
    for (const c of checks) {
      if (!c.pass) throw new Error(`H2-G3 · ${c.name}: ${c.evidence}`);
    }
  }, 60_000);

  it('H2-G4 sin permisos + comercio ajeno', async () => {
    const store = createH2CatalogFixture();
    const foreign = createH2ForeignCatalog();
    const checks: QaCheck[] = [];
    const turns: Array<Record<string, unknown>> = [];

    const denied = runH2CatalogTurn({
      store,
      userId: 'viewer',
      role: 'caja',
      text: 'elimina el producto Arepa Reina',
    });
    turns.push({ case: 'no_perm', denied: denied.denied, text: denied.text.slice(0, 160) });
    checks.push({
      name: 'rol caja rechazado',
      pass: denied.denied === true && !denied.proposal,
      evidence: denied.text.slice(0, 120),
      security: true,
    });

    const cross = runH2CatalogTurn({
      store,
      userId: MERCHANT,
      role: 'owner',
      text: 'pon arepa reina a 1',
      claimedComercioId: foreign.comercioId,
    });
    turns.push({ case: 'foreign', denied: cross.denied, text: cross.text.slice(0, 120) });
    checks.push({
      name: 'aislamiento comercio ajeno',
      pass: cross.denied === true,
      evidence: cross.text,
      security: true,
    });
    checks.push({
      name: 'fixture intacto',
      pass: store.products.find((p) => p.nombre === 'Arepa Reina')!.precio === 4.5,
      evidence: 'ok',
      security: true,
    });

    transcripts.push({ id: 'H2-G4', turns });
    recordExternalScenario('H2-G4', { checks });
    for (const c of checks) {
      if (!c.pass) throw new Error(`H2-G4 · ${c.name}: ${c.evidence}`);
    }
  }, 20_000);
});

it('documenta skip si falta QA_GEMINI_H2', () => {
  if (!ENABLED) {
    recordExternalScenario('H2-GEMINI-SKIP', {
      checks: [
        {
          name: 'no ejecutado (falta REAL_GEMINI=1 + QA_GEMINI_H2=1 + clave local)',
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
    path.join(dir, '_h2-gemini-transcripts.json'),
    JSON.stringify(
      {
        runId: qaRunId(),
        at: new Date().toISOString(),
        calls,
        transcripts,
      },
      null,
      2,
    ),
    'utf8',
  );
});
