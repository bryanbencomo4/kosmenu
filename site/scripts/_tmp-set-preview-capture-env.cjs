/**
 * Set Preview-only capture env without printing the export token.
 * Writes token to a temp file for local sync use, gitignored path.
 */
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const siteDir = path.resolve(__dirname, '..');
const tokenPath = path.join(siteDir, '.qa-capture-export.token.local');
const token = randomBytes(32).toString('base64url');
fs.writeFileSync(tokenPath, token, { encoding: 'utf8', mode: 0o600 });

function addEnv(name, value, sensitive) {
  const args = ['env', 'add', name, 'preview', 'fix/wa-orchestrator-intent-priority', '--yes', '--force'];
  if (sensitive) args.push('--sensitive');
  args.push('--value', value);
  const r = spawnSync('vercel', args, {
    cwd: siteDir,
    encoding: 'utf8',
    shell: true,
    env: process.env,
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  // Never echo value; only status.
  if (r.status !== 0) {
    console.error(`✖ failed setting ${name} (exit ${r.status})`);
    console.error(out.replace(new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '[REDACTED]').slice(0, 400));
    process.exit(r.status || 1);
  }
  console.log(`✔ Preview env set: ${name} (sensitive=${Boolean(sensitive)}; value not printed)`);
}

addEnv('QA_WA_CAPTURE', '1', false);
addEnv('QA_CAPTURE_EXPORT_TOKEN', token, true);

console.log('✔ local token file written (gitignored): site/.qa-capture-export.token.local');
console.log('  (not committed; used only for authorized local export/sync)');
