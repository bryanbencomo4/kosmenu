#!/usr/bin/env node
/**
 * Preview-only smoke: set Spa config on a commerce, hit chat GET surface,
 * optionally POST a turn if GEMINI is configured, then restore restaurant.
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/smoke-assistant-spa-chat-preview.mjs
 *
 * Loads site/.env.qa-isolated.local (must point at preview). Never prod.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const root = path.resolve(siteRoot, '..');

if (process.env.CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW=1');
  process.exit(1);
}

function loadEnvFile(filePath, bag) {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (!(m[1] in bag)) bag[m[1]] = v;
  }
}

const bag = { ...process.env };
loadEnvFile(path.join(siteRoot, '.env.qa-isolated.local'), bag);
loadEnvFile(path.join(siteRoot, '.env.gemini-test.local'), bag);

const supabaseUrl = (bag.NEXT_PUBLIC_SUPABASE_URL || bag.SUPABASE_URL || '').trim();
const serviceKey = (bag.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const geminiKey = (bag.GEMINI_API_KEY || '').trim();
const baseUrl = (bag.SMOKE_BASE_URL || process.env.SMOKE_BASE_URL || '').trim();

if (!supabaseUrl.includes(PREVIEW) || supabaseUrl.includes(PROD)) {
  console.error('Refused: .env.qa-isolated.local must target preview host');
  process.exit(1);
}
if (!serviceKey) {
  console.error('Refused: missing SUPABASE_SERVICE_ROLE_KEY in qa-isolated env');
  process.exit(1);
}

const ref = PREVIEW;

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'spa-chat-smoke-'));
  const file = path.join(dir, 'q.sql');
  writeFileSync(file, sqlText, 'utf8');
  try {
    const r = spawnSync(
      'npx',
      ['supabase', 'db', 'query', `--remote=${ref}`, '--yes', '-o', 'json', '-f', file],
      { cwd: root, encoding: 'utf8', shell: true },
    );
    if (r.status !== 0) {
      console.error(label, 'failed');
      console.error(r.stdout || '');
      console.error(r.stderr || '');
      process.exit(r.status || 1);
    }
    console.log(label, 'ok');
    const out = (r.stdout || '').trim();
    if (out) console.log(out);
    return out;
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
    const parsed = JSON.parse(stdout);
    return Array.isArray(parsed?.rows) ? parsed.rows : [];
  } catch {
    return [];
  }
}

async function sb(pathname, init = {}) {
  const res = await fetch(`${supabaseUrl.replace(/\/$/, '')}${pathname}`, {
    ...init,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, json };
}

const pickSql = `
select id::text as id, slug, nombre
from public.comercios
where slug is not null and btrim(slug) <> ''
order by updated_at desc nulls last, id
limit 5;
`;

const pickOut = runQuery(pickSql, 'pick_commerces');
const commerces = parseRows(pickOut);
if (!commerces.length) {
  console.error('No preview commerces with slug');
  process.exit(1);
}

const target = commerces[0];
console.log(
  JSON.stringify({
    targetId: target.id,
    slug: target.slug,
    nombre: target.nombre,
  }),
);

const setSpaSql = `
update public.comercios
set
  assistant_operation_template = 'spa',
  assistant_custom_instructions = 'Habla con calma. Ofrece masajes y ayuda a solicitar cita por WhatsApp sin confirmarla.',
  assistant_welcome_message = 'Hola, bienvenido a nuestro spa demo.',
  assistant_enabled_components = '["business_info","catalog","hours","whatsapp","human_contact","appointment_request"]'::jsonb
where id = '${target.id}'::uuid
returning id::text as id, assistant_operation_template, assistant_welcome_message;
`;
runQuery(setSpaSql, 'set_spa');

const report = {
  previewRef: PREVIEW,
  commerceId: target.id,
  slug: target.slug,
  surfaceGet: null,
  chatPostSpa: null,
  chatPostRestaurant: null,
  restored: false,
  baseUrl: baseUrl || null,
  geminiConfigured: Boolean(geminiKey),
};

async function hitChatGet(identifier) {
  if (!baseUrl) return { skipped: true, reason: 'no_SMOKE_BASE_URL' };
  const url = `${baseUrl.replace(/\/$/, '')}/api/chat/${encodeURIComponent(identifier)}`;
  const res = await fetch(url, { cache: 'no-store' });
  const json = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, json };
}

async function hitChatPost(identifier, text) {
  if (!baseUrl) return { skipped: true, reason: 'no_SMOKE_BASE_URL' };
  const url = `${baseUrl.replace(/\/$/, '')}/api/chat/${encodeURIComponent(identifier)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: text,
      sessionId: `smoke_spa_${Date.now()}`,
    }),
  });
  const json = await res.json().catch(() => null);
  return {
    status: res.status,
    ok: res.ok,
    replyPreview:
      typeof json?.reply === 'string' ? json.reply.slice(0, 180) : null,
    error: json?.error || null,
    templateHint: json?.assistantSurface?.template || null,
  };
}

// Direct DB surface check (always).
const surfaceRead = await sb(
  `/rest/v1/comercios?id=eq.${target.id}&select=assistant_operation_template,assistant_welcome_message,assistant_enabled_components,assistant_custom_instructions`,
);
report.surfaceGet = {
  status: surfaceRead.status,
  template: surfaceRead.json?.[0]?.assistant_operation_template || null,
  welcome: surfaceRead.json?.[0]?.assistant_welcome_message || null,
  hasInstructions: Boolean(
    surfaceRead.json?.[0]?.assistant_custom_instructions,
  ),
  components: surfaceRead.json?.[0]?.assistant_enabled_components || null,
};

if (baseUrl) {
  report.chatGetSpa = await hitChatGet(target.slug || target.id);
  if (geminiKey || bag.CHATBOT_ENABLED === '1') {
    report.chatPostSpa = await hitChatPost(
      target.slug || target.id,
      'Hola, quiero un masaje y solicitar una cita para mañana',
    );
  } else {
    report.chatPostSpa = { skipped: true, reason: 'gemini_or_chatbot_flags_unknown' };
  }
}

// Restore restaurant path
const restoreSql = `
update public.comercios
set
  assistant_operation_template = null,
  assistant_custom_instructions = null,
  assistant_welcome_message = null,
  assistant_enabled_components = null
where id = '${target.id}'::uuid
returning id::text as id, assistant_operation_template;
`;
runQuery(restoreSql, 'restore_restaurant');
report.restored = true;

if (baseUrl) {
  report.chatGetRestaurant = await hitChatGet(target.slug || target.id);
  report.chatPostRestaurant = await hitChatPost(
    target.slug || target.id,
    'Hola, qué pizzas tienen?',
  );
}

const outPath = path.join(siteRoot, 'tmp-spa-chat-preview-smoke.json');
writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
console.log('REPORT_WRITTEN', outPath);
console.log(
  JSON.stringify(
    {
      template: report.surfaceGet.template,
      welcome: report.surfaceGet.welcome,
      hasInstructions: report.surfaceGet.hasInstructions,
      componentsCount: Array.isArray(report.surfaceGet.components)
        ? report.surfaceGet.components.length
        : 0,
      chatGetSpa: report.chatGetSpa?.status || report.chatGetSpa,
      chatPostSpa: report.chatPostSpa,
      chatGetRestaurant: report.chatGetRestaurant?.status || report.chatGetRestaurant,
      chatPostRestaurant: report.chatPostRestaurant,
      restored: report.restored,
    },
    null,
    2,
  ),
);

if (report.surfaceGet.template !== 'spa') {
  console.error('FAIL: spa template not readable after set');
  process.exit(1);
}
console.log('OK: preview spa surface set + restaurant restored');
