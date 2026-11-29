/**
 * Validate export endpoint: no token / bad token / good token.
 * Token read from gitignored local file; never printed.
 * Invokes vercel via node+vc.js so Windows keeps --header intact.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const dep = process.argv[2];
if (!dep) {
  console.error('usage: node _tmp-validate-capture-export.cjs <deployment-host>');
  process.exit(2);
}
const tokenPath = path.join(__dirname, '..', '.qa-capture-export.token.local');
if (!fs.existsSync(tokenPath)) {
  console.error('✖ missing site/.qa-capture-export.token.local');
  process.exit(2);
}
const token = fs.readFileSync(tokenPath, 'utf8').trim();
const outDir = path.resolve(__dirname, '../../docs/QA/runs/preview-capture-export-validate');
fs.mkdirSync(outDir, { recursive: true });
const siteDir = path.resolve(__dirname, '..');

const vercelJs = path.join(
  process.env.APPDATA || '',
  // fallback: nvm global
  'npm',
  'node_modules',
  'vercel',
  'dist',
  'vc.js',
);
const nvmVercelJs = 'C:\\nvm4w\\nodejs\\node_modules\\vercel\\dist\\vc.js';
const vcPath = fs.existsSync(nvmVercelJs)
  ? nvmVercelJs
  : fs.existsSync(vercelJs)
    ? vercelJs
    : null;
if (!vcPath) {
  console.error('✖ vercel vc.js not found');
  process.exit(2);
}

function curl(label, headerValue) {
  const body = path.join(outDir, `${label}.body`);
  const hdrFile = path.join(outDir, `${label}.headers`);
  try {
    fs.unlinkSync(body);
  } catch {
    /* ignore */
  }
  try {
    fs.unlinkSync(hdrFile);
  } catch {
    /* ignore */
  }
  const args = [
    vcPath,
    'curl',
    '/api/wa-entry/qa-captures',
    '--deployment',
    dep,
    '--yes',
    '--',
    '-sS',
    '-D',
    hdrFile,
    '-o',
    body,
    '-w',
    '%{http_code}',
  ];
  if (headerValue) {
    args.push('--header', `x-qa-capture-token: ${headerValue}`);
  }
  const r = spawnSync(process.execPath, args, {
    encoding: 'utf8',
    shell: false,
    cwd: siteDir,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  const combined = `${r.stdout || ''}\n${r.stderr || ''}`;
  let code = null;
  try {
    const hdrRaw = fs.readFileSync(hdrFile, 'utf8');
    const m = hdrRaw.match(/HTTP\/[\d.]+\s+(\d{3})/i);
    if (m) code = m[1];
  } catch {
    /* ignore */
  }
  if (!code) {
    const m = combined.match(/(\d{3})\s*$/m);
    code = m ? m[1] : `exit_${r.status}`;
  }
  let json = null;
  let snip = '';
  try {
    const raw = fs.readFileSync(body, 'utf8');
    snip = raw.slice(0, 180).replace(/\s+/g, ' ');
    json = JSON.parse(raw);
  } catch {
    /* ignore */
  }
  snip = snip.split(token).join('[REDACTED]');
  return {
    label,
    code,
    snip,
    json,
    status: r.status,
    errHint: String(r.stderr || '')
      .split(token)
      .join('[REDACTED]')
      .slice(0, 240),
  };
}

const none = curl('no_token', null);
const bad = curl('bad_token', 'wrong-token-value-xxxxxxxx');
const ok = curl('good_token', token);

const captures = Array.isArray(ok.json?.captures) ? ok.json.captures : [];
const evidence = {
  at: new Date().toISOString(),
  deployment: dep,
  noToken: { code: none.code, error: none.json?.error || null },
  badToken: { code: bad.code, error: bad.json?.error || null },
  goodToken: {
    code: ok.code,
    ok: ok.json?.ok === true,
    count: ok.json?.count ?? captures.length,
    captureIds: captures.map((c) => c.captureId).slice(0, 10),
    assistants: [...new Set(captures.map((c) => c.assistant))],
    hasPhoneLike: captures.some((c) => /\d{10,}/.test(JSON.stringify(c))),
    hasEmail: captures.some((c) => /@/.test(JSON.stringify(c))),
    retentionDays: ok.json?.retentionDays ?? null,
  },
};

evidence.pass =
  String(none.code) === '401' &&
  String(bad.code) === '401' &&
  String(ok.code) === '200' &&
  evidence.goodToken.ok === true &&
  evidence.goodToken.hasPhoneLike === false &&
  evidence.goodToken.hasEmail === false;

fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence, null, 2));
if (!evidence.pass) {
  console.error(
    JSON.stringify({
      noneStatus: none.status,
      badStatus: bad.status,
      okStatus: ok.status,
      noneErr: none.errHint,
      badErr: bad.errHint,
      okErr: ok.errHint,
      noneSnip: none.snip,
      badSnip: bad.snip,
      okSnip: ok.snip,
    }),
  );
}
process.exit(evidence.pass ? 0 : 1);
