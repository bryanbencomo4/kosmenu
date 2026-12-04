/** Print Production WA flag presence/membership only. No secret values. */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const probe = path.join(__dirname, '_tmp-prod-wa-flags-inner.cjs');
fs.writeFileSync(
  probe,
  `
const e = process.env;
const list = (k) =>
  String(e[k] || '')
    .split(/[,\\s;]+/)
    .map((x) => x.replace(/\\D/g, ''))
    .filter(Boolean);
const pilot = '584140821633';
const out = {
  VERCEL_ENV: e.VERCEL_ENV || null,
  INBOUND: e.PLATFORM_WA_INBOUND || null,
  ROUTER: e.PLATFORM_WA_ROUTER || null,
  MASTER: e.PLATFORM_WA_MASTER || null,
  MASTER_PUBLIC: e.PLATFORM_WA_MASTER_PUBLIC || null,
  ALLOW_REAL: e.PLATFORM_WA_ALLOW_REAL_WASENDER || null,
  ADAPTER: e.PLATFORM_WA_ADAPTER || null,
  STORE: e.PLATFORM_WA_STORE || null,
  ENFORCE: e.PLATFORM_WA_ENFORCE_ALLOWLIST || null,
  allowlistCount: list('PLATFORM_WA_ALLOWLIST_DIGITS').length,
  allowlistHasPilot: list('PLATFORM_WA_ALLOWLIST_DIGITS').includes(pilot),
  autoReplyCount: list('PLATFORM_WA_AUTO_REPLY_DIGITS').length,
  autoReplyHasPilot: list('PLATFORM_WA_AUTO_REPLY_DIGITS').includes(pilot),
  masterAllowCount: list('PLATFORM_WA_MASTER_ALLOWLIST_DIGITS').length,
  masterAllowHasPilot: list('PLATFORM_WA_MASTER_ALLOWLIST_DIGITS').includes(pilot),
  webhookSecretSet: Boolean((e.PLATFORM_WA_WEBHOOK_SECRET || '').trim()),
  wasenderKeySet: Boolean((e.WASENDER_API_KEY || '').trim()),
  wasenderKeyLen: (e.WASENDER_API_KEY || '').trim().length,
  QA_WA_CAPTURE: e.QA_WA_CAPTURE || null,
  QA_WA_PROD_TEST_CAPTURE: e.QA_WA_PROD_TEST_CAPTURE || null,
  QA_ISOLATION: e.QA_ISOLATION_MODE || null,
  prodRefOk: String(e.PLATFORM_WA_PROD_PROJECT_REF || '').includes('qqhberaayhohxlbbhdyi'),
};
console.log(JSON.stringify(out, null, 2));
`,
);

const r = spawnSync(
  'npx',
  ['vercel', 'env', 'run', '-e', 'production', '--', 'node', probe],
  {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8',
    shell: true,
  },
);
const out = `${r.stdout || ''}\n${r.stderr || ''}`;
const jsonMatch = out.match(/\{[\s\S]*\}\s*$/m);
if (jsonMatch) {
  fs.writeFileSync(
    path.resolve(__dirname, '../../docs/QA/runs/prod-wa-first-real/pre-flags.json'),
    jsonMatch[0],
  );
  console.log(jsonMatch[0]);
} else {
  console.log(out.slice(0, 800));
}
process.exit(r.status === 0 ? 0 : r.status || 1);
