#!/usr/bin/env node
/**
 * Corrida controlada con Gemini REAL (máx. 20 conversaciones, tope duro dentro del test).
 *
 *   node scripts/qa-gemini-run.mjs            primera corrida
 *   node scripts/qa-gemini-run.mjs --again    repetir (gasta cuota: solo con revisión previa de Bitech)
 *
 * No envía mensajes por WhatsApp, no usa base de datos, no toca variables de entorno de ningún
 * entorno desplegado. La clave se lee de site/.env.gemini-test.local y nunca se imprime.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const siteDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const outRoot = path.resolve(siteDir, '..', 'docs', 'QA', 'gemini-20');
const again = process.argv.includes('--again');

if (!fs.existsSync(path.join(siteDir, '.env.gemini-test.local'))) {
  console.error('✖ Falta site/.env.gemini-test.local (clave de Gemini, ignorada por git).');
  process.exit(3);
}
const previous = fs.existsSync(outRoot) ? fs.readdirSync(outRoot).filter((d) => fs.existsSync(path.join(outRoot, d, 'informe.json'))) : [];
if (previous.length && !again) {
  console.error(`✖ Ya existe una corrida (${previous.join(', ')}). Revisa sus resultados con Bitech antes de repetir; para forzar: --again.`);
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const runId = `qa-gemini20-${stamp}`;
const env = { ...process.env, REAL_GEMINI: '1', QA_GEMINI_20: '1', QA_RECORD: '1', QA_RUN_ID: runId, QA_RUN_KIND: 'real-gemini-20' };
console.log(`▶ corrida ${runId} (20 conversaciones, tope duro; sin WhatsApp, sin base de datos)`);
const r = spawnSync('npx', ['vitest', 'run', 'tests/real-gemini/qa-20-conversations.test.ts', '--reporter=dot'], { cwd: siteDir, env, stdio: 'inherit', shell: true });
const informe = path.join(outRoot, runId, 'informe.json');
if (fs.existsSync(informe)) {
  const j = JSON.parse(fs.readFileSync(informe, 'utf8'));
  const checks = j.conversationsDetail.flatMap((c) => c.checks);
  console.log(`conversaciones: ${j.conversations} · llamadas a Gemini: ${j.geminiCalls} · tokens ${j.tokens.in}/${j.tokens.out} · errores HTTP: ${j.httpErrors.length} · bloqueos de red: ${j.network.blocked.length}`);
  console.log(`comprobaciones objetivas: ${checks.filter((c) => c.pass).length}/${checks.length} (el juicio de calidad se hace leyendo transcripts.md)`);
} else {
  console.error('✖ La corrida no produjo informe.');
}
process.exitCode = r.status ?? 1;
