/**
 * One real Gemini conversation + production surface checks after public activation.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const site = resolve(import.meta.dirname, '..');
const root = resolve(site, '..');
const BASE = 'https://elmenuxfa.com';
const PROD = 'qqhberaayhohxlbbhdyi';
const baseline = JSON.parse(
  readFileSync(resolve(root, 'docs/discovery-gemini-public-activation-baseline.json'), 'utf8'),
);

function loadEnvFile(path) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!val) continue;
    if (!process.env[m[1]]) process.env[m[1]] = val;
  }
}

for (const k of ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
  delete process.env[k];
}
loadEnvFile(resolve(site, '.env.production.smoke'));
loadEnvFile(resolve(site, '.env.local'));
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
if (!url.includes(PROD)) {
  console.log(JSON.stringify({ ok: false, error: 'not prod' }));
  process.exit(1);
}
const service = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const out = {
  deploymentId: 'dpl_Cf2vLEdj3pMqdC7WDPWDmcuKPtdZ',
  commit: '20c4e9b',
  verifiedAt: new Date().toISOString(),
  checks: {},
  conversation: null,
  ok: false,
};

{
  const r = await fetch(`${BASE}/api/asistente`);
  const json = await r.json();
  out.checks.getAsistente = {
    ok:
      r.status === 200 &&
      json.liveGemini === true &&
      json.requestLedgerReady === true &&
      json.quotaBackend === 'postgres' &&
      json.simulate === false &&
      !json.geminiHttpBudget,
    ...json,
    status: r.status,
  };
  if (!out.checks.getAsistente.ok) {
    out.aborted = 'live_gate_failed';
    writeFileSync(
      resolve(root, 'docs/discovery-gemini-public-activation-checks.json'),
      JSON.stringify(out, null, 2),
    );
    console.log(JSON.stringify(out, null, 2));
    process.exit(2);
  }
}

// One real conversation
{
  const sessionId = `prod-public-activation-${Date.now()}`;
  const t0 = Date.now();
  const r = await fetch(`${BASE}/api/asistente`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', text: '¿Qué restaurantes tienen hamburguesas?' }],
      sessionId,
    }),
  });
  const json = await r.json();
  const ms = Date.now() - t0;
  const cards = (json.restaurants || []).map((x) => ({
    slug: x.slug,
    nombre: x.nombre || x.name,
    menuUrl: x.menuUrl || (x.slug ? `${BASE}/v/${x.slug}` : null),
  }));
  const hasBurger =
    cards.some((c) => /burguer|burger|hamburg/i.test(`${c.slug} ${c.nombre}`)) ||
    /hamburg|edw|nelson|bladi/i.test(json.text || '');
  out.conversation = {
    sessionId,
    status: r.status,
    ms,
    model: json.model,
    fallback: json.fallback,
    skippedLlm: json.skippedLlm,
    toolCalls: json.toolCalls,
    geminiHttpCalls: json.geminiHttpCalls,
    tokensInput: json.tokensInput,
    tokensOutput: json.tokensOutput,
    estimatedCostUsd: json.estimatedCostUsd,
    text: (json.text || '').slice(0, 600),
    cards,
    cardCount: cards.length,
    understands: !json.skippedLlm && json.model && !/directory-fallback/i.test(json.model || ''),
    realRestaurants: hasBurger && cards.length > 0,
    ok:
      r.status === 200 &&
      !json.skippedLlm &&
      json.fallback === false &&
      cards.length > 0 &&
      hasBurger &&
      (json.geminiHttpCalls ?? 0) >= 1,
  };
  out.checks.conversation = { ok: out.conversation.ok };

  // Menu link check for first card
  if (cards[0]?.slug) {
    const mr = await fetch(`${BASE}/v/${cards[0].slug}`, { redirect: 'manual' });
    out.checks.menuLink = {
      ok: mr.status === 200,
      slug: cards[0].slug,
      status: mr.status,
    };
  } else {
    out.checks.menuLink = { ok: false, error: 'no_card' };
  }
}

// Metering delta
{
  const disc = await service
    .from('ai_discovery_usage')
    .select('period_month,requests,tokens_input,tokens_output,estimated_cost')
    .eq('period_month', '2026-11');
  const before = baseline.discovery?.[0]?.requests ?? 0;
  const after = disc.data?.[0]?.requests ?? 0;
  out.checks.discoveryMetering = {
    ok: !disc.error && after === before + 1,
    before: baseline.discovery?.[0],
    after: disc.data?.[0],
    error: disc.error?.message || null,
  };
  const chat = await service
    .from('ai_chatbot_usage')
    .select('period_month,requests,tokens_input,tokens_output');
  const b = baseline.chatbot?.[0];
  const a = chat.data?.[0];
  out.checks.chatbotUnchanged = {
    ok:
      !chat.error &&
      b &&
      a &&
      b.requests === a.requests &&
      b.tokens_input === a.tokens_input &&
      b.tokens_output === a.tokens_output,
    before: b,
    after: a,
  };
  const ped = await service.from('pedidos').select('*', { count: 'exact', head: true });
  out.checks.pedidosUnchanged = {
    ok: !ped.error && ped.count === baseline.pedidos,
    before: baseline.pedidos,
    after: ped.count,
  };
}

// Surfaces
async function head(path) {
  const r = await fetch(`${BASE}${path}`, { redirect: 'manual' });
  return r.status;
}
out.checks.asistentePage = { ok: (await head('/asistente')) === 200 };
out.checks.directory = { ok: (await head('/')) === 200 };
out.checks.menuTrueno = { ok: (await head('/v/pizzas-el-trueno')) === 200 };
{
  const r = await fetch(`${BASE}/api/chat/pizzas-el-trueno`);
  const j = await r.json();
  out.checks.trueno = { ok: r.status === 200 && j.authorized === true, authorized: j.authorized };
}
{
  const w = await service
    .from('wasender_message_queue')
    .select('*', { count: 'exact', head: true });
  out.checks.wasender = { ok: !w.error, count: w.count };
}

// Conventional fallback still available conceptually: live Gemini on but directory tools exist;
// soft check: GET still reports enabled + pageSize
out.checks.conventionalAvailable = {
  ok: out.checks.getAsistente.enabled === true,
};

out.ok = Object.values(out.checks).every((c) => c && c.ok === true);
writeFileSync(
  resolve(root, 'docs/discovery-gemini-public-activation-checks.json'),
  JSON.stringify(out, null, 2),
);
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
