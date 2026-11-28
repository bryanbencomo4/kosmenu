#!/usr/bin/env node
/**
 * Importa el inventario de acciones (canvas `acciones-superficies-bot-stress`)
 * como matriz de referencia permanente en docs/QA/inventario-503.json.
 *
 * Uso: node scripts/qa-import-inventory.mjs [ruta-al-canvas.tsx]
 *
 * No interpreta el código de la app: solo transcribe literalmente las filas del
 * inventario. Falla si no son exactamente 503 filas (o EXPECTED_ACTIONS).
 * No lee ni imprime ninguna credencial.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EXPECTED = Number(process.env.EXPECTED_ACTIONS || 503);
const defaultCanvas = path.join(
  os.homedir(),
  '.cursor/projects/c-Users-bryan-Documents-projects-kosmenu-app/canvases/acciones-superficies-bot-stress.canvas.tsx',
);
const src = path.resolve(process.argv[2] || defaultCanvas);
const out = path.resolve(import.meta.dirname, '../../docs/QA/inventario-503.json');

const text = fs.readFileSync(src, 'utf8');
const unesc = (s) => JSON.parse(`"${s}"`);
const rowRe =
  /\{\s*surface:\s*"(app|consumer|business)",\s*area:\s*"((?:[^"\\]|\\.)*)",\s*action:\s*"((?:[^"\\]|\\.)*)"(?:,\s*note:\s*"((?:[^"\\]|\\.)*)")?\s*\}/g;

const actions = [];
let m;
while ((m = rowRe.exec(text))) {
  const [, surface, area, action, note] = m;
  const n = actions.length + 1;
  const row = {
    id: `A${String(n).padStart(3, '0')}`,
    surface,
    area: unesc(area),
    action: unesc(action),
  };
  if (note) row.note = unesc(note);
  row.key = crypto
    .createHash('sha256')
    .update(`${row.surface}|${row.area}|${row.action}`)
    .digest('hex')
    .slice(0, 12);
  actions.push(row);
}

const declared = (text.match(/surface:\s*"(app|consumer|business)"/g) || []).length;
if (actions.length !== EXPECTED || declared !== EXPECTED) {
  console.error(
    `Inventario inconsistente: parseadas=${actions.length}, declaradas=${declared}, esperadas=${EXPECTED}`,
  );
  process.exitCode = 1;
} else {
  const keys = new Set(actions.map((a) => a.key));
  if (keys.size !== actions.length) {
    console.error('Hay acciones duplicadas (misma superficie/área/texto).');
    process.exitCode = 1;
  } else {
    const doc = {
      _meta: {
        name: 'inventario-503',
        source: 'canvas acciones-superficies-bot-stress (proporcionado por Bitech)',
        sourceSha256: crypto.createHash('sha256').update(text).digest('hex'),
        importedAt: new Date().toISOString(),
        total: actions.length,
        note: 'Matriz de referencia permanente. Las filas se transcriben literalmente; el mapeo a asistente/canal vive en site/tests/qa-matrix/area-map.json.',
      },
      actions,
    };
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(doc, null, 1) + '\n', 'utf8');
    console.log(`OK ${actions.length} acciones -> ${path.relative(process.cwd(), out)}`);
  }
}
