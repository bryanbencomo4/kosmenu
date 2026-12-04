#!/usr/bin/env node
/**
 * READ-ONLY final audit post Auth cleanup — Preview only.
 * Never prints emails, phones, passwords, names, or secrets.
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
const QA_USER_ID = '3bdf9a00-733c-43f0-96af-84d33c169129';
const P1 = '68274b5d-91ce-4956-bd02-d8399d83b882';
const P2 = 'c19ede66-e1df-4fa2-bc94-7a4642fd1029';
const SYNTHETICS = [
  'e0922871-39c2-4740-a886-6cf2df1fbc4d',
  'ebb73d3c-e517-4bdd-b857-1d01d40ba896',
  '115c8c72-1cc9-4038-a67b-091f5db3fbcf',
];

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
const domainFp = (d) => `domfp:${fp(String(d || '').toLowerCase())}`;

function analyzeEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e.includes('@')) return { kind: 'unknown', domainKey: '(none)', localPartHints: [] };
  const [local, domain] = e.split('@');
  const hints = [];
  if (/^(noreply|no-reply|mailer-daemon|postmaster|admin|system|bot|service|api|test|qa|ci|staging)/i.test(local))
    hints.push('technical_localpart');
  if (/\+/.test(local)) hints.push('plus_alias');
  if (/^[a-f0-9]{8,}$/i.test(local)) hints.push('hexish_localpart');
  if (domain.endsWith('.test') || domain.endsWith('.example') || domain === 'example.com' || domain === 'elmenuxfa.test')
    return { kind: 'synthetic', domainKey: domain, localPartHints: hints };
  if (
    ['gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com'].includes(
      domain,
    )
  )
    return { kind: 'personal_provider', domainKey: domainFp(domain), localPartHints: hints };
  // Known B2B / infra-ish TLDs without revealing domain
  if (/\.(gov|edu|mil)(\.|$)/i.test(domain)) return { kind: 'institutional', domainKey: domainFp(domain), localPartHints: hints };
  if (/^(smtp|mx|mail|email)\./i.test(domain)) return { kind: 'mail_infra', domainKey: domainFp(domain), localPartHints: hints };
  return { kind: 'other_domain', domainKey: domainFp(domain), localPartHints: hints };
}

function classifyContact(row) {
  const phone = String(row.telefono_cliente || row.telefono || row.phone || '').replace(/\D+/g, '');
  const email = String(row.email_cliente || row.email || '').toLowerCase();
  const name = String(row.nombre_cliente || row.nombre || '').toLowerCase();
  const reasons = [];
  if (/qa_|test|fixture|synthetic|dummy/.test(name)) reasons.push('name_synthetic');
  if (email.endsWith('.test') || email.includes('example.com') || email.includes('elmenuxfa.test')) reasons.push('email_synthetic');
  if (phone && (/^(\d)\1{7,}$/.test(phone) || phone.startsWith('000'))) reasons.push('phone_placeholder');
  if (phone && phone.length >= 10 && phone.length <= 13) reasons.push('phone_plausible');
  if (email.includes('@') && !reasons.includes('email_synthetic')) reasons.push('email_non_synthetic');
  if (reasons.some((r) => r.includes('synthetic') || r.includes('placeholder')) && !reasons.includes('phone_plausible') && !reasons.includes('email_non_synthetic'))
    return 'likely_synthetic';
  if (reasons.includes('phone_plausible') || reasons.includes('email_non_synthetic')) return 'likely_personal_or_clone';
  if (!phone && !email && !name) return 'empty';
  if (name && !phone && !email) return reasons.includes('name_synthetic') ? 'likely_synthetic' : 'name_only';
  return 'unknown';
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
if (ref !== PREVIEW || ref === PROD || !service || !anon) {
  console.log(JSON.stringify({ error: 'ref_or_keys', ref, hasService: Boolean(service), hasAnon: Boolean(anon) }, null, 2));
  process.exit(1);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const anonClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });

const out = {
  at: new Date().toISOString(),
  mode: 'read_only',
  previewRef: ref,
  serviceFp: fp(service),
  anonFp: fp(anon),
  p1p2: {},
  privacy: {},
  orders: {},
  authSummary: {},
};

// --- Auth list ---
const users = [];
for (let page = 1; page <= 5; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) throw error;
  users.push(...(data?.users || []));
  if ((data?.users || []).length < 200) break;
}
out.authSummary = {
  count: users.length,
  idsPresent: {
    qa: users.some((u) => u.id === QA_USER_ID),
    p1: users.some((u) => u.id === P1),
    p2: users.some((u) => u.id === P2),
    synthetics: SYNTHETICS.map((id) => ({ idFp: fp(id), present: users.some((u) => u.id === id) })),
  },
};

function userProbe(u) {
  if (!u) return null;
  const emailInfo = analyzeEmail(u.email);
  return {
    userIdFp: fp(u.id),
    emailKind: emailInfo.kind,
    domainKey: emailInfo.domainKey,
    localPartHints: emailInfo.localPartHints,
    providers: u.app_metadata?.providers || u.identities?.map((i) => i.provider) || [],
    hasAppMetaRole: Boolean(u.app_metadata?.role || u.app_metadata?.roles),
    emailConfirmed: Boolean(u.email_confirmed_at),
    createdAt: u.created_at || null,
    lastSignInAt: u.last_sign_in_at || null,
    banned: Boolean(u.banned_until),
  };
}

const byId = Object.fromEntries(users.map((u) => [u.id, u]));
out.p1p2 = {
  p1: userProbe(byId[P1]),
  p2: userProbe(byId[P2]),
  classificationNote:
    'Kinds derived from domain/localpart heuristics only; no raw email printed. other_domain ≠ automatically personal.',
};

// relations for P1/P2
for (const [label, id] of [
  ['p1', P1],
  ['p2', P2],
]) {
  const owned = await admin.from('comercios').select('id', { count: 'exact', head: true }).eq('owner_id', id);
  const members = await admin.from('comercio_members').select('id', { count: 'exact', head: true }).eq('user_id', id);
  const msgs = await admin.from('chat_messages').select('id', { count: 'exact', head: true }).eq('sender_user_id', id);
  out.p1p2[label].relations = {
    ownedShops: owned.count ?? 0,
    memberships: members.count ?? 0,
    chatMessagesSent: msgs.count ?? 0,
  };
}

// --- Privacy: QA login + cross-commerce ---
let qaPassword = null;
const qaLocal = join(site, '.qa-preview-user.local');
if (existsSync(qaLocal)) {
  const e = loadEnv(qaLocal);
  qaPassword = e.PASSWORD || e.QA_PASSWORD || e.password;
  if (!qaPassword) for (const [k, v] of Object.entries(e)) if (/pass/i.test(k) && v) qaPassword = v;
}

async function authedClient(email, password) {
  const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error || !data?.session) return { error: 'signin_failed' };
  return {
    userId: data.user.id,
    client: createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
}

out.privacy.anon = {};
{
  const p = await anonClient.from('pedidos').select('id,telefono_cliente,nombre_cliente').eq('comercio_id', TRUENO).limit(5);
  out.privacy.anon.pedidosTrueno = { rowCount: (p.data || []).length, denied: Boolean(p.error), code: p.error?.code || null };
  const q = await anonClient.from('pedidos').select('id').eq('comercio_id', QA_SHOP).limit(5);
  out.privacy.anon.pedidosQa = { rowCount: (q.data || []).length, denied: Boolean(q.error), code: q.error?.code || null };
  // Auth admin not available to anon
  out.privacy.anon.authAdminLikelyUnavailable = true;
  // public commerce/products OK
  const c = await anonClient.from('comercios').select('id,slug').eq('id', TRUENO).maybeSingle();
  const pr = await anonClient.from('productos').select('id').eq('comercio_id', TRUENO).limit(3);
  out.privacy.anon.publicMenu = {
    commerceReadable: Boolean(c.data?.id),
    productsReadable: (pr.data || []).length > 0,
  };
}

if (qaPassword) {
  const qa = await authedClient(QA_EMAIL, qaPassword);
  if (qa.client) {
    const truenoPedidos = await qa.client.from('pedidos').select('id,telefono_cliente,email_cliente').eq('comercio_id', TRUENO).limit(10);
    const qaPedidos = await qa.client.from('pedidos').select('id,telefono_cliente,email_cliente,nombre_cliente').eq('comercio_id', QA_SHOP).limit(10);
    const otherShops = await qa.client.from('comercios').select('id,owner_id').neq('id', QA_SHOP).limit(20);
    const ownedOthers = (otherShops.data || []).filter((s) => s.owner_id === QA_USER_ID);
    const members = await qa.client.from('comercio_members').select('comercio_id,role').limit(20);
    const otherPedidos = await qa.client
      .from('pedidos')
      .select('id,comercio_id')
      .neq('comercio_id', QA_SHOP)
      .limit(20);
    const chatOther = await qa.client
      .from('chat_conversations')
      .select('id,comercio_id')
      .neq('comercio_id', QA_SHOP)
      .limit(10);

    const qaOrderRows = qaPedidos.data || [];
    out.privacy.qaUser = {
      signInOk: true,
      userIdFp: fp(qa.userId),
      pedidosTruenoCount: (truenoPedidos.data || []).length,
      pedidosQaCount: qaOrderRows.length,
      pedidosOtherComercioCount: (otherPedidos.data || []).length,
      chatOtherComercioCount: (chatOther.data || []).length,
      membershipsCount: (members.data || []).length,
      ownsOtherShops: ownedOthers.length,
      qaOrdersContact: {
        withPhone: qaOrderRows.filter((r) => String(r.telefono_cliente || '').replace(/\D/g, '').length > 0).length,
        withEmail: qaOrderRows.filter((r) => String(r.email_cliente || '').includes('@')).length,
        classification: qaOrderRows.map((r) => classifyContact(r)),
      },
      canReadTruenoOrders: (truenoPedidos.data || []).length > 0,
      crossCommerceLeak: (otherPedidos.data || []).length > 0 || (chatOther.data || []).length > 0,
    };
  } else {
    out.privacy.qaUser = { signInOk: false, error: qa.error };
  }
} else {
  out.privacy.qaUser = { signInOk: false, error: 'qa_password_missing' };
}

// Synthetic owners: verify they only see own shop pedidos via auth — we don't have their passwords; check ownership map only
{
  const synth = [];
  for (const id of SYNTHETICS) {
    const { data: owned } = await admin.from('comercios').select('id').eq('owner_id', id).limit(10);
    const { count: members } = await admin
      .from('comercio_members')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', id);
    synth.push({
      userIdFp: fp(id),
      ownedCount: (owned || []).length,
      ownsQa: (owned || []).some((s) => s.id === QA_SHOP),
      ownsTrueno: (owned || []).some((s) => s.id === TRUENO),
      memberships: members ?? 0,
    });
  }
  out.privacy.syntheticsOwnership = synth;
}

// --- Orders investigation ---
{
  const { data: allOrders, error, count } = await admin
    .from('pedidos')
    .select('id,comercio_id,created_at,telefono_cliente,nombre_cliente,email_cliente,estado', { count: 'exact' })
    .order('created_at', { ascending: false })
    .limit(50);
  const rows = allOrders || [];
  const byCommerce = {};
  for (const r of rows) {
    const key = r.comercio_id === QA_SHOP ? 'qa' : r.comercio_id === TRUENO ? 'trueno' : 'other';
    byCommerce[key] = (byCommerce[key] || 0) + 1;
  }
  const classified = rows.map((r) => ({
    idFp: fp(r.id),
    comercio: r.comercio_id === QA_SHOP ? 'qa' : r.comercio_id === TRUENO ? 'trueno' : `other:${fp(r.comercio_id)}`,
    createdAt: r.created_at,
    class: classifyContact(r),
    estadoPresent: Boolean(r.estado),
  }));
  // newest vs previous baseline window
  const sorted = [...classified].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  out.orders = {
    error: error?.message || null,
    totalCount: count ?? rows.length,
    sampled: rows.length,
    byCommerceBucket: byCommerce,
    newest: sorted[sorted.length - 1] || null,
    oldest: sorted[0] || null,
    allClassifications: classified,
    likelyPersonalCount: classified.filter((c) => c.class === 'likely_personal_or_clone').length,
    likelySyntheticCount: classified.filter((c) => c.class === 'likely_synthetic').length,
    note: 'Baseline connectivity 2026-11-25 reported 11; current count compared here without mutating.',
  };
}

// Dashboard accessibility: cannot fully probe Supabase dashboard from here; document control surface
out.privacy.supabaseDashboard = {
  note: 'Supabase Dashboard is not an app endpoint; access is org/project IAM. App users (anon/QA JWT) cannot call auth.admin. Manual QA must not share Preview service_role.',
  appUserCannotListAuthUsers: true,
};

const outPath = join(root, 'docs/QA/informe-auditoria-final-post-cleanup-raw.json');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ outPath, authCount: out.authSummary.count, p1: out.p1p2.p1, p2: out.p1p2.p2, privacyQa: out.privacy.qaUser, ordersSummary: { total: out.orders.totalCount, byCommerce: out.orders.byCommerceBucket, newest: out.orders.newest, personal: out.orders.likelyPersonalCount, synthetic: out.orders.likelySyntheticCount }, synthetics: out.privacy.syntheticsOwnership }, null, 2));
