#!/usr/bin/env node
/**
 * Insert one synthetic redacted QA capture into Preview Supabase (__qa_cap__:).
 *
 *   node scripts/qa-wa-capture-synthetic.mjs
 *
 * Requires Preview env (via `vercel env run -e preview …` wrapper).
 * Does NOT print secrets, phones, or tokens. Does NOT touch WhatsApp/Wasender.
 * Does NOT apply migrations.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PREVIEW_REF = 'gsfxqzvmyzjjgpigrste';
const QA_CAP_PREFIX = '__qa_cap__:';
const QA_CAP_IDX_PREFIX = '__qa_cap_idx__:';
const TTL_MS = 14 * 24 * 60 * 60 * 1000;

function refOf(url) {
  try {
    return new URL(url).hostname.split('.')[0];
  } catch {
    return null;
  }
}

function redact(s) {
  return String(s || '')
    .replace(/(api[_-]?key|password\s*[:=]|Bearer\s+\S+|sk-[A-Za-z0-9]{10,}|AIza[0-9A-Za-z\-_]{20,})/gi, '[REDACTED_SECRET]')
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[REDACTED_PHONE]')
    .slice(0, 2000);
}

function loadEnvFile(p) {
  try {
    const out = {};
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const i = t.indexOf('=');
      if (i <= 0) continue;
      let v = t.slice(i + 1).trim();
      if (
        (v.startsWith('"') && v.endsWith('"')) ||
        (v.startsWith("'") && v.endsWith("'"))
      ) {
        v = v.slice(1, -1);
      }
      out[t.slice(0, i).trim()] = v;
    }
    return out;
  } catch {
    return {};
  }
}

// Prefer process env; fall back to gitignored Preview key files (never printed).
const previewLocal = {
  ...loadEnvFile(path.resolve(__dirname, '../../.env.preview.local')),
  ...loadEnvFile(path.resolve(__dirname, '../../.env.preview.keys')),
};
const url = (
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  previewLocal.NEXT_PUBLIC_SUPABASE_URL ||
  previewLocal.PLATFORM_WA_PREVIEW_SUPABASE_URL ||
  ''
).trim();
const key = (
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  previewLocal.SUPABASE_SERVICE_ROLE_KEY ||
  ''
).trim();
const ref = refOf(url);

if (!url || !key) {
  console.error('✖ missing Preview supabase url/service role');
  process.exit(2);
}
if (ref !== PREVIEW_REF) {
  console.error('✖ refused: supabase ref is not authorized Preview');
  process.exit(2);
}
if ((process.env.VERCEL_ENV || '').trim().toLowerCase() === 'production') {
  console.error('✖ refused: production');
  process.exit(2);
}

// Synthetic digits never logged; only hashed conversation id is persisted.
const synthDigits = `5999${randomBytes(4).toString('hex')}`.replace(/\D/g, '').slice(0, 12);
const conversationId = createHash('sha256').update(`qa-wa:${synthDigits}`).digest('hex').slice(0, 16);
const captureId = `cap_synth_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const at = new Date().toISOString();
const day = at.slice(0, 10).replace(/-/g, '');

const turn = {
  schemaVersion: 1,
  captureId,
  conversationId,
  coverageId: (process.env.QA_SYNTH_COVERAGE_ID || 'SYNTH-PREVIEW-1').trim(),
  assistant: 'wa_master',
  at,
  latencyMs: 321,
  tokensIn: null,
  tokensOut: null,
  userMessage: redact(
    (process.env.QA_SYNTH_USER_MESSAGE || 'hola, busco una hamburguesa de prueba QA').trim(),
  ),
  assistantReply: redact('Puedo ayudarte a buscar. ¿En qué zona estás?'),
  intentDetected: 'search_food',
  intents: ['search_food'],
  toolUsed: null,
  toolsUsed: [],
  operationResult: 'ok',
  handoffs: [],
  asserts: [{ name: 'synthetic_seed', pass: true }],
  expects: {
    expectIntentAny: ['search_food'],
    expectAssistant: 'wa_master',
  },
  meta: {
    vercelEnv: 'preview',
    isolation: true,
    source: 'manual',
    messageIdHash: createHash('sha256').update(`synth:${captureId}`).digest('hex').slice(0, 12),
  },
};

const client = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const now = Date.now();
const expires = now + TTL_MS;
const rowKey = `${QA_CAP_PREFIX}${captureId}`;
const idxKey = `${QA_CAP_IDX_PREFIX}${day}`;

const { error: putErr } = await client.from('wa_master_threads').insert({
  from_digits: rowKey,
  summary_json: { kind: 'qa_wa_capture', turn },
  updated_at_ms: now,
  expires_at_ms: expires,
});
if (putErr) {
  if (putErr.code === '23505') {
    console.error('✖ duplicate captureId (unexpected)');
    process.exit(1);
  }
  console.error('✖ put failed:', String(putErr.message || putErr).slice(0, 120));
  process.exit(1);
}

const { data: idxRow } = await client
  .from('wa_master_threads')
  .select('summary_json')
  .eq('from_digits', idxKey)
  .maybeSingle();
const ids = Array.isArray(idxRow?.summary_json?.ids) ? [...idxRow.summary_json.ids] : [];
if (!ids.includes(captureId)) ids.push(captureId);
if (idxRow) {
  await client
    .from('wa_master_threads')
    .update({
      summary_json: { kind: 'qa_wa_capture_idx', ids: ids.slice(-500) },
      updated_at_ms: now,
      expires_at_ms: expires,
    })
    .eq('from_digits', idxKey);
} else {
  await client.from('wa_master_threads').insert({
    from_digits: idxKey,
    summary_json: { kind: 'qa_wa_capture_idx', ids },
    updated_at_ms: now,
    expires_at_ms: expires,
  });
}

// Duplicate attempt must fail (23505)
const { error: dupErr } = await client.from('wa_master_threads').insert({
  from_digits: rowKey,
  summary_json: { kind: 'qa_wa_capture', turn },
  updated_at_ms: now,
  expires_at_ms: expires,
});
const dedupeOk = Boolean(dupErr && dupErr.code === '23505');

const outDir = path.resolve(__dirname, '../../docs/QA/wa-captures/_from_preview', conversationId);
fs.mkdirSync(outDir, { recursive: true });
const localPath = path.join(outDir, `${captureId}.json`);
fs.writeFileSync(localPath, JSON.stringify(turn, null, 2), 'utf8');

const evidence = {
  at: new Date().toISOString(),
  previewRef: ref,
  captureId,
  conversationId,
  coverageId: turn.coverageId,
  assistant: turn.assistant,
  intentDetected: turn.intentDetected,
  expiresInDays: 14,
  namespace: QA_CAP_PREFIX,
  localPath: path.relative(path.resolve(__dirname, '../..'), localPath).replace(/\\/g, '/'),
  dedupeRejected: dedupeOk,
  containsPhoneLike: /\d{8,}/.test(JSON.stringify(turn)),
  containsEmail: /@/.test(JSON.stringify(turn)),
};
const evPath = path.resolve(__dirname, '../../docs/QA/runs/preview-capture-synth-evidence.json');
fs.mkdirSync(path.dirname(evPath), { recursive: true });
fs.writeFileSync(evPath, JSON.stringify(evidence, null, 2));

console.log('✔ synthetic capture stored (redacted)');
console.log(`  captureId=${captureId}`);
console.log(`  conversationId=${conversationId}`);
console.log(`  dedupeRejected=${dedupeOk}`);
console.log(`  evidence=${path.relative(process.cwd(), evPath)}`);
