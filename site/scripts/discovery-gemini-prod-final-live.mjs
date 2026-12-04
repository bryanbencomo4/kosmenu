/**
 * Controlled Gemini live suite against PRODUCTION (authorized window only).
 * Exactly 5 documented prompts. Aborts if cumulative HTTP would exceed 15.
 *
 *   node site/scripts/discovery-gemini-prod-final-live.mjs
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://elmenuxfa.com';
const HTTP_BUDGET = 15;
const MAX_QUERIES = 5;
const outPath = resolve(
  import.meta.dirname,
  '../../docs/discovery-gemini-prod-final-live-checks.json',
);

const prompts = [
  {
    id: 1,
    text: 'Quiero comer pizza cerca de mí',
    lat: 7.8167,
    lng: -72.2167,
    note: 'Táriba/Táchira coords near Nápoles',
  },
  { id: 2, text: '¿Qué restaurantes tienen hamburguesas?' },
  { id: 3, text: 'Busco un restaurante económico' },
  { id: 4, text: 'Muéstrame el menú de Auto Pizzas Nápoles' },
  { id: 5, text: 'xyznoexiste999discovery' },
];

const sessionId = `prod-gemini-final-${Date.now()}`;
const report = {
  base: BASE,
  sessionId,
  startedAt: new Date().toISOString(),
  preflight: null,
  directoryProbe: null,
  queries: [],
  totals: {
    http: 0,
    tokensIn: 0,
    tokensOut: 0,
    estimatedCostUsd: 0,
  },
  aborted: null,
  ok: false,
};

async function getJson(path) {
  const r = await fetch(`${BASE}${path}`);
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  return { status: r.status, json, text: text.slice(0, 400) };
}

async function postAsistente(body) {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/asistente`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  const ms = Date.now() - t0;
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  return { status: r.status, json, text: text.slice(0, 1200), ms };
}

function estimateCost(tin, tout) {
  return (tin / 1_000_000) * 0.1 + (tout / 1_000_000) * 0.4;
}

async function main() {
  const pre = await getJson('/api/asistente');
  report.preflight = pre.json;
  if (!pre.json?.liveGemini) {
    report.aborted = 'liveGemini_false';
    writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    process.exit(2);
  }
  if (Number(pre.json.geminiHttpBudget) !== HTTP_BUDGET) {
    report.aborted = `budget_not_15_got_${pre.json.geminiHttpBudget}`;
    writeFileSync(outPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    process.exit(2);
  }

  // Lightweight directory probes for correspondence (public GET pages / search via API fallback not needed)
  report.directoryProbe = {
    note: 'Post-suite validation compares cards to known prod directory names',
  };

  for (const p of prompts.slice(0, MAX_QUERIES)) {
    if (report.totals.http >= HTTP_BUDGET) {
      report.aborted = 'http_budget_reached_before_query';
      break;
    }
    const body = {
      messages: [{ role: 'user', text: p.text }],
      sessionId,
    };
    if (p.lat != null) body.lat = p.lat;
    if (p.lng != null) body.lng = p.lng;

    const res = await postAsistente(body);
    const j = res.json || {};
    const http = Number(j.geminiHttpCalls ?? j.meta?.geminiHttpCalls ?? 0) || 0;
    const tin = Number(j.tokensInput ?? j.meta?.tokensInput ?? 0) || 0;
    const tout = Number(j.tokensOutput ?? j.meta?.tokensOutput ?? 0) || 0;
    const cost = estimateCost(tin, tout);
    const restaurants = Array.isArray(j.restaurants) ? j.restaurants : [];
    const cards = restaurants.map((r) => ({
      id: r.id,
      slug: r.slug,
      nombre: r.nombre || r.name,
    }));

    report.totals.http += http;
    report.totals.tokensIn += tin;
    report.totals.tokensOut += tout;
    report.totals.estimatedCostUsd += cost;

    report.queries.push({
      id: p.id,
      text: p.text,
      note: p.note || null,
      status: res.status,
      ms: res.ms,
      model: j.model ?? null,
      fallback: j.fallback ?? null,
      skippedLlm: j.skippedLlm ?? null,
      stopReason: j.stopReason ?? j.reason ?? null,
      geminiHttpCalls: http,
      tokensInput: tin,
      tokensOutput: tout,
      estimatedCostUsd: Number(cost.toFixed(8)),
      toolCalls: j.toolCalls ?? null,
      textOut: (j.text || '').slice(0, 500),
      cards,
      cardCount: cards.length,
      error: j.error ?? null,
      rawSnippet: res.text.slice(0, 400),
    });

    if (report.totals.http > HTTP_BUDGET) {
      report.aborted = 'http_budget_exceeded';
      break;
    }
  }

  report.finishedAt = new Date().toISOString();
  report.ok =
    !report.aborted &&
    report.queries.length === MAX_QUERIES &&
    report.totals.http <= HTTP_BUDGET;
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

main().catch((e) => {
  report.aborted = String(e?.message || e);
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.error(report.aborted);
  process.exit(1);
});
