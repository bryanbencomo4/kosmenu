#!/usr/bin/env node
/**
 * Deterministic ops coverage from docs/QA/chatgpt-work/operaciones.json.
 * No Gemini, no WhatsApp, no Supabase writes — only parseBusinessIntent.
 *
 *   node scripts/qa-ops-rules-run.mjs
 *   node scripts/qa-ops-rules-run.mjs --json
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(siteDir, '..');
const catalogPath = path.join(repoRoot, 'docs', 'QA', 'chatgpt-work', 'operaciones.json');
const outPath = path.join(repoRoot, 'docs', 'QA', 'chatgpt-work', 'last-ops-run.json');
const wantJson = process.argv.includes('--json');

const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const ops = Array.isArray(catalog.operations) ? catalog.operations : [];

const cacheDir = path.join(siteDir, 'promptfoo', '.cache');
fs.mkdirSync(cacheDir, { recursive: true });
const bundleOut = path.join(cacheDir, 'intents.bundle.mjs');
const bundle = spawnSync(
  'npx',
  [
    'esbuild',
    'app/api/asistente-negocio/_lib/intents.ts',
    '--bundle',
    '--platform=node',
    '--format=esm',
    '--outfile=promptfoo/.cache/intents.bundle.mjs',
  ],
  { cwd: siteDir, encoding: 'utf8', shell: true },
);
if (bundle.status !== 0) {
  console.error(bundle.stderr || bundle.stdout);
  process.exit(bundle.status || 1);
}

const { parseBusinessIntent } = await import(pathToFileURL(bundleOut).href);

const rows = [];
let pass = 0;
let fail = 0;
let skip = 0;

for (const op of ops) {
  if (op.testable !== 'rules' || !op.intent || !Array.isArray(op.utterances) || !op.utterances.length) {
    skip += 1;
    rows.push({
      id: op.id,
      group: op.group,
      status: 'skip',
      reason: op.testable === 'manual' || op.mode === 'panel-only' ? 'manual_or_panel' : 'no_utterances',
    });
    continue;
  }
  for (const utterance of op.utterances) {
    const intent = parseBusinessIntent(utterance);
    const kindOk = intent?.kind === op.intent;
    let modeOk = true;
    if (op.expectMode != null) {
      modeOk = intent?.mode === op.expectMode;
    }
    const ok = kindOk && modeOk;
    if (ok) pass += 1;
    else fail += 1;
    rows.push({
      id: op.id,
      group: op.group,
      utterance,
      expect: op.intent,
      expectMode: op.expectMode ?? null,
      got: intent?.kind ?? null,
      gotMode: intent?.mode ?? null,
      status: ok ? 'pass' : 'fail',
      reason: ok
        ? null
        : !kindOk
          ? `expected kind ${op.intent}, got ${intent?.kind}`
          : `expected mode ${op.expectMode}, got ${intent?.mode}`,
    });
  }
}

const summary = {
  at: new Date().toISOString(),
  mode: 'ops-rules',
  gemini: false,
  incrementsVerificadas: false,
  pass,
  fail,
  skipOps: skip,
  totalChecks: pass + fail,
  catalogPath: 'docs/QA/chatgpt-work/operaciones.json',
  fails: rows.filter((r) => r.status === 'fail'),
  rows,
};

fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));

if (!wantJson) {
  console.log(`▶ qa:ops · rules · ${pass}/${pass + fail} pass · skipOps=${skip}`);
  for (const f of summary.fails) {
    console.log(`  ✖ ${f.id} · «${f.utterance}» → ${f.reason}`);
  }
  console.log(`→ ${path.relative(repoRoot, outPath)}`);
}

process.exit(fail ? 1 : 0);
