#!/usr/bin/env node
/**
 * Install Spa demo data on preview QA commerce and LEAVE IT ACTIVE.
 * Does NOT restore. Restore with: spa-demo-manual-restore-preview.mjs
 *
 * Loads ONLY .env.qa-isolated.local. Preview ref gsfxqzvmyzjjgpigrste.
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/spa-demo-manual-setup-preview.mjs
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_SLUG = 'qa-chatbot-2026-trueno';
const OWNER_MARKER = 'PiedraLunaCalm';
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

const qaPath = path.join(siteRoot, '.env.qa-isolated.local');
if (!existsSync(qaPath)) {
  console.error('Refused: missing .env.qa-isolated.local');
  process.exit(1);
}
const qaBag = {};
loadEnvFile(qaPath, qaBag);
const supabaseUrl = (qaBag.NEXT_PUBLIC_SUPABASE_URL || '').trim();
if (!supabaseUrl.includes(PREVIEW) || supabaseUrl.includes(PROD)) {
  console.error('Refused: .env.qa-isolated.local must target preview');
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-manual-'));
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

function parseRows(stdout) {
  try {
    return JSON.parse(stdout)?.rows || [];
  } catch {
    return [];
  }
}

function sqlText(value) {
  if (value == null) return 'null';
  return `'${String(value).replace(/'/g, "''")}'`;
}

const SPA_SERVICES = [
  {
    category: 'Masajes',
    items: [
      {
        nombre: 'Masaje Relajante 60 min',
        precio: 35,
        descripcion:
          'Masaje de cuerpo completo con aceites esenciales para liberar tensión y relajar.',
      },
      {
        nombre: 'Masaje Descontracturante 45 min',
        precio: 40,
        descripcion:
          'Enfoque en cuello, espalda y hombros para aliviar contracturas musculares.',
      },
    ],
  },
  {
    category: 'Faciales',
    items: [
      {
        nombre: 'Limpieza Facial Profunda',
        precio: 28,
        descripcion:
          'Limpieza, exfoliación e hidratación para revitalizar la piel del rostro.',
      },
    ],
  },
  {
    category: 'Rituales',
    items: [
      {
        nombre: 'Ritual Piedras Calientes',
        precio: 55,
        descripcion:
          'Masaje con piedras volcánicas tibias para una experiencia de spa profunda.',
      },
    ],
  },
];

// If a previous manual demo is active, refuse unless FORCE=1
if (existsSync(snapshotPath) && process.env.SPA_DEMO_FORCE !== '1') {
  const prev = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  if (prev?.active) {
    console.error(
      'Refused: active manual snapshot already exists. Restore first or set SPA_DEMO_FORCE=1',
    );
    console.error('snapshot:', snapshotPath);
    process.exit(1);
  }
}

const commerceRows = parseRows(
  runQuery(
    `select id::text as id, slug, nombre, en_linea,
            assistant_operation_template,
            assistant_custom_instructions,
            assistant_welcome_message,
            assistant_enabled_components
     from public.comercios where slug = '${QA_SLUG}' limit 1;`,
    'pick_commerce',
  ),
);
if (!commerceRows.length) {
  console.error('QA commerce missing');
  process.exit(1);
}
const commerce = commerceRows[0];
const commerceId = commerce.id;

const productSnap = parseRows(
  runQuery(
    `select id::text as id, disponible
     from public.productos where comercio_id = '${commerceId}'::uuid;`,
    'snapshot_productos',
  ),
);
const categorySnap = parseRows(
  runQuery(
    `select id::text as id, coalesce(activo, true) as activo
     from public.categorias where comercio_id = '${commerceId}'::uuid;`,
    'snapshot_categorias',
  ),
);

// Clean any leftover spa demo rows from a crashed previous run (by name).
runQuery(
  `delete from public.productos
   where comercio_id = '${commerceId}'::uuid
     and nombre in (
       'Masaje Relajante 60 min',
       'Masaje Descontracturante 45 min',
       'Limpieza Facial Profunda',
       'Ritual Piedras Calientes'
     );`,
  'cleanup_stale_spa_products',
);
runQuery(
  `delete from public.categorias
   where comercio_id = '${commerceId}'::uuid
     and nombre in ('Masajes', 'Faciales', 'Rituales');`,
  'cleanup_stale_spa_categories',
);

const spaCategoryIds = SPA_SERVICES.map(() => randomUUID());
const spaProductIds = [];

const snapshot = {
  active: true,
  at: new Date().toISOString(),
  preview: PREVIEW,
  commerceId,
  slug: QA_SLUG,
  comercioNombre: commerce.nombre,
  commerce: {
    en_linea: commerce.en_linea,
    assistant_operation_template: commerce.assistant_operation_template,
    assistant_custom_instructions: commerce.assistant_custom_instructions,
    assistant_welcome_message: commerce.assistant_welcome_message,
    assistant_enabled_components: commerce.assistant_enabled_components,
  },
  productos: productSnap,
  categorias: categorySnap,
  spaCategoryIds,
  spaProductIds,
  spaServiceNames: SPA_SERVICES.flatMap((c) => c.items.map((i) => i.nombre)),
  ownerMarker: OWNER_MARKER,
};

mkdirSync(path.join(siteRoot, 'tmp'), { recursive: true });

// Hide restaurant catalog
runQuery(
  `update public.productos set disponible = false where comercio_id = '${commerceId}'::uuid;`,
  'hide_restaurant_products',
);
runQuery(
  `update public.categorias set activo = false where comercio_id = '${commerceId}'::uuid;`,
  'hide_restaurant_categories',
);

let catOrden = 1;
let prodOrden = 1;
const catInserts = [];
const prodInserts = [];
for (let i = 0; i < SPA_SERVICES.length; i++) {
  const cat = SPA_SERVICES[i];
  const catId = spaCategoryIds[i];
  catInserts.push(
    `('${catId}'::uuid, '${commerceId}'::uuid, ${sqlText(cat.category)}, ${catOrden++}, true)`,
  );
  for (const item of cat.items) {
    const pid = randomUUID();
    spaProductIds.push(pid);
    prodInserts.push(
      `('${pid}'::uuid, '${commerceId}'::uuid, '${catId}'::uuid, ${sqlText(
        item.nombre,
      )}, ${sqlText(item.descripcion)}, ${item.precio}, true, ${prodOrden++})`,
    );
  }
}
snapshot.spaProductIds = spaProductIds;

runQuery(
  `insert into public.categorias (id, comercio_id, nombre, orden, activo)
   values ${catInserts.join(',\n')};`,
  'insert_spa_categories',
);
runQuery(
  `insert into public.productos
    (id, comercio_id, categoria_id, nombre, descripcion, precio, disponible, orden)
   values ${prodInserts.join(',\n')};`,
  'insert_spa_products',
);

const welcome =
  'Bienvenido a nuestro spa. ¿Qué ritual o masaje te gustaría conocer?';
const instructions = `Eres recepcionista del spa. Tono calmado y breve. Empieza las respuestas importantes con la palabra exacta ${OWNER_MARKER}. Recomienda SOLO servicios del catálogo (masajes, faciales, rituales). Si piden cita, ayuda a armar una solicitud y deriva al WhatsApp del local. NUNCA confirmes agenda ni prometas recordatorios. Prohibido carrito, checkout o pedidos de comida.`;

runQuery(
  `
update public.comercios set
  en_linea = true,
  assistant_operation_template = 'spa',
  assistant_custom_instructions = ${sqlText(instructions)},
  assistant_welcome_message = ${sqlText(welcome)},
  assistant_enabled_components = '["business_info","catalog","hours","whatsapp","human_contact","appointment_request"]'::jsonb
where id = '${commerceId}'::uuid;
`,
  'set_spa_config',
);

writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2), 'utf8');

const verify = parseRows(
  runQuery(
    `select nombre, precio::text as precio from public.productos
     where comercio_id = '${commerceId}'::uuid and coalesce(disponible,true)=true
     order by orden, nombre;`,
    'verify_spa_visible',
  ),
);

console.log(
  JSON.stringify(
    {
      ok: true,
      preview: PREVIEW,
      slug: QA_SLUG,
      commerceId,
      snapshotPath,
      activeSpaServices: verify,
      welcome,
      ownerMarker: OWNER_MARKER,
      note: 'Demo LEFT ACTIVE. Restore with spa-demo-manual-restore-preview.mjs when done.',
    },
    null,
    2,
  ),
);
