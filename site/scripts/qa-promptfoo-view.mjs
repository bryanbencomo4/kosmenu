#!/usr/bin/env node
/**
 * Open the official Promptfoo browser UI against our QA lab store.
 *
 *   npm run qa:pf:view
 *
 * - Does NOT run new evaluations
 * - Does NOT upload to Promptfoo Cloud / share
 * - Does NOT print API keys
 * - Imports existing docs/QA/promptfoo/<runId>/promptfoo-raw.json into the local store (once)
 * - Serves only on localhost (default port 15500)
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(siteDir, '..');
const pfOutRoot = path.join(repoRoot, 'docs', 'QA', 'promptfoo');
const storeDir = path.join(pfOutRoot, '.pf-store');
const importedManifestPath = path.join(storeDir, 'imported-runs.json');

const port = String(process.env.PROMPTFOO_VIEW_PORT || '15500');
const noOpen = process.argv.includes('--no-open') || process.argv.includes('-n');
const importOnly = process.argv.includes('--import-only');

process.env.PROMPTFOO_SAFE_MODE = process.env.PROMPTFOO_SAFE_MODE || '1';
process.env.PROMPTFOO_CONFIG_DIR = storeDir;
// Do not inherit Gemini key into the viewer process from a prior shell if avoidable —
// view does not need it. Strip if present so the UI process cannot leak it via debug.
delete process.env.GEMINI_API_KEY;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

fs.mkdirSync(storeDir, { recursive: true });

function fp(s) {
  return createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
}

function loadImported() {
  try {
    return JSON.parse(fs.readFileSync(importedManifestPath, 'utf8'));
  } catch {
    return { runs: {} };
  }
}

function listRawExports() {
  if (!fs.existsSync(pfOutRoot)) return [];
  return fs
    .readdirSync(pfOutRoot)
    .filter((name) => name.startsWith('qa-promptfoo-'))
    .map((name) => {
      const raw = path.join(pfOutRoot, name, 'promptfoo-raw.json');
      return fs.existsSync(raw) ? { runId: name, raw } : null;
    })
    .filter(Boolean);
}

const imported = loadImported();
const exportsFound = listRawExports();
let importedNow = 0;

for (const item of exportsFound) {
  const rawText = fs.readFileSync(item.raw, 'utf8');
  const digest = fp(rawText);
  const prev = imported.runs[item.runId];
  if (prev?.digest === digest) continue;

  console.log(`◀ import ${item.runId} → lab store (.pf-store)`);
  // CONFIG_DIR set so records land in our store, not ~/.promptfoo
  const r = spawnSync(
    'npx',
    ['promptfoo', 'import', item.raw],
    {
      cwd: siteDir,
      env: { ...process.env, PROMPTFOO_CONFIG_DIR: storeDir, PROMPTFOO_SAFE_MODE: '1' },
      encoding: 'utf8',
      shell: true,
    },
  );
  if (r.status !== 0) {
    console.error(`⚠ import failed for ${item.runId}:`, (r.stderr || r.stdout || '').slice(0, 400));
    continue;
  }
  imported.runs[item.runId] = {
    digest,
    at: new Date().toISOString(),
    path: path.relative(repoRoot, item.raw).replace(/\\/g, '/'),
  };
  importedNow += 1;
}

fs.writeFileSync(importedManifestPath, JSON.stringify(imported, null, 2));

console.log('');
console.log('Promptfoo view · laboratorio QA local');
console.log(`  store:   ${path.relative(repoRoot, storeDir)}`);
console.log(`  exports: ${exportsFound.length} · imported now: ${importedNow}`);
console.log(`  URL:     http://localhost:${port}`);
console.log('  SAFE_MODE=1 · sin Cloud · sin nuevas evals · sin Gemini key en este proceso');
console.log('  Informes consolidados siguen en docs/QA/runs/ y docs/QA/promptfoo/<runId>/');
console.log('');

if (importOnly) {
  console.log('· --import-only: store actualizado; no se abre otra instancia del visor');
  process.exit(0);
}

const args = ['promptfoo', 'view', storeDir, '-p', port];
if (noOpen) args.push('-n');
else args.push('-y');

const child = spawn('npx', args, {
  cwd: siteDir,
  env: { ...process.env, PROMPTFOO_CONFIG_DIR: storeDir, PROMPTFOO_SAFE_MODE: '1' },
  stdio: 'inherit',
  shell: true,
});

child.on('exit', (code) => process.exit(code ?? 0));
