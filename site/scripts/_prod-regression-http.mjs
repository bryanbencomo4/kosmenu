import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const site = resolve(import.meta.dirname, '..');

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
if (!url.includes('qqhberaayhohxlbbhdyi')) {
  console.error(JSON.stringify({ ok: false, error: 'not prod' }));
  process.exit(1);
}

const service = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const tables = {};
for (const t of [
  'restaurantes',
  'restaurants',
  'negocios',
  'comercios',
  'locales',
  'ai_chatbot_usage',
  'ai_discovery_usage',
  'ai_discovery_request_ledger',
]) {
  const { error, count } = await service
    .from(t)
    .select('*', { count: 'exact', head: true });
  tables[t] = error ? { ok: false, error: error.message } : { ok: true, count };
}

const base = 'https://elmenuxfa.com';
const http = {};

{
  const r = await fetch(`${base}/api/asistente`);
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* ignore */
  }
  http.getAsistente = {
    status: r.status,
    liveGemini: json?.liveGemini ?? null,
    liveReason: json?.liveReason ?? null,
    quotaBackend: json?.quotaBackend ?? null,
    requestLedgerReady: json?.requestLedgerReady ?? null,
  };
}

{
  const body = {
    messages: [{ role: 'user', text: 'pizza' }],
    sessionId: `prod-ledger-mig-reg-${Date.now()}`,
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
  http.postAsistente = {
    status: r.status,
    model: json?.model ?? json?.meta?.model ?? null,
    skippedLlm: json?.skippedLlm ?? json?.meta?.skippedLlm ?? null,
    count:
      json?.results?.length ??
      json?.cards?.length ??
      json?.restaurants?.length ??
      null,
    firstName:
      json?.results?.[0]?.name ??
      json?.cards?.[0]?.name ??
      json?.restaurants?.[0]?.name ??
      null,
    error: json?.error ?? null,
    snippet: text.slice(0, 500),
  };
}

for (const path of [
  '/api/menus',
  '/api/menu',
  '/menus',
  '/api/directory',
  '/asistente',
]) {
  const r = await fetch(`${base}${path}`, { redirect: 'manual' });
  http[`path:${path}`] = { status: r.status };
}

console.log(JSON.stringify({ target: new URL(url).host, tables, http }, null, 2));
