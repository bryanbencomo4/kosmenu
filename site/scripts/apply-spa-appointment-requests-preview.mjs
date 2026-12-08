#!/usr/bin/env node
/**
 * Apply spa_appointment_requests ONLY to kosmenu-preview.
 * Refuses production. Requires CONFIRM_SPA_APPOINTMENTS_PREVIEW=1.
 *
 *   $env:CONFIRM_SPA_APPOINTMENTS_PREVIEW='1'
 *   node site/scripts/apply-spa-appointment-requests-preview.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const sqlPath = path.join(
  root,
  'supabase/preview-bootstrap/20-spa-appointment-requests.sql',
);

if (process.env.CONFIRM_SPA_APPOINTMENTS_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_SPA_APPOINTMENTS_PREVIEW=1');
  process.exit(1);
}

const ref = (process.env.PLATFORM_WA_PREVIEW_PROJECT_REF || PREVIEW).trim();
if (ref !== PREVIEW || ref.includes(PROD)) {
  console.error(`Refused: preview ref must be ${PREVIEW} (got ${ref})`);
  process.exit(1);
}

const sql = readFileSync(sqlPath, 'utf8');
if (!sql.includes('PREVIEW BOOTSTRAP ONLY')) {
  console.error('Refused: missing Preview guard comment in SQL');
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-appt-preview-'));
  const file = path.join(dir, 'q.sql');
  writeFileSync(file, sqlText, 'utf8');
  try {
    const r = spawnSync(
      'npx',
      ['supabase', 'db', 'query', `--remote=${ref}`, '--yes', '-o', 'json', '-f', file],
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

const verifySql = `
select
  exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'spa_appointment_requests'
  ) as has_requests,
  exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'spa_appointment_notifications'
  ) as has_notifications;
`;

console.log(`Applying spa appointment schema to Preview ${ref} (prod untouched)`);
runQuery(sql, 'schema_apply');
runQuery(`notify pgrst, 'reload schema';`, 'postgrest_reload');
runQuery(verifySql, 'schema_verify');
console.log('OK: spa appointment Preview schema applied. Production untouched.');
