/**
 * Ensure capture env exists on Preview for ALL preview deployments (not only git-branch).
 * Reuses local token file if present; never prints token.
 */
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const siteDir = path.resolve(__dirname, '..');
const tokenPath = path.join(siteDir, '.qa-capture-export.token.local');
let token = '';
if (fs.existsSync(tokenPath)) {
  token = fs.readFileSync(tokenPath, 'utf8').trim();
}
if (!token || token.length < 20) {
  token = randomBytes(32).toString('base64url');
  fs.writeFileSync(tokenPath, token, { encoding: 'utf8', mode: 0o600 });
}

function addEnv(name, value, sensitive) {
  const args = ['env', 'add', name, 'preview', '--yes', '--force'];
  if (sensitive) args.push('--sensitive');
  args.push('--value', value);
  const r = spawnSync('vercel', args, { cwd: siteDir, encoding: 'utf8', shell: true });
  if (r.status !== 0) {
    const scrubbed = `${r.stdout || ''}\n${r.stderr || ''}`.split(value).join('[REDACTED]').slice(0, 500);
    console.error(`✖ ${name} failed`, scrubbed);
    process.exit(r.status || 1);
  }
  console.log(`✔ Preview(all) set ${name} sensitive=${Boolean(sensitive)}`);
}

addEnv('QA_WA_CAPTURE', '1', false);
addEnv('QA_CAPTURE_EXPORT_TOKEN', token, true);
console.log('✔ token file ready at site/.qa-capture-export.token.local (gitignored)');
