#!/usr/bin/env node
/**
 * Preview QA for Spa citas (API + auth panel path). Restores temp rows.
 * Does NOT send WhatsApp. Does NOT touch production.
 *
 *   $env:CONFIRM_SPA_APPOINTMENTS_PREVIEW='1'
 *   node site/scripts/qa-spa-appointments-browser-api-preview.mjs
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_EMAIL = 'qa-chatbot-2026-trueno@elmenuxfa.test';
const QA_PASSWORD = 'QaChatbot2026!Safe';
const COMERCIO = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const baseUrl = (
  process.env.SMOKE_BASE_URL ||
  'http://127.0.0.1:3063'
).replace(/\/$/, '');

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
loadEnvFile(path.join(siteRoot, '.env.gemini-test.local'), bag);

const supabaseUrl = (bag.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (bag.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const anonKey = (bag.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
if (!supabaseUrl.includes(PREVIEW) || supabaseUrl.includes(PROD)) {
  console.error('Refused: preview only');
  process.exit(1);
}

const admin = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const report = {
  baseUrl,
  results: {},
  evidence: {},
  cleanupIds: [],
};

function mark(key, status, detail) {
  report.results[key] = status;
  if (detail) report.evidence[key] = detail;
  console.log(`${status}: ${key}`, detail ? JSON.stringify(detail).slice(0, 240) : '');
}

async function mintToken() {
  const { data, error } = await anon.auth.signInWithPassword({
    email: QA_EMAIL,
    password: QA_PASSWORD,
  });
  if (error || !data.session?.access_token) {
    throw new Error(error?.message || 'sign_in_failed');
  }
  return data.session.access_token;
}

async function main() {
  // 1) Create pending via public chat appointments API (same as UI card submit)
  const start = new Date(Date.now() + 96 * 3600_000).toISOString();
  const createRes = await fetch(`${baseUrl}/api/chat/${COMERCIO}/appointments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      serviceName: 'Masaje Relajante QA',
      preferredStartAt: start,
      durationMinutes: 60,
      customerName: 'Ana Browser QA',
      customerPhone: '584140821633',
      customerNotes: 'qa-spa-citas-browser',
    }),
  });
  const created = await createRes.json();
  if (!createRes.ok || !created.ok) {
    mark('chat_submit_api', 'FAIL', created);
    throw new Error('create_failed');
  }
  if (/confirmad/i.test(created.reply || '') && !/aún no|solicitud/i.test(created.reply || '')) {
    mark('anti_premature_copy', 'FAIL', { reply: created.reply });
  } else {
    mark('anti_premature_copy', 'PASS');
  }
  mark('chat_submit_api', 'PASS', {
    id: created.appointment.id,
    status: created.appointment.status,
  });
  report.cleanupIds.push(created.appointment.id);
  const apptId = created.appointment.id;

  // 2) Panel list with QA auth
  let token;
  try {
    token = await mintToken();
    mark('panel_auth', 'PASS');
  } catch (e) {
    mark('panel_auth', 'FAIL', { error: String(e.message || e) });
    throw e;
  }

  const listRes = await fetch(
    `${baseUrl}/api/panel/citas?comercioId=${encodeURIComponent(COMERCIO)}`,
    { headers: { authorization: `Bearer ${token}` } },
  );
  const listed = await listRes.json();
  if (!listRes.ok || !listed.ok) {
    mark('panel_list', 'FAIL', listed);
  } else {
    const hit = (listed.appointments || []).find((a) => a.id === apptId);
    mark(
      'panel_list',
      hit && hit.status === 'pending' ? 'PASS' : 'FAIL',
      { found: Boolean(hit), status: hit?.status },
    );
  }

  // 3) Confirm
  const confRes = await fetch(`${baseUrl}/api/panel/citas`, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      comercioId: COMERCIO,
      appointmentId: apptId,
      action: 'confirm',
      merchantNote: 'qa confirm',
    }),
  });
  const conf = await confRes.json();
  mark(
    'panel_confirm',
    confRes.ok && conf.ok && conf.appointment?.status === 'confirmed'
      ? 'PASS'
      : 'FAIL',
    conf,
  );

  // 4) Reload list — status + sim notif persist
  const list2 = await (
    await fetch(
      `${baseUrl}/api/panel/citas?comercioId=${encodeURIComponent(COMERCIO)}`,
      { headers: { authorization: `Bearer ${token}` } },
    )
  ).json();
  const hit2 = (list2.appointments || []).find((a) => a.id === apptId);
  const notif = (list2.notifications || []).find(
    (n) => n.appointmentId === apptId && /confirm/i.test(n.eventType || ''),
  );
  mark(
    'persist_after_reload',
    hit2?.status === 'confirmed' && notif && notif.channel === 'sim'
      ? 'PASS'
      : 'FAIL',
    {
      status: hit2?.status,
      notifChannel: notif?.channel,
      notifType: notif?.eventType,
      notifBody: (notif?.body || '').slice(0, 120),
    },
  );

  // 5) Reject path (new row)
  const startR = new Date(Date.now() + 100 * 3600_000).toISOString();
  const rejCreate = await (
    await fetch(`${baseUrl}/api/chat/${COMERCIO}/appointments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        serviceName: 'Facial QA Reject',
        preferredStartAt: startR,
        customerName: 'Luis Reject',
        durationMinutes: 45,
        customerNotes: 'qa-spa-reject',
      }),
    })
  ).json();
  if (rejCreate.ok) report.cleanupIds.push(rejCreate.appointment.id);
  const rejRes = await fetch(`${baseUrl}/api/panel/citas`, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      comercioId: COMERCIO,
      appointmentId: rejCreate.appointment.id,
      action: 'reject',
      merchantNote: 'horario lleno qa',
    }),
  });
  const rej = await rejRes.json();
  mark(
    'panel_reject',
    rejRes.ok && rej.ok && rej.appointment?.status === 'rejected'
      ? 'PASS'
      : 'FAIL',
    { status: rej.appointment?.status },
  );

  // 6) Propose reschedule
  const startP = new Date(Date.now() + 104 * 3600_000).toISOString();
  const propCreate = await (
    await fetch(`${baseUrl}/api/chat/${COMERCIO}/appointments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        serviceName: 'Pedicure QA Propose',
        preferredStartAt: startP,
        customerName: 'Mia Propose',
        durationMinutes: 30,
        customerNotes: 'qa-spa-propose',
      }),
    })
  ).json();
  if (propCreate.ok) report.cleanupIds.push(propCreate.appointment.id);
  const proposed = new Date(Date.now() + 120 * 3600_000).toISOString();
  const propRes = await fetch(`${baseUrl}/api/panel/citas`, {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      comercioId: COMERCIO,
      appointmentId: propCreate.appointment.id,
      action: 'propose_reschedule',
      proposedStartAt: proposed,
      merchantNote: 'otro cupo qa',
    }),
  });
  const prop = await propRes.json();
  mark(
    'panel_propose',
    propRes.ok &&
      prop.ok &&
      prop.appointment?.status === 'reschedule_proposed'
      ? 'PASS'
      : 'FAIL',
    { status: prop.appointment?.status, proposed: prop.appointment?.proposedStartAt },
  );

  // 7) Anti-overlap via panel: second confirm same window
  const clashStart = start; // same as confirmed appt
  const clashCreate = await (
    await fetch(`${baseUrl}/api/chat/${COMERCIO}/appointments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        serviceName: 'Clash QA',
        preferredStartAt: clashStart,
        customerName: 'Clash Client',
        durationMinutes: 60,
        customerNotes: 'qa-spa-clash',
      }),
    })
  ).json();
  // create may already 409 if create-time guard hits confirmed — both OK
  if (clashCreate.ok) {
    report.cleanupIds.push(clashCreate.appointment.id);
    const clashConf = await fetch(`${baseUrl}/api/panel/citas`, {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        comercioId: COMERCIO,
        appointmentId: clashCreate.appointment.id,
        action: 'confirm',
      }),
    });
    const clashBody = await clashConf.json();
    mark(
      'anti_overlap_panel',
      clashConf.status === 409 || clashBody.error === 'slot_unavailable'
        ? 'PASS'
        : 'FAIL',
      clashBody,
    );
  } else {
    mark(
      'anti_overlap_panel',
      clashCreate.error === 'slot_unavailable' ? 'PASS' : 'FAIL',
      clashCreate,
    );
  }

  // 8) Restaurant regression: temporarily flip template, hit cart tool surface via chat GET/POST soft
  const { data: before } = await admin
    .from('comercios')
    .select(
      'assistant_operation_template,assistant_enabled_components,assistant_welcome_message,assistant_custom_instructions',
    )
    .eq('id', COMERCIO)
    .maybeSingle();

  try {
    await admin
      .from('comercios')
      .update({
        assistant_operation_template: 'restaurant',
        assistant_enabled_components: [
          'business_info',
          'catalog',
          'hours',
          'whatsapp',
          'human_contact',
        ],
      })
      .eq('id', COMERCIO);

    const restPost = await fetch(`${baseUrl}/api/chat/${COMERCIO}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', text: '¿Qué pizzas o platos tienen?' }],
        sessionId: `qa-rest-${Date.now()}`,
      }),
    });
    const restBody = await restPost.json().catch(() => ({}));
    const text = String(
      restBody.reply || restBody.text || restBody.message || '',
    );
    const looksSpaCita =
      /solicitud de cita|prepare_appointment|aún no confirmada/i.test(text) ||
      (Array.isArray(restBody.appointment_actions) &&
        restBody.appointment_actions.length > 0);
    const okHttp = restPost.ok;
    // Restaurant mode must not emit appointment cards; catalog/cart reply is enough.
    mark(
      'restaurant_regression',
      okHttp && !looksSpaCita ? 'PASS' : 'FAIL',
      {
        status: restPost.status,
        hasAppointmentActions: Boolean(restBody.appointment_actions?.length),
        hasCartActions: Boolean(restBody.cart_actions?.length),
        hasProductCards: Boolean(restBody.product_cards?.length),
        preview: text.slice(0, 160),
      },
    );
  } finally {
    if (before) {
      await admin
        .from('comercios')
        .update({
          assistant_operation_template: before.assistant_operation_template,
          assistant_enabled_components: before.assistant_enabled_components,
          assistant_welcome_message: before.assistant_welcome_message,
          assistant_custom_instructions: before.assistant_custom_instructions,
        })
        .eq('id', COMERCIO);
      mark('restore_spa_template', 'PASS');
    }
  }

  // Cleanup QA rows + notifs
  if (report.cleanupIds.length) {
    await admin
      .from('spa_appointment_notifications')
      .delete()
      .in('appointment_id', report.cleanupIds);
    await admin
      .from('spa_appointment_requests')
      .delete()
      .in('id', report.cleanupIds);
    // Also cleanup leftover Masaje QA Browser from earlier probe if present
    await admin
      .from('spa_appointment_requests')
      .delete()
      .eq('comercio_id', COMERCIO)
      .ilike('customer_notes', 'qa-spa-%');
    await admin
      .from('spa_appointment_requests')
      .delete()
      .eq('comercio_id', COMERCIO)
      .eq('customer_name', 'Ana QA');
    mark('cleanup', 'PASS', { ids: report.cleanupIds.length });
  }

  const statuses = Object.values(report.results);
  const failed = statuses.filter((s) => s === 'FAIL');
  report.verdict = failed.length ? 'FAIL' : 'PASS';
  const out = path.join(siteRoot, 'tmp', 'qa-spa-citas-preview-report.json');
  writeFileSync(out, JSON.stringify(report, null, 2), 'utf8');
  console.log('REPORT', out);
  console.log('VERDICT', report.verdict);
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
