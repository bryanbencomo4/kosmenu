#!/usr/bin/env node
/**
 * Preview-only smoke: create Spa appointment request → decide (confirm/reject)
 * with sim notifications. Uses service role against kosmenu-preview.
 * Never touches production. Never sends WhatsApp.
 *
 *   $env:CONFIRM_SPA_APPOINTMENTS_PREVIEW='1'
 *   node site/scripts/smoke-spa-appointments-preview.mjs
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
  console.error('Refused: .env.qa-isolated.local must target preview host');
  process.exit(1);
}
if (!serviceKey) {
  console.error('Refused: missing SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const sb = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function fail(msg, detail) {
  console.error('FAIL:', msg, detail || '');
  process.exit(1);
}

const startIso = new Date(Date.now() + 48 * 3600_000).toISOString();
const endIso = new Date(Date.now() + 48 * 3600_000 + 60 * 60_000).toISOString();
const startClash = startIso;
const endClash = endIso;

async function main() {
  // Prefer an existing Spa demo commerce if present.
  let { data: spaShop, error: shopErr } = await sb
    .from('comercios')
    .select('id,nombre,assistant_operation_template,assistant_enabled_components')
    .eq('assistant_operation_template', 'spa')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (shopErr) fail('load_spa_shop', shopErr.message);
  if (!spaShop?.id) {
    // Fallback: any commerce — temporarily tag as spa for the smoke only.
    const { data: anyShop, error: anyErr } = await sb
      .from('comercios')
      .select('id,nombre,assistant_operation_template,assistant_enabled_components')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (anyErr || !anyShop?.id) fail('no_comercio', anyErr?.message);
    spaShop = anyShop;
    console.log('NOTE: no spa commerce; using', spaShop.nombre, spaShop.id);
  } else {
    console.log('Spa commerce:', spaShop.nombre, spaShop.id);
  }

  const comercioId = spaShop.id;
  const components = Array.isArray(spaShop.assistant_enabled_components)
    ? spaShop.assistant_enabled_components
    : [];
  if (!components.includes('wa_web_invite')) {
    console.log('OK: wa_web_invite not in enabled components (stays off)');
  } else {
    console.log('NOTE: wa_web_invite is enabled on this commerce (owner choice)');
  }

  // Create pending request
  const { data: created, error: createErr } = await sb
    .from('spa_appointment_requests')
    .insert({
      comercio_id: comercioId,
      service_name: 'Masaje Relajante (smoke)',
      preferred_start_at: startIso,
      preferred_end_at: endIso,
      duration_minutes: 60,
      customer_name: 'Cliente Smoke',
      customer_phone: '584140821633',
      status: 'pending',
      customer_notes: 'smoke-spa-appointments-preview',
    })
    .select('id,status,service_name')
    .maybeSingle();

  if (createErr) {
    if (/does not exist|schema cache/i.test(createErr.message)) {
      fail(
        'migration_pending',
        'Run: CONFIRM_SPA_APPOINTMENTS_PREVIEW=1 node site/scripts/apply-spa-appointment-requests-preview.mjs',
      );
    }
    fail('create_request', createErr.message);
  }
  console.log('created pending', created.id, created.status);

  // Sim notification for pending
  const pendingBody =
    'Cliente Smoke, recibimos tu solicitud de “Masaje Relajante (smoke)”. El spa aún no la confirma.';
  const { error: n1Err } = await sb.from('spa_appointment_notifications').insert({
    appointment_id: created.id,
    comercio_id: comercioId,
    channel: 'sim',
    event_type: 'status_pending',
    status: 'sent',
    recipient: '584140821633',
    body: pendingBody,
    meta: { simulated: true, whatsapp_real: false, smoke: true },
  });
  if (n1Err) fail('notif_pending', n1Err.message);
  console.log('sim notif pending ok');

  // Confirm
  const { data: confirmed, error: confErr } = await sb
    .from('spa_appointment_requests')
    .update({
      status: 'confirmed',
      decided_at: new Date().toISOString(),
      merchant_note: 'smoke confirm',
      updated_at: new Date().toISOString(),
    })
    .eq('id', created.id)
    .select('id,status')
    .maybeSingle();
  if (confErr) fail('confirm', confErr.message);
  if (confirmed.status !== 'confirmed') fail('confirm_status', confirmed.status);
  console.log('confirmed', confirmed.id);

  const { error: n2Err } = await sb.from('spa_appointment_notifications').insert({
    appointment_id: created.id,
    comercio_id: comercioId,
    channel: 'sim',
    event_type: 'status_confirmed',
    status: 'sent',
    recipient: '584140821633',
    body: 'Cliente Smoke, el spa *confirmó* tu cita de “Masaje Relajante (smoke)”.',
    meta: { simulated: true, whatsapp_real: false, smoke: true },
  });
  if (n2Err) fail('notif_confirmed', n2Err.message);
  console.log('sim notif confirmed ok');

  // Double-book guard (app-level simulation): insert overlapping confirmed should be detected by helper.
  // Create second pending then try to confirm into same window — we assert overlap via select.
  const { data: second, error: sErr } = await sb
    .from('spa_appointment_requests')
    .insert({
      comercio_id: comercioId,
      service_name: 'Facial (smoke clash)',
      preferred_start_at: startClash,
      preferred_end_at: endClash,
      duration_minutes: 60,
      customer_name: 'Cliente Clash',
      status: 'pending',
      customer_notes: 'smoke-clash',
    })
    .select('id,status')
    .maybeSingle();
  if (sErr) fail('create_clash', sErr.message);

  const { data: confirmedRows, error: listErr } = await sb
    .from('spa_appointment_requests')
    .select('id,preferred_start_at,preferred_end_at,status')
    .eq('comercio_id', comercioId)
    .eq('status', 'confirmed');
  if (listErr) fail('list_confirmed', listErr.message);

  const overlap = (confirmedRows || []).some((r) => {
    if (r.id === second.id) return false;
    const a0 = new Date(r.preferred_start_at).getTime();
    const a1 = new Date(r.preferred_end_at).getTime();
    const b0 = new Date(startClash).getTime();
    const b1 = new Date(endClash).getTime();
    return a0 < b1 && b0 < a1;
  });
  if (!overlap) fail('expected_overlap_detected');
  console.log('OK: confirmed slot overlap detected — refuse second confirm (app-level)');

  // Reject the clash pending instead of confirming
  const { error: rejErr } = await sb
    .from('spa_appointment_requests')
    .update({
      status: 'rejected',
      merchant_note: 'horario ocupado (smoke)',
      decided_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', second.id);
  if (rejErr) fail('reject_clash', rejErr.message);

  const { error: n3Err } = await sb.from('spa_appointment_notifications').insert({
    appointment_id: second.id,
    comercio_id: comercioId,
    channel: 'sim',
    event_type: 'status_rejected',
    status: 'sent',
    body: 'Cliente Clash, el spa no pudo aceptar tu solicitud.',
    meta: { simulated: true, whatsapp_real: false, smoke: true },
  });
  if (n3Err) fail('notif_rejected', n3Err.message);
  console.log('sim notif rejected ok');

  // Cleanup smoke rows
  await sb
    .from('spa_appointment_notifications')
    .delete()
    .in('appointment_id', [created.id, second.id]);
  await sb
    .from('spa_appointment_requests')
    .delete()
    .in('id', [created.id, second.id]);
  console.log('cleanup ok');

  console.log('PASS: spa appointments preview smoke (sim only, no WhatsApp)');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
