#!/usr/bin/env node
/**
 * Read webhook secret from Windows clipboard, set Vercel Production
 * PLATFORM_WA_WEBHOOK_SECRET, and save locally (gitignored). Never prints secret.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIRM = 'I_AUTHORIZE_WA_ENTRY_SYNC_SECRET';
if ((process.env.CONFIRM_WA_ENTRY_SYNC_SECRET || '').trim() !== CONFIRM) {
  console.error(`Refused: set CONFIRM_WA_ENTRY_SYNC_SECRET=${CONFIRM}`);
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
const secret = String(clip.stdout || '').trim();
if (!secret || secret.length < 16) {
  console.error(
    JSON.stringify({
      ok: false,
      error: 'clipboard_secret_missing_or_too_short',
      len: secret.length,
    }),
  );
  process.exit(1);
}
if (/https?:\/\//i.test(secret) || secret.includes(' ')) {
  console.error(JSON.stringify({ ok: false, error: 'clipboard_does_not_look_like_secret' }));
  process.exit(1);
}

const fp = createHash('sha256').update(secret).digest('hex').slice(0, 12);
writeFileSync(path.join(deployDir, 'webhook-secret.local.txt'), `${secret}\n`, {
  encoding: 'utf8',
  mode: 0o600,
});

spawnSync('npx', ['vercel', 'env', 'rm', 'PLATFORM_WA_WEBHOOK_SECRET', 'production', '--yes'], {
  cwd: root,
  encoding: 'utf8',
  shell: true,
});
const add = spawnSync(
  'npx',
  ['vercel', 'env', 'add', 'PLATFORM_WA_WEBHOOK_SECRET', 'production'],
  { cwd: root, encoding: 'utf8', shell: true, input: `${secret}\n` },
);
if (add.status !== 0) {
  console.error(add.stdout || '');
  console.error(add.stderr || '');
  process.exit(add.status || 1);
}

writeFileSync(
  path.join(deployDir, 'secret-sync-meta.json'),
  JSON.stringify(
    {
      ok: true,
      at: new Date().toISOString(),
      secretFp: fp,
      source: 'wasender_clipboard',
    },
    null,
    2,
  ),
);
console.log(JSON.stringify({ ok: true, secretFp: fp, source: 'wasender_clipboard' }));
