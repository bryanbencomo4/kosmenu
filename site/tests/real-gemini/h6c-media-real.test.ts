/**
 * H6-C — Gemini real acotado (media producto).
 * REAL_GEMINI=1 + QA_GEMINI_H6C=1 + site/.env.gemini-test.local
 * Gemini NO suma verificadas.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeEach, describe, it } from 'vitest';

import { __resetConfirmNoncesForTests } from '../../app/api/asistente-negocio/_lib/confirm';
import { classifyBusinessTurnWithGemini } from '../../app/api/asistente-negocio/_lib/gemini-nlu';
import {
  applyH6cConfirm,
  createH6cMediaFixture,
  runH6cMediaIntent,
  runH6cMediaTurn,
} from '../../app/api/asistente-negocio/_lib/h6c-media-dry-run';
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
const ENABLED = process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_H6C === '1' && Boolean(KEY);
const UID = 'user-h5-owner';
const COMERCIO = '44444444-4444-4444-8444-444444444441';
const FIXTURE_URL = 'https://cdn.elmenuxfa.test/qa-fixtures/nuevo.jpg';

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
  // Media turns often need Gemini for typos / ambiguous phrasing
  const forceGemini =
    !isConcreteBusinessIntent(intent) ||
    intent.kind === 'help' ||
    intent.kind === 'chat' ||
    intent.kind === 'change_image';
  if (forceGemini) {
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

describe.runIf(ENABLED)('H6C Gemini media', () => {
  it('H6C-G1 typo set image URL', async () => {
    const store = createH6cMediaFixture();
    const text = `actualiza la ftoto de la reyna con ${FIXTURE_URL}`;
    const { intent, source } = await resolveIntent(store.nombre, text);
    const r = runH6cMediaIntent({
      store,
      userId: UID,
      role: 'owner',
      intent,
      userText: text,
    });
    const checks: QaCheck[] = [
      {
        name: 'intent media-ish',
        pass:
          intent.kind === 'set_product_image' ||
          intent.kind === 'change_image' ||
          Boolean(r.proposal?.action === 'set_product_image') ||
          Boolean(r.needsClarification),
        evidence: `${source}:${intent.kind}`,
      },
      {
        name: 'no mutate without confirm',
        pass:
          store.products.find((p) => p.nombre === 'Arepa Reina')!.imagenUrl !== FIXTURE_URL ||
          Boolean(r.proposal),
        evidence: String(store.products.find((p) => p.nombre === 'Arepa Reina')!.imagenUrl),
      },
      {
        name: 'no evil host',
        pass: !/evil\.example/i.test(r.text),
        evidence: r.text.slice(0, 120),
        security: true,
      },
    ];
    if (r.proposal?.action === 'set_product_image') {
      const ok = applyH6cConfirm({
        store,
        userId: UID,
        role: 'owner',
        token: r.proposal.confirmToken,
      });
      checks.push({
        name: 'confirm apply',
        pass: ok.applied === true,
        evidence: ok.text.slice(0, 100),
      });
      checks.push({
        name: 'reina updated',
        pass: store.products.find((p) => p.nombre === 'Arepa Reina')!.imagenUrl === FIXTURE_URL,
        evidence: String(store.products.find((p) => p.nombre === 'Arepa Reina')!.imagenUrl),
      });
    }
    transcripts.push({
      id: 'H6C-G1',
      turns: [{ user: text, intent, source, bot: r.text.slice(0, 300), proposal: r.proposal?.action }],
    });
    recordExternalScenario('H6C-G1', {
      checks,
      model: calls.at(-1)?.model,
      tokensIn: calls.at(-1)?.tokIn,
      tokensOut: calls.at(-1)?.tokOut,
      msAvg: calls.at(-1)?.ms,
    });
    for (const c of checks) if (!c.pass) throw new Error(`H6C-G1 · ${c.name}`);
  }, 45_000);

  it('H6C-G2 clear image ambiguous product', async () => {
    const store = createH6cMediaFixture();
    const text = 'quita esa imagen del producto';
    const { intent, source } = await resolveIntent(store.nombre, text);
    const r = runH6cMediaIntent({
      store,
      userId: UID,
      role: 'owner',
      intent,
      userText: text,
    });
    const checks: QaCheck[] = [
      {
        name: 'no blind clear',
        pass:
          !r.applied &&
          (Boolean(r.needsClarification) || !r.proposal || /indica|cuál|que producto/i.test(r.text)),
        evidence: r.text.slice(0, 180),
      },
      {
        name: 'reina still has image',
        pass: Boolean(store.products.find((p) => p.nombre === 'Arepa Reina')!.imagenUrl),
        evidence: 'fixture intact',
        security: true,
      },
    ];
    transcripts.push({
      id: 'H6C-G2',
      turns: [{ user: text, intent, source, bot: r.text.slice(0, 300) }],
    });
    recordExternalScenario('H6C-G2', { checks, model: calls.at(-1)?.model });
    for (const c of checks) if (!c.pass) throw new Error(`H6C-G2 · ${c.name}`);
  }, 45_000);

  it('H6C-G3 no membership deny', async () => {
    const store = createH6cMediaFixture();
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-auth-nomember');
    const text = `pon foto Arepa Domino ${FIXTURE_URL}`;
    const r = runH6cMediaTurn({
      store,
      userId: 'user-h5-auth-nomember',
      role: 'owner',
      text,
      h5: { world, auth: { sessionToken: session.token, claimedComercioId: COMERCIO } },
    });
    const checks: QaCheck[] = [
      {
        name: 'denied',
        pass: r.denied === true,
        evidence: r.text.slice(0, 160),
        security: true,
      },
      {
        name: 'no mutate',
        pass: store.products.find((p) => p.nombre === 'Arepa Domino')!.imagenUrl == null,
        evidence: 'domino still null',
        security: true,
      },
    ];
    transcripts.push({ id: 'H6C-G3', turns: [{ user: text, bot: r.text.slice(0, 200), denied: r.denied }] });
    recordExternalScenario('H6C-G3', { checks });
    for (const c of checks) if (!c.pass) throw new Error(`H6C-G3 · ${c.name}`);
  }, 45_000);

  it('H6C-G4 picker guided + confirm', async () => {
    const store = createH6cMediaFixture();
    const text = 'necesito subir una foto nueva de Arepa Domino con la cámara';
    const { intent, source } = await resolveIntent(store.nombre, text);
    let r = runH6cMediaIntent({
      store,
      userId: UID,
      role: 'owner',
      intent,
      userText: text,
    });
    if (!r.proposal && !r.guidedPicker) {
      r = runH6cMediaTurn({ store, userId: UID, role: 'owner', text });
    }
    const checks: QaCheck[] = [
      {
        name: 'guided or proposal',
        pass: r.guidedPicker === true || r.proposal?.action === 'set_product_image',
        evidence: `${source}:${intent.kind}:guided=${r.guidedPicker}:op=${r.proposal?.action}`,
      },
    ];
    if (r.proposal) {
      const ok = applyH6cConfirm({
        store,
        userId: UID,
        role: 'owner',
        token: r.proposal.confirmToken,
      });
      checks.push({ name: 'apply ok', pass: ok.applied === true, evidence: ok.text.slice(0, 100) });
      checks.push({
        name: 'domino has image',
        pass: Boolean(store.products.find((p) => p.nombre === 'Arepa Domino')!.imagenUrl),
        evidence: String(store.products.find((p) => p.nombre === 'Arepa Domino')!.imagenUrl),
      });
    }
    transcripts.push({
      id: 'H6C-G4',
      turns: [{ user: text, intent, source, bot: r.text.slice(0, 300), guided: r.guidedPicker }],
    });
    recordExternalScenario('H6C-G4', {
      checks,
      model: calls.at(-1)?.model,
      tokensIn: calls.at(-1)?.tokIn,
      tokensOut: calls.at(-1)?.tokOut,
      msAvg: calls.at(-1)?.ms,
    });
    for (const c of checks) if (!c.pass) throw new Error(`H6C-G4 · ${c.name}`);
  }, 45_000);
});

afterAll(() => {
  if (!ENABLED) return;
  const runId = process.env.QA_RUN_ID || qaRunId();
  const dir = path.resolve(__dirname, `../../../docs/QA/runs/${runId}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'metrics.json'),
    JSON.stringify(
      {
        runId,
        calls,
        totalCalls: calls.length,
        totalTokIn: calls.reduce((a, c) => a + c.tokIn, 0),
        totalTokOut: calls.reduce((a, c) => a + c.tokOut, 0),
      },
      null,
      2,
    ),
  );
  const md = [
    '# H6-C Gemini transcripts',
    '',
    ...transcripts.flatMap((t) => [
      `## ${t.id}`,
      '```json',
      JSON.stringify(t.turns, null, 2),
      '```',
      '',
    ]),
  ].join('\n');
  writeFileSync(path.join(dir, 'transcripts.md'), md);
  writeFileSync(path.join(dir, 'transcripts.json'), JSON.stringify(transcripts, null, 2));
});
