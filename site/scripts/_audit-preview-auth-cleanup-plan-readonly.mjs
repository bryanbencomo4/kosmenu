#!/usr/bin/env node
/**
 * READ-ONLY: inventory Preview Auth users for cleanup planning.
 * Never prints emails, phones, passwords, or names.
 * Writes docs/QA/informe-limpieza-auth-preview-inventory.json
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
  for (const line of readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const t = line.trim().replace(/^\uFEFF/, '');
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    let v = t.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    env[t.slice(0, i).trim()] = v;
  }
  return env;
}

const fp = (s) => createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
const domainFp = (d) => `domfp:${fp(String(d || '').toLowerCase())}`;

function classifyEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e || !e.includes('@')) return { bucket: 'unknown', domainKey: '(none)', isQaCanonical: false };
  const domain = e.split('@')[1] || '';
  const isQaCanonical = e === QA_EMAIL.toLowerCase();
  if (
    domain === 'elmenuxfa.test' ||
    domain === 'example.com' ||
    domain.endsWith('.test') ||
    domain.endsWith('.example')
  ) {
    return { bucket: 'synthetic', domainKey: domain, isQaCanonical };
  }
  // Common personal / consumer providers — treat as personal (no raw domain printed)
  if (
    /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|icloud|me|mac|proton|protonmail|aol|gmx|yandex)\./.test(
      domain,
    ) ||
    ['gmail.com', 'googlemail.com', 'hotmail.com', 'outlook.com', 'live.com', 'yahoo.com', 'icloud.com'].includes(
      domain,
    )
  ) {
    return { bucket: 'personal_provider', domainKey: domainFp(domain), isQaCanonical: false };
  }
  return { bucket: 'other_domain', domainKey: domainFp(domain), isQaCanonical: false };
}

const urlEnv = loadEnv(join(root, '.env.preview.local'));
const keys = loadEnv(join(root, '.env.preview.keys'));
const url = urlEnv.NEXT_PUBLIC_SUPABASE_URL || keys.NEXT_PUBLIC_SUPABASE_URL;
const service = keys.SUPABASE_SERVICE_ROLE_KEY;
const ref = (() => {
  try {
    return new URL(url).hostname.match(/^([a-z0-9]+)\.supabase/i)?.[1] ?? null;
  } catch {
    return null;
  }
})();

if (!url || !service || ref !== PREVIEW || ref === PROD) {
  console.log(JSON.stringify({ error: 'ref_not_preview', ref, hasUrl: Boolean(url), hasService: Boolean(service) }, null, 2));
  process.exit(1);
}

const admin = createClient(url, service, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Soft table probe */
async function countBy(table, col, val) {
  const { count, error } = await admin
    .from(table)
    .select('id', { count: 'exact', head: true })
    .eq(col, val);
  if (error) {
    return { ok: false, count: null, errorCode: error.code || 'err', missing: /PGRST|does not exist|Could not find/i.test(error.message || '') };
  }
  return { ok: true, count: count ?? 0, errorCode: null, missing: false };
}

async function listUsers() {
  const users = [];
  for (let page = 1; page <= 30; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    users.push(...(data?.users || []));
    if ((data?.users || []).length < 200) break;
  }
  return users;
}

const authUsers = await listUsers();

// Preload comercios owners
const { data: shops, error: shopsErr } = await admin
  .from('comercios')
  .select('id,slug,owner_id,nombre')
  .limit(500);

const shopsByOwner = new Map();
for (const s of shops || []) {
  if (!s.owner_id) continue;
  const list = shopsByOwner.get(s.owner_id) || [];
  list.push({
    idFp: fp(s.id),
    isQaShop: s.id === QA_SHOP,
    isTrueno: s.id === TRUENO,
    slugLooksQa: /qa|test|fixture|demo/i.test(String(s.slug || '')),
    nombreLooksQa: /qa_|qa-|test|fixture|synthetic/i.test(String(s.nombre || '')),
  });
  shopsByOwner.set(s.owner_id, list);
}

const inventory = [];
for (const u of authUsers) {
  const id = u.id;
  const emailInfo = classifyEmail(u.email);
  const metaRole =
    u.app_metadata?.role ||
    u.app_metadata?.roles ||
    u.user_metadata?.role ||
    null;
  const owned = shopsByOwner.get(id) || [];

  const members = await countBy('comercio_members', 'user_id', id);
  // alternate column names
  const membersAlt =
    members.missing || members.errorCode
      ? await countBy('comercio_members', 'usuario_id', id)
      : members;

  const pedidosAsCustomer = await countBy('pedidos', 'user_id', id);
  const pedidosAlt =
    pedidosAsCustomer.missing || pedidosAsCustomer.errorCode
      ? await countBy('pedidos', 'cliente_user_id', id)
      : pedidosAsCustomer;

  const chatConv = await countBy('chat_conversations', 'created_by', id);
  const chatConvAlt =
    chatConv.missing || chatConv.errorCode
      ? await countBy('chat_conversations', 'user_id', id)
      : chatConv;

  const chatMsg = await countBy('chat_messages', 'sender_user_id', id);

  const kit = await countBy('kit_shipments', 'user_id', id);

  inventory.push({
    userIdFp: fp(id),
    userId: id, // needed for controlled execution plan; UUID is not email/password
    emailBucket: emailInfo.bucket,
    domainKey: emailInfo.domainKey,
    isQaCanonical: emailInfo.isQaCanonical,
    emailConfirmed: Boolean(u.email_confirmed_at),
    createdAt: u.created_at || null,
    lastSignInAt: u.last_sign_in_at || null,
    providers: (u.app_metadata?.providers || u.identities?.map((i) => i.provider) || []).filter(Boolean),
    appMetaRolePresent: Boolean(metaRole),
    appMetaRoleType: metaRole ? typeof metaRole : null,
    ownedShops: owned,
    ownedShopCount: owned.length,
    ownsQaShop: owned.some((s) => s.isQaShop),
    ownsTrueno: owned.some((s) => s.isTrueno),
    memberships: {
      count: membersAlt.count,
      probed: membersAlt.ok || members.ok,
    },
    related: {
      pedidosAsUser: pedidosAlt.count,
      chatConversations: chatConvAlt.count,
      chatMessagesSent: chatMsg.count,
      kitShipments: kit.missing ? null : kit.count,
    },
  });
}

// Classification proposal
function propose(row) {
  const deps = [];
  if (row.ownedShopCount > 0) deps.push('owns_comercio');
  if ((row.memberships.count || 0) > 0) deps.push('comercio_members');
  if ((row.related.pedidosAsUser || 0) > 0) deps.push('pedidos');
  if ((row.related.chatConversations || 0) > 0) deps.push('chat_conversations');
  if ((row.related.chatMessagesSent || 0) > 0) deps.push('chat_messages');
  if ((row.related.kitShipments || 0) > 0) deps.push('kit_shipments');

  if (row.isQaCanonical || row.ownsQaShop) {
    return {
      action: 'keep',
      reason: row.isQaCanonical
        ? 'canonical_qa_preview_user'
        : 'owner_of_qa_shop',
      deps,
    };
  }
  if (row.emailBucket === 'synthetic') {
    // Keep synthetic identities that own shops or have memberships; else keep as optional fixture pool
    if (deps.length > 0) {
      return { action: 'keep', reason: 'synthetic_with_relations', deps };
    }
    return { action: 'keep', reason: 'synthetic_fixture_pool', deps };
  }
  if (row.emailBucket === 'personal_provider') {
    if (deps.length === 0) {
      return { action: 'delete', reason: 'personal_provider_no_db_relations', deps };
    }
    if (row.ownedShopCount > 0) {
      return {
        action: 'anonymize',
        reason: 'personal_provider_owns_comercio_preserve_fk',
        deps,
      };
    }
    return {
      action: 'anonymize',
      reason: 'personal_provider_has_relations_preserve_fk',
      deps,
    };
  }
  if (row.emailBucket === 'other_domain') {
    return {
      action: 'pending',
      reason: 'other_domain_needs_human_justification',
      deps,
    };
  }
  return { action: 'pending', reason: 'unknown_email_bucket', deps };
}

const classified = inventory.map((row) => {
  const proposal = propose(row);
  return { ...row, proposal };
});

const summary = {
  keep: classified.filter((c) => c.proposal.action === 'keep').length,
  anonymize: classified.filter((c) => c.proposal.action === 'anonymize').length,
  delete: classified.filter((c) => c.proposal.action === 'delete').length,
  pending: classified.filter((c) => c.proposal.action === 'pending').length,
};

const otherDomain = classified.filter((c) => c.emailBucket === 'other_domain');

const report = {
  at: new Date().toISOString(),
  mode: 'read_only_plan',
  previewRef: ref,
  serviceFp: fp(service),
  distinctFromProd: ref !== PROD,
  qaEmailCanonical: QA_EMAIL,
  qaShopId: QA_SHOP,
  truenoId: TRUENO,
  shopsLoadError: shopsErr?.message || null,
  authUserCount: authUsers.length,
  summary,
  bucketCounts: classified.reduce((a, c) => {
    a[c.emailBucket] = (a[c.emailBucket] || 0) + 1;
    return a;
  }, {}),
  otherDomainAccounts: otherDomain.map((c) => ({
    userIdFp: c.userIdFp,
    userId: c.userId,
    domainKey: c.domainKey,
    proposal: c.proposal,
    ownedShopCount: c.ownedShopCount,
    memberships: c.memberships.count,
    related: c.related,
    note: 'Domain fingerprint only — justify before delete/anonymize',
  })),
  accounts: classified
    .map((c) => ({
      userIdFp: c.userIdFp,
      userId: c.userId,
      emailBucket: c.emailBucket,
      domainKey: c.domainKey,
      isQaCanonical: c.isQaCanonical,
      emailConfirmed: c.emailConfirmed,
      createdAt: c.createdAt,
      lastSignInAt: c.lastSignInAt,
      providers: c.providers,
      appMetaRolePresent: c.appMetaRolePresent,
      ownedShopCount: c.ownedShopCount,
      ownsQaShop: c.ownsQaShop,
      ownsTrueno: c.ownsTrueno,
      ownedShops: c.ownedShops,
      memberships: c.memberships,
      related: c.related,
      proposal: c.proposal,
    }))
    .sort((a, b) => a.proposal.action.localeCompare(b.proposal.action) || a.userIdFp.localeCompare(b.userIdFp)),
};

const outPath = join(root, 'docs/QA/informe-limpieza-auth-preview-inventory.json');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(report, null, 2));

console.log(
  JSON.stringify(
    {
      outPath,
      previewRef: ref,
      authUserCount: report.authUserCount,
      summary,
      bucketCounts: report.bucketCounts,
      otherDomainCount: otherDomain.length,
      keepQa: classified.some((c) => c.isQaCanonical && c.proposal.action === 'keep'),
    },
    null,
    2,
  ),
);
