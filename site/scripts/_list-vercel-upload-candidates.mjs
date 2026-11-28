#!/usr/bin/env node
/**
 * Approximate the file set `vercel deploy` would upload from site/.
 * Uses ignore matching similar to Vercel (gitignore + .vercelignore).
 * Never prints file contents — paths only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ignore from 'ignore';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outArg = process.argv.find((a) => a.startsWith('--out='));
const outPath = outArg
  ? path.resolve(outArg.slice('--out='.length))
  : path.resolve(root, '../docs/QA/predeploy-upload-manifest.json');

function readIgnoreFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

const ig = ignore();
ig.add(readIgnoreFile(path.join(root, '.gitignore')));
ig.add(readIgnoreFile(path.join(root, '.vercelignore')));
// Also honor a few root-repo patterns that protect site/ when present in parent gitignore
const parentGitignore = readIgnoreFile(path.join(root, '..', '.gitignore'));
for (const line of parentGitignore.split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  if (t.startsWith('/site/')) ig.add(t.slice('/site/'.length));
  else if (t.startsWith('site/')) ig.add(t.slice('site/'.length));
  else if (t.startsWith('.tmp') || t.startsWith('.env') || t.includes('*.env')) ig.add(t);
}

const SECRET_NAME_RE =
  /(^|\/)(\.env|\.env\.|\.qa-preview-user\.local|\.env\.gemini-test\.local)|\.pem$|credentials\.json$|service_role|secret/i;

const alwaysExcludeDirs = new Set([
  '.git',
  'node_modules',
  '.next',
  '.vercel',
  '.data',
  '.tmp',
]);

/** @type {string[]} */
const included = [];
/** @type {string[]} */
const excludedSecretsHit = [];
/** @type {string[]} */
const excludedOther = [];

function walk(relDir = '') {
  const abs = path.join(root, relDir);
  let entries;
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
    const relPosix = rel.replace(/\\/g, '/');
    if (alwaysExcludeDirs.has(ent.name) || ent.name.startsWith('.tmp-')) {
      excludedOther.push(relPosix + (ent.isDirectory() ? '/' : ''));
      continue;
    }
    if (ig.ignores(relPosix) || (ent.isDirectory() && ig.ignores(relPosix + '/'))) {
      if (SECRET_NAME_RE.test(relPosix)) excludedSecretsHit.push(relPosix);
      else excludedOther.push(relPosix + (ent.isDirectory() ? '/' : ''));
      continue;
    }
    if (ent.isDirectory()) {
      walk(relPosix);
      continue;
    }
    if (SECRET_NAME_RE.test(relPosix)) {
      excludedSecretsHit.push(relPosix);
      continue;
    }
    included.push(relPosix);
  }
}

walk('');

included.sort();
const byTop = {};
for (const p of included) {
  const top = p.split('/')[0];
  byTop[top] = (byTop[top] || 0) + 1;
}

const secretsStillPresentOnDisk = [
  '.env.local',
  '.env.gemini-test.local',
  '.qa-preview-user.local',
  '.env.staging.local',
  '.env.qa.local',
  '.env.qa-isolated.local',
  '.env.preview.check',
  '.env.production.ledger-deploy',
  '.env.production.smoke',
].filter((f) => fs.existsSync(path.join(root, f)));

const secretsInUpload = included.filter((p) => SECRET_NAME_RE.test(p));

const manifest = {
  at: new Date().toISOString(),
  root: 'site/',
  note: 'Approximate upload set for vercel deploy from site/ (gitignore + .vercelignore). Not a Vercel API dry-run.',
  counts: {
    includedFiles: included.length,
    excludedSecretNamed: excludedSecretsHit.length,
    secretsOnDisk: secretsStillPresentOnDisk.length,
    secretsInUploadSet: secretsInUpload.length,
  },
  secretsOnDiskButExcluded: secretsStillPresentOnDisk,
  secretsInUploadSet: secretsInUpload,
  includedByTopLevel: byTop,
  // Cap path dump for readability; full list in separate key if small enough
  includedSampleFirst80: included.slice(0, 80),
  includedAll: included.length <= 4000 ? included : included.slice(0, 4000),
  previewNecessaryHints: {
    isolation: included.filter((p) => p.includes('qa-isolation')),
    businessAssistant: included.filter((p) => p.startsWith('app/api/asistente-negocio/') || p.startsWith('app/asistente-negocio/') || p.includes('business-assistant')),
    discovery: included.filter((p) => p.startsWith('app/api/asistente/') || p.startsWith('app/asistente/') || p.includes('discovery-assistant')),
    commerceChat: included.filter((p) => p.startsWith('app/api/chat/') || p.includes('chatbot-preview')),
  },
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2));
console.log(
  JSON.stringify(
    {
      outPath,
      includedFiles: included.length,
      secretsOnDisk: secretsStillPresentOnDisk,
      secretsInUploadSet: secretsInUpload,
      includedByTopLevel: byTop,
      isolationPresent: manifest.previewNecessaryHints.isolation,
    },
    null,
    2,
  ),
);
