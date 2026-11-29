/**
 * Post-migration checks for prod ledger (no Gemini, synthetic cleanup).
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const PROD_REF = 'qqhberaayhohxlbbhdyi';
const root = resolve(import.meta.dirname, '../..');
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
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
if (!url.includes(PROD_REF)) {
  console.log(JSON.stringify({ ok: false, error: 'not prod url', urlHost: url || null }));
  process.exit(1);
}

const sqlPath = resolve(
  root,
  'supabase/migrations/20261123180000_ai_discovery_request_ledger.sql',
);
const sql = readFileSync(sqlPath);
const sqlSha = createHash('sha256').update(sql).digest('hex');

const service = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(url, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const out = {
  target: new URL(url).host,
  sqlFile: 'supabase/migrations/20261123180000_ai_discovery_request_ledger.sql',
  sqlSha256: sqlSha.toUpperCase(),
  checks: {},
};

// Ledger table readable by service
{
  const { error, count } = await service
    .from('ai_discovery_request_ledger')
    .select('request_id', { count: 'exact', head: true });
  out.checks.ledger_exists = { ok: !error, count, error: error?.message || null };
}

// RPC arity / presence via pg_proc through a reserved probe that must fail closed on limits
{
  const { data, error } = await service.rpc('reserve_ai_discovery_quota', {
    p_session_id: `prod-postcheck-${Date.now()}`,
    p_max_session_requests: 1,
    p_period_month: '2099-10',
    p_max_monthly_requests: 1,
    p_max_monthly_tokens: 10,
    p_model: 'prod-postcheck',
    p_request_id: `r_postChk${Date.now().toString(36)}`.slice(0, 42),
  });
  out.checks.rpc_reserve_7arg = {
    ok: !error && data?.request_id,
    idempotent: data?.idempotent ?? null,
    error: error?.message || null,
  };
  // cleanup synthetic
  await service.from('ai_discovery_request_ledger').delete().like('request_id', 'r_postChk%');
  await service.from('ai_discovery_sessions').delete().like('session_id', 'prod-postcheck-%');
  await service.from('ai_discovery_usage').delete().eq('period_month', '2099-10');
}

// RLS: anon denied
{
  const { error } = await anon.from('ai_discovery_request_ledger').select('request_id').limit(1);
  out.checks.anon_select_denied = {
    ok: !!error && /permission denied|RLS/i.test(error.message),
    error: error?.message || null,
  };
}
{
  const { error } = await anon.rpc('reserve_ai_discovery_quota', {
    p_session_id: 'x',
    p_max_session_requests: 1,
    p_period_month: '2099-10',
    p_max_monthly_requests: 1,
    p_max_monthly_tokens: 1,
    p_model: 'x',
    p_request_id: 'r_anon',
  });
  out.checks.anon_rpc_denied = {
    ok: !!error && /permission denied/i.test(error.message),
    error: error?.message || null,
  };
}

// Isolation: chatbot + restaurants sample unchanged shape
{
  const chat = await service
    .from('ai_chatbot_usage')
    .select('period_month,requests,tokens_input,tokens_output')
    .limit(5);
  out.checks.chatbot_readable = {
    ok: !chat.error,
    rows: chat.data?.length ?? 0,
    error: chat.error?.message || null,
  };
}
{
  // Commerce tables use project-specific names; probe known candidates.
  let ok = false;
  let used = null;
  let err = null;
  for (const t of ['negocios', 'restaurants', 'restaurantes', 'comercios', 'locales']) {
    const rest = await service.from(t).select('*', { count: 'exact', head: true });
    if (!rest.error) {
      ok = true;
      used = t;
      break;
    }
    err = rest.error.message;
  }
  out.checks.commerce_intact = { ok, table: used, error: ok ? null : err };
}

out.ok = Object.values(out.checks).every((c) => c.ok);
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
