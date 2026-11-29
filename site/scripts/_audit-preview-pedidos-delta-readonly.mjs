#!/usr/bin/env node
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const QA_SHOP = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const QA_EMAIL = 'qa-preview-manual-2026@elmenuxfa.test';
const QA_USER_ID = '3bdf9a00-733c-43f0-96af-84d33c169129';

function loadEnv(p) {
  const e = {};
  if (!existsSync(p)) return e;
  for (const line of readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const t = line.trim().replace(/^\uFEFF/, '');
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    e[t.slice(0, i).trim()] = v;
  }
  return e;
}
const fp = (s) => createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
function classify(row) {
  const phone = String(row.telefono_cliente || '').replace(/\D+/g, '');
  const email = String(row.email_cliente || '').toLowerCase();
  const name = String(row.nombre_cliente || '').toLowerCase();
  if (/qa_|test|fixture|synthetic|dummy/.test(name)) return 'likely_synthetic';
  if (email.endsWith('.test') || email.includes('example.') || email.includes('elmenuxfa.test')) return 'likely_synthetic';
  if (phone.length >= 10 || (email.includes('@') && !email.endsWith('.test'))) return 'likely_personal_or_clone';
  if (!phone && !email && name) return 'name_only';
  if (!phone && !email && !name) return 'empty';
  return 'unknown';
}

const keys = loadEnv(join(root, '.env.preview.keys'));
const url = loadEnv(join(root, '.env.preview.local')).NEXT_PUBLIC_SUPABASE_URL;
const anon = keys.SUPABASE_ANON_KEY || keys.SUPABASE_PUBLISHABLE_KEY || keys.SUPABASE_DEFAULT_KEY;
const admin = createClient(url, keys.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const head = await admin.from('pedidos').select('id', { count: 'exact', head: true });
const { data, error } = await admin
  .from('pedidos')
  .select('id,comercio_id,created_at,telefono_cliente,nombre_cliente,email_cliente,estado,user_id')
  .order('created_at', { ascending: false })
  .limit(100);

// fallback without optional cols
let rows = data || [];
let err = error?.message || null;
if (error) {
  const r2 = await admin.from('pedidos').select('id,comercio_id,created_at,estado').order('created_at', { ascending: false }).limit(100);
  rows = r2.data || [];
  err = r2.error?.message || error.message;
}

const mapped = rows.map((r) => ({
  idFp: fp(r.id),
  comercio: r.comercio_id === QA_SHOP ? 'qa' : r.comercio_id === TRUENO ? 'trueno' : 'other',
  comercioIdFp: fp(r.comercio_id),
  createdAt: r.created_at,
  class: classify(r),
  hasUserId: Boolean(r.user_id),
  userIsQa: r.user_id === QA_USER_ID,
}));

const byDay = {};
for (const r of mapped) {
  const day = String(r.createdAt || '').slice(0, 10) || 'unknown';
  byDay[day] = (byDay[day] || 0) + 1;
}

// QA visibility again with minimal columns
let qaVis = null;
const qaLocal = join(root, 'site/.qa-preview-user.local');
let qaPassword = null;
if (existsSync(qaLocal)) {
  const e = loadEnv(qaLocal);
  qaPassword = e.PASSWORD || e.QA_PASSWORD || e.password;
  if (!qaPassword) for (const [k, v] of Object.entries(e)) if (/pass/i.test(k) && v) qaPassword = v;
}
if (anon && qaPassword) {
  const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth } = await c.auth.signInWithPassword({ email: QA_EMAIL, password: qaPassword });
  if (auth?.session) {
    const ac = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${auth.session.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const a = await ac.from('pedidos').select('id,comercio_id,created_at').eq('comercio_id', QA_SHOP).limit(20);
    const b = await ac.from('pedidos').select('id').eq('comercio_id', TRUENO).limit(20);
    const d = await ac.from('pedidos').select('id,comercio_id').neq('comercio_id', QA_SHOP).limit(20);
    qaVis = {
      qaShop: (a.data || []).map((r) => ({ idFp: fp(r.id), createdAt: r.created_at })),
      truenoCount: (b.data || []).length,
      otherCount: (d.data || []).length,
      error: a.error?.code || b.error?.code || null,
    };
  }
}

const out = {
  at: new Date().toISOString(),
  previewRef: PREVIEW,
  headCount: head.count ?? null,
  headError: head.error?.message || null,
  selectError: err,
  sampled: mapped.length,
  byCommerce: mapped.reduce((a, r) => ((a[r.comercio] = (a[r.comercio] || 0) + 1), a), {}),
  byDay,
  newest: mapped[0] || null,
  all: mapped,
  classCounts: mapped.reduce((a, r) => ((a[r.class] = (a[r.class] || 0) + 1), a), {}),
  qaVisibility: qaVis,
  baselines: {
    connectivity_2026_11_25: 11,
    verify_cleanup_2026_11_28: 12,
  },
};
writeFileSync(join(root, 'docs/QA/informe-preview-pedidos-delta.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
