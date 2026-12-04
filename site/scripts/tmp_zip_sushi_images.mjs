/**
 * Download all Sushi Delivery Coro product images + logo into a zip.
 * Usage (repo root): node --env-file=site/.env.local tmp_zip_sushi_images.mjs
 */
import { createClient } from '@supabase/supabase-js';
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  rmSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const SLUG = 'sushideliverycoro';
const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!url || !serviceKey) {
  console.error('Need Supabase env');
  process.exit(1);
}

const sb = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const repoRoot = process.cwd();
const outRoot = join(repoRoot, 'tmp_sushideliverycoro_images');
const imgDir = join(outRoot, 'images');
const zipPath = join(repoRoot, 'sushideliverycoro-imagenes.zip');

if (existsSync(outRoot)) rmSync(outRoot, { recursive: true, force: true });
mkdirSync(imgDir, { recursive: true });
if (existsSync(zipPath)) rmSync(zipPath, { force: true });

const { data: c, error: cErr } = await sb
  .from('comercios')
  .select('id,slug,nombre,logo_url')
  .eq('slug', SLUG)
  .single();
if (cErr) throw cErr;

const { data: prods, error: pErr } = await sb
  .from('productos')
  .select('id,nombre,imagen_url,disponible,categorias(nombre)')
  .eq('comercio_id', c.id)
  .order('nombre');
if (pErr) throw pErr;

function safeName(s) {
  return (
    String(s || 'sin-nombre')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 80) || 'imagen'
  );
}

function extFromUrl(imageUrl, fallback = 'jpg') {
  try {
    const path = new URL(imageUrl).pathname;
    const m = path.match(/\.([a-zA-Z0-9]{2,5})$/);
    return m ? m[1].toLowerCase() : fallback;
  } catch {
    return fallback;
  }
}

async function download(imageUrl, dest) {
  const res = await fetch(imageUrl);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(dest, buf);
  return buf.length;
}

const manifest = [];
let ok = 0;
let fail = 0;

if (c.logo_url) {
  try {
    const ext = extFromUrl(c.logo_url, 'jpg');
    const file = `00_LOGO.${ext}`;
    const bytes = await download(c.logo_url, join(imgDir, file));
    manifest.push({ type: 'logo', file, url: c.logo_url, bytes });
    ok += 1;
    console.log('OK logo', file, bytes);
  } catch (err) {
    fail += 1;
    console.log('FAIL logo', err.message);
  }
}

const used = new Set(['00_logo']);
for (const p of prods || []) {
  if (!p.imagen_url) continue;
  let base = safeName(p.nombre);
  let n = 1;
  let key = base;
  while (used.has(key.toLowerCase())) {
    key = `${base}_${++n}`;
  }
  used.add(key.toLowerCase());
  const ext = extFromUrl(p.imagen_url, 'jpg');
  const file = `${key}.${ext}`;
  try {
    const bytes = await download(p.imagen_url, join(imgDir, file));
    manifest.push({
      type: 'product',
      file,
      nombre: p.nombre,
      categoria: p.categorias?.nombre || null,
      disponible: p.disponible !== false,
      product_id: p.id,
      url: p.imagen_url,
      bytes,
    });
    ok += 1;
    process.stdout.write('.');
  } catch (err) {
    fail += 1;
    console.log(`\nFAIL ${p.nombre}: ${err.message}`);
  }
}
console.log(`\nDownloaded ok=${ok} fail=${fail}`);

writeFileSync(
  join(outRoot, 'manifest.json'),
  JSON.stringify(
    {
      comercio: { id: c.id, slug: c.slug, nombre: c.nombre },
      generatedAt: new Date().toISOString(),
      count: manifest.length,
      files: manifest,
    },
    null,
    2,
  ),
  'utf8',
);

const ps = spawnSync(
  'powershell',
  [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path '${outRoot}\\*' -DestinationPath '${zipPath}' -Force`,
  ],
  { encoding: 'utf8' },
);
if (ps.status !== 0) {
  console.error(ps.stdout);
  console.error(ps.stderr);
  process.exit(1);
}

const sizeMb = (statSync(zipPath).size / 1024 / 1024).toFixed(2);
console.log(`ZIP ${zipPath} (${sizeMb} MB, ${manifest.length} files)`);
