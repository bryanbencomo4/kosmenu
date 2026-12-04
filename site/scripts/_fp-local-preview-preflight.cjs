#!/usr/bin/env node
/** Local Preview vs Prod fingerprints only. Never prints secret values. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const fp = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
const PROD = 'qqhberaayhohxlbbhdyi';
const PREVIEW = 'gsfxqzvmyzjjgpigrste';

function parseEnvFile(p) {
  try {
    const t = fs.readFileSync(p, 'utf8');
    const o = {};
    for (const line of t.split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (!m) continue;
      let v = m[2].trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      o[m[1]] = v;
    }
    return o;
  } catch {
    return null;
  }
}

function refFromUrl(u) {
  try {
    const m = new URL(String(u || '')).hostname.match(/^([a-z0-9]+)\.supabase/i);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

const root = path.join(__dirname, '..');
const repo = path.join(root, '..');
const candidates = {
  previewKeys: [path.join(repo, '.env.preview.keys'), path.join(root, '.env.preview.keys')],
  previewLocal: [path.join(repo, '.env.preview.local'), path.join(root, '.env.preview.local')],
  prodLocal: [path.join(root, '.env.local')],
};

function firstExisting(paths) {
  for (const p of paths) {
    if (fs.existsSync(p)) return { path: p, env: parseEnvFile(p) };
  }
  return { path: null, env: null };
}

const previewKeys = firstExisting(candidates.previewKeys);
const previewLocal = firstExisting(candidates.previewLocal);
const prodLocal = firstExisting(candidates.prodLocal);

const previewUrl = (previewLocal.env && previewLocal.env.NEXT_PUBLIC_SUPABASE_URL) || '';
const prodUrl = (prodLocal.env && prodLocal.env.NEXT_PUBLIC_SUPABASE_URL) || '';
const previewService = previewKeys.env && previewKeys.env.SUPABASE_SERVICE_ROLE_KEY;
const prodService = prodLocal.env && prodLocal.env.SUPABASE_SERVICE_ROLE_KEY;
const previewAnon =
  (previewKeys.env && previewKeys.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) ||
  (previewLocal.env && previewLocal.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const prodAnon = prodLocal.env && prodLocal.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

const out = {
  previewUrlRef: refFromUrl(previewUrl),
  isExpectedPreview: refFromUrl(previewUrl) === PREVIEW,
  prodUrlRef: refFromUrl(prodUrl),
  isProductionLocal: refFromUrl(prodUrl) === PROD,
  previewServiceFp: previewService ? fp(previewService) : null,
  prodServiceFp: prodService ? fp(prodService) : null,
  previewAnonFp: previewAnon ? fp(previewAnon) : null,
  prodAnonFp: prodAnon ? fp(prodAnon) : null,
  serviceDistinct: Boolean(previewService && prodService && fp(previewService) !== fp(prodService)),
  anonDistinct: Boolean(previewAnon && prodAnon && fp(previewAnon) !== fp(prodAnon)),
  files: {
    previewKeys: Boolean(previewKeys.path),
    previewLocal: Boolean(previewLocal.path),
    prodLocal: Boolean(prodLocal.path),
    qaUserLocal: fs.existsSync(path.join(root, '.qa-preview-user.local')),
    qaIsolation: fs.existsSync(path.join(root, 'app/api/_lib/qa-isolation.ts')),
  },
  knownTargets: { PREVIEW, PROD },
};

console.log(JSON.stringify(out, null, 2));
