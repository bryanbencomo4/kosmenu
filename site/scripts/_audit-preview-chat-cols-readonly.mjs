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
const r = await admin.from('chat_messages').select('*').limit(1);
const cols = r.data?.[0] ? Object.keys(r.data[0]) : [];
const all = await admin.from('chat_messages').select('*').limit(20);
const agg = { possiblePii: 0, qaish: 0, opaque: 0 };
for (const row of all.data || []) {
  const texts = Object.values(row)
    .filter((v) => typeof v === 'string')
    .join(' ');
  if (
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(texts) ||
    /\+?\d[\d\s()-]{8,}\d/.test(texts)
  ) {
    agg.possiblePii += 1;
  } else if (/qa_|test|fixture|elmenuxfa\.test/i.test(texts)) {
    agg.qaish += 1;
  } else {
    agg.opaque += 1;
  }
}
const out = {
  cols,
  err: r.error?.message || null,
  rows: all.data?.length || 0,
  agg,
};
writeFileSync(join(root, 'docs/QA/informe-preview-chat-cols-audit.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
