// Hook afterFileEdit: lanza (sin bloquear) las pruebas deterministas del módulo QA cuando se edita
// código de la app o de las pruebas. Con enfriamiento de 90 s para no encadenar ejecuciones.
// Nunca usa Gemini, red externa ni base de datos. Resultado en docs/QA/hook-ultima-resultado.json (marca de inicio en hook-ultima-corrida.json).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

let raw = '';
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  let file = '';
  try {
    file = String(JSON.parse(raw || '{}').file_path || '').replace(/\\/g, '/');
  } catch {
    /* sin datos: no hacer nada */
  }
  const root = process.cwd();
  const relevant = /\/site\/(app|tests)\//.test(file) && /\.(ts|tsx|mjs|json)$/.test(file) && !file.includes('/docs/');
  const stamp = path.join(root, 'docs', 'QA', 'hook-ultima-corrida.json');
  let recent = false;
  try {
    recent = Date.now() - JSON.parse(fs.readFileSync(stamp, 'utf8')).startedAtMs < 90_000;
  } catch {
    /* primera vez */
  }
  if (relevant && !recent) {
    fs.mkdirSync(path.dirname(stamp), { recursive: true });
    fs.writeFileSync(stamp, JSON.stringify({ startedAtMs: Date.now(), startedAt: new Date().toISOString(), trigger: path.basename(file), status: 'en curso' }));
    // Sin QA_RECORD: no crea carpetas de corrida; solo deja el resultado de la última ejecución.
    const child = spawn('npx', ['vitest', 'run', 'tests/qa-matrix', '--reporter=json', '--outputFile=../docs/QA/hook-ultima-resultado.json'], { cwd: path.join(root, 'site'), detached: true, stdio: 'ignore', shell: true });
    child.unref();
  }
  process.stdout.write('{}');
});
