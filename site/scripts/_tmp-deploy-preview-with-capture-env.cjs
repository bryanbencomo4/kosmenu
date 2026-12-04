/**
 * Redeploy Preview with runtime capture env (token never printed / scrubbed from logs).
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const siteDir = path.resolve(__dirname, '..');
const tokenPath = path.join(siteDir, '.qa-capture-export.token.local');
if (!fs.existsSync(tokenPath)) {
  console.error('✖ missing token file');
  process.exit(2);
}
const token = fs.readFileSync(tokenPath, 'utf8').trim();

const args = [
  'deploy',
  '--yes',
  '--target',
  'preview',
  '-e',
  'QA_WA_CAPTURE=1',
  '-e',
  `QA_CAPTURE_EXPORT_TOKEN=${token}`,
  '-e',
  'PLATFORM_WA_INBOUND=0',
  '-e',
  'PLATFORM_WA_MASTER=0',
  '-e',
  'PLATFORM_WA_MASTER_ROUTER=0',
  '-e',
  'PLATFORM_WA_ALLOW_REAL_WASENDER=0',
];

const r = spawnSync('vercel', args, {
  cwd: root,
  encoding: 'utf8',
  shell: true,
  maxBuffer: 20 * 1024 * 1024,
});

function scrub(s) {
  return String(s || '').split(token).join('[REDACTED_TOKEN]');
}

const out = scrub(`${r.stdout || ''}\n${r.stderr || ''}`);
const logPath = path.join(root, 'docs', '_preview-redeploy-capture-runtime-env.log');
fs.writeFileSync(logPath, out);

const mUrl = out.match(/https:\/\/kosmenu-[a-z0-9]+-bryanbencomo4s-projects\.vercel\.app/);
const mId = out.match(/dpl_[A-Za-z0-9]+/);
const ready = /readyState": "READY"|Deployment .+ ready/i.test(out);

console.log(ready ? '✔ READY' : '✖ not ready');
console.log('url=', mUrl ? mUrl[0] : 'unknown');
console.log('id=', mId ? mId[0] : 'unknown');
console.log('log=', path.relative(root, logPath).replace(/\\/g, '/'), '(token scrubbed)');
process.exit(ready && r.status === 0 ? 0 : r.status || 1);
