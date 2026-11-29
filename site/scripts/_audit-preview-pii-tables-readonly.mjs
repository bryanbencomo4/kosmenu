#!/usr/bin/env node
/**
 * READ-ONLY follow-up: scan Preview for PII-bearing tables beyond pedidos.
 * Never prints personal values — only counts + heuristic classes + access booleans.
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
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const QA_EMAIL = 'qa-preview-manual-2026@elmenuxfa.test';

function loadEnv(p) {
  const env = {};
  if (!existsSync(p)) return env;
  const raw = readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim().replace(/^\uFEFF/, '');
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
      v = v.slice(1, -1);
    env[t.slice(0, i).trim()] = v;
  }
  return env;
}
const fp = (s) => createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
function refFromUrl(u) {
  try {
    return new URL(u).hostname.match(/^([a-z0-9]+)\.supabase/i)?.[1] ?? null;
  } catch {
    return null;
  }
}
function digits(raw) {
  return String(raw || '').replace(/\D+/g, '');
}
function emailClass(e) {
  const v = String(e || '').trim().toLowerCase();
  if (!v) return 'empty';
  if (v.endsWith('.test') || v.includes('@elmenuxfa.test') || v.includes('@example.') || v.includes('+qa'))
    return 'synthetic';
  if (v.includes('@gmail.') || v.includes('@hotmail.') || v.includes('@outlook.') || v.includes('@yahoo.'))
    return 'likely_personal_provider';
  if (v.includes('@')) return 'other_domain';
  return 'unknown';
}
function phoneClass(p) {
  const d = digits(p);
  if (!d) return 'empty';
  if (/^(\d)\1{7,}$/.test(d) || d.startsWith('000')) return 'synthetic';
  if (d.length >= 10 && d.length <= 13) return 'plausible';
  return 'unknown';
}

const urlEnv = loadEnv(join(root, '.env.preview.local'));
const keys = loadEnv(join(root, '.env.preview.keys'));
const url = urlEnv.NEXT_PUBLIC_SUPABASE_URL || keys.NEXT_PUBLIC_SUPABASE_URL;
const service = keys.SUPABASE_SERVICE_ROLE_KEY;
const anon =
  keys.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  urlEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  keys.SUPABASE_ANON_KEY ||
  urlEnv.SUPABASE_ANON_KEY ||
  keys.SUPABASE_PUBLISHABLE_KEY ||
  keys.SUPABASE_DEFAULT_KEY ||
  '';
const ref = refFromUrl(url);
if (ref !== PREVIEW || ref === PROD || !service) {
  console.log(JSON.stringify({ error: 'ref_not_preview', ref, hasService: Boolean(service) }, null, 2));
  process.exit(1);
}
if (!anon) {
  console.log(JSON.stringify({ error: 'anon_missing', ref, hasService: true }, null, 2));
  process.exit(1);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const anonClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });

const out = {
  at: new Date().toISOString(),
  mode: 'read_only',
  previewRef: ref,
  serviceFp: fp(service),
  tables: {},
  authUsers: {},
  qaOrderClass: null,
  truenoCommerceContact: null,
  residualRisks: [],
};

async function headCount(table, filter) {
  let q = admin.from(table).select('id', { count: 'exact', head: true });
  if (filter) q = q.eq(filter.col, filter.val);
  const { count, error } = await q;
  return { count: count ?? null, error: error ? error.message : null, exists: !error || !/does not exist|Could not find/i.test(error.message) };
}

// QA single order classification (no values)
{
  const { data, error } = await admin
    .from('pedidos')
    .select('id,telefono_cliente,nombre_cliente,email_cliente,direccion,created_at')
    .eq('comercio_id', QA_SHOP)
    .limit(5);
  if (!error) {
    out.qaOrderClass = (data || []).map((r) => ({
      idFp: fp(r.id),
      phone: phoneClass(r.telefono_cliente),
      email: emailClass(r.email_cliente),
      hasName: Boolean(String(r.nombre_cliente || '').trim()),
      hasAddress: Boolean(String(r.direccion || '').trim().length > 5),
      createdAtPresent: Boolean(r.created_at),
    }));
  } else {
    out.qaOrderClass = { error: 'select_failed' };
  }
}

// Trueno commerce public contact fields (business WhatsApp — classify only)
{
  const { data } = await admin
    .from('comercios')
    .select('id,whatsapp,telefonos,telefono,email,instagram')
    .eq('id', TRUENO)
    .maybeSingle();
  if (data) {
    out.truenoCommerceContact = {
      whatsapp: phoneClass(data.whatsapp),
      telefonos: phoneClass(data.telefonos ?? data.telefono),
      email: emailClass(data.email),
      hasInstagram: Boolean(String(data.instagram || '').trim()),
      note: 'Public business contact on commerce row — not customer PII, but may mirror production business numbers in a clone',
    };
  }
}

// Table presence / counts for sensitive-ish stores
const candidates = [
  { table: 'pedidos', filter: { col: 'comercio_id', val: TRUENO } },
  { table: 'pedidos', filter: { col: 'comercio_id', val: QA_SHOP }, label: 'pedidos_qa' },
  { table: 'clientes', filter: { col: 'comercio_id', val: TRUENO } },
  { table: 'kit_shipments', filter: null },
  { table: 'bdv_checkout_orders', filter: null },
  { table: 'chat_conversations', filter: null },
  { table: 'chat_messages', filter: null },
  { table: 'wa_entry_sessions', filter: null },
  { table: 'wa_master_profiles', filter: null },
  { table: 'order_service_ratings', filter: null },
  { table: 'comprobantes', filter: null },
];

for (const c of candidates) {
  const key = c.label || `${c.table}${c.filter ? '_' + (c.filter.val === TRUENO ? 'trueno' : c.filter.val === QA_SHOP ? 'qa' : 'filt') : '_all'}`;
  out.tables[key] = await headCount(c.table, c.filter);
}

// Auth users — domain histogram only (no emails printed)
{
  const domainHist = {};
  const classHist = { synthetic: 0, likely_personal_provider: 0, other_domain: 0, empty: 0, unknown: 0 };
  let total = 0;
  let qaEmailPresent = false;
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) {
      out.authUsers.error = 'list_failed';
      break;
    }
    const users = data?.users || [];
    for (const u of users) {
      total += 1;
      const email = String(u.email || '');
      if (email.toLowerCase() === QA_EMAIL.toLowerCase()) qaEmailPresent = true;
      const cls = emailClass(email);
      classHist[cls] = (classHist[cls] || 0) + 1;
      const domain = email.includes('@') ? email.split('@')[1].toLowerCase() : '(none)';
      // only keep domain string if synthetic/test; otherwise fingerprint domain
      const domainKey =
        domain.endsWith('.test') || domain.includes('example') || domain === 'elmenuxfa.test'
          ? domain
          : `fp:${fp(domain)}`;
      domainHist[domainKey] = (domainHist[domainKey] || 0) + 1;
    }
    if (users.length < 200) break;
  }
  out.authUsers = {
    total,
    qaEmailPresent,
    classHist,
    domainHistRedacted: domainHist,
  };
  if ((classHist.likely_personal_provider || 0) > 0) {
    out.residualRisks.push(
      'Auth users include likely personal email providers in Preview — treat Auth directory as sensitive; do not browse users in dashboard during manual QA',
    );
  }
}

// Anon access to kit_shipments / bdv if tables exist
for (const table of ['kit_shipments', 'bdv_checkout_orders', 'chat_messages', 'clientes']) {
  if (out.tables[`${table}_all`]?.exists === false) continue;
  const { data, error } = await anonClient.from(table).select('id').limit(3);
  out.tables[`${table}_anon_probe`] = {
    rowCount: (data || []).length,
    denied: Boolean(error),
    errorCode: error?.code || null,
  };
  if ((data || []).length > 0) {
    out.residualRisks.push(`Anon can read rows from ${table} — review before open QA`);
  }
}

// Cross-commerce: second random commerce if any
{
  const { data } = await admin.from('comercios').select('id,slug').neq('id', QA_SHOP).neq('id', TRUENO).limit(3);
  out.otherCommercesSampled = (data || []).map((c) => ({
    idFp: fp(c.id),
    slugLooksQa: /qa|test|fixture|demo/i.test(String(c.slug || '')),
    slugLen: String(c.slug || '').length,
  }));
  out.otherCommercesCount = (
    await admin.from('comercios').select('id', { count: 'exact', head: true })
  ).count;
}

const outPath = join(root, 'docs/QA/informe-preview-pii-tables-audit.json');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(
  JSON.stringify(
    {
      outPath,
      authUsers: out.authUsers,
      qaOrderClass: out.qaOrderClass,
      truenoCommerceContact: out.truenoCommerceContact,
      tableCounts: Object.fromEntries(
        Object.entries(out.tables).map(([k, v]) => [k, { count: v.count, exists: v.exists, denied: v.denied, rowCount: v.rowCount, errorCode: v.errorCode }]),
      ),
      residualRisks: out.residualRisks,
      otherCommercesCount: out.otherCommercesCount,
      otherCommercesSampled: out.otherCommercesSampled,
    },
    null,
    2,
  ),
);
