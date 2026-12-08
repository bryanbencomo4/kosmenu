#!/usr/bin/env node
/**
 * Set visible QA commerce name to "Piedra Luna Calm" on preview (demo already active).
 * Original name must already be in spa-demo-manual-snapshot.json → comercioNombre.
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/spa-demo-manual-rename-preview.mjs
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const DISPLAY_NAME = 'Piedra Luna Calm';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const root = path.resolve(siteRoot, '..');
const snapshotPath = path.join(siteRoot, 'tmp', 'spa-demo-manual-snapshot.json');

if (process.env.CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW=1');
  process.exit(1);
}
if (!existsSync(snapshotPath)) {
  console.error('Missing active snapshot:', snapshotPath);
  process.exit(1);
}
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
if (!snapshot.active || snapshot.preview !== PREVIEW) {
  console.error('Refused: snapshot not active on preview');
  process.exit(1);
}
if (!snapshot.comercioNombre) {
  console.error('Refused: snapshot missing comercioNombre for restore');
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-rename-'));
  const file = path.join(dir, 'q.sql');
  writeFileSync(file, sqlText, 'utf8');
  try {
    const r = spawnSync(
      'npx',
      ['supabase', 'db', 'query', `--remote=${PREVIEW}`, '--yes', '-o', 'json', '-f', file],
      { cwd: root, encoding: 'utf8', shell: true },
    );
    if (r.status !== 0) {
      console.error(label, 'failed', r.stdout || '', r.stderr || '');
      process.exit(r.status || 1);
    }
    console.log(label, 'ok');
    return r.stdout || '';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const safe = DISPLAY_NAME.replace(/'/g, "''");
runQuery(
  `update public.comercios set nombre = '${safe}'
   where id = '${snapshot.commerceId}'::uuid
   returning id::text as id, nombre;`,
  'rename_commerce',
);

snapshot.displayNameDemo = DISPLAY_NAME;
snapshot.renamedAt = new Date().toISOString();
writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2), 'utf8');
console.log(
  JSON.stringify({
    ok: true,
    nombre: DISPLAY_NAME,
    restoreTo: snapshot.comercioNombre,
    snapshotPath,
  }),
);
