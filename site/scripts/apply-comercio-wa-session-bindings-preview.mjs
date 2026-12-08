#!/usr/bin/env node
/**
 * Apply comercio_wa_session_bindings ONLY to kosmenu-preview.
 * Refuses production. Requires CONFIRM_WA_SESSION_BINDINGS_PREVIEW=1.
 *
 *   $env:CONFIRM_WA_SESSION_BINDINGS_PREVIEW='1'
 *   node site/scripts/apply-comercio-wa-session-bindings-preview.mjs
 *
 * No deploy, no prod, no WhatsApp routers, no env flips.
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
  'supabase/preview-bootstrap/19-comercio-wa-session-bindings.sql',
);

if (process.env.CONFIRM_WA_SESSION_BINDINGS_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_WA_SESSION_BINDINGS_PREVIEW=1');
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
if (/\bdrop\s+table\b/i.test(sql)) {
  console.error('Refused: DROP TABLE not allowed');
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wa-bind-preview-'));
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
    where table_schema = 'public'
      and table_name = 'comercio_wa_session_bindings'
  ) as has_table,
  exists (
    select 1 from pg_indexes
    where schemaname = 'public'
      and indexname = 'comercio_wa_session_bindings_receptor_uidx'
  ) as has_receptor_uidx;
`;

console.log(`Applying wa session bindings schema to Preview ${ref} (prod untouched)`);
runQuery(sql, 'schema_apply');
runQuery(`notify pgrst, 'reload schema';`, 'postgrest_reload');
runQuery(verifySql, 'schema_verify');
console.log('OK: comercio_wa_session_bindings Preview schema applied. Production untouched.');
