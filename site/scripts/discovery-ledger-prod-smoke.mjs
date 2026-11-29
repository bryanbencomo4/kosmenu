/**
 * Production smoke for ai_discovery_request_ledger after authorized apply.
 * Synthetic period 2099-11 only. No Gemini HTTP. Cleans up synthetic rows.
 *
 *   node site/scripts/discovery-ledger-prod-smoke.mjs
 *
 * Refuses any host other than qqhberaayhohxlbbhdyi.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PROD_REF = 'qqhberaayhohxlbbhdyi';
const FORBIDDEN_PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PERIOD = '2099-11';

function loadEnvFile(path, { overwrite = false } = {}) {
  if (!existsSync(path)) return false;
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
    if (!val) continue; // Vercel pull often leaves empty quoted values
    if (overwrite || !process.env[m[1]]) process.env[m[1]] = val;
  }
  return true;
}

const root = resolve(import.meta.dirname, '../..');
const site = resolve(import.meta.dirname, '..');
// Clear inherited shell/Preview env so file order wins.
for (const k of [
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
]) {
  delete process.env[k];
}
// Prefer production pull keys; fill gaps from .env.local (must still be PROD_REF).
loadEnvFile(resolve(site, '.env.production.smoke'), { overwrite: true });
loadEnvFile(resolve(root, '.env.production.smoke'), { overwrite: true });
loadEnvFile(resolve(site, '.env.local'), { overwrite: false });
loadEnvFile(resolve(root, '.env.local'), { overwrite: false });

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();

const report = { target: null, ok: false, steps: [], errors: [], chatbotBefore: null, chatbotAfter: null };

function step(name, ok, detail = {}) {
  report.steps.push({ name, ok, ...detail });
  if (!ok) report.errors.push(name);
}

function rid(suffix) {
  return `r_prodLed${suffix}`.slice(0, 42);
}

async function cleanup(service) {
  await service.from('ai_discovery_request_ledger').delete().like('request_id', 'r_prodLed%');
  await service.from('ai_discovery_sessions').delete().like('session_id', 'prod-ledger-smoke-%');
  await service.from('ai_discovery_usage').delete().eq('period_month', PERIOD);
}

async function main() {
  try {
    if (!url.includes(PROD_REF) || url.includes(FORBIDDEN_PREVIEW)) {
      throw new Error(`Refused: URL must be production ${PROD_REF}`);
    }
    report.target = new URL(url).host;
    if (!serviceKey) throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY');

    const service = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const anon = anonKey
      ? createClient(url, anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;

    const chatBefore = await service
      .from('ai_chatbot_usage')
      .select('period_month,requests,tokens_input,tokens_output');
    report.chatbotBefore = chatBefore.data;

    await cleanup(service);
    const session = `prod-ledger-smoke-${Date.now()}`;
    const reqA = rid(`A${Date.now().toString(36)}`);

    {
      const { data, error } = await service.rpc('reserve_ai_discovery_quota', {
        p_session_id: session,
        p_max_session_requests: 15,
        p_period_month: PERIOD,
        p_max_monthly_requests: 200,
        p_max_monthly_tokens: 500000,
        p_model: 'prod-ledger-smoke',
        p_request_id: reqA,
      });
      step('reserve_first', !error && data?.session?.requests === 1 && data?.idempotent === false, {
        error: error?.message,
        data,
      });
    }

    {
      const { data, error } = await service.rpc('reserve_ai_discovery_quota', {
        p_session_id: session,
        p_max_session_requests: 15,
        p_period_month: PERIOD,
        p_max_monthly_requests: 200,
        p_max_monthly_tokens: 500000,
        p_model: 'prod-ledger-smoke',
        p_request_id: reqA,
      });
      const { data: usage } = await service
        .from('ai_discovery_usage')
        .select('requests')
        .eq('period_month', PERIOD)
        .maybeSingle();
      step(
        'reserve_idempotent',
        !error && data?.idempotent === true && usage?.requests === 1,
        { error: error?.message, idempotent: data?.idempotent, monthRequests: usage?.requests },
      );
    }

    {
      const reqC = rid(`C${Date.now().toString(36)}`);
      const sid = `${session}-conc`;
      const results = await Promise.all(
        Array.from({ length: 20 }, () =>
          service.rpc('reserve_ai_discovery_quota', {
            p_session_id: sid,
            p_max_session_requests: 50,
            p_period_month: PERIOD,
            p_max_monthly_requests: 200,
            p_max_monthly_tokens: 500000,
            p_model: 'prod-ledger-smoke',
            p_request_id: reqC,
          }),
        ),
      );
      const okCount = results.filter((r) => !r.error).length;
      const { data: sess } = await service
        .from('ai_discovery_sessions')
        .select('requests')
        .eq('session_id', sid)
        .maybeSingle();
      step('concurrency_same_id', okCount === 20 && sess?.requests === 1, {
        okCount,
        sessionRequests: sess?.requests,
      });
    }

    {
      const reqT = rid(`T${Date.now().toString(36)}`);
      await service.rpc('reserve_ai_discovery_quota', {
        p_session_id: `${session}-tok`,
        p_max_session_requests: 50,
        p_period_month: PERIOD,
        p_max_monthly_requests: 200,
        p_max_monthly_tokens: 500000,
        p_model: 'prod-ledger-smoke',
        p_request_id: reqT,
      });
      const { data, error } = await service.rpc('increment_ai_discovery_tokens', {
        p_period_month: PERIOD,
        p_tokens_input: 100,
        p_tokens_output: 40,
        p_estimated_cost: 0.0001,
        p_model: 'prod-ledger-smoke',
        p_request_id: reqT,
      });
      step('tokens_after_reserve', !error && Number(data?.tokens_input) === 100, {
        error: error?.message,
        data,
      });

      const mid = (
        await service
          .from('ai_discovery_usage')
          .select('tokens_input,tokens_output')
          .eq('period_month', PERIOD)
          .maybeSingle()
      ).data;
      await service.rpc('increment_ai_discovery_tokens', {
        p_period_month: PERIOD,
        p_tokens_input: 100,
        p_tokens_output: 40,
        p_estimated_cost: 0.0001,
        p_model: 'prod-ledger-smoke',
        p_request_id: reqT,
      });
      const after = (
        await service
          .from('ai_discovery_usage')
          .select('tokens_input,tokens_output')
          .eq('period_month', PERIOD)
          .maybeSingle()
      ).data;
      step(
        'tokens_idempotent',
        Number(after?.tokens_input) === Number(mid?.tokens_input) &&
          Number(after?.tokens_output) === Number(mid?.tokens_output),
        { mid, after },
      );
    }

    {
      const { error } = await service.rpc('increment_ai_discovery_tokens', {
        p_period_month: PERIOD,
        p_tokens_input: 10,
        p_tokens_output: 5,
        p_estimated_cost: null,
        p_model: 'prod-ledger-smoke',
        p_request_id: rid(`X${Date.now().toString(36)}`),
      });
      step('tokens_without_reserve', /not reserved/i.test(error?.message || ''), {
        error: error?.message,
      });
    }

    if (anon) {
      const { error } = await anon.rpc('reserve_ai_discovery_quota', {
        p_session_id: `${session}-anon`,
        p_max_session_requests: 5,
        p_period_month: PERIOD,
        p_max_monthly_requests: 5,
        p_max_monthly_tokens: null,
        p_model: 'prod-ledger-smoke',
        p_request_id: rid(`Anon${Date.now().toString(36)}`),
      });
      step('anon_rpc_denied', Boolean(error), { error: error?.message });
      const { error: tErr } = await anon.from('ai_discovery_request_ledger').select('*').limit(1);
      step('anon_table_denied', Boolean(tErr), { error: tErr?.message });
    }

    const chatAfter = await service
      .from('ai_chatbot_usage')
      .select('period_month,requests,tokens_input,tokens_output');
    report.chatbotAfter = chatAfter.data;
    step(
      'chatbot_unchanged',
      JSON.stringify(report.chatbotBefore) === JSON.stringify(report.chatbotAfter),
      { before: report.chatbotBefore, after: report.chatbotAfter },
    );

    await cleanup(service);
    report.ok = report.errors.length === 0;
  } catch (err) {
    report.errors.push(String(err?.message || err));
    report.ok = false;
  }

  const out = resolve(root, 'docs/discovery-ledger-prod-smoke.json');
  writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

main();
