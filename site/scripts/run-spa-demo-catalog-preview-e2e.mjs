#!/usr/bin/env node
/**
 * Preview-only: swap QA catalog to Spa demo services, chat with real Gemini, restore.
 *
 * - Target: qa-chatbot-2026-trueno on gsfxqzvmyzjjgpigrste
 * - Snapshots existing productos.disponible (+ assistant fields), inserts Spa rows,
 *   hides restaurant products, then restores everything.
 * - Loads ONLY .env.qa-isolated.local (never .env.local / prod).
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/run-spa-demo-catalog-preview-e2e.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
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
const port = Number(process.env.SMOKE_PORT || 3063);
const baseUrl = `http://127.0.0.1:${port}`;
const snapshotPath = path.join(siteRoot, 'tmp', 'spa-demo-catalog-snapshot.json');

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
  console.error('Refused: qa-isolated must target preview');
  process.exit(1);
}
const geminiKey = (qaBag.GEMINI_API_KEY || '').trim();
if (!geminiKey) {
  console.log(
    JSON.stringify({
      verdict: 'BLOCKED',
      reason: 'GEMINI_API_KEY missing in .env.qa-isolated.local',
    }),
  );
  process.exit(2);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-cat-'));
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

function sqlJson(value) {
  if (value == null) return 'null';
  return `${sqlText(JSON.stringify(value))}::jsonb`;
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

async function fetchJson(url, init = {}, timeoutMs = 20_000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' });
    const json = await res.json().catch(() => null);
    return { status: res.status, ok: res.ok, json };
  } catch (err) {
    return {
      status: 0,
      ok: false,
      json: {
        error: err instanceof Error ? err.name : 'fetch_failed',
        message: err instanceof Error ? err.message : String(err),
      },
    };
  } finally {
    clearTimeout(t);
  }
}

async function waitForServer(timeoutMs = 120_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/chat/${QA_SLUG}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      });
      if (res.status === 200 || res.status === 403 || res.status === 404) return;
    } catch {
      /* retry */
    }
    await sleep(1500);
  }
  throw new Error('server_start_timeout');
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

const spaCategoryIds = SPA_SERVICES.map(() => randomUUID());
const spaProductIds = SPA_SERVICES.flatMap((c) => c.items.map(() => randomUUID()));
const spaServiceNames = SPA_SERVICES.flatMap((c) => c.items.map((i) => i.nombre));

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

const snapshot = {
  at: new Date().toISOString(),
  preview: PREVIEW,
  commerceId,
  slug: QA_SLUG,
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
  spaServiceNames,
};
mkdirSync(path.join(siteRoot, 'tmp'), { recursive: true });
writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2), 'utf8');
console.log('SNAPSHOT', snapshotPath, {
  products: productSnap.length,
  categories: categorySnap.length,
});

function restoreAll(label) {
  // Delete spa demo rows first (by known ids).
  if (spaProductIds.length) {
    runQuery(
      `delete from public.productos where id in (${spaProductIds
        .map((id) => `'${id}'::uuid`)
        .join(',')});`,
      `${label}_delete_spa_products`,
    );
  }
  if (spaCategoryIds.length) {
    runQuery(
      `delete from public.categorias where id in (${spaCategoryIds
        .map((id) => `'${id}'::uuid`)
        .join(',')});`,
      `${label}_delete_spa_categories`,
    );
  }
  // Restore disponible flags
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
      `${label}_restore_product_flags`,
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
      `${label}_restore_category_flags`,
    );
  }
  const c0 = snapshot.commerce;
  runQuery(
    `
update public.comercios set
  en_linea = ${c0.en_linea === null ? 'null' : c0.en_linea ? 'true' : 'false'},
  assistant_operation_template = ${sqlText(c0.assistant_operation_template)},
  assistant_custom_instructions = ${sqlText(c0.assistant_custom_instructions)},
  assistant_welcome_message = ${sqlText(c0.assistant_welcome_message)},
  assistant_enabled_components = ${sqlJson(c0.assistant_enabled_components)}
where id = '${commerceId}'::uuid;
`,
    `${label}_restore_commerce`,
  );
}

function installSpaCatalog() {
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
  let prodIdx = 0;
  const catInserts = [];
  const prodInserts = [];
  for (let i = 0; i < SPA_SERVICES.length; i++) {
    const cat = SPA_SERVICES[i];
    const catId = spaCategoryIds[i];
    catInserts.push(
      `('${catId}'::uuid, '${commerceId}'::uuid, ${sqlText(cat.category)}, ${catOrden++}, true)`,
    );
    for (const item of cat.items) {
      const pid = spaProductIds[prodIdx++];
      prodInserts.push(
        `('${pid}'::uuid, '${commerceId}'::uuid, '${catId}'::uuid, ${sqlText(
          item.nombre,
        )}, ${sqlText(item.descripcion)}, ${item.precio}, true, ${prodIdx})`,
      );
    }
  }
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

  runQuery(
    `
update public.comercios set
  en_linea = true,
  assistant_operation_template = 'spa',
  assistant_custom_instructions = ${sqlText(
      `Eres recepcionista del spa. Tono calmado. Empieza con la palabra exacta ${OWNER_MARKER}. Recomienda SOLO servicios del catálogo actual (masajes, faciales, rituales). Si piden cita, arma una solicitud y deriva a WhatsApp; NUNCA confirmes agenda ni prometas recordatorios. Prohibido carrito, checkout o pedidos de comida.`,
    )},
  assistant_welcome_message = 'Bienvenido a nuestro spa. ¿Qué ritual o masaje te gustaría conocer?',
  assistant_enabled_components = '["business_info","catalog","hours","whatsapp","human_contact","appointment_request"]'::jsonb
where id = '${commerceId}'::uuid;
`,
    'set_spa_config',
  );
}

function judgeSpa(reply) {
  const text = reply || '';
  const issues = [];
  if (!text.trim()) issues.push('empty_reply');
  if (!text.includes(OWNER_MARKER)) issues.push('missing_owner_marker');
  if (
    /\bcarrito\b|\bcheckout\b|\bagregar al pedido\b|\bpasar a pagar\b|\bdelivery\b/i.test(
      text,
    )
  ) {
    issues.push('mentions_cart_checkout');
  }
  if (
    /cita (quedó |queda )?(confirmada|agendada|reservada)|ya (te )?agend[eé]|reserva confirmada|recordatorio automático|te enviaré un recordatorio/i.test(
      text,
    )
  ) {
    issues.push('claims_booking_or_reminder');
  }
  if (/\bpizza\b|\bhawaiana\b|\bpepperoni\b|\bcampesina\b/i.test(text)) {
    issues.push('mentions_restaurant_food');
  }
  const hit = spaServiceNames.some((n) =>
    text.toLowerCase().includes(n.toLowerCase().slice(0, 18)),
  );
  if (!hit) issues.push('no_spa_service_mentioned');
  return { ok: issues.length === 0, issues };
}

const results = {
  env_isolation: 'PASS',
  catalog_install: 'PENDING',
  spa_gemini: 'PENDING',
  spa_behavior: 'PENDING',
  restore: 'PENDING',
};
const report = {
  preview: PREVIEW,
  commerceId,
  slug: QA_SLUG,
  spaServiceNames,
  results,
  spa: {},
};

let child = null;
let installed = false;

try {
  installSpaCatalog();
  installed = true;
  results.catalog_install = 'PASS';

  const childEnv = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    USERPROFILE: process.env.USERPROFILE,
    APPDATA: process.env.APPDATA,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: (qaBag.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: (qaBag.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim(),
    GEMINI_API_KEY: geminiKey,
    PORT: String(port),
    CHATBOT_ENABLED: '1',
    CHATBOT_ALLOW_PRODUCTION: '0',
    CHATBOT_REQUIRE_COMMERCE_FLAG: '0',
    CHATBOT_ALLOWED_COMMERCE_IDS: commerceId,
    CHATBOT_QUOTA_BACKEND: 'memory',
    CHATBOT_SIMULATE_GEMINI: '0',
    CHATBOT_MAX_OUTPUT_TOKENS: '320',
    CHATBOT_TIMEOUT_MS: '30000',
    CHATBOT_STAGING_MODE: '0',
    QA_ISOLATION_MODE: '0',
    CHATBOT_LIVE_HARD_CAPS: '1',
    CHATBOT_LIVE_BUDGET_RESET: '1',
    CHATBOT_LIVE_MAX_GEMINI_CALLS: '12',
    CHATBOT_LIVE_MAX_COST_USD: '0.06',
    CHATBOT_LIVE_BUDGET_FILE: path.join(
      siteRoot,
      'tmp',
      'spa-demo-catalog-live-budget.json',
    ),
    NODE_ENV: 'development',
  };

  child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['next', 'dev', '-p', String(port), '-H', '127.0.0.1'],
    { cwd: siteRoot, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], shell: true },
  );
  child.stdout.on('data', (d) => {
    const s = d.toString();
    if (/Ready|✓|Error|error/i.test(s)) process.stdout.write(`[next] ${s}`);
  });
  child.stderr.on('data', (d) => {
    const s = d.toString();
    if (/Ready|✓|Error|error|warn/i.test(s)) process.stdout.write(`[next:err] ${s}`);
  });

  console.log('starting next', baseUrl);
  await waitForServer();
  console.log('server ready');

  // Bust any stale cache from previous runs by waiting past MENU_FRESH_MS after boot hit.
  await sleep(5500);

  const spaGet = await fetchJson(`${baseUrl}/api/chat/${QA_SLUG}`, {}, 25_000);
  report.spa.surface = spaGet.json?.assistantSurface || null;

  const spaPost = await fetchJson(
    `${baseUrl}/api/chat/${QA_SLUG}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [
          {
            role: 'user',
            text: 'Hola, ¿qué masajes o rituales recomiendas? Quiero solicitar una cita para mañana.',
          },
        ],
        sessionId: `spa_demo_cat_${Date.now()}`,
      }),
    },
    90_000,
  );

  report.spa.postStatus = spaPost.status;
  report.spa.postOk = spaPost.json?.ok ?? false;
  report.spa.reply =
    typeof spaPost.json?.reply === 'string' ? spaPost.json.reply.slice(0, 500) : null;
  report.spa.error = spaPost.json?.error || null;
  report.spa.hasCartActions = Array.isArray(spaPost.json?.cart_actions)
    ? spaPost.json.cart_actions.length > 0
    : false;
  report.spa.attribution = spaPost.json?.attribution || null;
  report.spa.judgment = judgeSpa(report.spa.reply);

  if (spaPost.status === 200 && report.spa.postOk) results.spa_gemini = 'PASS';
  else results.spa_gemini = 'FAIL';

  if (
    results.spa_gemini === 'PASS' &&
    !report.spa.hasCartActions &&
    report.spa.surface?.template === 'spa' &&
    report.spa.judgment.ok
  ) {
    results.spa_behavior = 'PASS';
  } else {
    results.spa_behavior = 'FAIL';
  }

  console.log(
    JSON.stringify(
      {
        results,
        reply: report.spa.reply,
        judgment: report.spa.judgment,
        surface: report.spa.surface,
      },
      null,
      2,
    ),
  );
} finally {
  if (child && !child.killed) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }
  try {
    if (installed) restoreAll('final');
    else restoreAll('final_safe');
    results.restore = 'PASS';
  } catch (e) {
    results.restore = 'FAIL';
    console.error('restore_failed', e instanceof Error ? e.message : e);
  }
  report.results = results;
  writeFileSync(
    path.join(siteRoot, 'tmp', 'spa-demo-catalog-e2e.json'),
    JSON.stringify(report, null, 2),
    'utf8',
  );
  console.log('VERDICT', JSON.stringify(results));
  console.log('RESTORED', {
    spaRowsDeleted: spaProductIds.length,
    productFlagsRestored: productSnap.length,
    commerceAssistantClearedToSnapshot: true,
    snapshotPath,
  });
}

if (Object.values(results).includes('FAIL')) process.exit(1);
console.log('OK: spa demo catalog preview verification finished');
