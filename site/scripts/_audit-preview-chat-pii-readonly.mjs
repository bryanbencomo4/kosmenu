#!/usr/bin/env node
/** READ-ONLY: classify chat_* rows without printing content. */
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const QA_SHOP = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const QA_EMAIL = 'qa-preview-manual-2026@elmenuxfa.test';

function loadEnv(p) {
  const env = {};
  if (!existsSync(p)) return env;
  for (const line of readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const t = line.trim().replace(/^\uFEFF/, '');
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[t.slice(0, i).trim()] = v;
  }
  return env;
}
const fp = (s) => createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
const keys = loadEnv(join(root, '.env.preview.keys'));
const urlEnv = loadEnv(join(root, '.env.preview.local'));
const url = urlEnv.NEXT_PUBLIC_SUPABASE_URL;
const service = keys.SUPABASE_SERVICE_ROLE_KEY;
const anon = keys.SUPABASE_ANON_KEY || keys.SUPABASE_PUBLISHABLE_KEY || keys.SUPABASE_DEFAULT_KEY;
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

function contentClass(text) {
  const t = String(text || '');
  const reasons = [];
  if (!t.trim()) return { class: 'empty', reasons, len: 0 };
  if (/\b\d{7,}\b/.test(t)) reasons.push('has_long_digit_run');
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(t)) reasons.push('has_email_shape');
  if (/\+?\d[\d\s()-]{8,}\d/.test(t)) reasons.push('has_phone_shape');
  if (/qa_|test|fixture|elmenuxfa\.test/i.test(t)) reasons.push('qa_marker');
  const cls =
    reasons.includes('has_email_shape') || reasons.includes('has_phone_shape')
      ? 'possible_pii_in_text'
      : reasons.includes('qa_marker')
        ? 'likely_qa'
        : 'opaque_text';
  return { class: cls, reasons, len: t.length };
}

const { data: convs, error: cErr } = await admin
  .from('chat_conversations')
  .select('id,comercio_id,created_at')
  .limit(50);
const { data: msgs, error: mErr } = await admin
  .from('chat_messages')
  .select('id,conversation_id,role,content,created_at')
  .limit(50);

const convById = Object.fromEntries((convs || []).map((c) => [c.id, c]));
const msgClasses = (msgs || []).map((m) => {
  const conv = convById[m.conversation_id];
  const cc = contentClass(m.content);
  return {
    idFp: fp(m.id),
    comercio: conv?.comercio_id === TRUENO ? 'trueno' : conv?.comercio_id === QA_SHOP ? 'qa' : conv?.comercio_id ? 'other' : 'unknown',
    rolePresent: Boolean(m.role),
    ...cc,
  };
});

let qaPassword = null;
const qaLocal = join(root, 'site/.qa-preview-user.local');
if (existsSync(qaLocal)) {
  const e = loadEnv(qaLocal);
  qaPassword = e.PASSWORD || e.QA_PASSWORD || e.password;
  if (!qaPassword) {
    for (const [k, v] of Object.entries(e)) if (/pass/i.test(k) && v) qaPassword = v;
  }
}

const access = {};
if (anon && qaPassword) {
  const qc = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth } = await qc.auth.signInWithPassword({ email: QA_EMAIL, password: qaPassword });
  if (auth?.session) {
    const authed = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${auth.session.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const a1 = await authed.from('chat_messages').select('id').limit(20);
    const a2 = await authed.from('chat_conversations').select('id,comercio_id').limit(20);
    access.qaUser = {
      messagesReadable: (a1.data || []).length,
      conversationsReadable: (a2.data || []).length,
      conversationComercios: [
        ...new Set(
          (a2.data || []).map((c) =>
            c.comercio_id === TRUENO ? 'trueno' : c.comercio_id === QA_SHOP ? 'qa' : 'other',
          ),
        ),
      ],
      errorCode: a1.error?.code || a2.error?.code || null,
    };
  }
}

const summary = {
  at: new Date().toISOString(),
  previewRef: PREVIEW,
  convError: cErr?.message || null,
  msgError: mErr?.message || null,
  conversations: (convs || []).map((c) => ({
    idFp: fp(c.id),
    comercio: c.comercio_id === TRUENO ? 'trueno' : c.comercio_id === QA_SHOP ? 'qa' : 'other',
  })),
  messageClassCounts: msgClasses.reduce((acc, m) => {
    acc[m.class] = (acc[m.class] || 0) + 1;
    return acc;
  }, {}),
  messageComercioCounts: msgClasses.reduce((acc, m) => {
    acc[m.comercio] = (acc[m.comercio] || 0) + 1;
    return acc;
  }, {}),
  possiblePiiMessages: msgClasses.filter((m) => m.class === 'possible_pii_in_text').length,
  access,
};

writeFileSync(join(root, 'docs/QA/informe-preview-chat-pii-audit.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
