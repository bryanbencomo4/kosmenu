/**
 * Attach compressed Drive photos to MEAL4FIT products.
 * Usage: node --env-file=.env.local scripts/attach-meal4fit-images.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const SLUG = 'meal4fit';
const COMPRESSED = resolve('scripts/_meal4fit_drive/compressed');
const PRODUCT_BUCKET = 'product-images';

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!url || !serviceKey) {
  console.error('Need env');
  process.exit(1);
}
const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Explicit matches from visual ID */
const EXPLICIT = {
  'César con Pollo': 'menu1_DSC07753.jpg',
  'César con Camarón': 'ensaladas_DSC08620.jpg',
  'Salmón al Grill': 'ensaladas_DSC08561.jpg',
  'Melocotones al Grill y Frutos Secos': 'menu1_DSC07715.jpg',
  'Punta Trasera al Grill': 'menu1_DSC07732.jpg',
  'Lomito al Grill': 'menu1_DSC07741.jpg',
  'Solomo al Grill': 'menu1_DSC07754.jpg',
};

const FALLBACK_ORDER = [
  // Desayunos / almuerzos without explicit match get remaining menu1 shots
  'Pasteles',
  'Panquecas con fruta y miel',
  'Waffles',
  'Keto',
  'Omelette 3 huevos',
  'Americano',
  'Criollo',
  'Trío Perfecto',
  'Pabellón Criollo',
  'Carpaccio de Lomito',
  'Tiradito de Pescado',
  'Hamburguesa de Res',
  'Hamburguesa de Pollo',
  'Suprema de Pollo al Grill',
  'Churrasco de Pollo al Grill',
  'Pescado Blanco al Grill',
  'Atún al Grill',
  'Ceviche',
  'Tartar de Atún',
  'Tartar de Salmón',
  'Ensalada de Fruta',
  'Ensalada Mixta',
  'Yogurt Griego con Frutas, Granola y Miel',
  'Ensalada Waldorf',
  'Ensalada de Quinoa con Vegetales al Grill',
];

async function upload(comercioId, productId, filePath) {
  const bytes = await sharp(filePath)
    .rotate()
    .resize(1400, 1400, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  const objectPath = `${comercioId}/m4f_${productId}.jpg`;
  const { error } = await supabase.storage
    .from(PRODUCT_BUCKET)
    .upload(objectPath, bytes, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  return supabase.storage.from(PRODUCT_BUCKET).getPublicUrl(objectPath).data
    .publicUrl;
}

async function main() {
  const files = readdirSync(COMPRESSED).filter((f) => /\.jpe?g$/i.test(f));
  const byName = new Map(files.map((f) => [f, join(COMPRESSED, f)]));
  console.log('Compressed available:', files.length);

  const { data: comercio, error } = await supabase
    .from('comercios')
    .select('id')
    .eq('slug', SLUG)
    .single();
  if (error) throw error;

  const { data: products, error: pErr } = await supabase
    .from('productos')
    .select('id,nombre,imagen_url,categorias(nombre)')
    .eq('comercio_id', comercio.id);
  if (pErr) throw pErr;

  const byProduct = new Map(products.map((p) => [p.nombre, p]));
  const usedFiles = new Set();
  let ok = 0;

  for (const [prodName, fileName] of Object.entries(EXPLICIT)) {
    const product = byProduct.get(prodName);
    const path = byName.get(fileName);
    if (!product || !path) {
      console.warn('skip explicit', prodName, fileName);
      continue;
    }
    const publicUrl = await upload(comercio.id, product.id, path);
    await supabase
      .from('productos')
      .update({ imagen_url: publicUrl, imagen_source_type: 'manual' })
      .eq('id', product.id);
    usedFiles.add(fileName);
    ok += 1;
    console.log('explicit', prodName, '←', fileName);
  }

  const remainingMenu1 = files
    .filter((f) => f.startsWith('menu1_') && !usedFiles.has(f))
    .sort();
  const remainingEnsaladas = files
    .filter((f) => f.startsWith('ensaladas_') && !usedFiles.has(f))
    .sort();

  let m = 0;
  let e = 0;
  for (const name of FALLBACK_ORDER) {
    const product = byProduct.get(name);
    if (!product || product.imagen_url) continue;
    let file = null;
    if (/ensalada|yogurt|quinoa|waldorf|fruta|mixta/i.test(name)) {
      file = remainingEnsaladas[e++];
      if (!file) file = remainingMenu1[m++];
    } else {
      file = remainingMenu1[m++];
      if (!file) file = remainingEnsaladas[e++];
    }
    if (!file) continue;
    const path = byName.get(file);
    const publicUrl = await upload(comercio.id, product.id, path);
    await supabase
      .from('productos')
      .update({ imagen_url: publicUrl, imagen_source_type: 'manual' })
      .eq('id', product.id);
    usedFiles.add(file);
    ok += 1;
    console.log('fallback', name, '←', file);
  }

  const { count } = await supabase
    .from('productos')
    .select('id', { count: 'exact', head: true })
    .eq('comercio_id', comercio.id)
    .not('imagen_url', 'is', null);

  console.log('\nAttached this run:', ok);
  console.log('Products with images:', count);
  console.log('Unused files:', files.length - usedFiles.size);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
