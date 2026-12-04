/**
 * Probe two auth layers on Preview export. Never prints secrets.
 * 1) bare fetch (SSO should block)
 * 2) bypass header + no export token
 * 3) bypass + wrong export token
 * 4) bypass + correct export token
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const site = path.resolve(__dirname, '..');
const base = (process.argv[2] || '').replace(/\/$/, '');
if (!base) {
  console.error('usage: node _tmp-probe-export-sso.cjs <preview-origin>');
  process.exit(2);
}

function readLine(file, key) {
  const raw = fs.readFileSync(file, 'utf8');
  if (!key) return raw.trim();
  const line = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim() : '';
}

const token = readLine(path.join(site, '.qa-capture-export.token.local'), '');
const bypass = readLine(
  path.join(site, '.wa-entry-preview-deploy', 'vercel-protection-bypass.env'),
  'VERCEL_AUTOMATION_BYPASS_SECRET',
);
const fp = (v) => createHash('sha256').update(v).digest('hex').slice(0, 12);
const endpoint = `${base}/api/wa-entry/qa-captures?limit=20`;

async function hit(label, headers) {
  const res = await fetch(endpoint, { headers, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  const safe = text.split(token).join('[REDACTED]').split(bypass).join('[REDACTED]');
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* html / sso */
  }
  const captures = Array.isArray(json?.captures) ? json.captures : [];
  const blob = JSON.stringify(captures);
  return {
    label,
    http: res.status,
    contentType: res.headers.get('content-type') || '',
    // Vercel may return HTML challenge OR JSON {"message":"Protected deployment","code":"401"}
    looksLikeSsoBlock:
      res.status === 401 &&
      ((!json && /<html|vercel authentication|sso/i.test(safe)) ||
        json?.message === 'Protected deployment' ||
        json?.code === '401' ||
        /Protected deployment/i.test(safe)),
    error: json?.error || null,
    ok: json?.ok === true,
    count: json?.count ?? null,
    captureIds: captures.map((c) => c.captureId),
    hasPhoneLike: /\d{10,}/.test(blob),
    hasEmail: /@/.test(blob),
    retentionDays: json?.retentionDays ?? null,
  };
}

(async () => {
  const bare = await hit('bare', { accept: 'application/json' });
  const noTok = await hit('bypass_no_export_token', {
    accept: 'application/json',
    'x-vercel-protection-bypass': bypass,
  });
  const bad = await hit('bypass_bad_export_token', {
    accept: 'application/json',
    'x-vercel-protection-bypass': bypass,
    'x-qa-capture-token': 'wrong-token-value-xxxxxxxx',
  });
  const good = await hit('bypass_good_export_token', {
    accept: 'application/json',
    'x-vercel-protection-bypass': bypass,
    'x-qa-capture-token': token,
  });
  const evidence = {
    at: new Date().toISOString(),
    host: new URL(base).hostname,
    ssoDisabled: false,
    bypassFingerprint: fp(bypass),
    tokenLen: token.length,
    bare,
    noToken: { http: noTok.http, error: noTok.error, looksLikeSsoBlock: noTok.looksLikeSsoBlock },
    badToken: { http: bad.http, error: bad.error },
    goodToken: {
      http: good.http,
      ok: good.ok,
      count: good.count,
      captureIds: good.captureIds,
      hasPhoneLike: good.hasPhoneLike,
      hasEmail: good.hasEmail,
      retentionDays: good.retentionDays,
    },
    layersOk:
      bare.looksLikeSsoBlock &&
      noTok.http === 401 &&
      noTok.error === 'unauthorized' &&
      bad.http === 401 &&
      good.http === 200 &&
      good.ok === true &&
      good.hasPhoneLike === false &&
      good.hasEmail === false,
  };
  const out = path.join(root, 'docs/QA/runs/preview-export-sso-probe.json');
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  process.exit(evidence.layersOk ? 0 : 1);
})().catch((err) => {
  console.error('✖', err instanceof Error ? err.message : 'probe failed');
  process.exit(1);
});
