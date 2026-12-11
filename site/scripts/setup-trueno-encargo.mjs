/**
 * Configure Pizzas El Trueno for pedidos-por-encargo QA.
 * - Ensures weekly horarios (needed for time slots)
 * - Enables config_negocio.encargo
 * - Marks 2 products as por encargo; leaves others ready for mixed-cart tests
 */
import { createClient } from '@supabase/supabase-js';

const ID = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!url || !key) {
  console.error('Need env');
  process.exit(1);
}
const sb = createClient(url, key, { auth: { persistSession: false } });

const DAY = { open: true, ranges: [{ start: '09:00', end: '22:00' }] };
const HORARIOS = {
  timezone: 'America/Caracas',
  days: {
    monday: DAY,
    tuesday: DAY,
    wednesday: DAY,
    thursday: DAY,
    friday: DAY,
    saturday: DAY,
    sunday: DAY,
  },
};

function asRecord(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {};
}

async function main() {
  const { data: comercio, error } = await sb
    .from('comercios')
    .select('id,slug,nombre,branding_ia,horarios')
    .eq('id', ID)
    .single();
  if (error) throw error;

  const branding = asRecord(comercio.branding_ia);
  const config = asRecord(branding.config_negocio);
  config.encargo = {
    activo: true,
    antelacion_dias: 1,
    capacidad_diaria: 5,
    cobro: 'adelanto',
    adelanto_porcentaje: 50,
    slot_minutos: 30,
  };
  branding.config_negocio = config;

  const { error: upC } = await sb
    .from('comercios')
    .update({ branding_ia: branding, horarios: HORARIOS, en_linea: true })
    .eq('id', ID);
  if (upC) throw upC;
  console.log('✓ comercio encargo + horarios');

  const { data: products, error: pErr } = await sb
    .from('productos')
    .select('id,nombre,precio,disponible,opciones_menu,orden')
    .eq('comercio_id', ID)
    .eq('disponible', true)
    .order('orden');
  if (pErr) throw pErr;

  console.log(`products: ${(products || []).length}`);
  for (const p of products || []) {
    console.log(`- ${p.nombre} $${p.precio} ${p.id}`);
  }

  // Prefer pizza-like names for encargo; fall back to first two.
  const ranked = [...(products || [])].sort((a, b) => {
    const score = (n) => (/pizza|torta|especial/i.test(n) ? 0 : /bebida|refresco|jugo|agua/i.test(n) ? 2 : 1);
    return score(a.nombre) - score(b.nombre) || (a.orden ?? 0) - (b.orden ?? 0);
  });
  const encargoIds = new Set(ranked.slice(0, 2).map((p) => p.id));
  const readyIds = new Set(
    ranked
      .filter((p) => !encargoIds.has(p.id))
      .slice(0, 2)
      .map((p) => p.id),
  );

  for (const p of products || []) {
    const current = asRecord(p.opciones_menu);
    if (encargoIds.has(p.id)) {
      current.encargo = { activo: true };
      const { error: e } = await sb.from('productos').update({ opciones_menu: current }).eq('id', p.id);
      if (e) throw e;
      console.log(`✓ ENCARGO: ${p.nombre}`);
    } else if (current.encargo) {
      delete current.encargo;
      const { error: e } = await sb
        .from('productos')
        .update({ opciones_menu: Object.keys(current).length ? current : null })
        .eq('id', p.id);
      if (e) throw e;
      console.log(`  cleared: ${p.nombre}`);
    } else if (readyIds.has(p.id)) {
      console.log(`  listo: ${p.nombre}`);
    }
  }

  console.log('\nQA targets:');
  console.log(
    JSON.stringify(
      {
        slug: comercio.slug,
        encargoProducts: ranked.slice(0, 2).map((p) => ({ id: p.id, nombre: p.nombre, precio: p.precio })),
        readyProducts: ranked
          .filter((p) => readyIds.has(p.id))
          .map((p) => ({ id: p.id, nombre: p.nombre, precio: p.precio })),
        encargo: config.encargo,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
