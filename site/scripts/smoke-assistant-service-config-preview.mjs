#!/usr/bin/env node
/**
 * Smoke: persist Spa config on Preview, then restore restaurant defaults.
 * Refuses production. Requires CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW=1.
 *
 *   $env:CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW='1'
 *   node site/scripts/smoke-assistant-service-config-preview.mjs
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const PROD = 'qqhberaayhohxlbbhdyi';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');

if (process.env.CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW !== '1') {
  console.error('Refused: set CONFIRM_ASSISTANT_SERVICE_CONFIG_PREVIEW=1');
  process.exit(1);
}

const ref = (process.env.PLATFORM_WA_PREVIEW_PROJECT_REF || PREVIEW).trim();
if (ref !== PREVIEW || ref.includes(PROD)) {
  console.error(`Refused: preview ref must be ${PREVIEW} (got ${ref})`);
  process.exit(1);
}

function runQuery(sqlText, label) {
  const dir = mkdtempSync(path.join(tmpdir(), 'assistant-cfg-smoke-'));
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
    if ((r.stdout || '').trim()) console.log(r.stdout.trim());
    return r.stdout;
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

const smokeSql = `
do $$
declare
  cid uuid;
  got_template text;
  got_instructions text;
  got_components jsonb;
begin
  select id into cid from public.comercios order by created_at nulls last, id limit 1;
  if cid is null then
    raise exception 'no comercios rows in preview';
  end if;

  update public.comercios
  set
    assistant_operation_template = 'spa',
    assistant_custom_instructions = 'SMOKE_OWNER_PROMPT_SPA_DEMO',
    assistant_welcome_message = 'Bienvenido smoke spa',
    assistant_enabled_components = '["business_info","catalog","appointment_request","whatsapp"]'::jsonb
  where id = cid;

  select
    assistant_operation_template,
    assistant_custom_instructions,
    assistant_enabled_components
  into got_template, got_instructions, got_components
  from public.comercios
  where id = cid;

  if got_template is distinct from 'spa' then
    raise exception 'template not persisted: %', got_template;
  end if;
  if got_instructions is distinct from 'SMOKE_OWNER_PROMPT_SPA_DEMO' then
    raise exception 'instructions not persisted';
  end if;
  if got_components is null or jsonb_typeof(got_components) <> 'array' then
    raise exception 'components not persisted';
  end if;

  -- Restore restaurant path (NULL fields = classic food chatbot).
  update public.comercios
  set
    assistant_operation_template = null,
    assistant_custom_instructions = null,
    assistant_welcome_message = null,
    assistant_enabled_components = null
  where id = cid;
end $$;

select 'spa_save_and_restaurant_restore_ok' as status;
`;

console.log(`Smoking Spa save + restaurant restore on Preview ${ref}`);
runQuery(smokeSql, 'save_smoke');
console.log('OK: Preview Spa config save/restore smoke passed. Production untouched.');
