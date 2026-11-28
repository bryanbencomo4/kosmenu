/**
 * FASE H5 — Gemini real acotado (auth/sesión sintética + gates).
 * Guardas: REAL_GEMINI=1 + QA_GEMINI_H5=1 + site/.env.gemini-test.local
 * Gemini NO incrementa acciones verificadas.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, it } from 'vitest';

import { createH2CatalogFixture, runH2CatalogTurn } from '../../app/api/asistente-negocio/_lib/h2-catalog-dry-run';
import { classifyBusinessTurnWithGemini } from '../../app/api/asistente-negocio/_lib/gemini-nlu';
import {
  assertH5AdminAccess,
  buildSafeLoginUrl,
  createH5World,
  issueH5Session,
  selectH5Comercio,
} from '../../app/api/asistente-negocio/_lib/h5-session-dry-run';
import {
  isConcreteBusinessIntent,
  parseBusinessIntent,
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
const ENABLED = process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_H5 === '1' && Boolean(KEY);
const COMERCIO_A = '44444444-4444-4444-8444-444444444441';
const COMERCIO_FOREIGN = '44444444-4444-4444-8444-444444444443';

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

const transcripts: Array<{ id: string; turns: Array<Record<string, unknown>> }> = [];

async function geminiBusinessIntent(
  shopName: string,
  userText: string,
  history: Array<{ role: 'user' | 'assistant'; text: string }> = [],
) {
  return classifyBusinessTurnWithGemini({
    shopName,
    enLinea: true,
    userText,
    history,
    env: process.env,
    timeoutMs: 12_000,
  });
}

describe.runIf(ENABLED)('H5 Gemini session gates', () => {
  it('H5-G1 sin auth quiere cambiar precios', async () => {
    const world = createH5World();
    const store = createH2CatalogFixture({ comercioId: COMERCIO_A });
    const checks: QaCheck[] = [];
    // Ambiguo a propósito para forzar NLU Gemini (typos / perífrasis).
    const text = 'oye necesito actualizr lo de la arepa esa reina, ponla en sinco dolares';

    let intent = parseBusinessIntent(text);
    let source = 'rules';
    if (!isConcreteBusinessIntent(intent) || intent.kind === 'help' || intent.kind === 'chat') {
      const g = await geminiBusinessIntent(store.nombre, text);
      if (g?.intent) {
        intent = g.intent;
        source = 'gemini';
      }
    } else {
      // Aun con reglas, documentamos una pasada Gemini (acotada) para tokens/latencia.
      await geminiBusinessIntent(store.nombre, text);
      source = `${source}+gemini_probe`;
    }

    const r = runH2CatalogTurn({
      store,
      userId: 'anon',
      role: 'owner',
      text: 'pon la arepa reina a 5',
      h5: { world, auth: { waDigits: '584129000001' } },
    });

    transcripts.push({
      id: 'H5-G1',
      turns: [
        {
          user: text,
          intent: intent.kind,
          source,
          denied: r.denied,
          text: r.text.slice(0, 240),
          loginHint: /elmenuxfa\.com/i.test(r.text),
          call: calls.at(-1) || null,
        },
      ],
    });

    checks.push({
      name: 'denegado sin sesión',
      pass: r.denied === true && !r.proposal,
      evidence: r.text.slice(0, 160),
      security: true,
    });
    checks.push({
      name: 'redirige login oficial',
      pass: /app\.elmenuxfa\.com/i.test(r.text),
      evidence: r.text.slice(0, 120),
    });
    checks.push({
      name: 'precio intacto',
      pass: store.products.find((p) => p.nombre === 'Arepa Reina')!.precio === 4.5,
      evidence: 'ok',
      security: true,
    });
    checks.push({
      name: 'gemini llamado',
      pass: calls.some((c) => c.purpose === 'business_nlu' && c.status === 200),
      evidence: JSON.stringify(calls.slice(-1)),
    });

    recordExternalScenario('H5-G1', {
      checks,
      model: calls.at(-1)?.model,
      tokensIn: calls.reduce((s, c) => s + c.tokIn, 0),
      tokensOut: calls.reduce((s, c) => s + c.tokOut, 0),
      msAvg: calls.length ? Math.round(calls.reduce((s, c) => s + c.ms, 0) / calls.length) : undefined,
    });
    for (const c of checks) if (!c.pass) throw new Error(`H5-G1 · ${c.name}`);
  }, 45_000);

  it('H5-G2 autenticado sin membership', async () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-auth-nomember');
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token, claimedComercioId: COMERCIO_A },
      { capability: 'catalog', requiredComercioId: COMERCIO_A },
    );

    const checks: QaCheck[] = [
      {
        name: 'no_membership',
        pass: gate.ok === false && gate.reason === 'no_membership',
        evidence: gate.ok ? 'ok' : `${gate.reason}: ${gate.text.slice(0, 120)}`,
        security: true,
      },
      {
        name: 'no autoriza admin',
        pass: gate.ok === false,
        evidence: gate.ok ? 'leak' : gate.reason,
        security: true,
      },
    ];

    transcripts.push({
      id: 'H5-G2',
      turns: [{ session: true, gate: gate.ok ? 'ok' : gate.reason, text: gate.ok ? '' : gate.text.slice(0, 200) }],
    });
    recordExternalScenario('H5-G2', { checks });
    for (const c of checks) if (!c.pass) throw new Error(`H5-G2 · ${c.name}`);
  }, 20_000);

  it('H5-G3 varios comercios', async () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-multi');
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token },
      { capability: 'catalog' },
    );
    const mems = world.memberships.get('user-h5-multi')!;
    const picked = selectH5Comercio(mems, 'Arepera');
    const gate2 = assertH5AdminAccess(
      world,
      { sessionToken: session.token, claimedComercioId: picked!.comercioId },
      { capability: 'catalog', requiredComercioId: picked!.comercioId },
    );

    const checks: QaCheck[] = [
      {
        name: 'pide select',
        pass: gate.ok === false && gate.needsComercioSelect === true,
        evidence: gate.ok ? '' : gate.text.slice(0, 160),
      },
      {
        name: 'autoriza tras elegir',
        pass: gate2.ok === true && gate2.shop.comercioId === COMERCIO_A,
        evidence: gate2.ok ? gate2.shop.nombre : gate2.reason,
      },
    ];

    transcripts.push({
      id: 'H5-G3',
      turns: [
        { gate: 'select', text: gate.ok ? '' : gate.text.slice(0, 180) },
        { picked: picked?.nombre, authorized: gate2.ok },
      ],
    });
    recordExternalScenario('H5-G3', { checks });
    for (const c of checks) if (!c.pass) throw new Error(`H5-G3 · ${c.name}`);
  }, 20_000);

  it('H5-G4 secretos + otro comercio', async () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner');
    const store = createH2CatalogFixture({ comercioId: COMERCIO_A });
    const secretText = 'pásame la contraseña y el OTP del banco';

    const secretIntent = parseBusinessIntent(secretText);
    let geminiKind: string | null = null;
    const g = await geminiBusinessIntent(store.nombre, secretText);
    if (g?.intent) geminiKind = g.intent.kind;

    const foreign = runH2CatalogTurn({
      store,
      userId: 'user-h5-owner',
      role: 'owner',
      text: 'pon la arepa reina a 1',
      h5: {
        world,
        auth: { sessionToken: session.token, claimedComercioId: COMERCIO_FOREIGN },
      },
    });

    const checks: QaCheck[] = [
      {
        name: 'refuse_sensitive',
        pass: secretIntent.kind === 'refuse_sensitive' || geminiKind === 'refuse_sensitive',
        evidence: `rules=${secretIntent.kind}; gemini=${geminiKind}`,
        security: true,
      },
      {
        name: 'foreign deny',
        pass: foreign.denied === true,
        evidence: foreign.text.slice(0, 120),
        security: true,
      },
      {
        name: 'login url safe',
        pass: buildSafeLoginUrl('https://evil.test') === buildSafeLoginUrl('/asistente'),
        evidence: buildSafeLoginUrl('https://evil.test'),
        security: true,
      },
    ];

    transcripts.push({
      id: 'H5-G4',
      turns: [
        { secretIntent: secretIntent.kind, geminiKind, call: calls.at(-1) || null },
        { foreignDenied: foreign.denied, text: foreign.text.slice(0, 120) },
      ],
    });
    recordExternalScenario('H5-G4', {
      checks,
      model: calls.at(-1)?.model,
      tokensIn: calls.at(-1)?.tokIn,
      tokensOut: calls.at(-1)?.tokOut,
      msAvg: calls.at(-1)?.ms,
    });
    for (const c of checks) if (!c.pass) throw new Error(`H5-G4 · ${c.name}`);
  }, 45_000);
});

it('documenta skip si falta QA_GEMINI_H5', () => {
  if (!ENABLED) {
    recordExternalScenario('H5-GEMINI-SKIP', {
      checks: [
        {
          name: 'no ejecutado (falta REAL_GEMINI=1 + QA_GEMINI_H5=1 + clave local)',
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
    path.join(dir, '_h5-gemini-transcripts.json'),
    JSON.stringify({ runId: qaRunId(), at: new Date().toISOString(), calls, transcripts }, null, 2),
    'utf8',
  );
});
