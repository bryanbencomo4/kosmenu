#!/usr/bin/env node
/**
 * Sync QA WhatsApp/lab captures → Promptfoo local store (offline, no Gemini).
 *
 *   npm run qa:pf:sync-wa
 *   npm run qa:pf:sync-wa -- --again
 *
 * Reads JSON captures under docs/QA/wa-captures/ (and _fixtures/), grades with
 * deterministic asserts, writes docs/QA/promptfoo/qa-promptfoo-wa-captures-<stamp>/,
 * bridges into docs/QA/runs/, then you open results with: npm run qa:pf:view
 *
 * Does NOT re-run assistants. Does NOT call WhatsApp. Does NOT touch Production.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { redactQaText } from '../promptfoo/lib/wa-capture-redact.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(siteDir, '..');
const pfDir = path.join(siteDir, 'promptfoo');
const capturesRoot = path.join(repoRoot, 'docs', 'QA', 'wa-captures');
const outRoot = path.join(repoRoot, 'docs', 'QA', 'promptfoo');
const runsRoot = path.join(repoRoot, 'docs', 'QA', 'runs');
const pfStoreDir = path.join(outRoot, '.pf-store');
const syncedManifestPath = path.join(capturesRoot, '.synced-manifest.json');

const again = process.argv.includes('--again');
const includeFixtures = !process.argv.includes('--no-fixtures');
const skipPull = process.argv.includes('--local-only');

process.env.PROMPTFOO_SAFE_MODE = process.env.PROMPTFOO_SAFE_MODE || '1';
process.env.PROMPTFOO_CONFIG_DIR = process.env.PROMPTFOO_CONFIG_DIR || pfStoreDir;
process.env.PLATFORM_WA_MASTER_ROUTER = '0';
process.env.PLATFORM_WA_INBOUND = '0';
process.env.PLATFORM_WA_ALLOW_REAL_WASENDER = '0';
delete process.env.GEMINI_API_KEY;

fs.mkdirSync(pfStoreDir, { recursive: true });
fs.mkdirSync(capturesRoot, { recursive: true });

function fp(s) {
  return createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
}

function readGitignoredValue(filePath, key) {
  try {
    const line = fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && (key ? l.startsWith(`${key}=`) : true));
    if (!line) return '';
    if (!key) return line;
    return line.slice(key.length + 1).trim();
  } catch {
    return '';
  }
}

/**
 * Optional pull from Preview export.
 * Two layers, both required: Vercel Protection Bypass for Automation (SSO stays on)
 * and x-qa-capture-token. Secrets stay in gitignored files / process env; never logged.
 */
async function pullFromPreview() {
  if (skipPull) {
    console.log('· pull skipped (--local-only)');
    return { pulled: 0, skipped: 0 };
  }
  // Preview origin is not a secret; may live in gitignored local file for convenience.
  const base = (
    process.env.QA_CAPTURE_EXPORT_URL ||
    readGitignoredValue(path.join(siteDir, '.qa-capture-export.url.local'), '')
  )
    .trim()
    .replace(/\/$/, '');
  const token = (
    process.env.QA_CAPTURE_EXPORT_TOKEN ||
    readGitignoredValue(path.join(siteDir, '.qa-capture-export.token.local'), '')
  ).trim();
  const bypass = (
    process.env.VERCEL_AUTOMATION_BYPASS_SECRET ||
    readGitignoredValue(
      path.join(siteDir, '.wa-entry-preview-deploy', 'vercel-protection-bypass.env'),
      'VERCEL_AUTOMATION_BYPASS_SECRET',
    )
  ).trim();
  if (!base || !token) {
    console.log('· pull: QA_CAPTURE_EXPORT_URL/TOKEN unset — solo capturas locales/fixtures');
    return { pulled: 0, skipped: 0 };
  }
  let host = '';
  try {
    host = new URL(base).hostname.toLowerCase();
  } catch {
    console.error('✖ pull refused: QA_CAPTURE_EXPORT_URL is not a URL');
    process.exitCode = 1;
    return { pulled: 0, skipped: 0, error: 'bad_url' };
  }
  if (
    host === 'elmenuxfa.com' ||
    host.endsWith('.elmenuxfa.com') ||
    host === 'kosmenu.vercel.app' ||
    !host.endsWith('.vercel.app')
  ) {
    console.error('✖ pull refused: host is not a Preview vercel.app deployment');
    process.exitCode = 1;
    return { pulled: 0, skipped: 0, error: 'host_refused' };
  }
  if (!bypass) {
    console.error(
      '✖ pull refused: Vercel SSO is on and Protection Bypass for Automation secret is missing (gitignored). SSO was not disabled.',
    );
    process.exitCode = 1;
    return { pulled: 0, skipped: 0, error: 'bypass_missing' };
  }
  const sinceMs = Date.now() - 14 * 86_400_000;
  const url = `${base}/api/wa-entry/qa-captures?sinceMs=${sinceMs}&limit=200`;
  console.log(`◀ pull Preview captures · ${host.slice(0, 48)}… · sso-bypass=header · export-token=set`);
  const res = await fetch(url, {
    headers: {
      'x-qa-capture-token': token,
      'x-vercel-protection-bypass': bypass,
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const safe = body.split(token).join('[REDACTED]').split(bypass).join('[REDACTED]');
    console.error(`✖ pull failed HTTP ${res.status}: ${safe.slice(0, 160)}`);
    process.exitCode = 1;
    return { pulled: 0, skipped: 0, error: res.status };
  }
  const json = await res.json();
  if (!json?.ok || !Array.isArray(json.captures)) {
    console.error('✖ pull: unexpected payload');
    process.exitCode = 1;
    return { pulled: 0, skipped: 0, error: 'bad_payload' };
  }
  let pulled = 0;
  let skipped = 0;
  const remoteDir = path.join(capturesRoot, '_from_preview');
  fs.mkdirSync(remoteDir, { recursive: true });
  for (const turn of json.captures) {
    if (turn?.schemaVersion !== 1 || !turn.captureId) {
      skipped++;
      continue;
    }
    turn.userMessage = redactQaText(turn.userMessage);
    turn.assistantReply = redactQaText(turn.assistantReply);
    const convDir = path.join(remoteDir, turn.conversationId || '_unknown');
    fs.mkdirSync(convDir, { recursive: true });
    const dest = path.join(convDir, `${turn.captureId}.json`);
    if (fs.existsSync(dest) && !again) {
      skipped++;
      continue;
    }
    fs.writeFileSync(dest, JSON.stringify(turn, null, 2), 'utf8');
    pulled++;
  }
  console.log(`· pull: ${pulled} nuevas · ${skipped} omitidas/duplicadas`);
  return { pulled, skipped };
}

await pullFromPreview();

function loadManifest() {
  try {
    return JSON.parse(fs.readFileSync(syncedManifestPath, 'utf8'));
  } catch {
    return { captures: {} };
  }
}

function walkJsonFiles(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('.') || name === 'expectations.json') continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walkJsonFiles(p, acc);
    else if (name.endsWith('.json')) acc.push(p);
  }
  return acc;
}

function loadExpectations() {
  const p = path.join(capturesRoot, '_fixtures', 'expectations.json');
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return {};
  }
}

const expectations = loadExpectations();
const files = walkJsonFiles(capturesRoot).filter((p) => {
  if (!includeFixtures && p.includes(`${path.sep}_fixtures${path.sep}`)) return false;
  return true;
});

const manifest = loadManifest();
const selected = [];
for (const file of files) {
  const raw = fs.readFileSync(file, 'utf8');
  const digest = fp(raw);
  let turn;
  try {
    turn = JSON.parse(raw);
  } catch {
    console.warn(`skip corrupt: ${file}`);
    continue;
  }
  if (turn?.schemaVersion !== 1 || !turn.captureId) {
    console.warn(`skip invalid schema: ${file}`);
    continue;
  }
  // Re-redact on import (defense in depth)
  turn.userMessage = redactQaText(turn.userMessage);
  turn.assistantReply = redactQaText(turn.assistantReply);
  const prev = manifest.captures[turn.captureId];
  if (prev?.digest === digest && !again) continue;
  selected.push({ file, turn, digest });
}

if (!selected.length) {
  console.log('✔ Nada nuevo que sincronizar. Usa --again para re-evaluar, o añade capturas en docs/QA/wa-captures/.');
  console.log('  Luego: npm run qa:pf:view');
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const runId = `qa-promptfoo-wa-captures-${stamp}`;
const runDir = path.join(outRoot, runId);
const qaRunDir = path.join(runsRoot, runId);
fs.mkdirSync(runDir, { recursive: true });
fs.mkdirSync(qaRunDir, { recursive: true });

const tests = selected.map(({ turn, file }) => {
  // Most specific wins: per-capture > coverageId > embedded expects
  const exp = {
    ...(expectations[turn.coverageId] || {}),
    ...(expectations[turn.captureId] || {}),
    ...(turn.expects || {}),
  };
  const vars = {
    coverageId: turn.coverageId || turn.captureId,
    assistant: turn.assistant || 'unknown',
    conversationId: turn.conversationId,
    captureId: turn.captureId,
    capturePath: file,
    captureJson: JSON.stringify(turn),
  };
  if (exp.expectIntentAny) {
    vars.expectIntentAnyJson = JSON.stringify(exp.expectIntentAny);
  }
  if (exp.forbidIntentAny) {
    vars.forbidIntentAnyJson = JSON.stringify(exp.forbidIntentAny);
  }
  if (exp.expectToolAny) {
    vars.expectToolAnyJson = JSON.stringify(exp.expectToolAny);
  }
  if (exp.forbidToolAny) {
    vars.forbidToolAnyJson = JSON.stringify(exp.forbidToolAny);
  }
  if (exp.expectHandoffAny) {
    vars.expectHandoffAnyJson = JSON.stringify(exp.expectHandoffAny);
  }
  if (exp.expectReplyIncludes) vars.expectReplyIncludes = exp.expectReplyIncludes;
  if (exp.expectUrlIncludes) vars.expectUrlIncludes = exp.expectUrlIncludes;
  if (exp.expectAssistant || turn.assistant) {
    vars.expectAssistant = exp.expectAssistant || turn.assistant;
  }
  return {
    description: `${turn.assistant || '?'} · ${turn.coverageId || turn.captureId} · ${turn.conversationId}`,
    vars,
  };
});

const suitePath = path.join(pfDir, 'suites', 'wa-captures.generated.yaml');
fs.mkdirSync(path.dirname(suitePath), { recursive: true });
const yamlLines = ['# generated by qa-wa-capture-sync.mjs — do not edit', ''];
for (const t of tests) {
  yamlLines.push('- description: ' + JSON.stringify(t.description));
  yamlLines.push('  vars:');
  for (const [k, v] of Object.entries(t.vars)) {
    const scalar = String(v).replace(/\n/g, ' ');
    // YAML double-quoted escaping
    yamlLines.push(`    ${k}: ${JSON.stringify(scalar)}`);
  }
  yamlLines.push('');
}
fs.writeFileSync(suitePath, yamlLines.join('\n'), 'utf8');

const rawOut = path.join(runDir, 'promptfoo-raw.json');
console.log(`▶ Sync ${selected.length} capturas → Promptfoo offline · ${runId}`);
const t0 = Date.now();
const r = spawnSync(
  'npx',
  [
    'promptfoo',
    'eval',
    '-c',
    'promptfooconfig.wa-captures.yaml',
    '-o',
    rawOut,
    '--no-progress-bar',
    '--no-share',
    '--max-concurrency',
    '4',
  ],
  {
    cwd: pfDir,
    env: {
      ...process.env,
      PROMPTFOO_CONFIG_DIR: pfStoreDir,
      PROMPTFOO_SAFE_MODE: '1',
      QA_RUN_ID: runId,
    },
    encoding: 'utf8',
    shell: true,
    timeout: 5 * 60 * 1000,
  },
);

const elapsedMs = Date.now() - t0;
fs.writeFileSync(
  path.join(runDir, 'cli.log.txt'),
  [r.stdout || '', r.stderr || '', `exit=${r.status}`].join('\n---\n'),
);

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
      coverageId: vars.coverageId,
      captureId: vars.captureId,
      conversationId: vars.conversationId,
      assistant: parsed.assistant || vars.assistant,
      pass: success,
      intentKind: parsed.intentKind || null,
      tools: parsed.toolsUsed || [],
      handoffs: parsed.handoffs || [],
      latencyMs: parsed.latencyMs ?? null,
      tokens: row.response?.tokenUsage || null,
      reason: row.gradingResult?.reason || row.error || null,
    });
  }
  return { pass, fail, total: pass + fail, rows };
}

const summary = {
  runId,
  mode: 'wa-captures-offline',
  at: new Date().toISOString(),
  elapsedMs,
  exitCode: r.status,
  safeMode: true,
  geminiCalls: 0,
  incrementsVerificadas: false,
  note: 'Offline capture sync — no Gemini; no WA; does not increment verificadas.',
  ...(raw ? summarize(raw) : { pass: 0, fail: 0, total: 0, rows: [], parseError: true }),
};

fs.writeFileSync(path.join(runDir, 'summary.json'), JSON.stringify(summary, null, 2));

fs.writeFileSync(
  path.join(qaRunDir, '_run.json'),
  JSON.stringify(
    {
      runId,
      startedAt: new Date().toISOString(),
      matrixSha: 'promptfoo-wa-captures',
      kind: 'promptfoo-wa-captures',
      incrementsVerificadas: false,
      automationLevel: '2.5-promptfoo-offline',
    },
    null,
    2,
  ),
);

fs.writeFileSync(
  path.join(qaRunDir, 'PROMPTFOO-WA-CAPTURES.json'),
  JSON.stringify(
    {
      scenarioId: 'PROMPTFOO-WA-CAPTURES',
      outcome: summary.fail === 0 && summary.total > 0 ? 'pasó' : summary.total ? 'falló' : 'no_implementada',
      finishedAt: new Date().toISOString(),
      checks: summary.rows.map((row) => ({
        name: `${row.assistant}:${row.coverageId || row.captureId}`,
        pass: row.pass,
        evidence: `${row.intentKind || ''} tools=${(row.tools || []).join(',') || '-'} ${row.reason || ''}`.slice(0, 400),
      })),
      notes: [
        'WA capture → Promptfoo offline',
        `pass=${summary.pass} fail=${summary.fail} total=${summary.total}`,
        'geminiCalls=0',
      ],
      msAvg: summary.elapsedMs,
    },
    null,
    2,
  ),
);

const md = [
  `# Promptfoo · WA captures offline · ${runId}`,
  '',
  `- Capturas: **${summary.total}**`,
  `- Resultado: ${summary.pass}/${summary.total} pass`,
  `- Gemini: **0 llamadas**`,
  `- Duración: ${elapsedMs} ms`,
  `- Verificadas objetivas: **no incrementa**`,
  '',
  '| assistant | coverageId | conv | pass | intent | tools | latency | reason |',
  '|---|---|---|---|---|---|---|---|',
  ...summary.rows.map(
    (row) =>
      `| ${row.assistant || ''} | ${row.coverageId || ''} | ${(row.conversationId || '').slice(0, 8)} | ${row.pass ? '✅' : '❌'} | ${row.intentKind || ''} | ${(row.tools || []).slice(0, 3).join(',') || ''} | ${row.latencyMs ?? ''} | ${(row.reason || '').slice(0, 60)} |`,
  ),
  '',
  'Ver en visor: `npm run qa:pf:view`',
  '',
];
fs.writeFileSync(path.join(runDir, 'informe.md'), md.join('\n'));
fs.writeFileSync(path.join(qaRunDir, 'informe-promptfoo.md'), md.join('\n'));

for (const { turn, digest } of selected) {
  manifest.captures[turn.captureId] = {
    digest,
    syncedAt: new Date().toISOString(),
    runId,
    coverageId: turn.coverageId,
    assistant: turn.assistant,
  };
}
fs.writeFileSync(syncedManifestPath, JSON.stringify(manifest, null, 2));

console.log(
  `✔ ${runId}: ${summary.pass}/${summary.total} pass · 0 Gemini · docs/QA/promptfoo/${runId}/`,
);
console.log('  Siguiente: npm run qa:pf:view');
process.exitCode = r.status === 0 && summary.fail === 0 ? 0 : 1;
