#!/usr/bin/env node
import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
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
const keys = loadEnv(join(root, '.env.preview.keys'));
const url = loadEnv(join(root, '.env.preview.local')).NEXT_PUBLIC_SUPABASE_URL;
const admin = createClient(url, keys.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const QA = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const { data, error } = await admin.from('chat_messages').select('id,comercio_id,role,body').limit(50);
const rows = (data || []).map((r) => {
  const body = String(r.body || '');
  const hasEmail = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(body);
  const hasPhone = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3}\)?[\s-]?)?\d{3}[\s-]?\d{4}/.test(body);
  const hasQa = /qa_|test|fixture|elmenuxfa\.test|synthetic/i.test(body);
  return {
    comercio: r.comercio_id === TRUENO ? 'trueno' : r.comercio_id === QA ? 'qa' : 'other',
    role: r.role || null,
    bodyLen: body.length,
    hasEmail,
    hasPhone,
    hasQa,
  };
});
const out = {
  error: error?.message || null,
  count: rows.length,
  byComercio: rows.reduce((a, r) => ((a[r.comercio] = (a[r.comercio] || 0) + 1), a), {}),
  bodyHasEmail: rows.filter((r) => r.hasEmail).length,
  bodyHasPhone: rows.filter((r) => r.hasPhone).length,
  bodyHasQaMarker: rows.filter((r) => r.hasQa).length,
  neitherPhoneNorEmail: rows.filter((r) => !r.hasEmail && !r.hasPhone).length,
};
writeFileSync(join(root, 'docs/QA/informe-preview-chat-body-audit.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
