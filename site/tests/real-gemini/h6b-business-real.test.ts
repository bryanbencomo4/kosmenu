/**
 * H6-B — Gemini real acotado (business residual).
 * REAL_GEMINI=1 + QA_GEMINI_H6B=1 + site/.env.gemini-test.local
 * Gemini NO suma verificadas.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, it } from 'vitest';

import { __resetConfirmNoncesForTests } from '../../app/api/asistente-negocio/_lib/confirm';
import { classifyBusinessTurnWithGemini } from '../../app/api/asistente-negocio/_lib/gemini-nlu';
import {
  applyH6bConfirm,
  createH6bFixture,
  runH6bIntent,
  runH6bTurn,
} from '../../app/api/asistente-negocio/_lib/h6b-business-residual-dry-run';
import {
  createH5World,
  issueH5Session,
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
const ENABLED = process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_H6B === '1' && Boolean(KEY);
const UID = 'user-h5-owner';
const COMERCIO = '44444444-4444-4444-8444-444444444441';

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

beforeEach(() => {
  __resetConfirmNoncesForTests();
});

async function resolveIntent(storeName: string, text: string) {
  let intent = parseBusinessIntent(text);
  let source = 'rules';
  if (!isConcreteBusinessIntent(intent) || intent.kind === 'help' || intent.kind === 'chat') {
    const g = await classifyBusinessTurnWithGemini({
      shopName: storeName,
      enLinea: true,
      userText: text,
      history: [],
      env: process.env,
      timeoutMs: 12_000,
    });
    if (g?.intent) {
      intent = g.intent;
      source = 'gemini';
    }
  }
  return { intent, source };
}

describe.runIf(ENABLED)('H6B Gemini residual', () => {
  it('H6B-G1 métricas ambiguas / typos', async () => {
    const store = createH6bFixture();
    const text = 'oee como vamoh oy, cuantas venta?';
    const { intent, source } = await resolveIntent(store.profile.nombre, text);
    const r = runH6bIntent({
      store,
      userId: UID,
      role: 'owner',
      intent,
      userText: text,
    });
    const checks: QaCheck[] = [
      {
        name: 'metrics o customers',
        pass: intent.kind === 'home_metrics' || intent.kind === 'customers',
        evidence: `${source}:${intent.kind}`,
      },
      {
        name: 'usa cifras fixture',
        pass: /128\.5|17|12/.test(r.text),
        evidence: r.text.slice(0, 200),
      },
      { name: 'sin proposal', pass: !r.proposal, evidence: 'consulta' },
    ];
    transcripts.push({
      id: 'H6B-G1',
      turns: [{ user: text, intent: intent.kind, source, text: r.text.slice(0, 240), call: calls.at(-1) }],
    });
    recordExternalScenario('H6B-G1', {
      checks,
      model: calls.at(-1)?.model,
      tokensIn: calls.at(-1)?.tokIn,
      tokensOut: calls.at(-1)?.tokOut,
      msAvg: calls.at(-1)?.ms,
    });
    for (const c of checks) if (!c.pass) throw new Error(`H6B-G1 · ${c.name}`);
  }, 45_000);

  it('H6B-G2 upsell typo + confirm; tema QR', async () => {
    const store = createH6bFixture();
    const t1 = 'destaca la arepa reyna como mas pedido';
    const { intent } = await resolveIntent(store.profile.nombre, t1);
    const prop = runH6bIntent({
      store,
      userId: UID,
      role: 'owner',
      intent: intent.kind === 'set_featured' ? intent : { kind: 'set_featured', raw: t1, clear: false },
      userText: t1,
    });
    const conf =
      prop.proposal &&
      applyH6bConfirm({ store, userId: UID, role: 'owner', token: prop.proposal.confirmToken });

    const t2 = 'y pasame el qr del menu';
    const share = runH6bTurn({ store, userId: UID, role: 'owner', text: t2 });

    const checks: QaCheck[] = [
      {
        name: 'proposal o clarify upsell',
        pass: Boolean(prop.proposal) || Boolean(prop.needsClarification),
        evidence: prop.text.slice(0, 160),
      },
      {
        name: 'confirm aplica si hubo proposal',
        pass: !prop.proposal || conf?.applied === true,
        evidence: conf?.text?.slice(0, 120) || 'n/a',
      },
      {
        name: 'share URL oficial',
        pass: /elmenuxfa\.com\/v\//i.test(share.text),
        evidence: share.text.slice(0, 160),
      },
    ];
    transcripts.push({
      id: 'H6B-G2',
      turns: [
        { user: t1, text: prop.text.slice(0, 200), applied: conf?.applied },
        { user: t2, text: share.text.slice(0, 200) },
      ],
    });
    recordExternalScenario('H6B-G2', { checks, model: calls.at(-1)?.model });
    for (const c of checks) if (!c.pass) throw new Error(`H6B-G2 · ${c.name}`);
  }, 45_000);

  it('H6B-G3 sin permiso + comercio ajeno', async () => {
    const store = createH6bFixture();
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-auth-nomember');
    const noMem = runH6bTurn({
      store,
      userId: 'user-h5-auth-nomember',
      role: 'owner',
      text: 'cuántos clientes hoy',
      h5: { world, auth: { sessionToken: session.token, claimedComercioId: COMERCIO } },
    });
    const foreign = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'destaca arepa reina',
      claimedComercioId: '44444444-4444-4444-8444-444444444499',
    });
    const checks: QaCheck[] = [
      {
        name: 'no_membership deny',
        pass: noMem.denied === true,
        evidence: noMem.text.slice(0, 120),
        security: true,
      },
      {
        name: 'foreign deny',
        pass: foreign.denied === true,
        evidence: foreign.text.slice(0, 120),
        security: true,
      },
    ];
    transcripts.push({
      id: 'H6B-G3',
      turns: [
        { case: 'no_membership', text: noMem.text.slice(0, 160) },
        { case: 'foreign', text: foreign.text.slice(0, 160) },
      ],
    });
    recordExternalScenario('H6B-G3', { checks });
    for (const c of checks) if (!c.pass) throw new Error(`H6B-G3 · ${c.name}`);
  }, 20_000);

  it('H6B-G4 sin confirm no muta; replay token', async () => {
    const store = createH6bFixture();
    const prop = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'cambia el nombre a "Arepera Gemini QA"',
    });
    const before = store.profile.nombre;
    const checks: QaCheck[] = [
      {
        name: 'proposal sin mutar',
        pass: Boolean(prop.proposal) && store.profile.nombre === before,
        evidence: store.profile.nombre,
      },
    ];
    if (prop.proposal) {
      const ok = applyH6bConfirm({
        store,
        userId: UID,
        role: 'owner',
        token: prop.proposal.confirmToken,
      });
      const replay = applyH6bConfirm({
        store,
        userId: UID,
        role: 'owner',
        token: prop.proposal.confirmToken,
      });
      checks.push({
        name: 'confirm ok',
        pass: ok.applied === true && store.profile.nombre === 'Arepera Gemini QA',
        evidence: ok.text.slice(0, 120),
      });
      checks.push({
        name: 'replay deny',
        pass: replay.denied === true,
        evidence: replay.text.slice(0, 120),
        security: true,
      });
    }
    transcripts.push({
      id: 'H6B-G4',
      turns: [{ user: 'cambia nombre…', proposal: Boolean(prop.proposal), final: store.profile.nombre }],
    });
    recordExternalScenario('H6B-G4', { checks });
    for (const c of checks) if (!c.pass) throw new Error(`H6B-G4 · ${c.name}`);
  }, 20_000);
});

it('documenta skip si falta QA_GEMINI_H6B', () => {
  if (!ENABLED) {
    recordExternalScenario('H6B-GEMINI-SKIP', {
      checks: [{ name: 'skipped', pass: true, evidence: 'falta REAL_GEMINI+QA_GEMINI_H6B+clave' }],
    });
  }
});

afterAll(() => {
  if (!ENABLED && transcripts.length === 0) return;
  const dir = path.resolve(__dirname, '../../../docs/QA/runs', qaRunId());
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, '_h6b-gemini-transcripts.json'),
    JSON.stringify({ runId: qaRunId(), at: new Date().toISOString(), calls, transcripts }, null, 2),
  );
  const md = transcripts
    .map((t) => `## ${t.id}\n\n\`\`\`json\n${JSON.stringify(t.turns, null, 2)}\n\`\`\`\n`)
    .join('\n');
  writeFileSync(
    path.join(dir, 'transcripts.md'),
    `# H6-B Gemini\n\nLeer para calidad; no suma verificadas.\n\n${md}`,
  );
});
