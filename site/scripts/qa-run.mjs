#!/usr/bin/env node
/**
 * Corredor del módulo permanente de pruebas.
 *
 *   node scripts/qa-run.mjs run        → escenarios del módulo (QA_RECORD=1) + informe
 *   node scripts/qa-run.mjs baseline   → suite completa + módulo; fija la VERSIÓN BASE identificable
 *   node scripts/qa-run.mjs regress    → suite completa + módulo; compara con la base; sale 1 si hay regresiones
 *
 * Reglas: no activa nada real, no despliega, no toca variables de entorno ni configuración.
 * Los tests con Gemini real solo corren con REAL_GEMINI=1 (aquí NO se activa).
 * Los bloqueos de red/escritura del módulo viven en tests/qa-matrix/guards.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const siteDir = path.resolve(import.meta.dirname, '..');
const repoDir = path.resolve(siteDir, '..');
const qaDir = path.join(repoDir, 'docs/QA');
const mode = process.argv[2] || 'run';
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const runId = process.env.QA_RUN_ID || `qa-${stamp}`;

const sh = (cmd, args, env = {}, opts = {}) =>
  spawnSync(cmd, args, { cwd: opts.cwd || siteDir, shell: true, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1 << 28 });
const git = (...a) => spawnSync('git', a, { cwd: repoDir, encoding: 'utf8' }).stdout?.trim() ?? '';

function fingerprint() {
  // Huella del árbol de trabajo: commit + diff + archivos sin seguimiento de código (sin leer .env*).
  const diff = git('diff', 'HEAD', '--', 'site/app', 'site/lib', 'site/tests', 'site/scripts', 'lib');
  const untracked = git('ls-files', '--others', '--exclude-standard', '--', 'site/app', 'site/tests', 'site/scripts', 'lib')
    .split('\n')
    .filter(Boolean)
    .sort();
  const h = crypto.createHash('sha256').update(diff);
  for (const f of untracked) h.update(f).update(fs.readFileSync(path.join(repoDir, f)));
  return { commit: git('rev-parse', 'HEAD'), branch: git('branch', '--show-current'), dirty: Boolean(diff || untracked.length), treeSha: h.digest('hex').slice(0, 16) };
}

function runModule() {
  console.log(`▶ módulo QA (runId ${runId})`);
  const r = sh('npx', ['vitest', 'run', 'tests/qa-matrix'], { QA_RECORD: '1', QA_RUN_ID: runId, QA_RUN_KIND: 'deterministic' });
  const out = `${r.stdout}\n${r.stderr}`;
  const m = /Tests\s+(?:(\d+) failed \| )?(\d+) passed/.exec(out);
  console.log(`  tests del módulo: ${m ? `${m[2]} pasaron, ${m[1] || 0} fallaron` : 'sin resumen'}`);
  const meta = path.join(qaDir, 'runs', runId, '_run.json');
  if (fs.existsSync(meta)) {
    const j = JSON.parse(fs.readFileSync(meta, 'utf8'));
    j.baseline = fingerprint();
    j.exitCode = r.status;
    fs.writeFileSync(meta, JSON.stringify(j, null, 1), 'utf8');
  }
  return r.status === 0;
}

function runFull() {
  console.log('▶ suite completa (vitest, sin Gemini real)');
  const outFile = path.join(siteDir, '.tmp-vitest-qa.json');
  const r = sh('npx', ['vitest', 'run', '--reporter=json', `--outputFile=${outFile}`], { REAL_GEMINI: '' });
  let passed = [];
  let failed = [];
  let skipped = 0;
  if (fs.existsSync(outFile)) {
    const j = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    for (const f of j.testResults) {
      const file = path.relative(siteDir, f.name).replace(/\\/g, '/');
      for (const t of f.assertionResults) {
        const id = `${file} › ${t.fullName}`;
        if (t.status === 'passed') passed.push(id);
        else if (t.status === 'failed') failed.push(id);
        else skipped += 1;
      }
    }
    fs.unlinkSync(outFile);
  }
  console.log(`  ${passed.length} pasaron, ${failed.length} fallaron, ${skipped} omitidas (exit ${r.status})`);
  return { passed: passed.sort(), failed: failed.sort(), skipped };
}

function report() {
  const r = sh('node', ['scripts/qa-matrix-report.mjs']);
  console.log((r.stdout || r.stderr || '').trim());
}

fs.mkdirSync(path.join(qaDir, 'runs'), { recursive: true });

if (mode === 'run') {
  const ok = runModule();
  report();
  process.exitCode = ok ? 0 : 1;
} else if (mode === 'baseline') {
  // La versión base es inmutable: nunca se sobrescribe. (Corregida por Bitech: qa-base-20261127-201442.)
  if (fs.existsSync(path.join(qaDir, 'baseline.json'))) {
    const cur = JSON.parse(fs.readFileSync(path.join(qaDir, 'baseline.json'), 'utf8'));
    console.error(`✖ Ya existe la versión base ${cur.id}. No se sobrescribe. Para fijar una nueva, Bitech debe autorizarlo y retirar la actual a mano.`);
    process.exit(2);
  }
  const moduleOk = runModule();
  const full = runFull();
  report();
  const fp = fingerprint();
  const base = {
    id: `qa-base-${stamp}`,
    createdAt: new Date().toISOString(),
    ...fp,
    runId,
    moduleOk,
    suite: { passed: full.passed.length, failed: full.failed.length, skipped: full.skipped },
    knownFailing: full.failed,
    note: 'Versión base identificable. Las regresiones se miden contra esta lista de pruebas que pasaban.',
  };
  fs.writeFileSync(path.join(qaDir, 'baseline.json'), JSON.stringify(base, null, 1), 'utf8');
  fs.writeFileSync(path.join(qaDir, 'baseline-tests.json'), JSON.stringify(full.passed, null, 0), 'utf8');
  console.log(`✔ base fijada: ${base.id} · commit ${fp.commit.slice(0, 8)} · árbol ${fp.treeSha}${fp.dirty ? ' (con cambios sin confirmar)' : ''}`);
  process.exitCode = moduleOk && full.failed.length === 0 ? 0 : 1;
} else if (mode === 'regress') {
  const basePath = path.join(qaDir, 'baseline.json');
  if (!fs.existsSync(basePath)) {
    console.error('No hay versión base: ejecuta `node scripts/qa-run.mjs baseline` primero.');
    process.exitCode = 2;
  } else {
    const base = JSON.parse(fs.readFileSync(basePath, 'utf8'));
    const basePassed = new Set(JSON.parse(fs.readFileSync(path.join(qaDir, 'baseline-tests.json'), 'utf8')));
    const moduleOk = runModule();
    const full = runFull();
    report();
    const nowPassed = new Set(full.passed);
    const regressions = [...basePassed].filter((t) => !nowPassed.has(t) && full.failed.includes(t));
    const missing = [...basePassed].filter((t) => !nowPassed.has(t) && !full.failed.includes(t));
    const fixed = base.knownFailing.filter((t) => nowPassed.has(t));
    const fp = fingerprint();
    const lines = [
      `# Regresión ${runId}`,
      '',
      `Base: ${base.id} (commit ${base.commit.slice(0, 8)}, árbol ${base.treeSha}) · Ahora: commit ${fp.commit.slice(0, 8)}, árbol ${fp.treeSha}`,
      `Suite: ${full.passed.length} pasan / ${full.failed.length} fallan / ${full.skipped} omitidas (base: ${base.suite.passed}/${base.suite.failed}/${base.suite.skipped})`,
      `Módulo QA: ${moduleOk ? 'OK' : 'FALLA'}`,
      '',
      `## Regresiones (pasaban en la base, ahora fallan): ${regressions.length}`,
      ...regressions.map((t) => `- ${t}`),
      '',
      `## Pruebas de la base que ya no aparecen: ${missing.length}`,
      ...missing.map((t) => `- ${t}`),
      '',
      `## Fallos de la base ya resueltos: ${fixed.length}`,
      ...fixed.map((t) => `- ${t}`),
      '',
    ];
    fs.writeFileSync(path.join(qaDir, `regresion-${runId}.md`), lines.join('\n'), 'utf8');
    console.log(`regresiones: ${regressions.length} · desaparecidas: ${missing.length} · resueltas: ${fixed.length}`);
    process.exitCode = regressions.length || missing.length || !moduleOk ? 1 : 0;
  }
} else {
  console.error('Modo desconocido. Usa: run | baseline | regress');
  process.exitCode = 2;
}
