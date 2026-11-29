#!/usr/bin/env node
/**
 * Verify (and optionally create) QA Auth user on Preview Supabase only.
 * Never prints passwords. Writes docs/QA/qa-preview-user-audit.json (no secrets).
 *
 * CREATE_QA_USER=1 → create user if missing (password written only to
 * site/.qa-preview-user.local — gitignored).
 */
import { createClient } from '@supabase/supabase-js';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const site = join(__dirname, '..');
const root = join(site, '..');
const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_SHOP = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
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

const urlEnv = loadEnv(join(root, '.env.preview.local'));
const keys = loadEnv(join(root, '.env.preview.keys'));
const url = urlEnv.NEXT_PUBLIC_SUPABASE_URL;
const service = keys.SUPABASE_SERVICE_ROLE_KEY;
const ref = refFromUrl(url);

if (ref !== PREVIEW || ref === PROD) {
  console.log(JSON.stringify({ error: 'ref_not_preview', ref }, null, 2));
  process.exit(1);
}

const sb = createClient(url, service, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const shop = await sb.from('comercios').select('id,nombre,slug,en_linea').eq('id', QA_SHOP).maybeSingle();
const trueno = await sb.from('comercios').select('id,nombre,slug').eq('id', TRUENO).maybeSingle();

async function findUserByEmail(email) {
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = (data?.users || []).find((u) => String(u.email || '').toLowerCase() === email.toLowerCase());
    if (hit) return hit;
    if ((data?.users || []).length < 200) break;
  }
  return null;
}

let user = await findUserByEmail(QA_EMAIL);
let created = false;
if (!user && process.env.CREATE_QA_USER === '1') {
  const password = `QaPrev_${randomBytes(9).toString('base64url')}`;
  const { data, error } = await sb.auth.admin.createUser({
    email: QA_EMAIL,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  user = data.user;
  created = true;
  const localFile = join(site, '.qa-preview-user.local');
  writeFileSync(
    localFile,
    `# gitignored — Preview Auth only (${PREVIEW})\nQA_EMAIL=${QA_EMAIL}\nQA_PASSWORD=${password}\nQA_SHOP_ID=${QA_SHOP}\n`,
    { mode: 0o600 },
  );
  // Ensure gitignore
  const gi = join(site, '.gitignore');
  if (existsSync(gi) && !readFileSync(gi, 'utf8').includes('.qa-preview-user.local')) {
    appendFileSync(gi, '\n.qa-preview-user.local\n');
  }
}

const report = {
  at: new Date().toISOString(),
  previewRef: ref,
  serviceFp: fp(service),
  distinctFromKnownProdServiceFp: fp(service) !== 'df217d60c6c4',
  qaShop: {
    id: QA_SHOP,
    found: Boolean(shop.data),
    nombre: shop.data?.nombre ?? null,
    slug: shop.data?.slug ?? null,
    error: shop.error?.message ?? null,
  },
  truenoInPreviewClone: {
    id: TRUENO,
    found: Boolean(trueno.data),
    nombre: trueno.data?.nombre ?? null,
    slug: trueno.data?.slug ?? null,
  },
  qaUser: {
    email: QA_EMAIL,
    found: Boolean(user),
    created,
    idFp: user ? fp(user.id) : null,
    emailConfirmed: Boolean(user?.email_confirmed_at),
    credentialsFile: created ? 'site/.qa-preview-user.local (gitignored)' : existsSync(join(site, '.qa-preview-user.local')) ? 'site/.qa-preview-user.local exists' : 'not created this run',
  },
  vercelAuth: {
    note: 'Keep SSO/Vercel Authentication enabled; invite tester as team member (viewer) — see informe',
  },
};

mkdirSync(join(root, 'docs', 'QA'), { recursive: true });
writeFileSync(join(root, 'docs', 'QA', 'qa-preview-user-audit.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
