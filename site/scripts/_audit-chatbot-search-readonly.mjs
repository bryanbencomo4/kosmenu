/**
 * READ-ONLY audit: Trueno search + options + contact (no Gemini, no writes).
 * Usage: node --env-file=.env.local scripts/_audit-chatbot-search-readonly.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { createRequire } from 'module';

const COMMERCE_ID = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!url || !key) {
  console.error('Missing Supabase env');
  process.exit(1);
}

const sb = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: comercio, error: cErr } = await sb
  .from('comercios')
  .select('*')
  .eq('id', COMMERCE_ID)
  .maybeSingle();
if (cErr || !comercio) {
  console.error('Commerce load failed', cErr?.message);
  process.exit(1);
}

const { data: categorias } = await sb
  .from('categorias')
  .select('id,nombre')
  .eq('comercio_id', COMMERCE_ID);

const { data: productos } = await sb
  .from('productos')
  .select(
    'id,nombre,descripcion,precio,disponible,categoria_id,opciones_menu,comercio_id',
  )
  .eq('comercio_id', COMMERCE_ID);

function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim();
}

function parseOptions(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!parsed || typeof parsed !== 'object') return [];
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.grupos)) return parsed.grupos;
  if (Array.isArray(parsed.groups)) return parsed.groups;
  if (parsed.activadas === false) return [];
  return [];
}

function optionHaystack(p) {
  const groups = parseOptions(p.opciones_menu);
  const parts = [];
  for (const g of groups) {
    parts.push(g.nombre || g.name || '');
    for (const o of g.opciones || g.options || []) {
      parts.push(o.nombre || o.name || '');
    }
  }
  return norm(parts.join(' '));
}

/** Mirror of tools.ts search_products (name+description only, no options). */
function searchProductsLikeTool(query, { availableOnly = true, limit = 8 } = {}) {
  const q = norm(query);
  let list = productos || [];
  if (availableOnly) list = list.filter((p) => p.disponible !== false);
  if (q) {
    list = list.filter((p) => {
      const hay = norm(`${p.nombre || ''} ${p.descripcion || ''}`);
      return (
        hay.includes(q) ||
        q.split(/\s+/).every((tok) => tok && hay.includes(tok))
      );
    });
  }
  return list.slice(0, limit).map((p) => ({
    name: p.nombre,
    available: p.disponible !== false,
    desc: (p.descripcion || '').slice(0, 80),
  }));
}

/** Hypothetical option-aware search (for audit contrast only). */
function searchIncludingOptions(query, { availableOnly = true, limit = 8 } = {}) {
  const q = norm(query);
  let list = productos || [];
  if (availableOnly) list = list.filter((p) => p.disponible !== false);
  if (q) {
    list = list.filter((p) => {
      const hay = norm(
        `${p.nombre || ''} ${p.descripcion || ''} ${optionHaystack(p)}`,
      );
      return (
        hay.includes(q) ||
        q.split(/\s+/).every((tok) => tok && hay.includes(tok))
      );
    });
  }
  return list.slice(0, limit).map((p) => ({
    name: p.nombre,
    available: p.disponible !== false,
    optionsHit: optionHaystack(p).includes(q) || q.split(/\s+/).some((t) => optionHaystack(p).includes(t)),
  }));
}

const queries = [
  'campesina',
  'pizza campesina',
  'cocacola',
  'coca cola',
  'coca-cola',
  'coca',
  'refresco 2l',
  'refresco 2 litros',
  'refresco',
  'hawaiana',
  'piña',
  'pina',
  'maiz',
  'pimenton',
];

const searchReport = {};
for (const q of queries) {
  searchReport[q] = {
    currentTool: searchProductsLikeTool(q),
    withOptions: searchIncludingOptions(q),
  };
}

const campesina = (productos || []).find((p) =>
  /campesina/i.test(p.nombre || ''),
);
const refresco2l = (productos || []).find((p) =>
  /refresco\s*2\s*l/i.test(p.nombre || ''),
);
const drinks = (productos || []).filter((p) => {
  const cat = (categorias || []).find((c) => c.id === p.categoria_id);
  return /bebida|refresco|drink/i.test(cat?.nombre || '') || /refresco|coca|agua|jugo/i.test(p.nombre || '');
});

function dumpOptions(p) {
  if (!p) return null;
  return parseOptions(p.opciones_menu).map((g) => ({
    group: g.nombre || g.name,
    required: g.obligatorio ?? g.required,
    choices: (g.opciones || g.options || []).map((o) => ({
      name: o.nombre || o.name,
      price: o.precio ?? o.price ?? 0,
      activo: o.activo !== false && o.active !== false,
    })),
  }));
}

const contactKeys = Object.keys(comercio).filter((k) =>
  /whatsapp|telefon|celular|phone|contacto|correo|email/i.test(k),
);
const contactSnapshot = Object.fromEntries(
  contactKeys.map((k) => [k, comercio[k] ?? null]),
);
const whatsappRaw =
  comercio.whatsapp ??
  comercio.telefono ??
  comercio.telefonos ??
  comercio.celular ??
  null;

const out = {
  commerce: {
    id: comercio.id,
    slug: comercio.slug,
    name: comercio.nombre,
    currency: comercio.moneda,
    whatsappRaw,
    contactSnapshot,
    address: [comercio.direccion, comercio.ciudad].filter(Boolean).join(', ') || null,
  },
  counts: {
    products: (productos || []).length,
    categories: (categorias || []).length,
    withOptions: (productos || []).filter((p) => p.opciones_menu != null).length,
  },
  campesina: campesina
    ? {
        name: campesina.nombre,
        available: campesina.disponible !== false,
        desc: campesina.descripcion,
        options: dumpOptions(campesina),
      }
    : null,
  refresco2l: refresco2l
    ? {
        name: refresco2l.nombre,
        available: refresco2l.disponible !== false,
        desc: refresco2l.descripcion,
        options: dumpOptions(refresco2l),
      }
    : null,
  drinkProducts: drinks.map((p) => ({
    name: p.nombre,
    available: p.disponible !== false,
    options: dumpOptions(p),
  })),
  searchReport,
  allProductNames: (productos || []).map((p) => p.nombre).sort(),
};

console.log(JSON.stringify(out, null, 2));
