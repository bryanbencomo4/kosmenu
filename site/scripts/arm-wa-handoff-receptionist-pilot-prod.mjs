#!/usr/bin/env node
/**
 * Arm limited WhatsApp Master receptionist pilot on production.
 * Does NOT open Master to the public — only PLATFORM_WA_MASTER_ALLOWLIST_DIGITS.
 *
 *   $env:CONFIRM_WA_HANDOFF_RECEPTIONIST_PILOT='I_AUTHORIZE_WA_HANDOFF_RECEPTIONIST_PILOT_584140821633'
 *   node site/scripts/arm-wa-handoff-receptionist-pilot-prod.mjs
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIRM = 'I_AUTHORIZE_WA_HANDOFF_RECEPTIONIST_PILOT_584140821633';
const PILOT = '584140821633';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');

if ((process.env.CONFIRM_WA_HANDOFF_RECEPTIONIST_PILOT || '').trim() !== CONFIRM) {
  console.error(`Refused: set CONFIRM_WA_HANDOFF_RECEPTIONIST_PILOT=${CONFIRM}`);
  process.exit(1);
}

const forced = [
  'BUSINESS_ASSISTANT_ENABLED=1',
  'NEXT_PUBLIC_BUSINESS_ASSISTANT=1',
  'PLATFORM_WA_MASTER=1',
  'PLATFORM_WA_MASTER_SHADOW=0',
  'PLATFORM_WA_MASTER_RECEPTIONIST=1',
  `PLATFORM_WA_MASTER_ALLOWLIST_DIGITS=${PILOT}`,
  'PLATFORM_WA_MASTER_ALLOW_GEMINI=1',
  'PLATFORM_WA_MASTER_SIMULATE=0',
  'PLATFORM_WA_MASTER_MAX_MONTHLY_REQUESTS=80',
  'PLATFORM_WA_MASTER_MAX_GEMINI_HTTP_PER_TURN=2',
  'PLATFORM_WA_MASTER_MAX_REPLIES=2',
  'PLATFORM_WA_BUSINESS_ASSISTANT_URL=https://app.elmenuxfa.com/asistente',
  'PLATFORM_WA_CONSUMER_URL=https://elmenuxfa.com/asistente?ref=wa',
];

console.log('Arming receptionist pilot + redeploying Next production…');
console.log(`Allowlist digits length=${PILOT.length}; public Master remains closed.`);

const args = ['deploy', '--prod', '--yes'];
for (const line of forced) {
  args.push('--env', line);
  args.push('--build-env', line);
}

const r = spawnSync('npx', ['vercel', ...args], {
  cwd: root,
  encoding: 'utf8',
  shell: true,
  env: process.env,
});

function redact(s) {
  return String(s || '').replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[REDACTED_JWT]');
}
process.stdout.write(redact(r.stdout));
process.stderr.write(redact(r.stderr));
if (r.status !== 0) process.exit(r.status || 1);

const urls = [
  ...new Set((`${r.stdout}\n${r.stderr}`.match(/https:\/\/[a-z0-9-]+\.vercel\.app/gi) || [])),
];
const meta = {
  deployedAt: new Date().toISOString(),
  purpose: 'wa_handoff_receptionist_pilot',
  receptionistEnabled: true,
  masterEnabled: true,
  allowlistDigits: PILOT,
  businessAssistantEnabled: true,
  previousProdHint: 'kosmenu-8p9jarfmv-bryanbencomo4s-projects.vercel.app',
  urls,
};
writeFileSync(
  path.join(root, 'site/.wa-entry-preview-deploy/last-handoff-receptionist-pilot-deploy.json'),
  JSON.stringify(meta, null, 2),
);
console.log('Pilot deploy meta written.', urls.join(', ') || '(parse manually)');
