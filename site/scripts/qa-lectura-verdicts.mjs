#!/usr/bin/env node
/**
 * Coherencia estadística de veredictos de lectura (G-01…G-20).
 * Un escenario = un veredicto principal. Tags secundarios no suman.
 *
 *   node scripts/qa-lectura-verdicts.mjs [ruta-a-lectura.json]
 */
import fs from 'node:fs';
import path from 'node:path';

const PRIMARY = new Set(['pass', 'pass_with_reserve', 'fail_functional', 'fail_ambient', 'omitted', 'blocked']);

/** Same rules as tests/qa-matrix/lectura-verdicts.ts (kept in sync for the Node CLI). */
export function summarizeLectura(rows) {
  const byId = new Map();
  for (const r of rows) {
    if (!r?.id || !PRIMARY.has(r.primary)) throw new Error(`Fila inválida: ${JSON.stringify(r)}`);
    if (byId.has(r.id)) throw new Error(`Veredicto duplicado para ${r.id}`);
    byId.set(r.id, { id: r.id, primary: r.primary, tags: [...new Set(r.tags || [])] });
  }
  const counts = { pass: 0, pass_with_reserve: 0, fail_functional: 0, fail_ambient: 0, omitted: 0, blocked: 0 };
  for (const r of byId.values()) counts[r.primary] += 1;
  const total = byId.size;
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  if (sum !== total) throw new Error(`Incoherencia interna: sum=${sum} total=${total}`);
  return { total, counts, rows: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}

function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.log(JSON.stringify({ schema: { primary: [...PRIMARY] }, rule: 'primary única; suma = nº escenarios' }, null, 2));
    return;
  }
  const raw = JSON.parse(fs.readFileSync(path.resolve(arg), 'utf8'));
  const rows = Array.isArray(raw) ? raw : raw.verdicts || raw.lectura || [];
  const summary = summarizeLectura(rows);
  console.log(JSON.stringify(summary, null, 2));
  if (raw.expectedConversations && summary.total !== raw.expectedConversations) {
    console.error(`✖ total=${summary.total} ≠ expectedConversations=${raw.expectedConversations}`);
    process.exitCode = 1;
  }
}

main();
