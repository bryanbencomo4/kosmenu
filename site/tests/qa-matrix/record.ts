/**
 * Registro de resultados de escenarios del módulo permanente de pruebas.
 *
 * Cada escenario (id de coverage.json) acumula comprobaciones; al terminar escribe
 * docs/QA/runs/<QA_RUN_ID>/<scenarioId>.json SOLO si QA_RECORD=1 (así una corrida
 * normal de `vitest` no ensucia el repo). Las cifras del informe salen de estos archivos.
 *
 * `check` también hace `expect`, de modo que el test falla de verdad si la comprobación falla.
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import { inventorySha } from './matrix.mjs';

export type QaCheck = { name: string; pass: boolean; evidence: string; security?: boolean };

const RUNS = path.resolve(__dirname, '../../../docs/QA/runs');

export function qaRunId(): string {
  return process.env.QA_RUN_ID || 'local';
}

/** Registra un escenario ya evaluado por otro arnés (p. ej. Gemini real). Solo escribe con QA_RECORD=1. */
export function recordExternalScenario(
  scenarioId: string,
  r: { checks: QaCheck[]; msAvg?: number; tokensIn?: number; tokensOut?: number; model?: string; notes?: string[] },
) {
  if (process.env.QA_RECORD !== '1') return;
  const dir = path.join(RUNS, qaRunId());
  fs.mkdirSync(dir, { recursive: true });
  const metaFile = path.join(dir, '_run.json');
  if (!fs.existsSync(metaFile)) {
    fs.writeFileSync(
      metaFile,
      JSON.stringify({ runId: qaRunId(), startedAt: new Date().toISOString(), matrixSha: inventorySha(), kind: process.env.QA_RUN_KIND || 'real-gemini' }, null, 1),
      'utf8',
    );
  }
  const outcome = r.checks.length > 0 && r.checks.every((c) => c.pass) ? 'pasó' : 'falló';
  fs.writeFileSync(path.join(dir, `${scenarioId}.json`), JSON.stringify({ scenarioId, outcome, finishedAt: new Date().toISOString(), ...r }, null, 1), 'utf8');
}

export function scenarioRecorder(scenarioId: string, meta: Record<string, unknown> = {}) {
  const checks: QaCheck[] = [];
  const t0 = Date.now();
  return {
    check(name: string, pass: boolean, evidence = '', opts: { security?: boolean } = {}) {
      checks.push({ name, pass, evidence: String(evidence).slice(0, 400), ...(opts.security ? { security: true } : {}) });
      expect(pass, `${scenarioId} · ${name}${evidence ? ` — ${String(evidence).slice(0, 200)}` : ''}`).toBe(true);
    },
    /** Escribe el resultado. Llamar en afterAll. `outcome` explícito permite "no_implementada". */
    finish(extra: { outcome?: 'pasó' | 'falló' | 'no_implementada'; msAvg?: number; tokensIn?: number; tokensOut?: number; notes?: string[] } = {}) {
      if (process.env.QA_RECORD !== '1') return;
      const outcome = extra.outcome ?? (checks.length > 0 && checks.every((c) => c.pass) ? 'pasó' : 'falló');
      const dir = path.join(RUNS, qaRunId());
      fs.mkdirSync(dir, { recursive: true });
      const metaFile = path.join(dir, '_run.json');
      if (!fs.existsSync(metaFile)) {
        fs.writeFileSync(
          metaFile,
          JSON.stringify({ runId: qaRunId(), startedAt: new Date().toISOString(), matrixSha: inventorySha(), kind: process.env.QA_RUN_KIND || 'deterministic' }, null, 1),
          'utf8',
        );
      }
      fs.writeFileSync(
        path.join(dir, `${scenarioId}.json`),
        JSON.stringify({ scenarioId, outcome, finishedAt: new Date().toISOString(), durationMs: Date.now() - t0, checks, ...meta, ...extra }, null, 1),
        'utf8',
      );
    },
  };
}
