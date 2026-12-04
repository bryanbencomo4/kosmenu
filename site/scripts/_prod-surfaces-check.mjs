/**
 * Read-only surface checks after ledger migration. No orders, no WaSender send, no Gemini.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const site = resolve(import.meta.dirname, '..');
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

async function head(path) {
  const r = await fetch(`${base}${path}`, { redirect: 'manual' });
  return { path, status: r.status };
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
  return { path, status: r.status, json, snippet: text.slice(0, 200) };
}

const out = { target: new URL(url).host, ok: true, checks: {} };

out.checks.menuTrueno = await head('/v/pizzas-el-trueno');
out.checks.menuNapoles = await head('/v/auto-pizzas-napoles');
out.checks.asistentePage = await head('/asistente');
out.checks.directory = await head('/');

// Chatbot supervision authorize (GET only — no message send)
out.checks.chatbotTrueno = await getJson(
  '/api/chat?comercio=pizzas-el-trueno',
).catch(async () => {
  // try alternate
  const r = await fetch(`${base}/api/chat`, { method: 'GET' });
  return { path: '/api/chat', status: r.status, snippet: (await r.text()).slice(0, 200) };
});

// DB isolation: wasender + supervision tables still present (schema only)
for (const t of [
  'wasender_message_queue',
  'chat_supervision_events',
  'ai_chatbot_usage',
  'ai_discovery_request_ledger',
]) {
  const { error, count } = await service
    .from(t)
    .select('*', { count: 'exact', head: true });
  out.checks[`table:${t}`] = error
    ? { ok: false, error: error.message }
    : { ok: true, count };
}

// RLS/policy probe via SQL not available; anon already denied in smoke.

out.ok =
  [200, 308, 307].includes(out.checks.menuTrueno.status) &&
  [200, 308, 307].includes(out.checks.menuNapoles.status) &&
  out.checks.asistentePage.status === 200 &&
  out.checks['table:ai_discovery_request_ledger'].ok &&
  out.checks['table:ai_chatbot_usage'].ok &&
  out.checks['table:wasender_message_queue'].ok;

console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
