#!/usr/bin/env node
/**
 * Apply comercio assistant Spa config columns to PRODUCTION (additive).
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PROD='I_AUTHORIZE_ASSISTANT_SERVICE_CONFIG_PROD'
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_BACKUP_OK='1'
 *   node site/scripts/apply-assistant-service-config-prod.mjs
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
const CONFIRM = 'I_AUTHORIZE_ASSISTANT_SERVICE_CONFIG_PROD';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const sqlPath = path.join(
  root,
  'supabase/migrations/20261207180000_comercio_assistant_service_config.sql',
);

if ((process.env.CONFIRM_ASSISTANT_SERVICE_CONFIG_PROD || '').trim() !== CONFIRM) {
  console.error(`Refused: set CONFIRM_ASSISTANT_SERVICE_CONFIG_PROD=${CONFIRM}`);
  process.exit(1);
}
if ((process.env.CONFIRM_ASSISTANT_SERVICE_CONFIG_BACKUP_OK || '').trim() !== '1') {
  console.error('Refused: set CONFIRM_ASSISTANT_SERVICE_CONFIG_BACKUP_OK=1');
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

const sql = readFileSync(sqlPath, 'utf8');
if (!/assistant_operation_template/.test(sql) || /\bdrop\s+table\b/i.test(sql)) {
  console.error('Refused: unexpected SQL content');
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'assistant-cfg-prod-'));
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
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

console.log(`Applying assistant Spa config columns to PRODUCTION ${ref}`);
runQuery(sql, 'schema_apply');
runQuery(`notify pgrst, 'reload schema';`, 'postgrest_reload');
runQuery(
  `
select
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='comercios'
      and column_name='assistant_operation_template'
  ) as has_template,
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='comercios'
      and column_name='assistant_enabled_components'
  ) as has_components;
`,
  'schema_verify',
);
console.log('OK: assistant Spa config columns on production. Restaurants unchanged (NULL defaults).');
