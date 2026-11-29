#!/usr/bin/env node
/**
 * Preview Auth cleanup executor — FAIL CLOSED.
 *
 * Default: dry-run (no mutations).
 * Execute only when ALL are true:
 *   --execute
 *   CONFIRM_AUTH_CLEANUP=1
 *   PREVIEW_AUTH_CLEANUP_IDS=<comma UUIDs>
 *   Supabase URL ref === gsfxqzvmyzjjgpigrste
 *
 * Never prints emails/passwords. Never touches Production.
 * Never updates comercios/pedidos/chat/RLS — Auth deleteUser only.
 */
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const site = join(__dirname, '..');
const root = join(site, '..');
const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_USER_ID = '3bdf9a00-733c-43f0-96af-84d33c169129';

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
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const args = process.argv.slice(2);
const wantExecute = args.includes('--execute');
const dryRun = !wantExecute || args.includes('--dry-run');

const urlEnv = loadEnv(join(root, '.env.preview.local'));
const keys = loadEnv(join(root, '.env.preview.keys'));
const url = urlEnv.NEXT_PUBLIC_SUPABASE_URL || keys.NEXT_PUBLIC_SUPABASE_URL;
const service = keys.SUPABASE_SERVICE_ROLE_KEY;
const ref = (() => {
  try {
    return new URL(String(url || '')).hostname.match(/^([a-z0-9]+)\.supabase/i)?.[1] ?? null;
  } catch {
    return null;
  }
})();

const report = {
  at: new Date().toISOString(),
  mode: dryRun ? 'dry_run' : 'execute',
  previewRef: ref,
  serviceFp: service ? fp(service) : null,
  aborted: false,
  abortReason: null,
  results: [],
};

function abort(reason) {
  report.aborted = true;
  report.abortReason = reason;
  console.log(JSON.stringify(report, null, 2));
  process.exit(2);
}

if (!url || !service) abort('missing_preview_keys');
if (ref !== PREVIEW) abort('ref_not_preview');
if (ref === PROD) abort('ref_is_production');

const rawIds =
  process.env.PREVIEW_AUTH_CLEANUP_IDS ||
  args.find((a) => a.startsWith('--ids='))?.slice('--ids='.length) ||
  '';
const ids = [
  ...new Set(
    String(rawIds)
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

if (ids.length === 0) abort('empty_allowlist');
for (const id of ids) {
  if (!UUID_RE.test(id)) abort(`invalid_uuid:${fp(id)}`);
  if (id.toLowerCase() === QA_USER_ID.toLowerCase()) abort('blocked_qa_user');
}

if (wantExecute && process.env.CONFIRM_AUTH_CLEANUP !== '1') {
  abort('CONFIRM_AUTH_CLEANUP_required');
}
if (wantExecute && dryRun) abort('execute_and_dry_run_conflict');

const admin = createClient(url, service, {
  auth: { persistSession: false, autoRefreshToken: false },
});

for (const id of ids) {
  const row = { userId: id, userIdFp: fp(id), ok: false, action: dryRun ? 'would_delete' : 'delete' };
  const { count: owned, error: ownedErr } = await admin
    .from('comercios')
    .select('id', { count: 'exact', head: true })
    .eq('owner_id', id);
  if (ownedErr) {
    row.ok = false;
    row.error = 'owner_probe_failed';
    report.results.push(row);
    continue;
  }
  if ((owned || 0) > 0) {
    row.ok = false;
    row.error = 'owns_comercio_blocked';
    row.owned = owned;
    report.results.push(row);
    continue;
  }
  const { count: members } = await admin
    .from('comercio_members')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', id);
  if ((members || 0) > 0) {
    row.ok = false;
    row.error = 'has_memberships_blocked';
    row.members = members;
    report.results.push(row);
    continue;
  }

  if (dryRun) {
    row.ok = true;
    report.results.push(row);
    continue;
  }

  const { error } = await admin.auth.admin.deleteUser(id);
  row.ok = !error;
  row.error = error ? 'delete_failed' : null;
  report.results.push(row);
}

const runId = `auth-cleanup-preview-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}`;
const outDir = join(root, 'docs/QA/runs', runId);
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, 'AUTH-CLEANUP-PREVIEW.json');
writeFileSync(outPath, JSON.stringify(report, null, 2));
report.outPath = outPath;
console.log(JSON.stringify(report, null, 2));
process.exit(report.results.some((r) => !r.ok) ? 1 : 0);
