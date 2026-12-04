#!/usr/bin/env node
/**
 * Single lab command: pull (optional) → sync captures → Promptfoo offline → open viewer.
 *
 *   npm run qa:pf:lab
 *   npm run qa:pf:lab -- --again
 *   npm run qa:pf:lab -- --local-only
 *   npm run qa:pf:lab -- --no-view
 *
 * Does NOT call Gemini. Does NOT activate WhatsApp. Does NOT touch Production.
 */
import { spawnSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(__dirname, '..');

const passArgs = process.argv.slice(2).filter((a) => a !== '--no-view');
const noView = process.argv.includes('--no-view');

console.log('▶ qa:pf:lab · sync WA captures (offline) → Promptfoo');
const sync = spawnSync('node', ['scripts/qa-wa-capture-sync.mjs', ...passArgs], {
  cwd: siteDir,
  env: { ...process.env, PROMPTFOO_SAFE_MODE: '1' },
  stdio: 'inherit',
  shell: true,
});
if (sync.status !== 0 && sync.status !== null) {
  process.exitCode = sync.status;
}

if (noView) {
  console.log('· visor omitido (--no-view). Usa: npm run qa:pf:view');
  process.exit(process.exitCode || 0);
}

console.log('▶ abriendo visor oficial Promptfoo…');
const view = spawn('node', ['scripts/qa-promptfoo-view.mjs'], {
  cwd: siteDir,
  env: { ...process.env, PROMPTFOO_SAFE_MODE: '1' },
  stdio: 'inherit',
  shell: true,
});
view.on('exit', (code) => process.exit(code ?? process.exitCode ?? 0));
