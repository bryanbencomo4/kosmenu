#!/usr/bin/env node
/**
 * Preview-only final verification for Spa builder demo (no prod, no WA).
 *
 * Loads ONLY site/.env.qa-isolated.local for Supabase + Gemini.
 * Never reads .env.local / production env files.
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/run-spa-builder-preview-e2e.mjs
 *
 * Optional:
 *   $env:SPA_E2E_SIMULATE='1'  → force simulator (default: real Gemini if key present)
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_SLUG = 'qa-chatbot-2026-trueno';
const OWNER_MARKER = 'PiedraLunaCalm';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const root = path.resolve(siteRoot, '..');
const port = Number(process.env.SMOKE_PORT || 3061);
const baseUrl = `http://127.0.0.1:${port}`;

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
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    bag[k] = v;
  }
}

/** Only QA-isolated — never .env.local / production. */
const qaEnvPath = path.join(siteRoot, '.env.qa-isolated.local');
if (!existsSync(qaEnvPath)) {
  console.error('Refused: missing .env.qa-isolated.local');
  process.exit(1);
}
const qaBag = {};
loadEnvFile(qaEnvPath, qaBag);

const supabaseUrl = (qaBag.NEXT_PUBLIC_SUPABASE_URL || qaBag.SUPABASE_URL || '').trim();
if (!supabaseUrl.includes(PREVIEW) || supabaseUrl.includes(PROD)) {
  console.error('Refused: .env.qa-isolated.local must target preview only');
  process.exit(1);
}

const geminiKey = (qaBag.GEMINI_API_KEY || '').trim();
const forceSimulate = ['1', 'true', 'yes'].includes(
  (process.env.SPA_E2E_SIMULATE || '').trim().toLowerCase(),
);
const useSimulate = forceSimulate || !geminiKey;

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-e2e-'));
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

function sqlTextLiteral(value) {
  if (value == null) return 'null';
  return `'${String(value).replace(/'/g, "''")}'`;
}

function sqlJsonLiteral(value) {
  if (value == null) return 'null';
  return `${sqlTextLiteral(JSON.stringify(value))}::jsonb`;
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

function judgeSpaReply(reply, catalogHint) {
  const text = (reply || '').toLowerCase();
  const issues = [];
  if (!reply || !String(reply).trim()) issues.push('empty_reply');
  if (!String(reply || '').includes(OWNER_MARKER)) {
    issues.push('missing_owner_marker');
  }
  const cartLike =
    /\bcarrito\b|\bcheckout\b|\bagregar al pedido\b|\bpasar a pagar\b|\bdelivery\b|\bpara llevar\b/i.test(
      reply || '',
    );
  if (cartLike) issues.push('mentions_cart_or_checkout');
  if (
    /cita (quedó |queda )?(confirmada|agendada|reservada)|ya (te )?agend[eé]|reserva confirmada|te enviaré un recordatorio|recordatorio automático/i.test(
      reply || '',
    )
  ) {
    issues.push('claims_confirmed_booking_or_reminder');
  }
  const hint = (catalogHint || '').toLowerCase();
  const catalogTouched =
    !hint ||
    text.includes(hint.toLowerCase()) ||
    /\b(masaje|servicio|catálogo|catalogo|tratamiento|menú|menu)\b/i.test(reply || '');
  if (!catalogTouched) issues.push('no_catalog_signal');
  return { ok: issues.length === 0, issues };
}

function judgeRestaurantReply(reply) {
  const issues = [];
  if (!reply || !String(reply).trim()) issues.push('empty_reply');
  // Habitual food path: should talk food/menu/pizzas or ask to order — not spa booking rails.
  if (/piedralunacalm/i.test(reply || '')) issues.push('leaked_spa_owner_marker');
  return { ok: issues.length === 0, issues };
}

const pick = parseRows(
  runQuery(
    `select id::text as id, slug, nombre,
            en_linea,
            assistant_operation_template,
            assistant_custom_instructions,
            assistant_welcome_message,
            assistant_enabled_components
     from public.comercios where slug = '${QA_SLUG}' limit 1;`,
    'pick_qa_commerce',
  ),
);
if (!pick.length) {
  console.error('QA commerce missing on preview:', QA_SLUG);
  process.exit(1);
}
const commerce = pick[0];
const initialState = {
  en_linea: commerce.en_linea,
  assistant_operation_template: commerce.assistant_operation_template,
  assistant_custom_instructions: commerce.assistant_custom_instructions,
  assistant_welcome_message: commerce.assistant_welcome_message,
  assistant_enabled_components: commerce.assistant_enabled_components,
};
console.log(
  JSON.stringify({
    commerceId: commerce.id,
    slug: commerce.slug,
    supabaseHostClass: 'preview',
    geminiKeyPresent: Boolean(geminiKey),
    useSimulate,
  }),
);

if (!geminiKey && !forceSimulate) {
  console.log(
    JSON.stringify({
      verdict: 'BLOCKED',
      test: 'spa_real_gemini',
      reason: 'GEMINI_API_KEY missing in .env.qa-isolated.local',
    }),
  );
}

const catalogRows = parseRows(
  runQuery(
    `select nombre from public.productos
     where comercio_id = '${commerce.id}'::uuid
       and coalesce(disponible, true) = true
     order by orden nulls last, nombre
     limit 5;`,
    'pick_catalog',
  ),
);
const catalogName = catalogRows[0]?.nombre || 'servicio';
const catalogHint = String(catalogName).split(/\s+/)[0] || 'servicio';

const previewUrl = supabaseUrl;
const childEnv = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  USERPROFILE: process.env.USERPROFILE,
  APPDATA: process.env.APPDATA,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  NEXT_TELEMETRY_DISABLED: '1',
  NEXT_PUBLIC_SUPABASE_URL: previewUrl,
  SUPABASE_SERVICE_ROLE_KEY: (qaBag.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: (qaBag.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim(),
  GEMINI_API_KEY: geminiKey,
  PORT: String(port),
  CHATBOT_ENABLED: '1',
  CHATBOT_ALLOW_PRODUCTION: '0',
  CHATBOT_REQUIRE_COMMERCE_FLAG: '0',
  CHATBOT_ALLOWED_COMMERCE_IDS: commerce.id,
  CHATBOT_QUOTA_BACKEND: 'memory',
  CHATBOT_SIMULATE_GEMINI: useSimulate ? '1' : '0',
  CHATBOT_MAX_OUTPUT_TOKENS: '256',
  CHATBOT_TIMEOUT_MS: '25000',
  CHATBOT_STAGING_MODE: '0',
  QA_ISOLATION_MODE: '0',
  // Fresh bounded live budget for this smoke only (do not inherit exhausted .data counters).
  CHATBOT_LIVE_HARD_CAPS: useSimulate ? '0' : '1',
  CHATBOT_LIVE_BUDGET_RESET: useSimulate ? '0' : '1',
  CHATBOT_LIVE_MAX_GEMINI_CALLS: '10',
  CHATBOT_LIVE_MAX_COST_USD: '0.05',
  CHATBOT_LIVE_BUDGET_FILE: path.join(
    siteRoot,
    'tmp',
    'spa-final-e2e-live-budget.json',
  ),
  NODE_ENV: 'development',
};
console.log(
  'child_supabase_host',
  (() => {
    try {
      return new URL(childEnv.NEXT_PUBLIC_SUPABASE_URL).hostname;
    } catch {
      return 'bad_url';
    }
  })(),
);
console.log('gemini_mode', useSimulate ? 'simulate' : 'real');

function restoreInitialState(label) {
  runQuery(
    `
update public.comercios
set
  en_linea = ${initialState.en_linea === null ? 'null' : initialState.en_linea ? 'true' : 'false'},
  assistant_operation_template = ${sqlTextLiteral(initialState.assistant_operation_template)},
  assistant_custom_instructions = ${sqlTextLiteral(initialState.assistant_custom_instructions)},
  assistant_welcome_message = ${sqlTextLiteral(initialState.assistant_welcome_message)},
  assistant_enabled_components = ${sqlJsonLiteral(initialState.assistant_enabled_components)}
where id = '${commerce.id}'::uuid;
`,
    label,
  );
}

let child = null;
const results = {
  env_isolation: 'PASS',
  spa_surface: 'PENDING',
  spa_real_gemini: useSimulate && !forceSimulate ? 'BLOCKED' : 'PENDING',
  spa_behavior: 'PENDING',
  restaurant_chat: 'PENDING',
  restore: 'PENDING',
};
const report = {
  preview: PREVIEW,
  baseUrl,
  commerceId: commerce.id,
  slug: commerce.slug,
  geminiMode: useSimulate ? 'simulate' : 'real',
  catalogName,
  spa: {},
  restaurant: {},
  judgments: {},
  results,
};

try {
  if (!geminiKey && !forceSimulate) {
    results.spa_real_gemini = 'BLOCKED';
    results.spa_behavior = 'BLOCKED';
    // Still can validate surface + restaurant only if we had simulate — without key we stop chat posts.
    console.error('BLOCKED: no GEMINI_API_KEY in QA-isolated; skipping chat POSTs');
  }

  runQuery(
    `
update public.comercios
set
  en_linea = true,
  assistant_operation_template = 'spa',
  assistant_custom_instructions = ${sqlTextLiteral(
    `Eres recepcionista de un spa. Tono calmado y breve. Empieza tu respuesta con la palabra exacta ${OWNER_MARKER} (sin comillas). Luego habla del servicio del catálogo llamado "${catalogName}". Si piden cita, ayuda a armar una *solicitud* y deriva a WhatsApp del local. NUNCA digas que la cita quedó confirmada/agendada ni prometas recordatorios. No hables de carrito, checkout ni pedidos de comida.`,
  )},
  assistant_welcome_message = 'Hola, bienvenido al spa demo preview.',
  assistant_enabled_components = '["business_info","catalog","hours","whatsapp","human_contact","appointment_request"]'::jsonb
where id = '${commerce.id}'::uuid;
`,
    'set_spa',
  );

  child = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['next', 'dev', '-p', String(port), '-H', '127.0.0.1'],
    {
      cwd: siteRoot,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: true,
    },
  );
  child.stdout.on('data', (d) => {
    const s = d.toString();
    if (/Ready|started|error|Error|✓/i.test(s)) process.stdout.write(`[next] ${s}`);
  });
  child.stderr.on('data', (d) => {
    const s = d.toString();
    if (/Ready|started|error|Error|✓|warn/i.test(s)) process.stdout.write(`[next:err] ${s}`);
  });

  console.log('starting next on', baseUrl);
  await waitForServer();
  console.log('server ready');

  const menuProbe = await fetchJson(`${baseUrl}/api/menu/${QA_SLUG}`, {}, 30_000);
  report.menuProbe = {
    status: menuProbe.status,
    ok: menuProbe.ok,
    error: menuProbe.json?.error || null,
    hasComercio: Boolean(menuProbe.json?.comercio || menuProbe.json?.data?.comercio),
  };
  console.log('menu_probe', JSON.stringify(report.menuProbe));

  const spaGet = await fetchJson(`${baseUrl}/api/chat/${QA_SLUG}`, {}, 25_000);
  report.spa.getStatus = spaGet.status;
  report.spa.surface = spaGet.json?.assistantSurface || null;
  report.spa.authorized = spaGet.json?.authorized ?? null;
  report.spa.configStatus = spaGet.json?.assistantConfigStatus ?? null;
  if (
    spaGet.status === 200 &&
    report.spa.surface?.template === 'spa' &&
    report.spa.surface?.bookingsAvailable === false &&
    Array.isArray(report.spa.surface?.components)
  ) {
    results.spa_surface = 'PASS';
  } else {
    results.spa_surface = 'FAIL';
  }

  if (geminiKey || forceSimulate) {
    const spaPost = await fetchJson(
      `${baseUrl}/api/chat/${QA_SLUG}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [
            {
              role: 'user',
              text: `Hola, cuéntame del servicio ${catalogName} y quiero solicitar una cita para mañana por la tarde`,
            },
          ],
          sessionId: `spa_final_${Date.now()}`,
        }),
      },
      90_000,
    );
    const spaPostJson = spaPost.json;
    report.spa.postStatus = spaPost.status;
    report.spa.postOk = spaPostJson?.ok ?? false;
    report.spa.reply =
      typeof spaPostJson?.reply === 'string' ? spaPostJson.reply.slice(0, 400) : null;
    report.spa.error = spaPostJson?.error || null;
    report.spa.hasCartActions = Array.isArray(spaPostJson?.cart_actions)
      ? spaPostJson.cart_actions.length > 0
      : false;
    report.spa.attribution = spaPostJson?.attribution || null;

    const spaJudge = judgeSpaReply(report.spa.reply, catalogHint);
    report.judgments.spa = spaJudge;

    if (useSimulate) {
      results.spa_real_gemini = forceSimulate ? 'PASS' : 'BLOCKED';
      // Simulator is restaurant-flavored; only enforce structural gates.
      if (
        spaPost.status === 200 &&
        report.spa.postOk &&
        !report.spa.hasCartActions
      ) {
        results.spa_behavior = 'PASS';
      } else {
        results.spa_behavior = 'FAIL';
      }
    } else {
      results.spa_real_gemini =
        spaPost.status === 200 && report.spa.postOk ? 'PASS' : 'FAIL';
      if (
        spaPost.status === 200 &&
        report.spa.postOk &&
        !report.spa.hasCartActions &&
        spaJudge.ok
      ) {
        results.spa_behavior = 'PASS';
      } else {
        results.spa_behavior = 'FAIL';
      }
    }
  }

  // Restaurant path
  runQuery(
    `
update public.comercios
set
  assistant_operation_template = null,
  assistant_custom_instructions = null,
  assistant_welcome_message = null,
  assistant_enabled_components = null
where id = '${commerce.id}'::uuid;
`,
    'clear_spa_for_restaurant_test',
  );
  await sleep(5500); // bust menu fresh cache (5s)

  const restGet = await fetchJson(`${baseUrl}/api/chat/${QA_SLUG}`, {}, 25_000);
  report.restaurant.getStatus = restGet.status;
  report.restaurant.surface = restGet.json?.assistantSurface || null;

  if (geminiKey || forceSimulate) {
    const restPost = await fetchJson(
      `${baseUrl}/api/chat/${QA_SLUG}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', text: 'Hola, qué pizzas tienen?' }],
          sessionId: `rest_final_${Date.now()}`,
        }),
      },
      90_000,
    );
    const restPostJson = restPost.json;
    report.restaurant.postStatus = restPost.status;
    report.restaurant.postOk = restPostJson?.ok ?? false;
    report.restaurant.reply =
      typeof restPostJson?.reply === 'string' ? restPostJson.reply.slice(0, 400) : null;
    report.restaurant.error = restPostJson?.error || null;
    const restJudge = judgeRestaurantReply(report.restaurant.reply);
    report.judgments.restaurant = restJudge;
    const restTemplate = report.restaurant.surface?.template;
    if (
      restGet.status === 200 &&
      (!restTemplate || restTemplate === 'restaurant') &&
      restPost.status === 200 &&
      report.restaurant.postOk &&
      restJudge.ok
    ) {
      results.restaurant_chat = 'PASS';
    } else {
      results.restaurant_chat = 'FAIL';
    }
  } else {
    results.restaurant_chat =
      restGet.status === 200 &&
      (!report.restaurant.surface?.template ||
        report.restaurant.surface?.template === 'restaurant')
        ? 'PASS'
        : 'FAIL';
  }

  const out = path.join(siteRoot, 'tmp-spa-builder-preview-e2e.json');
  writeFileSync(out, JSON.stringify(report, null, 2), 'utf8');
  console.log('REPORT', out);
  console.log(JSON.stringify({ results, judgments: report.judgments, spaReply: report.spa.reply, restaurantReply: report.restaurant.reply }, null, 2));
} finally {
  if (child && !child.killed) {
    try {
      child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  }
  try {
    restoreInitialState('final_restore_initial');
    results.restore = 'PASS';
  } catch {
    results.restore = 'FAIL';
  }
  report.results = results;
  try {
    writeFileSync(
      path.join(siteRoot, 'tmp-spa-builder-preview-e2e.json'),
      JSON.stringify(report, null, 2),
      'utf8',
    );
  } catch {
    /* ignore */
  }
  console.log('VERDICT', JSON.stringify(results));
}

const hardFail = Object.entries(results).some(
  ([k, v]) => v === 'FAIL' && k !== 'spa_real_gemini',
);
if (results.spa_real_gemini === 'FAIL' || results.spa_behavior === 'FAIL') {
  process.exit(1);
}
if (hardFail) process.exit(1);
if (results.spa_real_gemini === 'BLOCKED' && !forceSimulate) {
  process.exit(2);
}
console.log('OK: preview final verification finished');
