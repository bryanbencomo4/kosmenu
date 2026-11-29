/**
 * Download + compress MEAL4FIT Drive photos from manifest.json
 * Usage: node scripts/download-meal4fit-photos.mjs
 */
import { createRequire } from 'node:module';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  statSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const ROOT = resolve('scripts/_meal4fit_drive');
const MANIFEST = join(ROOT, 'manifest.json');
const COMPRESSED = join(ROOT, 'compressed');

mkdirSync(COMPRESSED, { recursive: true });

function download(id, outPath) {
  if (existsSync(outPath) && statSync(outPath).size > 100_000) {
    return { skipped: true, size: statSync(outPath).size };
  }
  const url = `https://drive.google.com/uc?export=download&id=${id}`;
  const r = spawnSync(
    'curl.exe',
    ['-L', '-o', outPath, url, '--max-time', '180', '-s', '-w', '%{http_code}'],
    { encoding: 'utf8' },
  );
  const code = String(r.stdout || '').trim();
  const size = existsSync(outPath) ? statSync(outPath).size : 0;
  return { code, size, ok: size > 100_000 };
}

async function compress(src, dest) {
  await sharp(src)
    .rotate()
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(dest);
}

async function main() {
  if (!existsSync(MANIFEST)) {
    console.error('Missing', MANIFEST);
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  let dlOk = 0;
  let dlFail = 0;
  let compOk = 0;

  for (const [key, folder] of Object.entries(manifest)) {
    const dir = join(ROOT, folder.folder || key);
    mkdirSync(dir, { recursive: true });
    console.log(`\n=== ${folder.title || key} (${folder.files?.length || 0}) ===`);
    for (const f of folder.files || []) {
      const raw = join(dir, f.name);
      const result = download(f.id, raw);
      if (result.ok || result.skipped) {
        dlOk += 1;
        const dest = join(COMPRESSED, `${key}_${f.name.replace(/\.jpeg$/i, '.jpg')}`);
        try {
          if (!existsSync(dest) || statSync(dest).size < 10_000) {
            await compress(raw, dest);
          }
          compOk += 1;
          console.log(`  OK ${f.name} (${Math.round((result.size || 0) / 1e6)}MB)`);
        } catch (e) {
          console.warn(`  compress fail ${f.name}:`, e.message);
          dlFail += 1;
        }
      } else {
        dlFail += 1;
        console.warn(`  FAIL ${f.name} code=${result.code} size=${result.size}`);
      }
    }
  }

  console.log('\n=== SUMMARY ===');
  console.log('downloaded/ok', dlOk, 'failed', dlFail, 'compressed', compOk);
  console.log(
    'compressed files',
    readdirSync(COMPRESSED).filter((f) => /\.jpe?g$/i.test(f)).length,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
