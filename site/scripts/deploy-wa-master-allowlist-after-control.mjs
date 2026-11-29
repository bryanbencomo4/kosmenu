#!/usr/bin/env node
/**
 * Redeploy with Master ON for allowlist only (after human-control GO).
 * CONFIRM_WA_MASTER_ALLOWLIST_DEPLOY=I_AUTHORIZE_WA_MASTER_ALLOWLIST_584140821633
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIRM = 'I_AUTHORIZE_WA_MASTER_ALLOWLIST_584140821633';
const PILOT = '584140821633';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

if ((process.env.CONFIRM_WA_MASTER_ALLOWLIST_DEPLOY || '').trim() !== CONFIRM) {
  console.error(`Refused: set CONFIRM_WA_MASTER_ALLOWLIST_DEPLOY=${CONFIRM}`);
  process.exit(1);
}

const forced = [
  'BUSINESS_ASSISTANT_ENABLED=1',
  'NEXT_PUBLIC_BUSINESS_ASSISTANT=1',
  'PLATFORM_WA_MASTER=1',
  'PLATFORM_WA_MASTER_PUBLIC=0',
  'PLATFORM_WA_MASTER_RECEPTIONIST=0',
  'PLATFORM_WA_MASTER_SHADOW=0',
  'PLATFORM_WA_MASTER_ALLOW_GEMINI=1',
  'PLATFORM_WA_MASTER_SIMULATE=0',
  `PLATFORM_WA_MASTER_ALLOWLIST_DIGITS=${PILOT}`,
  'PLATFORM_WA_BOT_MUTE=0',
  'PLATFORM_WA_OPERATOR_CONTROL=1',
  'PLATFORM_WA_BUSINESS_ASSISTANT_URL=https://app.elmenuxfa.com/asistente',
  'PLATFORM_WA_CONSUMER_URL=https://elmenuxfa.com/asistente?ref=wa',
];

const args = ['deploy', '--prod', '--yes'];
for (const line of forced) {
  args.push('--env', line, '--build-env', line);
}

console.log('Deploying Master allowlist pilot (control already live)…');
const r = spawnSync('npx', ['vercel', ...args], {
  cwd: root,
  encoding: 'utf8',
  shell: true,
  env: process.env,
});
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
if (r.status !== 0) process.exit(r.status || 1);

const urls = [...new Set((`${r.stdout}\n${r.stderr}`.match(/https:\/\/[a-z0-9-]+\.vercel\.app/gi) || []))];
writeFileSync(
  path.join(root, 'site/.wa-entry-preview-deploy/last-master-allowlist-deploy.json'),
  JSON.stringify({ at: new Date().toISOString(), allowlist: PILOT, urls }, null, 2),
);
console.log('OK', urls.join(', '));
