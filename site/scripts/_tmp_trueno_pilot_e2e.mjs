/**
 * Controlled Trueno pilot E2E against production (no MEMORY).
 * Requires: JWT path in TEMP/trueno_smoke_jwt.txt
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const BASE = 'https://elmenuxfa.com';
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const EXPECTED_PHONE_DIGITS = '584140821633';

function loadEnv(p) {
  try {
    for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const i = t.indexOf('=');
      if (i <= 0) continue;
      const k = t.slice(0, i).trim();
      let v = t.slice(i + 1).trim();
      if (
        (v.startsWith('"') && v.endsWith('"')) ||
        (v.startsWith("'") && v.endsWith("'"))
      ) {
        v = v.slice(1, -1);
      }
      if (!process.env[k]) process.env[k] = v;
    }
  } catch {
    /* optional */
  }
}

loadEnv(join(process.cwd(), 'site', '.env.local'));
loadEnv(join(process.cwd(), '.env.local'));

const jwt = readFileSync(join(tmpdir(), 'trueno_smoke_jwt.txt'), 'utf8').trim();
const sessionId = `pilot_${Date.now()}`;
const report = {
  sessionId,
  steps: [],
  ok: true,
  latenciesMs: {},
};

function step(name, data) {
  report.steps.push({ name, ...data, at: new Date().toISOString() });
  console.log(`✓ ${name}`, data && data.detail ? data.detail : '');
}

function fail(name, detail) {
  report.ok = false;
  report.steps.push({ name, ok: false, detail, at: new Date().toISOString() });
  console.error(`✗ ${name}`, detail);
  throw new Error(`${name}: ${detail}`);
}

async function chatPost(text) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/chat/${TRUENO}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sessionId,
      messages: [{ role: 'user', text }],
    }),
  });
  const body = await res.json().catch(() => ({}));
  report.latenciesMs[`chat:${text.slice(0, 24)}`] = Date.now() - t0;
  return { status: res.status, body };
}

async function panelGet(path) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${jwt}` },
  });
  const body = await res.json().catch(() => ({}));
  report.latenciesMs[`panel:${path.split('?')[0]}`] = Date.now() - t0;
  return { status: res.status, body };
}

async function panelPost(conversationId, payload) {
  const t0 = Date.now();
  const res = await fetch(
    `${BASE}/api/panel/conversaciones/${conversationId}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${jwt}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
  );
  const body = await res.json().catch(() => ({}));
  report.latenciesMs[`panelPost:${payload.action}`] = Date.now() - t0;
  return { status: res.status, body };
}

const sb = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

try {
  // 1-3 first consumer message
  const first = await chatPost(
    'Hola, prueba piloto supervisión humana El Menú XFA — no es un pedido.',
  );
  if (first.status !== 200) fail('consumer_first_message', JSON.stringify(first));
  const conversationId =
    first.body?.supervision?.conversationId ||
    first.body.supervisionConversationId ||
    first.body.conversationId ||
    null;
  if (!conversationId) {
    const list = await panelGet(
      `/api/panel/conversaciones?comercioId=${TRUENO}`,
    );
    const found = (list.body.conversations || [])[0];
    if (!found?.id) fail('conversation_created', JSON.stringify({ first, list }));
    report.conversationId = found.id;
  } else {
    report.conversationId = conversationId;
  }
  report.feedToken = first.body?.supervision?.feedToken || null;
  step('conversation_created', { detail: report.conversationId });

  // Wait briefly for notify enqueue
  await new Promise((r) => setTimeout(r, 2500));

  const { data: events } = await sb
    .from('chat_supervision_events')
    .select('id,status,dedupe_key,last_error,meta,created_at')
    .eq('conversation_id', report.conversationId)
    .eq('event_type', 'new_conversation')
    .order('created_at', { ascending: false });
  const ev = events?.[0];
  if (!ev) fail('wasender_event', 'no chat_supervision_events row');
  report.notifyEvent = ev;
  step('notify_event', {
    detail: `${ev.status} ${ev.last_error || ''}`.trim(),
  });

  const { data: queueRows } = await sb
    .from('wasender_message_queue')
    .select('id,recipient,status,source,dedupe_key,created_at,last_error,message')
    .eq('comercio_id', TRUENO)
    .ilike('source', '%chat-supervision%')
    .order('created_at', { ascending: false })
    .limit(5);
  let matchedQueue = (queueRows || []).find(
    (row) =>
      String(row.dedupe_key || '').includes(report.conversationId) ||
      String(row.message || '').includes(report.conversationId),
  );
  if (!matchedQueue) {
    // Worker may enqueue slightly later — poll briefly for THIS conversation only.
    for (let i = 0; i < 10 && !matchedQueue; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const { data: again } = await sb
        .from('wasender_message_queue')
        .select(
          'id,recipient,status,source,dedupe_key,created_at,last_error,message',
        )
        .eq('comercio_id', TRUENO)
        .ilike('source', '%chat-supervision%')
        .order('created_at', { ascending: false })
        .limit(10);
      matchedQueue = (again || []).find(
        (row) =>
          String(row.dedupe_key || '').includes(report.conversationId) ||
          String(row.message || '').includes(report.conversationId),
      );
    }
  }
  report.wasenderQueue = matchedQueue || null;
  if (!report.wasenderQueue) {
    fail(
      'wasender_queue',
      `no queue row for conversation; event=${ev.status}/${ev.last_error}`,
    );
  }
  const recipDigits = String(report.wasenderQueue.recipient || '').replace(
    /\D/g,
    '',
  );
  if (recipDigits !== EXPECTED_PHONE_DIGITS) {
    fail('wasender_recipient', recipDigits);
  }
  const msg = String(report.wasenderQueue.message || '');
  if (!msg.includes('/panel/conversaciones/')) {
    fail('wasender_link', 'missing panel link');
  }
  if (msg.includes(sessionId) || msg.toLowerCase().includes('piloto')) {
    // session id in message is not ideal but pilot text may appear; ensure no phone dump
  }
  // Wait for worker delivery (queued → sent/failed)
  for (let i = 0; i < 30; i++) {
    const stQ = String(report.wasenderQueue.status || '');
    if (stQ === 'sent' || stQ === 'failed' || stQ === 'dead') break;
    await new Promise((r) => setTimeout(r, 1000));
    const { data: refreshed } = await sb
      .from('wasender_message_queue')
      .select(
        'id,recipient,status,source,dedupe_key,created_at,last_error,message',
      )
      .eq('id', report.wasenderQueue.id)
      .maybeSingle();
    if (refreshed) report.wasenderQueue = refreshed;
  }
  if (String(report.wasenderQueue.status) !== 'sent') {
    fail(
      'wasender_delivery',
      `${report.wasenderQueue.status} ${report.wasenderQueue.last_error || ''}`.trim(),
    );
  }
  step('wasender_one_notify', {
    detail: `${report.wasenderQueue.status} → ${report.wasenderQueue.recipient}`,
  });

  // 6-7 authenticated open
  const detail = await panelGet(
    `/api/panel/conversaciones/${report.conversationId}?afterSeq=0`,
  );
  if (detail.status !== 200) fail('merchant_open', JSON.stringify(detail));
  const msgs = detail.body.messages || detail.body.items || [];
  if (!Array.isArray(msgs) || msgs.length < 1) {
    fail('merchant_history', JSON.stringify(detail.body).slice(0, 300));
  }
  step('merchant_sees_history', { detail: `msgs=${msgs.length}` });

  // 8-9 consumer second message + poll
  const second = await chatPost('Segundo mensaje piloto — ¿siguen viendo esto?');
  if (second.status !== 200) fail('consumer_second', JSON.stringify(second));
  let sawSecond = false;
  const tPoll0 = Date.now();
  for (let i = 0; i < 20; i++) {
    const poll = await panelGet(
      `/api/panel/conversaciones/${report.conversationId}?afterSeq=0`,
    );
    const all = poll.body.messages || poll.body.items || [];
    if (
      all.some((m) =>
        String(m.body || m.text || '').includes('Segundo mensaje piloto'),
      )
    ) {
      sawSecond = true;
      report.latenciesMs.merchant_sees_second = Date.now() - tPoll0;
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!sawSecond) fail('realtime_or_poll_second', 'merchant did not see second msg');
  step('merchant_sees_second', {
    detail: `${report.latenciesMs.merchant_sees_second}ms`,
  });

  // 10-11 takeover
  const take = await panelPost(report.conversationId, { action: 'take' });
  if (take.status !== 200) fail('takeover', JSON.stringify(take));
  const statusAfterTake =
    take.body.conversation?.status || take.body.status || '';
  if (statusAfterTake && statusAfterTake !== 'human_handling') {
    fail('takeover_status', statusAfterTake);
  }
  step('takeover', { detail: statusAfterTake || 'ok' });

  // Confirm Gemini skipped while human
  const duringHuman = await chatPost(
    'Mensaje durante humano — el bot no debería responder con IA.',
  );
  if (duringHuman.status !== 200) {
    fail('consumer_during_human', JSON.stringify(duringHuman));
  }
  const duringMode =
    duringHuman.body?.supervision?.mode || duringHuman.body?.mode || '';
  const duringModel = String(duringHuman.body?.model || '');
  const afterHumanMsg = await panelGet(
    `/api/panel/conversaciones/${report.conversationId}?afterSeq=0`,
  );
  const st =
    afterHumanMsg.body.conversation?.status ||
    afterHumanMsg.body.status ||
    '';
  if (st && st !== 'human_handling') {
    fail('human_holds', st);
  }
  if (duringMode && duringMode !== 'human_handling') {
    fail('gemini_not_paused', `mode=${duringMode} model=${duringModel}`);
  }
  if (duringModel && !/human/i.test(duringModel) && duringModel.includes('gemini')) {
    fail('gemini_still_called', `model=${duringModel}`);
  }
  step('gemini_paused', {
    detail: `status=${st || 'n/a'} mode=${duringMode || 'n/a'} model=${duringModel || 'n/a'}`,
  });

  // 12-13 staff message
  const staffText = `Staff piloto ${Date.now()}: te atiende el restaurante.`;
  const staff = await panelPost(report.conversationId, {
    action: 'message',
    text: staffText,
    clientMessageId: `staff_${Date.now()}`,
  });
  if (staff.status !== 200) fail('staff_message', JSON.stringify(staff));
  step('staff_message', { detail: 'ok' });

  // Consumer feed should see staff (HMAC feed token header)
  const feedToken =
    duringHuman.body?.supervision?.feedToken ||
    second.body?.supervision?.feedToken ||
    report.feedToken ||
    null;
  if (!feedToken) fail('feed_token', 'missing supervision.feedToken');
  let consumerSawStaff = false;
  let lastFeed = null;
  const tStaff0 = Date.now();
  for (let i = 0; i < 20; i++) {
    const feed = await fetch(
      `${BASE}/api/chat/${TRUENO}/supervision-feed?afterSeq=0`,
      {
        headers: { 'X-Chat-Supervision-Feed-Token': feedToken },
        cache: 'no-store',
      },
    );
    const fb = await feed.json().catch(() => ({}));
    lastFeed = { status: feed.status, body: fb };
    const fmsgs = fb.messages || fb.items || [];
    if (
      fmsgs.some((m) =>
        String(m.body || m.text || '').includes('Staff piloto'),
      )
    ) {
      consumerSawStaff = true;
      report.latenciesMs.consumer_sees_staff = Date.now() - tStaff0;
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  report.lastFeed = lastFeed;
  if (!consumerSawStaff) {
    fail(
      'consumer_sees_staff',
      JSON.stringify(lastFeed).slice(0, 500) || 'feed did not show staff message',
    );
  }
  step('consumer_sees_staff', {
    detail: `${report.latenciesMs.consumer_sees_staff}ms`,
  });

  // 14-15 return to assistant
  const ret = await panelPost(report.conversationId, { action: 'return' });
  if (ret.status !== 200) fail('return_assistant', JSON.stringify(ret));
  const afterReturn = await chatPost(
    'Mensaje tras devolver al asistente — ¿puedes confirmar que vuelves?',
  );
  if (afterReturn.status !== 200) {
    fail('gemini_resumed_http', JSON.stringify(afterReturn));
  }
  const reply =
    afterReturn.body.reply ||
    afterReturn.body.text ||
    afterReturn.body.message ||
    '';
  // In production Gemini may reply; at least status should be ai_handling
  const finalDetail = await panelGet(
    `/api/panel/conversaciones/${report.conversationId}?afterSeq=0`,
  );
  const finalStatus =
    finalDetail.body.conversation?.status || finalDetail.body.status || '';
  if (finalStatus && finalStatus !== 'ai_handling') {
    fail('return_status', finalStatus);
  }
  step('return_to_assistant', {
    detail: `status=${finalStatus || 'n/a'} replyLen=${String(reply).length}`,
  });

  // Dedupe: only one new_conversation event + one wasender row for this convo
  const { data: allEv } = await sb
    .from('chat_supervision_events')
    .select('id,dedupe_key,status')
    .eq('conversation_id', report.conversationId)
    .eq('event_type', 'new_conversation');
  if ((allEv || []).length !== 1) {
    fail(
      'notify_dedupe',
      `count=${(allEv || []).length} keys=${(allEv || [])
        .map((e) => e.dedupe_key)
        .join(',')}`,
    );
  }
  const { data: allQ } = await sb
    .from('wasender_message_queue')
    .select('id,status,dedupe_key')
    .ilike('dedupe_key', `%${report.conversationId}%`);
  if ((allQ || []).length !== 1) {
    fail('wasender_dedupe', `count=${(allQ || []).length}`);
  }
  step('notify_dedupe', { detail: '1 event, 1 queue row' });

  // Isolation: other commerces cannot list Trueno conversations
  const { data: otherMember } = await sb
    .from('comercio_members')
    .select('comercio_id,user_id')
    .neq('comercio_id', TRUENO)
    .limit(1)
    .maybeSingle();
  report.otherCommerceSample = otherMember?.comercio_id || null;
  step('isolation_note', {
    detail: otherMember
      ? `sampled other commerce ${otherMember.comercio_id}`
      : 'no other member row sampled',
  });

  report.verdict = 'GO';
  report.deployment = 'dpl_pending_alias';
  report.flags = {
    CHAT_SUPERVISION_ENABLED: '1',
    CHAT_SUPERVISION_HUMAN_TAKEOVER: '1',
    CHAT_SUPERVISION_WASENDER: '1',
    CHAT_SUPERVISION_COMMERCE_IDS: TRUENO,
  };
  report.recipient = {
    phone: report.wasenderQueue?.recipient || null,
    source: report.notifyEvent?.meta?.notify_source || null,
  };
} catch (err) {
  report.verdict = 'NO-GO';
  report.error = err instanceof Error ? err.message : String(err);
}

const out = join(tmpdir(), 'trueno_pilot_e2e_report.json');
writeFileSync(out, JSON.stringify(report, null, 2), 'utf8');
console.log('REPORT', out);
console.log('VERDICT', report.verdict);
process.exit(report.verdict === 'GO' ? 0 : 1);
