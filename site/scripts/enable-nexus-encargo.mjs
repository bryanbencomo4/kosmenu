/**
 * Enable pedidos por encargo for Nexus Repostería and mark cake products.
 *
 * Usage (from site/):
 *   node --env-file=.env.local scripts/enable-nexus-encargo.mjs
 */
import { createClient } from '@supabase/supabase-js';

const SLUG = 'nexus-reposteria';

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!url || !serviceKey) {
  console.error('Need env');
  process.exit(1);
}

const sb = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const READY_NAME_PATTERN = /polvoron|galleta/i;

async function main() {
  const { data: comercio, error } = await sb
    .from('comercios')
    .select('id,slug,nombre,branding_ia')
    .eq('slug', SLUG)
    .maybeSingle();
  if (error) throw error;
  if (!comercio) throw new Error('Nexus not found');

  const branding =
    comercio.branding_ia && typeof comercio.branding_ia === 'object'
      ? { ...comercio.branding_ia }
      : {};
  const config =
    branding.config_negocio && typeof branding.config_negocio === 'object'
      ? { ...branding.config_negocio }
      : {};
  config.encargo = {
    activo: true,
    antelacion_dias: 2,
    capacidad_diaria: null,
    cobro: 'total',
    adelanto_porcentaje: 50,
    slot_minutos: 30,
  };
  branding.config_negocio = config;

  const { error: upErr } = await sb
    .from('comercios')
    .update({ branding_ia: branding })
    .eq('id', comercio.id);
  if (upErr) throw upErr;
  console.log('✓ comercio encargo activo');

  const { data: products, error: pErr } = await sb
    .from('productos')
    .select('id,nombre,opciones_menu,disponible')
    .eq('comercio_id', comercio.id);
  if (pErr) throw pErr;

  for (const product of products || []) {
    if (product.disponible === false) continue;
    const isReady = READY_NAME_PATTERN.test(product.nombre || '');
    const current =
      product.opciones_menu && typeof product.opciones_menu === 'object'
        ? { ...product.opciones_menu }
        : {};
    if (isReady) {
      if (current.encargo) {
        delete current.encargo;
        const { error: clearErr } = await sb
          .from('productos')
          .update({ opciones_menu: Object.keys(current).length ? current : null })
          .eq('id', product.id);
        if (clearErr) throw clearErr;
        console.log(`  cleared encargo: ${product.nombre}`);
      }
      continue;
    }
    current.encargo = { activo: true };
    const { error: markErr } = await sb
      .from('productos')
      .update({ opciones_menu: current })
      .eq('id', product.id);
    if (markErr) throw markErr;
    console.log(`✓ por encargo: ${product.nombre}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
