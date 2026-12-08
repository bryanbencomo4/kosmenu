#!/usr/bin/env node
/**
 * Apply spa_appointment_requests + notifications + spa_confirm RPC to PRODUCTION.
 * Additive only. Does not touch restaurant orders or WhatsApp routers.
 *
 *   $env:CONFIRM_SPA_APPOINTMENTS_PROD_SCHEMA='I_AUTHORIZE_SPA_APPOINTMENTS_PROD_SCHEMA'
 *   $env:CONFIRM_SPA_APPOINTMENTS_BACKUP_OK='1'
 *   node site/scripts/apply-spa-appointment-requests-prod.mjs
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROD = 'qqhberaayhohxlbbhdyi';
const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const CONFIRM = 'I_AUTHORIZE_SPA_APPOINTMENTS_PROD_SCHEMA';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const sqlPath = path.join(
  root,
  'supabase/migrations/20261209010000_spa_appointment_requests.sql',
);

if ((process.env.CONFIRM_SPA_APPOINTMENTS_PROD_SCHEMA || '').trim() !== CONFIRM) {
  console.error(`Refused: set CONFIRM_SPA_APPOINTMENTS_PROD_SCHEMA=${CONFIRM}`);
  process.exit(1);
}
if ((process.env.CONFIRM_SPA_APPOINTMENTS_BACKUP_OK || '').trim() !== '1') {
  console.error(
    'Refused: set CONFIRM_SPA_APPOINTMENTS_BACKUP_OK=1 after verifying a current backup.',
  );
  process.exit(1);
}

const ref = (process.env.PLATFORM_WA_PROD_PROJECT_REF || PROD).trim();
if (ref !== PROD || ref.includes(PREVIEW)) {
  console.error(`Refused: project-ref must be exactly ${PROD}`);
  process.exit(1);
}

const backupsDir = path.join(root, 'backups');
if (
  !existsSync(backupsDir) ||
  readdirSync(backupsDir).filter((f) => !f.startsWith('.')).length === 0
) {
  console.error('Refused: backups/ missing or empty.');
  process.exit(1);
}
console.log('Backup check: backups/ present (operator confirmed OK).');

const sql = readFileSync(sqlPath, 'utf8');
const sqlNoComments = sql
  .replace(/--[^\n]*/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '');

if (/\bdrop\s+table\b/i.test(sqlNoComments)) {
  console.error('Refused: unexpected DROP TABLE.');
  process.exit(1);
}
if (
  !/\bspa_appointment_requests\b/.test(sql) ||
  !/\bspa_appointment_notifications\b/.test(sql) ||
  !/\bspa_confirm_appointment_request\b/.test(sql)
) {
  console.error('Refused: expected spa appointment objects missing.');
  process.exit(1);
}
// FK to comercios is expected; refuse other unrelated domains.
if (
  /\b(wasender_message_queue|chat_supervision|pedidos|wa_entry_|wa_master_|discovery_)\b/i.test(
    sqlNoComments,
  )
) {
  console.error('Refused: SQL references unrelated production domains.');
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-appt-prod-'));
  const file = path.join(dir, 'q.sql');
  writeFileSync(file, sqlText, 'utf8');
  try {
    const r = spawnSync(
      'npx',
      [
        'supabase',
        'db',
        'query',
        `--remote=${ref}`,
        '--yes',
        '-o',
        'json',
        '-f',
        file,
      ],
      { cwd: root, encoding: 'utf8', shell: true },
    );
    if (r.status !== 0) {
      console.error(label, 'failed');
      console.error(r.stdout || '');
      console.error(r.stderr || '');
      process.exit(r.status || 1);
    }
    console.log(label, 'ok');
    if ((r.stdout || '').trim()) console.log(r.stdout.trim());
    return r.stdout;
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

const preflightSql = `
select
  to_regclass('public.comercios') as comercios,
  to_regclass('public.pedidos') as pedidos,
  to_regclass('public.spa_appointment_requests') as spa_requests_before;
`;

const verifySql = `
select
  to_regclass('public.spa_appointment_requests') as spa_requests,
  to_regclass('public.spa_appointment_notifications') as spa_notifications,
  exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'spa_confirm_appointment_request'
  ) as has_confirm_rpc,
  to_regclass('public.pedidos') as pedidos_unchanged,
  to_regclass('public.comercios') as comercios_unchanged,
  (select relrowsecurity from pg_class where oid = 'public.spa_appointment_requests'::regclass) as rls_requests,
  (select relrowsecurity from pg_class where oid = 'public.spa_appointment_notifications'::regclass) as rls_notifications;
`;

console.log(`Applying spa appointments schema to PRODUCTION ${ref}`);
runQuery(preflightSql, 'preflight');
runQuery(sql, 'schema_apply');
runQuery(`notify pgrst, 'reload schema';`, 'postgrest_reload');
runQuery(verifySql, 'schema_verify');
console.log(
  'OK: spa appointment requests + atomic confirm RPC on production. WhatsApp real untouched.',
);
