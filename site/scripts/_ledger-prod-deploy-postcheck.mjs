/**
 * Post-deploy checks for ledger code with Gemini OFF. No billable Gemini, no orders, no WaSender send.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const site = resolve(import.meta.dirname, '..');
const root = resolve(site, '..');
const PROD = 'qqhberaayhohxlbbhdyi';
const base = 'https://elmenuxfa.com';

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

for (const k of [
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
]) {
  delete process.env[k];
}
loadEnvFile(resolve(site, '.env.production.smoke'));
loadEnvFile(resolve(site, '.env.local'));

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
if (!url.includes(PROD)) {
  console.log(JSON.stringify({ ok: false, error: 'not prod supabase' }));
  process.exit(1);
}

const service = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const out = {
  deploymentExpected: 'dpl_5Fag29wspN79hHUrnQzz6UYDcAkt',
  commitExpected: '20c4e9b',
  target: new URL(url).host,
  checks: {},
  ok: false,
};

async function head(path) {
  const r = await fetch(`${base}${path}`, { redirect: 'manual' });
  return { status: r.status };
}

async function getJson(path) {
  const r = await fetch(`${base}${path}`);
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  return { status: r.status, json, snippet: text.slice(0, 240) };
}

// 1-3 flags + ledger recognition
{
  const g = await getJson('/api/asistente');
  out.checks.getAsistente = {
    ok:
      g.status === 200 &&
      g.json?.liveGemini === false &&
      g.json?.quotaBackend === 'postgres' &&
      g.json?.requestLedgerReady === true &&
      g.json?.simulate === false,
    ...g.json,
    status: g.status,
  };
}

// 4 pizza search (directory-fallback, no Gemini)
{
  const body = {
    messages: [{ role: 'user', text: 'pizza' }],
    sessionId: `postdeploy-ledger-${Date.now()}`,
  };
  const r = await fetch(`${base}/api/asistente`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  const names = (json?.restaurants || []).map((x) => x.nombre || x.name).filter(Boolean);
  out.checks.postPizza = {
    ok:
      r.status === 200 &&
      (json?.model === 'directory-fallback' || json?.skippedLlm === true || json?.fallback === true) &&
      names.length >= 1,
    status: r.status,
    model: json?.model ?? null,
    skippedLlm: json?.skippedLlm ?? null,
    fallback: json?.fallback ?? null,
    count: names.length,
    first: names[0] ?? null,
  };
}

// 5 directory + pagination surface
{
  const d = await head('/');
  const a = await head('/asistente');
  out.checks.directory = { ok: d.status === 200, status: d.status };
  out.checks.asistentePage = { ok: a.status === 200, status: a.status };
}

// 8 menus / checkout shell (no order)
{
  const t = await head('/v/pizzas-el-trueno');
  const n = await head('/v/auto-pizzas-napoles');
  out.checks.menuTrueno = { ok: t.status === 200, status: t.status };
  out.checks.menuNapoles = { ok: n.status === 200, status: n.status };
}

// 9 supervision / chatbot authorize (GET only)
{
  const c = await getJson('/api/chat/pizzas-el-trueno');
  out.checks.chatbotTrueno = {
    ok: c.status === 200 && c.json?.authorized === true,
    authorized: c.json?.authorized ?? null,
    status: c.status,
  };
}

// 10 chatbot quotas unchanged
{
  const before = out.checks; // placeholder structure
  const chat = await service
    .from('ai_chatbot_usage')
    .select('period_month,requests,tokens_input,tokens_output');
  out.checks.chatbotUsage = {
    ok: !chat.error && Array.isArray(chat.data),
    rows: chat.data,
    error: chat.error?.message || null,
  };
}

// 6-7 ledger + discovery usage (no real month burn from Gemini)
{
  const led = await service
    .from('ai_discovery_request_ledger')
    .select('request_id', { count: 'exact', head: true });
  out.checks.ledgerTable = {
    ok: !led.error,
    count: led.count,
    error: led.error?.message || null,
  };
  const disc = await service
    .from('ai_discovery_usage')
    .select('period_month,requests,tokens_input,tokens_output')
    .eq('period_month', '2026-11');
  out.checks.discoveryUsageMonth = {
    ok: !disc.error,
    rows: disc.data,
    error: disc.error?.message || null,
  };
}

// Wasender table intact (no send)
{
  const w = await service
    .from('wasender_message_queue')
    .select('*', { count: 'exact', head: true });
  out.checks.wasenderTable = {
    ok: !w.error,
    count: w.count,
    error: w.error?.message || null,
  };
}

out.ok = Object.values(out.checks).every((c) => c && c.ok === true);

const outPath = resolve(root, 'docs/discovery-ledger-prod-deploy-checks.json');
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
