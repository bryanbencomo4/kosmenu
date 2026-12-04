#!/usr/bin/env node
/**
 * READ-ONLY post-cleanup verification for Preview Auth.
 * No emails/passwords printed.
 */
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const site = join(__dirname, '..');
const root = join(site, '..');
const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_SHOP = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const QA_EMAIL = 'qa-preview-manual-2026@elmenuxfa.test';
const QA_USER_ID = '3bdf9a00-733c-43f0-96af-84d33c169129';
const KEEP_IDS = new Set([
  QA_USER_ID,
  'e0922871-39c2-4740-a886-6cf2df1fbc4d',
  'ebb73d3c-e517-4bdd-b857-1d01d40ba896',
  '115c8c72-1cc9-4038-a67b-091f5db3fbcf',
  '68274b5d-91ce-4956-bd02-d8399d83b882', // P1
  'c19ede66-e1df-4fa2-bc94-7a4642fd1029', // P2
]);
const DELETED_IDS = new Set([
  'd787a6b2-91fb-4bd0-9a54-cac604676f79',
  'd34893dc-aecf-41d3-81a6-f2b9306f445b',
  'bb84d895-c194-4e34-96a2-a18bade74feb',
  'a061a263-f75b-4ff1-b01d-451b859d867d',
  '223298bb-3846-4e40-ace2-48dd7c7e82a4',
  '0b5f594c-7eae-4957-9a0a-54f47939e09b',
]);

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
function emailBucket(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e.includes('@')) return 'unknown';
  const domain = e.split('@')[1] || '';
  if (domain === 'elmenuxfa.test' || domain === 'example.com' || domain.endsWith('.test') || domain.endsWith('.example'))
    return 'synthetic';
  if (
    ['gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'yahoo.com', 'icloud.com'].includes(domain) ||
    /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|icloud|me|mac|proton|protonmail|aol|gmx|yandex)\./.test(domain)
  )
    return 'personal_provider';
  return 'other_domain';
}

const urlEnv = loadEnv(join(root, '.env.preview.local'));
const keys = loadEnv(join(root, '.env.preview.keys'));
const url = urlEnv.NEXT_PUBLIC_SUPABASE_URL;
const service = keys.SUPABASE_SERVICE_ROLE_KEY;
const anon = keys.SUPABASE_ANON_KEY || keys.SUPABASE_PUBLISHABLE_KEY || keys.SUPABASE_DEFAULT_KEY;
const ref = (() => {
  try {
    return new URL(url).hostname.match(/^([a-z0-9]+)\.supabase/i)?.[1] ?? null;
  } catch {
    return null;
  }
})();
if (ref !== PREVIEW || ref === PROD) {
  console.log(JSON.stringify({ error: 'ref_not_preview', ref }, null, 2));
  process.exit(1);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

const users = [];
for (let page = 1; page <= 10; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) throw error;
  users.push(...(data?.users || []));
  if ((data?.users || []).length < 200) break;
}

const buckets = { synthetic: 0, personal_provider: 0, other_domain: 0, unknown: 0 };
const remainingIds = users.map((u) => u.id);
for (const u of users) buckets[emailBucket(u.email)] = (buckets[emailBucket(u.email)] || 0) + 1;

const deletedStillPresent = [...DELETED_IDS].filter((id) => remainingIds.includes(id));
const keepMissing = [...KEEP_IDS].filter((id) => !remainingIds.includes(id));
const unexpected = remainingIds.filter((id) => !KEEP_IDS.has(id));

const { data: qaShop } = await admin
  .from('comercios')
  .select('id,owner_id')
  .eq('id', QA_SHOP)
  .maybeSingle();

const counts = {};
for (const table of ['comercios', 'pedidos', 'chat_conversations', 'chat_messages']) {
  const { count, error } = await admin.from(table).select('id', { count: 'exact', head: true });
  counts[table] = { count: count ?? null, error: error ? 'err' : null };
}

// QA login
let qaLogin = { ok: false, error: null, userIdFp: null };
const qaLocal = join(site, '.qa-preview-user.local');
let qaPassword = null;
if (existsSync(qaLocal)) {
  const e = loadEnv(qaLocal);
  qaPassword = e.PASSWORD || e.QA_PASSWORD || e.password;
  if (!qaPassword) {
    for (const [k, v] of Object.entries(e)) if (/pass/i.test(k) && v) qaPassword = v;
  }
}
if (anon && qaPassword) {
  const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: QA_EMAIL, password: qaPassword });
  qaLogin = {
    ok: Boolean(data?.session) && !error,
    error: error ? 'auth_failed' : null,
    userIdFp: data?.user?.id ? fp(data.user.id) : null,
    isCanonicalQa: data?.user?.id === QA_USER_ID,
  };
} else {
  qaLogin.error = 'credentials_unavailable';
}

const baseline = {
  // from prior audits (pre-cleanup)
  comercios: 20,
  pedidos: 11, // historical connectivity said 11; may drift — compare presence only in narrative
  chat_conversations: 1,
  chat_messages: 8,
};

const out = {
  at: new Date().toISOString(),
  mode: 'post_cleanup_verify_readonly',
  previewRef: ref,
  serviceFp: fp(service),
  authUserCount: users.length,
  buckets,
  remainingUserIdFps: remainingIds.map((id) => fp(id)).sort(),
  deletedStillPresent: deletedStillPresent.map((id) => fp(id)),
  keepMissing: keepMissing.map((id) => fp(id)),
  unexpectedRemaining: unexpected.map((id) => fp(id)),
  qaShopOwnerIntact: qaShop?.owner_id === QA_USER_ID,
  qaShopOwnerFp: qaShop?.owner_id ? fp(qaShop.owner_id) : null,
  tableCounts: counts,
  baselineReference: baseline,
  countsUnchangedHint: {
    comercios: counts.comercios.count === baseline.comercios,
    chat_conversations: counts.chat_conversations.count === baseline.chat_conversations,
    chat_messages: counts.chat_messages.count === baseline.chat_messages,
  },
  qaLogin,
  expectations: {
    authUserCount6: users.length === 6,
    synthetic4: buckets.synthetic === 4,
    otherDomain2: buckets.other_domain === 2,
    personalProvider0: buckets.personal_provider === 0,
    deletedGone: deletedStillPresent.length === 0,
    keepPresent: keepMissing.length === 0,
    noUnexpected: unexpected.length === 0,
  },
};

out.allPass = Object.values(out.expectations).every(Boolean) && out.qaShopOwnerIntact && out.qaLogin.ok;

const runDir = join(root, 'docs/QA/runs/auth-cleanup-preview-20261128174221');
mkdirSync(runDir, { recursive: true });
const outPath = join(runDir, 'AUTH-CLEANUP-VERIFY.json');
writeFileSync(outPath, JSON.stringify(out, null, 2));
// also append verify into main evidence file as sibling
console.log(JSON.stringify({ outPath, ...out }, null, 2));
process.exit(out.allPass ? 0 : 1);
