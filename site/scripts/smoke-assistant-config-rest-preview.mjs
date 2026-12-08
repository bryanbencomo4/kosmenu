#!/usr/bin/env node
/**
 * Preview REST smoke: read/write assistant_* via PostgREST (same path the panel API uses).
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/smoke-assistant-config-rest-preview.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_SLUG = 'qa-chatbot-2026-trueno';
const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW=1');
  process.exit(1);
}

function loadEnv(file, bag) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 1) continue;
    let v = t.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
    bag[t.slice(0, i).trim()] = v;
  }
}

const env = {};
loadEnv(path.join(siteRoot, '.env.qa-isolated.local'), env);
const url = (env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
const key = env.SUPABASE_SERVICE_ROLE_KEY || '';
if (!url.includes(PREVIEW) || url.includes(PROD) || !key) {
  console.error('Refused: preview URL/key missing');
  process.exit(1);
}

async function sb(pathname, init = {}) {
  const res = await fetch(`${url}${pathname}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {}),
    },
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, ok: res.ok, json };
}

const found = await sb(
  `/rest/v1/comercios?slug=eq.${encodeURIComponent(QA_SLUG)}&select=id,slug,assistant_operation_template,assistant_custom_instructions,assistant_welcome_message,assistant_enabled_components`,
);
if (!found.ok || !Array.isArray(found.json) || !found.json[0]) {
  console.error('FAIL find commerce', found.status, found.json);
  process.exit(1);
}
const row = found.json[0];
console.log('found', row.id, row.slug, 'template_before=', row.assistant_operation_template);

const patch = await sb(`/rest/v1/comercios?id=eq.${row.id}`, {
  method: 'PATCH',
  body: JSON.stringify({
    assistant_operation_template: 'spa',
    assistant_custom_instructions: 'REST_SMOKE_OWNER_PROMPT',
    assistant_welcome_message: 'Bienvenida spa rest smoke',
    assistant_enabled_components: [
      'business_info',
      'catalog',
      'appointment_request',
      'whatsapp',
    ],
  }),
});
if (!patch.ok) {
  console.error('FAIL patch spa', patch.status, patch.json);
  process.exit(1);
}
const after = patch.json?.[0] || {};
console.log('after_spa', {
  template: after.assistant_operation_template,
  welcome: after.assistant_welcome_message,
  instructions: after.assistant_custom_instructions,
  components: after.assistant_enabled_components,
});

if (after.assistant_operation_template !== 'spa') {
  console.error('FAIL template not spa — PostgREST may need schema reload');
  process.exit(1);
}
if (after.assistant_custom_instructions !== 'REST_SMOKE_OWNER_PROMPT') {
  console.error('FAIL instructions not saved');
  process.exit(1);
}

const restore = await sb(`/rest/v1/comercios?id=eq.${row.id}`, {
  method: 'PATCH',
  body: JSON.stringify({
    assistant_operation_template: null,
    assistant_custom_instructions: null,
    assistant_welcome_message: null,
    assistant_enabled_components: null,
  }),
});
if (!restore.ok) {
  console.error('FAIL restore restaurant', restore.status, restore.json);
  process.exit(1);
}
console.log('restored_template', restore.json?.[0]?.assistant_operation_template);
console.log('OK: preview REST save Spa + restore restaurant');
