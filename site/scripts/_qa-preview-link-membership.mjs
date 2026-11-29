#!/usr/bin/env node
/**
 * Link Preview QA user as owner/member of QA shop only (Preview DB).
 * CONFIRM_QA_MEMBERSHIP=1 required. Never prints passwords.
 */
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.CONFIRM_QA_MEMBERSHIP !== '1') {
  console.error('Refused: set CONFIRM_QA_MEMBERSHIP=1');
  process.exit(1);
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const site = join(__dirname, '..');
const root = join(site, '..');
const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const QA_SHOP = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const QA_EMAIL = 'qa-preview-manual-2026@elmenuxfa.test';

function loadEnv(p) {
  const env = {};
  if (!existsSync(p)) return env;
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    env[t.slice(0, i).trim()] = v;
  }
  return env;
}
function fp(s) {
  return createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
}
function refFromUrl(u) {
  try {
    const m = new URL(u).hostname.match(/^([a-z0-9]+)\.supabase/i);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

const url = loadEnv(join(root, '.env.preview.local')).NEXT_PUBLIC_SUPABASE_URL;
const service = loadEnv(join(root, '.env.preview.keys')).SUPABASE_SERVICE_ROLE_KEY;
const ref = refFromUrl(url);
if (ref !== PREVIEW) {
  console.log(JSON.stringify({ error: 'not_preview', ref }));
  process.exit(1);
}

const sb = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

let userId = null;
for (let page = 1; page <= 10; page++) {
  const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
  if (error) throw error;
  const hit = (data?.users || []).find((u) => String(u.email || '').toLowerCase() === QA_EMAIL);
  if (hit) {
    userId = hit.id;
    break;
  }
  if ((data?.users || []).length < 200) break;
}
if (!userId) {
  console.log(JSON.stringify({ error: 'qa_user_missing' }));
  process.exit(1);
}

const shop = await sb.from('comercios').select('id,owner_id,nombre').eq('id', QA_SHOP).maybeSingle();
if (!shop.data) {
  console.log(JSON.stringify({ error: 'qa_shop_missing' }));
  process.exit(1);
}

const actions = [];
if (shop.data.owner_id !== userId) {
  const { error } = await sb.from('comercios').update({ owner_id: userId }).eq('id', QA_SHOP);
  actions.push({ op: 'set_owner', ok: !error, err: error?.message || null });
} else {
  actions.push({ op: 'set_owner', ok: true, skipped: true });
}

const mem = await sb
  .from('comercio_members')
  .select('id,role,status')
  .eq('comercio_id', QA_SHOP)
  .eq('user_id', userId)
  .maybeSingle();

if (!mem.data) {
  const { error } = await sb.from('comercio_members').insert({
    comercio_id: QA_SHOP,
    user_id: userId,
    role: 'owner',
    status: 'active',
  });
  actions.push({ op: 'insert_member', ok: !error, err: error?.message || null });
} else {
  actions.push({ op: 'insert_member', ok: true, skipped: true, role: mem.data.role });
}

const out = {
  previewRef: ref,
  qaEmail: QA_EMAIL,
  userIdFp: fp(userId),
  shopId: QA_SHOP,
  actions,
};
writeFileSync(join(root, 'docs', 'QA', 'qa-preview-membership-audit.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
