#!/usr/bin/env node
/**
 * Restore QA commerce after spa-demo-manual-setup-preview.mjs.
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/spa-demo-manual-restore-preview.mjs
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const root = path.resolve(siteRoot, '..');
const snapshotPath = path.join(siteRoot, 'tmp', 'spa-demo-manual-snapshot.json');

if (process.env.CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW=1');
  process.exit(1);
}

function loadEnvFile(filePath, bag) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    let v = t.slice(eq + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    bag[t.slice(0, eq).trim()] = v;
  }
}

const qaBag = {};
loadEnvFile(path.join(siteRoot, '.env.qa-isolated.local'), qaBag);
const supabaseUrl = (qaBag.NEXT_PUBLIC_SUPABASE_URL || '').trim();
if (!supabaseUrl.includes(PREVIEW) || supabaseUrl.includes(PROD)) {
  console.error('Refused: qa-isolated must target preview');
  process.exit(1);
}

if (!existsSync(snapshotPath)) {
  console.error('Missing snapshot:', snapshotPath);
  process.exit(1);
}
const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
if (snapshot.preview !== PREVIEW) {
  console.error('Refused: snapshot preview mismatch');
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-restore-'));
  const file = path.join(dir, 'q.sql');
  writeFileSync(file, sqlText, 'utf8');
  try {
    const r = spawnSync(
      'npx',
      ['supabase', 'db', 'query', `--remote=${PREVIEW}`, '--yes', '-o', 'json', '-f', file],
      { cwd: root, encoding: 'utf8', shell: true },
    );
    if (r.status !== 0) {
      console.error(label, 'failed');
      console.error(r.stdout || '');
      console.error(r.stderr || '');
      throw new Error(label);
    }
    console.log(label, 'ok');
    return r.stdout || '';
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

function sqlText(value) {
  if (value == null) return 'null';
  return `'${String(value).replace(/'/g, "''")}'`;
}
function sqlJson(value) {
  if (value == null) return 'null';
  return `${sqlText(JSON.stringify(value))}::jsonb`;
}

const commerceId = snapshot.commerceId;
const spaProductIds = snapshot.spaProductIds || [];
const spaCategoryIds = snapshot.spaCategoryIds || [];
const productSnap = snapshot.productos || [];
const categorySnap = snapshot.categorias || [];

if (spaProductIds.length) {
  runQuery(
    `delete from public.productos where id in (${spaProductIds
      .map((id) => `'${id}'::uuid`)
      .join(',')});`,
    'delete_spa_products',
  );
}
if (spaCategoryIds.length) {
  runQuery(
    `delete from public.categorias where id in (${spaCategoryIds
      .map((id) => `'${id}'::uuid`)
      .join(',')});`,
    'delete_spa_categories',
  );
}
// Safety net by name
runQuery(
  `delete from public.productos
   where comercio_id = '${commerceId}'::uuid
     and nombre in (
       'Masaje Relajante 60 min',
       'Masaje Descontracturante 45 min',
       'Limpieza Facial Profunda',
       'Ritual Piedras Calientes'
     );`,
  'delete_spa_products_by_name',
);
runQuery(
  `delete from public.categorias
   where comercio_id = '${commerceId}'::uuid
     and nombre in ('Masajes', 'Faciales', 'Rituales');`,
  'delete_spa_categories_by_name',
);

if (productSnap.length) {
  const cases = productSnap
    .map(
      (p) =>
        `when id = '${p.id}'::uuid then ${
          p.disponible === null ? 'null' : p.disponible ? 'true' : 'false'
        }`,
    )
    .join('\n');
  runQuery(
    `update public.productos set disponible = case ${cases} else disponible end
     where comercio_id = '${commerceId}'::uuid;`,
    'restore_product_flags',
  );
}
if (categorySnap.length) {
  const cases = categorySnap
    .map(
      (c) =>
        `when id = '${c.id}'::uuid then ${
          c.activo === null ? 'true' : c.activo ? 'true' : 'false'
        }`,
    )
    .join('\n');
  runQuery(
    `update public.categorias set activo = case ${cases} else activo end
     where comercio_id = '${commerceId}'::uuid;`,
    'restore_category_flags',
  );
}

const c0 = snapshot.commerce || {};
const originalNombre =
  typeof snapshot.comercioNombre === 'string' && snapshot.comercioNombre.trim()
    ? snapshot.comercioNombre.trim()
    : null;
runQuery(
  `
update public.comercios set
  ${originalNombre ? `nombre = ${sqlText(originalNombre)},` : ''}
  en_linea = ${c0.en_linea === null ? 'null' : c0.en_linea ? 'true' : 'false'},
  assistant_operation_template = ${sqlText(c0.assistant_operation_template)},
  assistant_custom_instructions = ${sqlText(c0.assistant_custom_instructions)},
  assistant_welcome_message = ${sqlText(c0.assistant_welcome_message)},
  assistant_enabled_components = ${sqlJson(c0.assistant_enabled_components)}
where id = '${commerceId}'::uuid;
`,
  'restore_commerce',
);

snapshot.active = false;
snapshot.restoredAt = new Date().toISOString();
writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2), 'utf8');

console.log(
  JSON.stringify(
    {
      ok: true,
      restored: true,
      commerceId,
      slug: snapshot.slug,
      snapshotPath,
    },
    null,
    2,
  ),
);
