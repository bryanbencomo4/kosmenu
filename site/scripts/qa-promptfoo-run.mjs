#!/usr/bin/env node
/**
 * Promptfoo runner — single QA lab bridge.
 *
 *   node scripts/qa-promptfoo-run.mjs              # business pilot
 *   node scripts/qa-promptfoo-run.mjs --ops        # full ops catalog (rules, no Gemini)
 *   node scripts/qa-promptfoo-run.mjs --ab         # prompt A/B subset
 *   node scripts/qa-promptfoo-run.mjs --catalog    # offline product/variant prices
 *   node scripts/qa-promptfoo-run.mjs --again      # allow re-run
 *
 * Requires: PROMPTFOO_SAFE_MODE=1 (enforced). Gemini key only for pilot/ab.
 * Does NOT increment verificadas. Does NOT touch WhatsApp/router/prod.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(siteDir, '..');
const pfDir = path.join(siteDir, 'promptfoo');
const outRoot = path.join(repoRoot, 'docs', 'QA', 'promptfoo');
const runsRoot = path.join(repoRoot, 'docs', 'QA', 'runs');
/** Local Promptfoo UI/DB store — same dir used by `npm run qa:pf:view`. */
const pfStoreDir = path.join(outRoot, '.pf-store');

const again = process.argv.includes('--again');
const doAb = process.argv.includes('--ab');
const catalog = process.argv.includes('--catalog');
const prospect = process.argv.includes('--prospect');
const ops = process.argv.includes('--ops');
const mode = ops ? 'ops' : prospect ? 'prospect' : catalog ? 'catalog' : doAb ? 'ab' : 'pilot';

if (ops) {
  process.env.PROMPTFOO_SAFE_MODE = '1';
  process.env.PLATFORM_WA_MASTER_ROUTER = '0';
  process.env.PLATFORM_WA_INBOUND = '0';
  process.env.PLATFORM_WA_ALLOW_REAL_WASENDER = '0';
  process.env.PLATFORM_WA_MASTER_PUBLIC = '0';
  process.env.PROMPTFOO_CONFIG_DIR = process.env.PROMPTFOO_CONFIG_DIR || pfStoreDir;
  fs.mkdirSync(pfStoreDir, { recursive: true });

  const bundleIntents = spawnSync(
    'npx',
    [
      'esbuild',
      'app/api/asistente-negocio/_lib/intents.ts',
      '--bundle',
      '--platform=node',
      '--format=esm',
      '--outfile=promptfoo/.cache/intents.bundle.mjs',
    ],
    { cwd: siteDir, env: process.env, encoding: 'utf8', shell: true },
  );
  if (bundleIntents.status !== 0) {
    console.error(bundleIntents.stderr || bundleIntents.stdout);
    process.exit(bundleIntents.status || 1);
  }

  const genOps = spawnSync('node', ['scripts/gen-ops-tests.mjs'], {
    cwd: pfDir,
    env: process.env,
    encoding: 'utf8',
    shell: true,
  });
  if (genOps.status !== 0) {
    console.error(genOps.stderr || genOps.stdout);
    process.exit(genOps.status || 1);
  }

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const runId = `qa-promptfoo-business-ops-${stamp}`;
  const runDir = path.join(outRoot, runId);
  const qaRunDir = path.join(runsRoot, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(qaRunDir, { recursive: true });
  const rawOut = path.join(runDir, 'promptfoo-raw.json');
  console.log(`▶ Promptfoo ops · ${runId} · rules only · sin Gemini · sin WA`);
  const t0 = Date.now();
  const r = spawnSync(
    'npx',
    [
      'promptfoo',
      'eval',
      '-c',
      'promptfooconfig.ops.yaml',
      '-o',
      rawOut,
      '--no-progress-bar',
      '--no-share',
      '--max-concurrency',
      '4',
    ],
    {
      cwd: pfDir,
      env: { ...process.env, QA_RUN_ID: runId, PROMPTFOO_SAFE_MODE: '1', PROMPTFOO_CONFIG_DIR: pfStoreDir },
      encoding: 'utf8',
      shell: true,
      timeout: 10 * 60 * 1000,
    },
  );
  fs.writeFileSync(path.join(runDir, 'cli.log.txt'), [r.stdout || '', r.stderr || '', `exit=${r.status}`].join('\n---\n'));
  let raw = null;
  if (fs.existsSync(rawOut)) {
    try {
      raw = JSON.parse(fs.readFileSync(rawOut, 'utf8'));
    } catch {
      raw = null;
    }
  }
  const list = raw?.results?.results || [];
  let pass = 0;
  let fail = 0;
  const rows = [];
  for (const row of Array.isArray(list) ? list : []) {
    const ok = row.success === true || row.gradingResult?.pass === true;
    if (ok) pass += 1;
    else fail += 1;
    rows.push({
      description: row.description || null,
      pass: ok,
      reason: row.gradingResult?.reason || row.error || null,
    });
  }
  const summary = {
    runId,
    mode: 'ops',
    assistant: 'business',
    at: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    exitCode: r.status,
    safeMode: true,
    incrementsVerificadas: false,
    gemini: false,
    pass,
    fail,
    total: pass + fail,
    rows,
  };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(
    path.join(runDir, 'informe.md'),
    [
      `# Promptfoo · business ops (rules) · ${runId}`,
      '',
      `- pass: **${pass}/${pass + fail}**`,
      `- gemini: no`,
      `- source: docs/QA/chatgpt-work/operaciones.json`,
      '',
      ...(fail
        ? ['## Fails', ...rows.filter((x) => !x.pass).map((x) => `- ${x.description}: ${x.reason}`)]
        : ['## OK', 'Todas las utterances del catálogo pasaron en rules.']),
      '',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(qaRunDir, '_run.json'),
    JSON.stringify({ runId, kind: 'promptfoo-business-ops', incrementsVerificadas: false, gemini: false }, null, 2),
  );
  fs.writeFileSync(
    path.join(repoRoot, 'docs', 'QA', 'chatgpt-work', 'last-ops-run.json'),
    JSON.stringify({ ...summary, source: 'qa:pf:ops' }, null, 2),
  );
  console.log(`${fail ? '✖' : '✔'} ${runId}: ${pass}/${pass + fail} pass`);
  if (fail) {
    for (const row of rows.filter((item) => !item.pass)) console.log(`  - ${row.description}: ${row.reason}`);
  }
  process.exit(fail || r.status ? 1 : 0);
}

if (prospect) {
  process.env.PROMPTFOO_SAFE_MODE = '1';
  process.env.PLATFORM_WA_ALLOW_REAL_WASENDER = '0';
  const bundle = spawnSync(
    'npx',
    [
      'esbuild',
      'promptfoo/fixtures/prospect-intent-entry.ts',
      '--bundle',
      '--platform=node',
      '--format=esm',
      '--outfile=promptfoo/.cache/prospect-intent.bundle.mjs',
    ],
    { cwd: siteDir, env: process.env, encoding: 'utf8', shell: true },
  );
  if (bundle.status !== 0) {
    console.error(bundle.stderr || bundle.stdout);
    process.exit(bundle.status || 1);
  }
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const runId = `qa-promptfoo-prospect-${stamp}`;
  const runDir = path.join(outRoot, runId);
  fs.mkdirSync(runDir, { recursive: true });
  const rawOut = path.join(runDir, 'promptfoo-raw.json');
  console.log(`▶ Promptfoo prospect · ${runId} · sin Gemini, sin WA`);
  const r = spawnSync(
    'npx',
    ['promptfoo', 'eval', '-c', 'promptfooconfig.prospect.yaml', '-o', rawOut, '--no-progress-bar', '--no-share', '--max-concurrency', '2'],
    { cwd: pfDir, env: { ...process.env, PROMPTFOO_SAFE_MODE: '1', PROMPTFOO_CONFIG_DIR: pfStoreDir }, encoding: 'utf8', shell: true, timeout: 5 * 60 * 1000 },
  );
  let raw = null;
  if (fs.existsSync(rawOut)) {
    try { raw = JSON.parse(fs.readFileSync(rawOut, 'utf8')); } catch { raw = null; }
  }
  const list = raw?.results?.results || [];
  let pass = 0;
  let fail = 0;
  for (const row of Array.isArray(list) ? list : []) {
    const ok = row.success === true || row.gradingResult?.pass === true;
    if (ok) pass += 1;
    else {
      fail += 1;
      console.log(`  - ${row.description}: ${row.gradingResult?.reason || row.error}`);
    }
  }
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify({ runId, mode: 'prospect', pass, fail, total: pass + fail, gemini: false, incrementsVerificadas: false }, null, 2));
  console.log(`${fail ? '✖' : '✔'} ${runId}: ${pass}/${pass + fail} pass`);
  process.exit(fail || r.status ? 1 : 0);
}

if (catalog) {
  process.env.PROMPTFOO_SAFE_MODE = '1';
  process.env.PLATFORM_WA_MASTER_ROUTER = '0';
  process.env.PLATFORM_WA_INBOUND = '0';
  process.env.PLATFORM_WA_ALLOW_REAL_WASENDER = '0';
  process.env.PLATFORM_WA_MASTER_PUBLIC = '0';
  const bundle = spawnSync(
    'npx',
    [
      'esbuild',
      'promptfoo/fixtures/catalog-offer-entry.ts',
      '--bundle',
      '--platform=node',
      '--format=esm',
      '--outfile=promptfoo/.cache/catalog-offer.bundle.mjs',
    ],
    { cwd: siteDir, env: process.env, encoding: 'utf8', shell: true },
  );
  if (bundle.status !== 0) {
    console.error(bundle.stderr || bundle.stdout);
    process.exit(bundle.status || 1);
  }
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const runId = `qa-promptfoo-catalog-offer-${stamp}`;
  const runDir = path.join(outRoot, runId);
  const qaRunDir = path.join(runsRoot, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(qaRunDir, { recursive: true });
  const rawOut = path.join(runDir, 'promptfoo-raw.json');
  console.log(`▶ Promptfoo catalog · ${runId} · sin Gemini, sin WA`);
  const t0 = Date.now();
  const r = spawnSync(
    'npx',
    ['promptfoo', 'eval', '-c', 'promptfooconfig.catalog-offer.yaml', '-o', rawOut, '--no-progress-bar', '--no-share', '--max-concurrency', '2'],
    {
      cwd: pfDir,
      env: { ...process.env, QA_RUN_ID: runId, PROMPTFOO_SAFE_MODE: '1', PROMPTFOO_CONFIG_DIR: pfStoreDir },
      encoding: 'utf8',
      shell: true,
      timeout: 5 * 60 * 1000,
    },
  );
  const elapsedMs = Date.now() - t0;
  fs.writeFileSync(path.join(runDir, 'cli.log.txt'), [r.stdout || '', r.stderr || '', `exit=${r.status}`].join('\n---\n'));
  let raw = null;
  if (fs.existsSync(rawOut)) {
    try {
      raw = JSON.parse(fs.readFileSync(rawOut, 'utf8'));
    } catch {
      raw = null;
    }
  }
  const results = raw?.results?.results || raw?.results || [];
  const list = Array.isArray(results) ? results : [];
  let pass = 0;
  let fail = 0;
  const rows = [];
  for (const row of list) {
    const success = row.success === true || row.gradingResult?.pass === true;
    if (success) pass += 1;
    else fail += 1;
    rows.push({
      description: row.description || row.testCase?.description || null,
      pass: success,
      reason: row.gradingResult?.reason || row.error || null,
    });
  }
  const summary = {
    runId,
    mode: 'catalog',
    assistant: 'wa_master',
    at: new Date().toISOString(),
    elapsedMs,
    exitCode: r.status,
    safeMode: true,
    incrementsVerificadas: false,
    gemini: false,
    pass,
    fail,
    total: pass + fail,
    rows,
  };
  fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(
    path.join(qaRunDir, '_run.json'),
    JSON.stringify({ runId, startedAt: new Date().toISOString(), kind: 'promptfoo-catalog-offer', incrementsVerificadas: false }, null, 2),
  );
  console.log(`${fail ? '✖' : '✔'} ${runId}: ${pass}/${pass + fail} pass`);
  if (fail) {
    for (const row of rows.filter((item) => !item.pass)) console.log(`  - ${row.description}: ${row.reason}`);
  }
  process.exit(fail || r.status ? 1 : 0);
}

process.env.PROMPTFOO_SAFE_MODE = process.env.PROMPTFOO_SAFE_MODE || '1';
process.env.PROMPTFOO_CONFIG_DIR = process.env.PROMPTFOO_CONFIG_DIR || pfStoreDir;
process.env.PLATFORM_WA_MASTER_ROUTER = '0';
process.env.PLATFORM_WA_INBOUND = '0';
process.env.PLATFORM_WA_ALLOW_REAL_WASENDER = '0';
process.env.PLATFORM_WA_MASTER_PUBLIC = '0';
process.env.PROMPTFOO_MAX_GEMINI_CALLS = process.env.PROMPTFOO_MAX_GEMINI_CALLS || (doAb ? '16' : '24');
process.env.PROMPTFOO_MAX_SCENARIOS = process.env.PROMPTFOO_MAX_SCENARIOS || '10';
process.env.PROMPTFOO_CALL_TIMEOUT_MS = process.env.PROMPTFOO_CALL_TIMEOUT_MS || '12000';
process.env.PROMPTFOO_MAX_OUTPUT_TOKENS = process.env.PROMPTFOO_MAX_OUTPUT_TOKENS || '400';
process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, '--experimental-strip-types']
  .filter(Boolean)
  .join(' ');
fs.mkdirSync(pfStoreDir, { recursive: true });

// Load gemini key without printing
const envLocal = path.join(siteDir, '.env.gemini-test.local');
if (!fs.existsSync(envLocal)) {
  console.error('✖ Falta site/.env.gemini-test.local');
  process.exit(3);
}
for (const line of fs.readFileSync(envLocal, 'utf8').split(/\r?\n/)) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
}
if (!process.env.GEMINI_API_KEY) {
  console.error('✖ GEMINI_API_KEY ausente en .env.gemini-test.local');
  process.exit(3);
}

if (process.env.PROMPTFOO_SAFE_MODE !== '1') {
  console.error('✖ PROMPTFOO_SAFE_MODE debe ser 1');
  process.exit(3);
}

fs.mkdirSync(outRoot, { recursive: true });
const prev = fs
  .readdirSync(outRoot)
  .filter((d) => fs.existsSync(path.join(outRoot, d, 'summary.json')));
if (prev.length && !again) {
  console.error(
    `✖ Ya hay corridas Promptfoo (${prev.slice(-3).join(', ')}). Revisa con Bitech; fuerza con --again.`,
  );
  process.exit(2);
}

// Bundle production NLU for the custom provider (no foreign chatbot)
const bundle = spawnSync(
  'npx',
  [
    'esbuild',
    'app/api/asistente-negocio/_lib/gemini-nlu.ts',
    '--bundle',
    '--platform=node',
    '--format=esm',
    '--outfile=promptfoo/.cache/gemini-nlu.bundle.mjs',
  ],
  { cwd: siteDir, env: process.env, encoding: 'utf8', shell: true },
);
if (bundle.status !== 0) {
  console.error(bundle.stderr || bundle.stdout);
  process.exit(bundle.status || 1);
}

// Generate suites from adapter
const gen1 = spawnSync('node', ['scripts/gen-business-tests.mjs'], {
  cwd: pfDir,
  env: process.env,
  encoding: 'utf8',
  shell: true,
});
if (gen1.status !== 0) {
  console.error(gen1.stderr || gen1.stdout);
  process.exit(gen1.status || 1);
}
if (doAb) {
  const gen2 = spawnSync('node', ['scripts/gen-business-ab-tests.mjs'], {
    cwd: pfDir,
    env: process.env,
    encoding: 'utf8',
    shell: true,
  });
  if (gen2.status !== 0) {
    console.error(gen2.stderr || gen2.stdout);
    process.exit(gen2.status || 1);
  }
}

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const runId = `qa-promptfoo-business-${mode}-${stamp}`;
const runDir = path.join(outRoot, runId);
const qaRunDir = path.join(runsRoot, runId);
fs.mkdirSync(runDir, { recursive: true });
fs.mkdirSync(qaRunDir, { recursive: true });

const configName = doAb ? 'promptfooconfig.business-ab.yaml' : 'promptfooconfig.business.yaml';
const rawOut = path.join(runDir, 'promptfoo-raw.json');

console.log(`▶ Promptfoo ${mode} · ${runId} · SAFE_MODE=1 · sin WA/router/prod`);
const t0 = Date.now();
const r = spawnSync(
  'npx',
  [
    'promptfoo',
    'eval',
    '-c',
    configName,
    '-o',
    rawOut,
    '--no-progress-bar',
    '--no-share',
    '--max-concurrency',
    '1',
  ],
  {
    cwd: pfDir,
    env: {
      ...process.env,
      QA_RUN_ID: runId,
      REAL_GEMINI: '1',
      PROMPTFOO_CONFIG_DIR: process.env.PROMPTFOO_CONFIG_DIR,
      PROMPTFOO_SAFE_MODE: '1',
    },
    encoding: 'utf8',
    shell: true,
    timeout: 15 * 60 * 1000,
  },
);

const elapsedMs = Date.now() - t0;
fs.writeFileSync(
  path.join(runDir, 'cli.log.txt'),
  [r.stdout || '', r.stderr || '', `exit=${r.status}`].join('\n---\n'),
);

// Parse results
let raw = null;
if (fs.existsSync(rawOut)) {
  try {
    raw = JSON.parse(fs.readFileSync(rawOut, 'utf8'));
  } catch {
    raw = null;
  }
}

function summarize(rawJson) {
  const results = rawJson?.results?.results || rawJson?.results || [];
  const list = Array.isArray(results) ? results : [];
  let pass = 0;
  let fail = 0;
  const rows = [];
  for (const row of list) {
    const success = row.success === true || row.gradingResult?.pass === true;
    if (success) pass++;
    else fail++;
    const vars = row.vars || row.testCase?.vars || {};
    let parsed = {};
    try {
      parsed = JSON.parse(row.response?.output || row.output || '{}');
    } catch {
      /* ignore */
    }
    rows.push({
      coverageId: vars.coverageId || vars.id,
      description: row.description || vars.id,
      pass: success,
      intentKind: parsed.intentKind || null,
      prompt: row.prompt?.label || row.promptId || null,
      provider: row.provider?.label || row.provider?.id || null,
      reason: row.gradingResult?.reason || row.error || null,
      tokens: row.response?.tokenUsage || null,
    });
  }
  return { pass, fail, total: pass + fail, rows };
}

const summary = {
  runId,
  mode,
  assistant: 'business',
  at: new Date().toISOString(),
  elapsedMs,
  exitCode: r.status,
  safeMode: true,
  geminiKeyFp: createHash('sha256')
    .update(String(process.env.GEMINI_API_KEY || ''))
    .digest('hex')
    .slice(0, 12),
  incrementsVerificadas: false,
  note: 'Promptfoo = evidencia de calidad conversacional; no suma verificadas objetivas.',
  ...(raw ? summarize(raw) : { pass: 0, fail: 0, total: 0, rows: [], parseError: true }),
};

fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));

// Bridge into central runs registry (same tree as Vitest QA_RECORD)
fs.writeFileSync(
  path.join(qaRunDir, '_run.json'),
  JSON.stringify(
    {
      runId,
      startedAt: new Date().toISOString(),
      matrixSha: 'promptfoo-bridge',
      kind: 'promptfoo-business',
      incrementsVerificadas: false,
      automationLevel: '2.5-promptfoo',
    },
    null,
    2,
  ),
);
fs.writeFileSync(
  path.join(qaRunDir, 'PROMPTFOO-BUSINESS.json'),
  JSON.stringify(
    {
      scenarioId: 'PROMPTFOO-BUSINESS',
      outcome: summary.fail === 0 && summary.total > 0 ? 'pasó' : summary.total ? 'falló' : 'no_implementada',
      finishedAt: new Date().toISOString(),
      checks: summary.rows.map((row) => ({
        name: `${row.coverageId}:${row.prompt || 'prod'}`,
        pass: row.pass,
        evidence: `${row.intentKind || ''} ${row.reason || ''}`.slice(0, 400),
      })),
      notes: [
        'Promptfoo pilot — no incrementa verificadas',
        `pass=${summary.pass} fail=${summary.fail} total=${summary.total}`,
      ],
      msAvg: summary.elapsedMs,
    },
    null,
    2,
  ),
);

const md = [
  `# Promptfoo · business · ${runId}`,
  '',
  `- Modo: **${mode}**`,
  `- Asistente: business`,
  `- Resultado: ${summary.pass}/${summary.total} pass`,
  `- Duración: ${elapsedMs} ms`,
  `- Verificadas objetivas: **no incrementa** (siguen 54)`,
  '',
  '| coverageId | pass | intent | prompt | reason |',
  '|---|---|---|---|---|',
  ...summary.rows.map(
    (r) =>
      `| ${r.coverageId} | ${r.pass ? '✅' : '❌'} | ${r.intentKind || ''} | ${r.prompt || ''} | ${(r.reason || '').slice(0, 80)} |`,
  ),
  '',
];
fs.writeFileSync(path.join(runDir, 'informe.md'), md.join('\n'));
fs.writeFileSync(path.join(qaRunDir, 'informe-promptfoo.md'), md.join('\n'));

console.log(
  `✔ ${runId}: ${summary.pass}/${summary.total} pass · docs/QA/promptfoo/${runId}/ · bridge docs/QA/runs/${runId}/`,
);
process.exitCode = r.status === 0 && summary.fail === 0 ? 0 : 1;
