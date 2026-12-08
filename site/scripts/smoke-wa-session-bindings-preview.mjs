#!/usr/bin/env node
/**
 * Preview REST smoke: upsert/delete comercio_wa_session_bindings for QA Spa.
 * Does NOT enable wa_web_invite, does NOT send WhatsApp.
 *
 *   $env:CONFIRM_WA_SESSION_BINDINGS_PREVIEW='1'
 *   node site/scripts/smoke-wa-session-bindings-preview.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const QA_SLUG = 'qa-chatbot-2026-trueno';
const SMOKE_SESSION = 'ELMENUXFA1-SMOKE-SPA-BIND';
const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (process.env.CONFIRM_WA_SESSION_BINDINGS_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_WA_SESSION_BINDINGS_PREVIEW=1');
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
  `/rest/v1/comercios?slug=eq.${encodeURIComponent(QA_SLUG)}&select=id,slug,assistant_operation_template,assistant_enabled_components`,
);
if (!found.ok || !Array.isArray(found.json) || !found.json[0]) {
  console.error('FAIL find commerce', found.status, found.json);
  process.exit(1);
}
const row = found.json[0];
const comps = Array.isArray(row.assistant_enabled_components)
  ? row.assistant_enabled_components
  : [];
console.log('found', row.id, row.slug, 'template=', row.assistant_operation_template);
console.log('wa_web_invite_enabled=', comps.includes('wa_web_invite'));

const upsert = await sb(`/rest/v1/comercio_wa_session_bindings`, {
  method: 'POST',
  headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
  body: JSON.stringify({
    comercio_id: row.id,
    wasender_session_id: SMOKE_SESSION,
    receptor_digits: null,
    updated_at: new Date().toISOString(),
  }),
});
if (!upsert.ok) {
  console.error('FAIL upsert binding', upsert.status, upsert.json);
  process.exit(1);
}
console.log('upsert ok', upsert.json?.[0] || upsert.json);

const bySession = await sb(
  `/rest/v1/comercio_wa_session_bindings?wasender_session_id=eq.${encodeURIComponent(SMOKE_SESSION)}&select=comercio_id,wasender_session_id`,
);
if (
  !bySession.ok ||
  !Array.isArray(bySession.json) ||
  !bySession.json[0] ||
  bySession.json[0].comercio_id !== row.id
) {
  console.error('FAIL resolve by session', bySession.status, bySession.json);
  process.exit(1);
}
console.log('resolve_by_session ok');

const del = await sb(
  `/rest/v1/comercio_wa_session_bindings?comercio_id=eq.${row.id}`,
  { method: 'DELETE' },
);
if (!del.ok && del.status !== 204) {
  console.error('FAIL delete binding', del.status, del.json);
  process.exit(1);
}
console.log('delete ok');
console.log(
  'OK: wa session binding smoke (preview). Invite flag left as-is; no WhatsApp sent.',
);
