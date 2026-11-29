#!/usr/bin/env node
/**
 * Read ELMENUXFA1 API Access Token from Windows clipboard, set Vercel Production
 * WASENDER_API_KEY only. Never prints the key. Does not touch other envs/notifications.
 *
 * Usage (repo root):
 *   $env:CONFIRM_WA_ENTRY_SYNC_API_KEY='I_AUTHORIZE_WA_ENTRY_SYNC_API_KEY'
 *   node site/scripts/sync-wasender-api-key-from-clipboard.mjs
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIRM = 'I_AUTHORIZE_WA_ENTRY_SYNC_API_KEY';
if ((process.env.CONFIRM_WA_ENTRY_SYNC_API_KEY || '').trim() !== CONFIRM) {
  console.error(`Refused: set CONFIRM_WA_ENTRY_SYNC_API_KEY=${CONFIRM}`);
  process.exit(1);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const deployDir = path.join(root, 'site/.wa-entry-prod-deploy');
mkdirSync(deployDir, { recursive: true });

const clip = spawnSync(
  'powershell',
  ['-NoProfile', '-Command', 'Get-Clipboard -Raw'],
  { encoding: 'utf8' },
);
const key = String(clip.stdout || '').trim();
if (!key || key.length < 20) {
  console.error(
    JSON.stringify({
      ok: false,
      error: 'clipboard_api_key_missing_or_too_short',
      len: key.length,
    }),
  );
  process.exit(1);
}
if (/https?:\/\//i.test(key) || /\s/.test(key) || key.includes('webhook')) {
  console.error(JSON.stringify({ ok: false, error: 'clipboard_does_not_look_like_api_key' }));
  process.exit(1);
}

const fp = createHash('sha256').update(key).digest('hex').slice(0, 12);
const prefix = key.slice(0, 6);
const suffix = key.slice(-4);

writeFileSync(path.join(deployDir, 'wasender-api-key.local.txt'), `${key}\n`, {
  encoding: 'utf8',
  mode: 0o600,
});

spawnSync('npx', ['vercel', 'env', 'rm', 'WASENDER_API_KEY', 'production', '--yes'], {
  cwd: root,
  encoding: 'utf8',
  shell: true,
});
const add = spawnSync('npx', ['vercel', 'env', 'add', 'WASENDER_API_KEY', 'production'], {
  cwd: root,
  encoding: 'utf8',
  shell: true,
  input: `${key}\n`,
});
if (add.status !== 0) {
  console.error(add.stdout || '');
  console.error(add.stderr || '');
  process.exit(add.status || 1);
}

writeFileSync(
  path.join(deployDir, 'api-key-sync-meta.json'),
  JSON.stringify(
    {
      ok: true,
      at: new Date().toISOString(),
      keyFp: fp,
      prefix,
      suffix,
      source: 'elmenuxfa1_credentials_clipboard',
      session: 'ELMENUXFA1',
      sessionId: 79701,
    },
    null,
    2,
  ),
);
console.log(
  JSON.stringify({
    ok: true,
    keyFp: fp,
    prefix,
    suffix,
    source: 'elmenuxfa1_credentials_clipboard',
  }),
);
