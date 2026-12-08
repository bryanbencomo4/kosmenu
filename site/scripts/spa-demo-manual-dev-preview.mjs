#!/usr/bin/env node
/**
 * Start Next.js for Spa manual demo against preview QA only.
 * Uses ONLY .env.qa-isolated.local values in process env (overrides .env.local).
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/spa-demo-manual-dev-preview.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_SLUG = 'qa-chatbot-2026-trueno';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const port = Number(process.env.SMOKE_PORT || process.env.PORT || 3063);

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

const snapshotPath = path.join(siteRoot, 'tmp', 'spa-demo-manual-snapshot.json');
let commerceId = '';
if (existsSync(snapshotPath)) {
  try {
    commerceId = JSON.parse(readFileSync(snapshotPath, 'utf8')).commerceId || '';
  } catch {
    /* ignore */
  }
}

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
  // Forward public site base from QA config (no prod fallback inventado aquí).
  SITE_URL: (qaBag.SITE_URL || '').trim(),
  NEXT_PUBLIC_SITE_URL: (qaBag.NEXT_PUBLIC_SITE_URL || '').trim(),
  NEXT_PUBLIC_PUBLIC_SITE_URL: (qaBag.NEXT_PUBLIC_PUBLIC_SITE_URL || '').trim(),
  NEXT_PUBLIC_APP_SITE_URL: (qaBag.NEXT_PUBLIC_APP_SITE_URL || '').trim(),
  GEMINI_API_KEY: (qaBag.GEMINI_API_KEY || '').trim(),
  PORT: String(port),
  CHATBOT_ENABLED: '1',
  CHATBOT_ALLOW_PRODUCTION: '0',
  CHATBOT_REQUIRE_COMMERCE_FLAG: '0',
  CHATBOT_ALLOWED_COMMERCE_IDS: commerceId || (qaBag.CHATBOT_ALLOWED_COMMERCE_IDS || ''),
  CHATBOT_QUOTA_BACKEND: 'memory',
  CHATBOT_SIMULATE_GEMINI: '0',
  CHATBOT_MAX_OUTPUT_TOKENS: '320',
  CHATBOT_TIMEOUT_MS: '30000',
  CHATBOT_STAGING_MODE: '0',
  QA_ISOLATION_MODE: '0',
  CHATBOT_LIVE_HARD_CAPS: '1',
  CHATBOT_LIVE_BUDGET_RESET: '1',
  CHATBOT_LIVE_MAX_GEMINI_CALLS: '20',
  CHATBOT_LIVE_MAX_COST_USD: '0.1',
  CHATBOT_LIVE_BUDGET_FILE: path.join(
    siteRoot,
    'tmp',
    'spa-demo-manual-live-budget.json',
  ),
  // Optional local panel E2E bearer (never for production hosts).
  CHAT_SUPERVISION_MEMORY: (process.env.CHAT_SUPERVISION_MEMORY || '').trim(),
  CHAT_SUPERVISION_E2E_BEARER: (process.env.CHAT_SUPERVISION_E2E_BEARER || '').trim(),
  NEXT_PUBLIC_CHAT_SUPERVISION_E2E_BEARER: (
    process.env.NEXT_PUBLIC_CHAT_SUPERVISION_E2E_BEARER || ''
  ).trim(),
  CHAT_SUPERVISION_E2E_COMERCIO_ID: (
    process.env.CHAT_SUPERVISION_E2E_COMERCIO_ID || ''
  ).trim(),
  CHAT_SUPERVISION_E2E_USER_ID: (
    process.env.CHAT_SUPERVISION_E2E_USER_ID || ''
  ).trim(),
  NODE_ENV: 'development',
};

console.log(
  JSON.stringify({
    host: new URL(supabaseUrl).hostname,
    port,
    slug: QA_SLUG,
    commerceId: commerceId || null,
    panel: `http://127.0.0.1:${port}/panel/asistente${
      commerceId ? `?comercioId=${commerceId}` : ''
    }`,
    chat: `http://127.0.0.1:${port}/v/${QA_SLUG}?chatbot=1`,
  }),
);

const child = spawn(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  // 0.0.0.0 so the host machine / LAN can open the demo (not only the agent sandbox).
  ['next', 'dev', '-p', String(port), '-H', '0.0.0.0'],
  { cwd: siteRoot, env: childEnv, stdio: 'inherit', shell: true },
);

child.on('exit', (code) => process.exit(code ?? 0));
