#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const repo = path.resolve(__dirname, '../..');
const manifest = JSON.parse(
  fs.readFileSync(path.join(repo, 'docs/QA/predeploy-upload-manifest.json'), 'utf8'),
);

const wt = execSync('git status -u --porcelain=v1 -- site/', {
  cwd: repo,
  encoding: 'utf8',
})
  .trim()
  .split(/\n/)
  .filter(Boolean);

function bucketFor(file) {
  if (
    /promptfoo|tests\/qa-matrix|tests\/real-gemini|scripts\/qa-|scripts\/_fp-|scripts\/_list-|scripts\/_classify-|scripts\/_debug|scripts\/_tmp|scripts\/tmp_|scripts\/sync-wasender|scripts\/arm-wa|scripts\/deploy-wa|scripts\/_trueno|scripts\/_gemini-prod|scripts\/_ledger-prod|scripts\/_prod-|scripts\/discovery-.*prod|scripts\/discovery-ledger|scripts\/provision-|scripts\/attach-|scripts\/download-|scripts\/wa-router-preflight/.test(
      file,
    )
  ) {
    return 'lab-only-exclude-from-upload';
  }
  if (/wa-master\/_lib\/router|wa-master\/_lib\/security/.test(file)) {
    return 'dormant-code-ships-router-off';
  }
  if (/h[2-6].*dry-run|h6a-order-shortlink/.test(file)) {
    return 'dry-run-libs-ship-ok';
  }
  return 'preview-runtime';
}

const by = {};
for (const line of wt) {
  const file = line.slice(3).replace(/^"|"$/g, '');
  const bucket = bucketFor(file);
  (by[bucket] ??= []).push(file);
}
for (const k of Object.keys(by)) by[k].sort();

const out = {
  at: new Date().toISOString(),
  uploadFiles: manifest.counts.includedFiles,
  secretsInUpload: manifest.secretsInUploadSet.length,
  counts: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.length])),
  buckets: by,
};

fs.writeFileSync(
  path.join(repo, 'docs/QA/predeploy-working-tree-buckets.json'),
  JSON.stringify(out, null, 2),
);
console.log(
  JSON.stringify(
    {
      uploadFiles: out.uploadFiles,
      secretsInUpload: out.secretsInUpload,
      counts: out.counts,
    },
    null,
    2,
  ),
);
