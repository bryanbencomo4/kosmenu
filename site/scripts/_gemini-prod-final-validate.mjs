/**
 * Post-suite validation + directory correspondence. Read-only except reads.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const site = resolve(import.meta.dirname, '..');
const root = resolve(site, '..');
const BASE = 'https://elmenuxfa.com';
const PROD = 'qqhberaayhohxlbbhdyi';
const baselinePath = resolve(root, 'docs/discovery-gemini-prod-final-baseline.json');
const suitePath = resolve(root, 'docs/discovery-gemini-prod-final-live-checks.json');
const outPath = resolve(root, 'docs/discovery-gemini-prod-final-validation.json');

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

const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
const suite = JSON.parse(readFileSync(suitePath, 'utf8'));

const out = {
  validatedAt: new Date().toISOString(),
  checks: {},
  ok: false,
};

{
  const disc = await service
    .from('ai_discovery_usage')
    .select('period_month,requests,tokens_input,tokens_output,estimated_cost,model,errors')
    .eq('period_month', '2026-11');
  out.checks.discoveryUsage = {
    ok: !disc.error,
    rows: disc.data,
    error: disc.error?.message || null,
  };
}
{
  const chat = await service
    .from('ai_chatbot_usage')
    .select('period_month,requests,tokens_input,tokens_output');
  const before = baseline.chatbot?.[0];
  const after = chat.data?.[0];
  const same =
    before &&
    after &&
    before.requests === after.requests &&
    before.tokens_input === after.tokens_input &&
    before.tokens_output === after.tokens_output;
  out.checks.chatbotUnchanged = {
    ok: !chat.error && same,
    before,
    after,
    error: chat.error?.message || null,
  };
}
{
  const led = await service
    .from('ai_discovery_request_ledger')
    .select('request_id,session_id,period_month,reserved_at,tokens_recorded_at')
    .like('session_id', 'prod-gemini-final-%');
  out.checks.ledgerSession = {
    ok: !led.error && (led.data?.length ?? 0) >= 1,
    count: led.data?.length ?? 0,
    rows: led.data,
    error: led.error?.message || null,
  };
}
{
  const budget = await service
    .from('ai_discovery_sessions')
    .select('session_id,requests')
    .eq('session_id', 'discovery-gemini-http-budget-v1');
  const period = await service
    .from('ai_discovery_usage')
    .select('period_month,requests')
    .eq('period_month', '2099-12');
  const used = Number(budget.data?.[0]?.requests ?? period.data?.[0]?.requests ?? 0);
  out.checks.httpBudget = {
    ok: used === suite.totals.http && used <= 15,
    session: budget.data,
    period: period.data,
    suiteHttp: suite.totals.http,
  };
}
{
  const ped = await service.from('pedidos').select('*', { count: 'exact', head: true });
  out.checks.pedidosUnchanged = {
    ok: !ped.error && ped.count === baseline.pedidos?.count,
    before: baseline.pedidos?.count,
    after: ped.count,
    error: ped.error?.message || null,
  };
}

// Directory correspondence for known cards
{
  const q2 = suite.queries.find((q) => q.id === 2);
  const q4 = suite.queries.find((q) => q.id === 4);
  const burgerSlugs = (q2?.cards || []).map((c) => c.slug);
  const napoles = (q4?.cards || []).some((c) => c.slug === 'auto-pizzas-napoles');
  const edw = burgerSlugs.includes('edwburguer') || burgerSlugs.some((s) => /burguer|burger/i.test(s));
  out.checks.directoryCorrespondence = {
    ok: napoles && (q2?.cardCount ?? 0) >= 1 && edw,
    napolesInQ4: napoles,
    burgerCardCount: q2?.cardCount ?? 0,
    hasBurgerSlug: edw,
    q5empty: (suite.queries.find((q) => q.id === 5)?.cardCount ?? -1) === 0,
  };
}

// Surface checks
async function head(path) {
  const r = await fetch(`${BASE}${path}`, { redirect: 'manual' });
  return r.status;
}
out.checks.menuTrueno = { ok: (await head('/v/pizzas-el-trueno')) === 200 };
out.checks.menuNapoles = { ok: (await head('/v/auto-pizzas-napoles')) === 200 };
{
  const r = await fetch(`${BASE}/api/chat/pizzas-el-trueno`);
  const j = await r.json();
  out.checks.supervisionTrueno = {
    ok: r.status === 200 && j.authorized === true,
    authorized: j.authorized,
  };
}
{
  const w = await service
    .from('wasender_message_queue')
    .select('*', { count: 'exact', head: true });
  out.checks.wasenderIntact = {
    ok: !w.error,
    count: w.count,
    error: w.error?.message || null,
  };
}

out.ok = Object.values(out.checks).every((c) => c && c.ok === true);
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
process.exit(out.ok ? 0 : 1);
