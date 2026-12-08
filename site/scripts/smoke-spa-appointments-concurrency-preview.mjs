#!/usr/bin/env node
/**
 * Preview concurrency: two overlapping pending requests confirmed in parallel
 * → exactly one confirmed via spa_confirm_appointment_request.
 *
 *   $env:CONFIRM_SPA_APPOINTMENTS_PREVIEW='1'
 *   node site/scripts/smoke-spa-appointments-concurrency-preview.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');

if (process.env.CONFIRM_SPA_APPOINTMENTS_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_SPA_APPOINTMENTS_PREVIEW=1');
  process.exit(1);
}

function loadEnvFile(filePath, bag) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (!(m[1] in bag)) bag[m[1]] = v;
  }
}

const bag = { ...process.env };
loadEnvFile(path.join(siteRoot, '.env.qa-isolated.local'), bag);
const supabaseUrl = (bag.NEXT_PUBLIC_SUPABASE_URL || bag.SUPABASE_URL || '').trim();
const serviceKey = (bag.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!supabaseUrl.includes(PREVIEW) || supabaseUrl.includes(PROD)) {
  console.error('Refused: must target preview');
  process.exit(1);
}
if (!serviceKey) {
  console.error('Refused: missing service key');
  process.exit(1);
}

const sb = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function fail(msg, detail) {
  console.error('FAIL:', msg, detail || '');
  process.exit(1);
}

const startIso = new Date(Date.now() + 72 * 3600_000).toISOString();
const endIso = new Date(Date.now() + 72 * 3600_000 + 60 * 60_000).toISOString();

async function main() {
  const { data: spaShop, error: shopErr } = await sb
    .from('comercios')
    .select('id,nombre')
    .eq('assistant_operation_template', 'spa')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (shopErr || !spaShop?.id) fail('spa_shop', shopErr?.message);
  const comercioId = spaShop.id;
  console.log('comercio', spaShop.nombre, comercioId);

  const rows = [
    {
      comercio_id: comercioId,
      service_name: 'Concurrencia A (smoke)',
      preferred_start_at: startIso,
      preferred_end_at: endIso,
      duration_minutes: 60,
      customer_name: 'Cliente A',
      status: 'pending',
      customer_notes: 'smoke-concurrency-a',
    },
    {
      comercio_id: comercioId,
      service_name: 'Concurrencia B (smoke)',
      preferred_start_at: startIso,
      preferred_end_at: endIso,
      duration_minutes: 60,
      customer_name: 'Cliente B',
      status: 'pending',
      customer_notes: 'smoke-concurrency-b',
    },
  ];

  const { data: created, error: cErr } = await sb
    .from('spa_appointment_requests')
    .insert(rows)
    .select('id,service_name,status');
  if (cErr) fail('create', cErr.message);
  if (!created || created.length !== 2) fail('create_count', created?.length);
  const [a, b] = created;
  console.log('pending', a.id, b.id);

  const [r1, r2] = await Promise.all([
    sb.rpc('spa_confirm_appointment_request', {
      p_appointment_id: a.id,
      p_comercio_id: comercioId,
      p_merchant_note: 'concurrency A',
      p_decided_by: null,
    }),
    sb.rpc('spa_confirm_appointment_request', {
      p_appointment_id: b.id,
      p_comercio_id: comercioId,
      p_merchant_note: 'concurrency B',
      p_decided_by: null,
    }),
  ]);

  if (r1.error) fail('rpc_a', r1.error.message);
  if (r2.error) fail('rpc_b', r2.error.message);

  const p1 = r1.data;
  const p2 = r2.data;
  console.log('rpc_a', JSON.stringify(p1));
  console.log('rpc_b', JSON.stringify(p2));

  const oks = [p1, p2].filter((p) => p && p.ok === true);
  const fails = [p1, p2].filter(
    (p) => p && p.ok === false && p.error === 'slot_unavailable',
  );
  if (oks.length !== 1) fail('expected_exactly_one_ok', `oks=${oks.length}`);
  if (fails.length !== 1) {
    fail('expected_exactly_one_slot_unavailable', `fails=${fails.length}`);
  }

  const { data: confirmed, error: listErr } = await sb
    .from('spa_appointment_requests')
    .select('id,status')
    .in('id', [a.id, b.id]);
  if (listErr) fail('list', listErr.message);
  const confirmedCount = (confirmed || []).filter(
    (r) => r.status === 'confirmed',
  ).length;
  if (confirmedCount !== 1) {
    fail('db_confirmed_count', confirmedCount);
  }
  console.log('OK: exactly one confirmed under parallel confirm');

  await sb
    .from('spa_appointment_requests')
    .delete()
    .in('id', [a.id, b.id]);
  console.log('cleanup ok');
  console.log('PASS: spa appointment concurrency (atomic RPC)');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
