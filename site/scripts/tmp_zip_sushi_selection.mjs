/**
 * Zip selected Sushi Delivery Coro menu images for digital menu.
 * Categories: Entradas, Rolls tempurizados, Combos tempurizados,
 * Rolls especiales, Pokes, Rolls papel de soya, Rolls sin arroz.
 *
 * Usage (from site/):
 *   node --env-file=.env.local scripts/tmp_zip_sushi_selection.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { mkdirSync, writeFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const SLUG = 'sushideliverycoro';
const CATEGORIES = new Set([
  'Entradas',
  'Rolls tempurizados',
  'Combos tempurizados',
  'Rolls especiales',
  'Pokes',
  'Rolls papel de soya',
  'Rolls sin arroz',
]);

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!url || !serviceKey) {
  console.error('Need Supabase env');
  process.exit(1);
}

const sb = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const repoRoot = join(process.cwd(), '..');
const outRoot = join(repoRoot, 'tmp_sushideliverycoro_seleccion');
const imgDir = join(outRoot, 'images');
const zipPath = join(repoRoot, 'sushideliverycoro-seleccion-menu.zip');

if (existsSync(outRoot)) rmSync(outRoot, { recursive: true, force: true });
mkdirSync(imgDir, { recursive: true });
if (existsSync(zipPath)) rmSync(zipPath, { force: true });

const { data: c, error: cErr } = await sb
  .from('comercios')
  .select('id,slug,nombre')
  .eq('slug', SLUG)
  .single();
if (cErr) throw cErr;

const { data: prods, error: pErr } = await sb
  .from('productos')
  .select('id,nombre,imagen_url,disponible,categorias(nombre)')
  .eq('comercio_id', c.id)
  .eq('disponible', true)
  .order('nombre');
if (pErr) throw pErr;

const selected = (prods || []).filter((p) => {
  const cat = p.categorias?.nombre || '';
  return CATEGORIES.has(cat) && (p.imagen_url || '').trim();
});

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

const byCat = {};
for (const p of selected) {
  const cat = p.categorias?.nombre || 'Otros';
  byCat[cat] = (byCat[cat] || 0) + 1;
}
console.log('Selected by category:', byCat, 'total', selected.length);

const manifest = [];
const used = new Set();
let ok = 0;
let fail = 0;

for (const p of selected) {
  const cat = p.categorias?.nombre || 'Otros';
  const catFolder = safeName(cat);
  const catDir = join(imgDir, catFolder);
  mkdirSync(catDir, { recursive: true });

  let base = safeName(p.nombre);
  let n = 1;
  let key = base;
  while (used.has(`${catFolder}/${key}`.toLowerCase())) {
    key = `${base}_${++n}`;
  }
  used.add(`${catFolder}/${key}`.toLowerCase());

  const ext = extFromUrl(p.imagen_url, 'jpg');
  const file = `${key}.${ext}`;
  const rel = `${catFolder}/${file}`;
  try {
    const bytes = await download(p.imagen_url, join(catDir, file));
    manifest.push({
      file: rel,
      nombre: p.nombre,
      categoria: cat,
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
      categories: [...CATEGORIES],
      countByCategory: byCat,
      count: manifest.length,
      files: manifest,
      notes:
        'Selección para menú digital: Entradas, Tempurizados (+combos), Especiales, Pokes, Papel de soya, Rolls sin arroz. Solo productos disponibles con imagen.',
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
