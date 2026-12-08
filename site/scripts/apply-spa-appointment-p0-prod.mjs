#!/usr/bin/env node
/**
 * Apply Spa P0 history/reminders/buffer migration to PRODUCTION.
 * Additive only. Does not arm Wasender, routers, or restaurant tables.
 *
 *   $env:CONFIRM_SPA_APPOINTMENTS_PROD_SCHEMA='I_AUTHORIZE_SPA_APPOINTMENTS_PROD_SCHEMA'
 *   $env:CONFIRM_SPA_APPOINTMENTS_BACKUP_OK='1'
 *   node site/scripts/apply-spa-appointment-p0-prod.mjs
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
  'supabase/migrations/20261210010000_spa_appointment_p0_history_reminders.sql',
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
  !/\bdecision_history\b/.test(sql) ||
  !/\bspa_appointment_reminder_jobs\b/.test(sql) ||
  !/\bbuffer_minutes\b/.test(sql)
) {
  console.error('Refused: expected Spa P0 objects missing.');
  process.exit(1);
}
if (
  /\b(wasender_message_queue|chat_supervision|pedidos|wa_entry_|wa_master_|discovery_)\b/i.test(
    sqlNoComments,
  )
) {
  console.error('Refused: SQL references unrelated production domains.');
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-p0-prod-'));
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

console.log(`Applying Spa P0 schema to Production ${ref}`);

runQuery(
  `
select
  to_regclass('public.spa_appointment_requests') as spa_requests,
  to_regclass('public.spa_appointment_reminder_jobs') as spa_reminders_before,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='spa_appointment_requests'
      and column_name='decision_history'
  ) as has_decision_history_before;
`,
  'preflight',
);

runQuery(sql, 'apply_p0_migration');

runQuery(
  `
select
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='spa_appointment_requests'
      and column_name='decision_history'
  ) as has_decision_history,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='spa_appointment_requests'
      and column_name='buffer_minutes'
  ) as has_buffer_minutes,
  to_regclass('public.spa_appointment_reminder_jobs') as spa_reminders,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='comercios'
      and column_name='spa_reminder_settings'
  ) as has_spa_reminder_settings,
  (select relrowsecurity from pg_class where oid = 'public.spa_appointment_reminder_jobs'::regclass) as rls_reminders;
`,
  'verify',
);

console.log(
  JSON.stringify(
    {
      ok: true,
      project: ref,
      migration: '20261210010000_spa_appointment_p0_history_reminders',
      note: 'Reminders real send stays OFF in app. No env/Wasender/router changes.',
    },
    null,
    2,
  ),
);
