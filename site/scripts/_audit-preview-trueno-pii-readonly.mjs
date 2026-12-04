#!/usr/bin/env node
/**
 * READ-ONLY Preview audit: Trueno/QA data classification + PII exposure risk.
 * Never prints personal values, phones, emails, names, addresses, or secrets.
 * Output: counts, booleans, fingerprints, heuristics only.
 *
 * Usage (from site/): node scripts/_audit-preview-trueno-pii-readonly.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { createHash, createHmac } from 'node:crypto';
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
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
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

function normPhone(raw) {
  return String(raw || '').replace(/\D+/g, '');
}

/** Heuristic only — never return the raw value. */
function classifyContact({ phone, email, name }) {
  const e = String(email || '').trim().toLowerCase();
  const n = String(name || '').trim().toLowerCase();
  const p = normPhone(phone);
  const reasons = [];

  if (!p && !e && !n) return { class: 'empty', reasons: ['no_contact_fields'] };

  if (
    e.endsWith('.test') ||
    e.endsWith('.example') ||
    e.includes('+qa') ||
    e.includes('@elmenuxfa.test') ||
    e.includes('@example.') ||
    e.includes('test@') ||
    e.includes('qa-')
  ) {
    reasons.push('email_synthetic_pattern');
  }
  if (
    n.includes('qa_') ||
    n.includes('qa ') ||
    n.startsWith('test') ||
    n.includes('fixture') ||
    n.includes('dummy') ||
    n.includes('synthetic')
  ) {
    reasons.push('name_synthetic_pattern');
  }
  if (p) {
    if (/^(\d)\1{7,}$/.test(p)) reasons.push('phone_repeated_digit');
    if (/^(0123456789|1234567890|9876543210)/.test(p)) reasons.push('phone_sequential');
    if (p.startsWith('000') || p.endsWith('0000')) reasons.push('phone_placeholder');
    // VE mobile-looking length without declaring it "real"
    if (p.length >= 10 && p.length <= 13) reasons.push('phone_plausible_length');
  }

  const syntheticHits = reasons.filter((r) => r.includes('synthetic') || r.includes('placeholder') || r.includes('repeated') || r.includes('sequential'));
  if (syntheticHits.length > 0 && !reasons.includes('phone_plausible_length')) {
    return { class: 'likely_synthetic', reasons };
  }
  if (syntheticHits.length > 0 && reasons.includes('phone_plausible_length')) {
    return { class: 'mixed_signals', reasons };
  }
  if (reasons.includes('phone_plausible_length') || (e && e.includes('@') && !e.endsWith('.test'))) {
    return { class: 'likely_personal_or_prod_clone', reasons };
  }
  return { class: 'unknown', reasons };
}

function summarizeClasses(rows) {
  const counts = {
    empty: 0,
    likely_synthetic: 0,
    mixed_signals: 0,
    likely_personal_or_prod_clone: 0,
    unknown: 0,
  };
  const reasonHistogram = {};
  for (const r of rows) {
    counts[r.class] = (counts[r.class] || 0) + 1;
    for (const reason of r.reasons) {
      reasonHistogram[reason] = (reasonHistogram[reason] || 0) + 1;
    }
  }
  return { counts, reasonHistogram };
}

const urlEnv = loadEnv(join(root, '.env.preview.local'));
const keys = loadEnv(join(root, '.env.preview.keys'));
const url = urlEnv.NEXT_PUBLIC_SUPABASE_URL || keys.NEXT_PUBLIC_SUPABASE_URL;
const service = keys.SUPABASE_SERVICE_ROLE_KEY;
const anon =
  keys.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  urlEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  keys.SUPABASE_ANON_KEY;
const ref = refFromUrl(url);

if (!url || !service || ref !== PREVIEW || ref === PROD) {
  console.log(
    JSON.stringify(
      { error: 'ref_not_preview_or_missing_keys', ref, hasUrl: Boolean(url), hasService: Boolean(service) },
      null,
      2,
    ),
  );
  process.exit(1);
}

const admin = createClient(url, service, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anonClient = anon
  ? createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

const report = {
  at: new Date().toISOString(),
  mode: 'read_only',
  previewRef: ref,
  serviceFp: fp(service),
  anonFp: anon ? fp(anon) : null,
  knownIds: { QA_SHOP, TRUENO_ID: TRUENO },
  shops: {},
  truenoOrders: {},
  qaOrders: {},
  rls: {},
  access: {},
  qaUser: {},
  verdictHints: [],
};

async function shopMeta(id) {
  const { data, error } = await admin
    .from('comercios')
    .select('id,slug,nombre,owner_id,en_linea')
    .eq('id', id)
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { found: false };
  const nombre = String(data.nombre || '');
  return {
    found: true,
    id: data.id,
    slug: data.slug,
    en_linea: data.en_linea,
    nombreLooksQa: /qa_|qa-|qa chatbot|synthetic|fixture|test shop/i.test(nombre),
    nombreContainsTrueno: /trueno/i.test(nombre),
    nombreLen: nombre.length,
    hasOwner: Boolean(data.owner_id),
    ownerIdFp: data.owner_id ? fp(data.owner_id) : null,
  };
}

report.shops.qa = await shopMeta(QA_SHOP);
report.shops.trueno = await shopMeta(TRUENO);

async function orderStats(comercioId) {
  const { data, error, count } = await admin
    .from('pedidos')
    .select(
      'id,created_at,telefono_cliente,nombre_cliente,email_cliente,direccion,cliente_id,estado',
      { count: 'exact' },
    )
    .eq('comercio_id', comercioId)
    .limit(500);
  if (error) {
    // retry with fewer columns if schema differs
    const retry = await admin
      .from('pedidos')
      .select('*', { count: 'exact' })
      .eq('comercio_id', comercioId)
      .limit(200);
    if (retry.error) return { error: error.message, retryError: retry.error.message };
    return analyzeOrders(retry.data || [], retry.count);
  }
  return analyzeOrders(data || [], count);
}

function analyzeOrders(rows, count) {
  const classifications = rows.map((row) =>
    classifyContact({
      phone: row.telefono_cliente ?? row.telefono ?? row.phone,
      email: row.email_cliente ?? row.email,
      name: row.nombre_cliente ?? row.cliente_nombre ?? row.nombre,
    }),
  );
  const summary = summarizeClasses(classifications);
  const withPhone = rows.filter((r) => normPhone(r.telefono_cliente ?? r.telefono ?? r.phone).length > 0).length;
  const withEmail = rows.filter((r) => String(r.email_cliente ?? r.email ?? '').includes('@')).length;
  const withAddress = rows.filter((r) => String(r.direccion ?? r.address ?? '').trim().length > 5).length;
  const withName = rows.filter((r) => String(r.nombre_cliente ?? r.nombre ?? '').trim().length > 1).length;
  const uniquePhoneFp = new Set(
    rows
      .map((r) => normPhone(r.telefono_cliente ?? r.telefono ?? r.phone))
      .filter(Boolean)
      .map((p) => fp(p)),
  ).size;
  const created = rows
    .map((r) => r.created_at)
    .filter(Boolean)
    .sort();
  return {
    rowCountReported: count ?? rows.length,
    rowsSampled: rows.length,
    fieldsPresent: {
      withPhone,
      withEmail,
      withAddress,
      withName,
    },
    uniquePhoneFingerprints: uniquePhoneFp,
    createdAtRange:
      created.length > 0
        ? { oldest: created[0], newest: created[created.length - 1] }
        : null,
    classification: summary,
  };
}

report.truenoOrders = await orderStats(TRUENO);
report.qaOrders = await orderStats(QA_SHOP);

// Optional related tables — soft fail
async function countEq(table, col, val) {
  const { count, error } = await admin
    .from(table)
    .select('id', { count: 'exact', head: true })
    .eq(col, val);
  return { table, count: count ?? null, error: error ? error.message : null };
}

report.relatedCounts = {
  trueno: {},
  qa: {},
};
for (const table of ['productos', 'categorias', 'comercio_members', 'subscriptions']) {
  report.relatedCounts.trueno[table] = await countEq(table, table === 'productos' || table === 'categorias' || table === 'comercio_members' || table === 'subscriptions' ? 'comercio_id' : 'comercio_id', TRUENO);
  report.relatedCounts.qa[table] = await countEq(table, 'comercio_id', QA_SHOP);
}

// Clients table variants
for (const table of ['clientes', 'comercio_clientes', 'customers']) {
  const t = await countEq(table, 'comercio_id', TRUENO);
  if (!t.error) report.relatedCounts.trueno[table] = t;
  const q = await countEq(table, 'comercio_id', QA_SHOP);
  if (!q.error) report.relatedCounts.qa[table] = q;
}

// Use PostgREST probes + known migrations (no catalog dump / no policy bodies printed).
report.rls = {
  note: 'Inferred via anon/auth probes + known migrations; no catalog dump of policy bodies.',
  migrationsKnown: [
    'pedidos_emergency_anon_insert dropped (20261122180000)',
    'pedidos_member_select / owner-scoped policies (merchant panel)',
    'chat_* member_select policies',
  ],
};

report.access.anon = { pedidosTrueno: null, pedidosQa: null, comerciosTrueno: null };
if (anonClient) {
  const a1 = await anonClient.from('pedidos').select('id').eq('comercio_id', TRUENO).limit(5);
  report.access.anon.pedidosTrueno = {
    ok: !a1.error,
    rowCount: (a1.data || []).length,
    errorCode: a1.error?.code || null,
    errorHint: a1.error ? 'denied_or_error' : null,
  };
  const a2 = await anonClient.from('pedidos').select('id').eq('comercio_id', QA_SHOP).limit(5);
  report.access.anon.pedidosQa = {
    ok: !a2.error,
    rowCount: (a2.data || []).length,
    errorCode: a2.error?.code || null,
  };
  const a3 = await anonClient
    .from('comercios')
    .select('id,slug')
    .eq('id', TRUENO)
    .maybeSingle();
  report.access.anon.comerciosTrueno = {
    readable: Boolean(a3.data?.id),
    errorCode: a3.error?.code || null,
    // public directory often allows reading commerce metadata — flag it
    exposesCommerceMetadata: Boolean(a3.data?.id),
  };
  const a4 = await anonClient
    .from('productos')
    .select('id')
    .eq('comercio_id', TRUENO)
    .limit(3);
  report.access.anon.productosTrueno = {
    rowCount: (a4.data || []).length,
    errorCode: a4.error?.code || null,
  };
}

// QA user login + member-scoped access
let qaPassword = null;
const qaLocal = join(site, '.qa-preview-user.local');
if (existsSync(qaLocal)) {
  const env = loadEnv(qaLocal);
  qaPassword = env.PASSWORD || env.QA_PASSWORD || env.password || null;
  // also support KEY=value password line variants
  if (!qaPassword) {
    for (const [k, v] of Object.entries(env)) {
      if (/pass/i.test(k) && v) {
        qaPassword = v;
        break;
      }
    }
  }
}

report.qaUser.credentialsFilePresent = existsSync(qaLocal);
report.qaUser.passwordLoaded = Boolean(qaPassword);

if (anonClient && qaPassword) {
  const qaClient = createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authErr } = await qaClient.auth.signInWithPassword({
    email: QA_EMAIL,
    password: qaPassword,
  });
  report.qaUser.signInOk = Boolean(authData?.session) && !authErr;
  report.qaUser.signInError = authErr ? 'auth_failed' : null;
  report.qaUser.userIdFp = authData?.user?.id ? fp(authData.user.id) : null;

  if (authData?.session) {
    const authed = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${authData.session.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const q1 = await authed.from('pedidos').select('id').eq('comercio_id', TRUENO).limit(10);
    report.access.qaUser = {
      pedidosTrueno: {
        rowCount: (q1.data || []).length,
        errorCode: q1.error?.code || null,
        canReadTruenoOrders: (q1.data || []).length > 0,
      },
    };
    const q2 = await authed.from('pedidos').select('id').eq('comercio_id', QA_SHOP).limit(10);
    report.access.qaUser.pedidosQa = {
      rowCount: (q2.data || []).length,
      errorCode: q2.error?.code || null,
    };
    const q3 = await authed
      .from('comercio_members')
      .select('comercio_id,role')
      .limit(20);
    report.access.qaUser.memberships = {
      rowCount: (q3.data || []).length,
      errorCode: q3.error?.code || null,
      includesTrueno: (q3.data || []).some((m) => String(m.comercio_id) === TRUENO),
      includesQaShop: (q3.data || []).some((m) => String(m.comercio_id) === QA_SHOP),
      roles: [...new Set((q3.data || []).map((m) => m.role).filter(Boolean))],
    };
    // owner path: can QA owner read Trueno via owner policies?
    const q4 = await authed.from('comercios').select('id,slug').eq('id', TRUENO).maybeSingle();
    report.access.qaUser.comerciosTrueno = {
      readable: Boolean(q4.data?.id),
      errorCode: q4.error?.code || null,
    };
  }
} else {
  report.qaUser.note = qaPassword
    ? null
    : 'qa_password_unavailable_skip_auth_probes';
}

// Aggregate classification for Trueno
const truenoClass = report.truenoOrders.classification?.counts || {};
const personalLikely = truenoClass.likely_personal_or_prod_clone || 0;
const mixed = truenoClass.mixed_signals || 0;
const synthetic = truenoClass.likely_synthetic || 0;
const sampled = report.truenoOrders.rowsSampled || 0;
const fields = report.truenoOrders.fieldsPresent || {};

let dataNature = 'unknown';
if (sampled === 0 && (report.truenoOrders.rowCountReported || 0) === 0) {
  dataNature = 'no_orders';
} else if (personalLikely > 0 || (fields.withPhone > 0 && synthetic === 0 && mixed === 0)) {
  dataNature = 'likely_real_or_prod_clone_mix';
} else if (personalLikely === 0 && mixed === 0 && synthetic > 0) {
  dataNature = 'likely_synthetic';
} else if (personalLikely > 0 && synthetic > 0) {
  dataNature = 'mixed';
} else if (fields.withPhone > 0 || fields.withEmail > 0 || fields.withAddress > 0) {
  dataNature = 'contains_contact_fields_treat_as_sensitive';
}

report.dataNatureTruenoOrders = dataNature;
report.piiRisk = {
  truenoOrdersContainContactFields:
    (fields.withPhone || 0) + (fields.withEmail || 0) + (fields.withAddress || 0) + (fields.withName || 0) > 0,
  anonCanReadTruenoOrders: report.access.anon?.pedidosTrueno?.rowCount > 0,
  qaUserCanReadTruenoOrders: report.access.qaUser?.pedidosTrueno?.canReadTruenoOrders === true,
  anonCanReadTruenoCommerceMetadata: report.access.anon?.comerciosTrueno?.exposesCommerceMetadata === true,
  publicMenuProductsReadable: (report.access.anon?.productosTrueno?.rowCount || 0) > 0,
};

// Verdict
const exposure =
  report.piiRisk.anonCanReadTruenoOrders ||
  report.piiRisk.qaUserCanReadTruenoOrders ||
  (report.piiRisk.truenoOrdersContainContactFields &&
    (report.piiRisk.anonCanReadTruenoOrders || report.piiRisk.qaUserCanReadTruenoOrders));

const sensitiveVisibleViaPublicMenuOnly =
  !report.piiRisk.anonCanReadTruenoOrders &&
  !report.piiRisk.qaUserCanReadTruenoOrders &&
  report.piiRisk.truenoOrdersContainContactFields;

if (
  report.piiRisk.anonCanReadTruenoOrders ||
  report.piiRisk.qaUserCanReadTruenoOrders
) {
  report.verdict = 'NO-GO';
  report.verdictHints.push(
    'Trueno order/PII readable by anon and/or QA user — anonymize/remove Trueno PII or block reads before manual QA',
  );
} else if (
  report.piiRisk.truenoOrdersContainContactFields &&
  dataNature !== 'likely_synthetic' &&
  dataNature !== 'no_orders'
) {
  // Data exists but not readable by QA/anon via pedidos — residual risk via service_role app bugs / admin surfaces
  report.verdict = 'GO_WITH_CONTROLS';
  report.verdictHints.push(
    'Trueno contact fields exist in Preview clone (treat as sensitive). Pedidos not readable by anon/QA in probes. Restrict manual QA to QA shop slug only; do not open Trueno admin/panel.',
  );
} else if (dataNature === 'no_orders' || dataNature === 'likely_synthetic') {
  report.verdict = 'GO';
  report.verdictHints.push('No Trueno order PII exposure detected in probes (or only synthetic patterns).');
} else {
  report.verdict = 'GO_WITH_CONTROLS';
  report.verdictHints.push('Residual uncertainty — keep Trueno out of manual paths; use QA shop only.');
}

// Never include raw rows
const outDir = join(root, 'docs/QA');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, 'informe-preview-trueno-pii-audit.json');
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(
  JSON.stringify(
    {
      outPath,
      verdict: report.verdict,
      dataNatureTruenoOrders: report.dataNatureTruenoOrders,
      piiRisk: report.piiRisk,
      truenoOrderCounts: {
        reported: report.truenoOrders.rowCountReported,
        sampled: report.truenoOrders.rowsSampled,
        classification: report.truenoOrders.classification?.counts,
      },
      qaOrderCounts: {
        reported: report.qaOrders.rowCountReported,
        sampled: report.qaOrders.rowsSampled,
      },
      access: report.access,
      hints: report.verdictHints,
    },
    null,
    2,
  ),
);
