/**
 * Arm Production for limited first-real WhatsApp test (pilot only).
 * Never prints secret values. Reuses local primary Wasender key + webhook secret.
 *
 * CONFIRM_WA_FIRST_REAL=I_AUTHORIZE_WA_FIRST_REAL_PROD
 */
const { spawnSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CONFIRM = 'I_AUTHORIZE_WA_FIRST_REAL_PROD';
if ((process.env.CONFIRM_WA_FIRST_REAL || '').trim() !== CONFIRM) {
  console.error(`Refused: set CONFIRM_WA_FIRST_REAL=${CONFIRM}`);
  process.exit(1);
}

const root = path.resolve(__dirname, '../..');
const site = path.resolve(__dirname, '..');
const deployDir = path.join(site, '.wa-entry-prod-deploy');
const pilot = '584140821633';
const keyFile = path.join(deployDir, 'wasender-api-key.local.txt');
const secretFile = path.join(deployDir, 'webhook-secret.local.txt');
const exportTokenFile = path.join(site, '.qa-capture-export.token.prod.local');

function fp(v) {
  return createHash('sha256').update(String(v)).digest('hex').slice(0, 12);
}

function setEnv(key, value) {
  spawnSync('npx', ['vercel', 'env', 'rm', key, 'production', '--yes'], {
    cwd: root,
    encoding: 'utf8',
    shell: true,
  });
  const add = spawnSync('npx', ['vercel', 'env', 'add', key, 'production'], {
    cwd: root,
    encoding: 'utf8',
    shell: true,
    input: `${value}\n`,
  });
  if (add.status !== 0) {
    console.error(`✖ failed set ${key}`);
    process.exit(add.status || 1);
  }
  if (/SECRET|TOKEN|KEY/i.test(key)) {
    console.log(`set ${key} fp=${fp(value)} len=${String(value).length}`);
  } else {
    console.log(`set ${key}=${value}`);
  }
}

const apiKey = fs.existsSync(keyFile) ? fs.readFileSync(keyFile, 'utf8').trim() : '';
const webhookSecret = fs.existsSync(secretFile)
  ? fs.readFileSync(secretFile, 'utf8').trim()
  : '';
if (!apiKey || apiKey.length < 20) {
  console.error('✖ missing primary WASENDER_API_KEY local file');
  process.exit(1);
}
if (!webhookSecret || webhookSecret.length < 16) {
  console.error('✖ missing PLATFORM_WA_WEBHOOK_SECRET local file');
  process.exit(1);
}

let exportToken = '';
if (fs.existsSync(exportTokenFile)) {
  exportToken = fs.readFileSync(exportTokenFile, 'utf8').trim();
}
if (!exportToken || exportToken.length < 24) {
  exportToken = randomBytes(32).toString('base64url');
  fs.writeFileSync(exportTokenFile, `${exportToken}\n`, { encoding: 'utf8', mode: 0o600 });
}

const vars = {
  PLATFORM_WA_INBOUND: '1',
  PLATFORM_WA_ROUTER: '1',
  PLATFORM_WA_MASTER: '1',
  PLATFORM_WA_MASTER_PUBLIC: '0',
  PLATFORM_WA_MASTER_ROUTER: '0',
  PLATFORM_WA_ADAPTER: 'wasender',
  PLATFORM_WA_STORE: 'supabase',
  PLATFORM_WA_ALLOW_REAL_WASENDER: '1',
  PLATFORM_WA_ENFORCE_ALLOWLIST: '1',
  PLATFORM_WA_ALLOWLIST_DIGITS: pilot,
  PLATFORM_WA_AUTO_REPLY_DIGITS: pilot,
  PLATFORM_WA_MASTER_ALLOWLIST_DIGITS: pilot,
  PLATFORM_WA_PROD_PROJECT_REF: 'qqhberaayhohxlbbhdyi',
  WASENDER_API_KEY: apiKey,
  PLATFORM_WA_WEBHOOK_SECRET: webhookSecret,
  QA_WA_CAPTURE: '1',
  QA_WA_PROD_TEST_CAPTURE: '1',
  QA_WA_CAPTURE_DIGITS: pilot,
  QA_CAPTURE_EXPORT_TOKEN: exportToken,
};

for (const [k, v] of Object.entries(vars)) setEnv(k, v);

const meta = {
  at: new Date().toISOString(),
  mode: 'first_real_prod_pilot',
  pilot,
  inbound: '1',
  router: '1',
  master: '1',
  allowReal: '1',
  enforceAllowlist: '1',
  adapter: 'wasender',
  store: 'supabase',
  prodTestCapture: '1',
  wasenderKeyFp: fp(apiKey),
  webhookSecretFp: fp(webhookSecret),
  exportTokenFp: fp(exportToken),
  preDeployId: 'dpl_5EA5J4HyVDTXwMv5ogt7mmZuWQFj',
  rollbackNote:
    'PLATFORM_WA_INBOUND=0 PLATFORM_WA_ROUTER=0 PLATFORM_WA_ALLOW_REAL_WASENDER=0 PLATFORM_WA_MASTER=0 QA_WA_PROD_TEST_CAPTURE=0 then vercel rollback if needed',
};
fs.writeFileSync(
  path.join(root, 'docs/QA/runs/prod-wa-first-real/arm-meta.json'),
  JSON.stringify(meta, null, 2),
);
console.log('✔ Production env armed for pilot-only first real test');
console.log(JSON.stringify({ pilot, wasenderKeyFp: meta.wasenderKeyFp, exportTokenFp: meta.exportTokenFp }));
