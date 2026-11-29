/**
 * Provision "MEAL4FIT" (slug: meal4fit) — Valencia / CC Piazza / 4 Av. Fitness.
 * - USD base + VES checkout; FX = BCV EUR (auto)
 * - Delivery interval zones from Alegría (mín. $3)
 * - Menu from Menú Meal4fit.pdf (sin precios en PDF → provisionales USD)
 * - Pagos: Zelle, Binance, Pago Móvil, divisas (efectivo USD)
 *
 * Usage (from site/):
 *   node --env-file=.env.local scripts/provision-meal4fit.mjs --dry-run
 *   node --env-file=.env.local scripts/provision-meal4fit.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('sharp');

const dryRun = process.argv.includes('--dry-run');
const SLUG = 'meal4fit';
const NOMBRE = 'MEAL4FIT';
const EMAIL = 'P.L.guevara.g@gmail.com';
const PASSWORD = '123456789';
const WHATSAPP = '+584149415116';
const INSTAGRAM = 'https://www.instagram.com/meal.4fit/';
const DIRECCION =
  'Local 20, Urb. El Parral, CC Piazza, nivel terraza — dentro de 4 Av. Fitness (último piso), Valencia, Carabobo, Venezuela';
const COLOR = '#E31C23';
const CATEGORIA = 'Comida saludable / Fitness';
const ALEGRIA_ID = '51a4be30-27b6-4e53-8761-9fddc9837790';
const LAT = 10.204485;
const LNG = -68.0286452;
const PRODUCT_BUCKET = 'product-images';
const LOGO_BUCKET = 'logos-comercios';
const LOGO_PATH = resolve('scripts/_meal4fit_logo_sm.jpg');
const COMPRESSED_DIR = resolve('scripts/_meal4fit_drive/compressed');

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!url || !serviceKey) {
  console.error('Need NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function oid(prefix = 'g') {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function group({
  nombre,
  tipo = 'unica',
  obligatorio = true,
  min = 1,
  max = 1,
  opciones,
}) {
  return {
    id: oid('g'),
    nombre,
    tipo,
    obligatorio,
    min,
    max,
    opciones: opciones.map((o, i) => ({
      id: oid('o'),
      nombre: o.nombre,
      precio: Number(o.precio ?? 0),
      activo: true,
      ...(i === 0 && tipo === 'unica' && obligatorio
        ? { predeterminada: true }
        : {}),
    })),
  };
}

function withGroups(groups) {
  return { activadas: true, grupos: groups };
}

function digital(name, fields) {
  return JSON.stringify({ name, fields });
}

function buildHorarios() {
  const weekday = {
    open: true,
    ranges: [{ start: '06:45', end: '20:30' }],
  };
  const saturday = {
    open: true,
    ranges: [{ start: '08:30', end: '14:30' }],
  };
  const closed = { open: false, ranges: [] };
  return {
    timezone: 'America/Caracas',
    days: {
      monday: weekday,
      tuesday: weekday,
      wednesday: weekday,
      thursday: weekday,
      friday: weekday,
      saturday,
      sunday: closed,
    },
  };
}

const GUARNICIONES = [
  'Papa colombiana',
  'Papa rústica al horno',
  'Bastones de yuca',
  'Puré (papa, calabacín o coliflor)',
  'Pico de gallo',
  'Vegetales al grill',
  'Plátano',
  'Coliflor rostizado',
  'Brócoli rostizado',
  'Zanahoria bebé al grill',
];

function guarnicionGroup(min = 1, max = 2) {
  return group({
    nombre: max === 1 ? 'Elige guarnición' : `Elige ${max} guarniciones`,
    tipo: max === 1 ? 'unica' : 'multiple',
    obligatorio: true,
    min,
    max,
    opciones: GUARNICIONES.map((nombre) => ({ nombre, precio: 0 })),
  });
}

function flavorGroup(nombre, opciones) {
  return group({
    nombre,
    tipo: 'unica',
    obligatorio: true,
    min: 1,
    max: 1,
    opciones: opciones.map((n) =>
      typeof n === 'string' ? { nombre: n, precio: 0 } : n,
    ),
  });
}

/**
 * Precios provisionales USD (el PDF no trae precios).
 * El admin puede ajustarlos en la app.
 */
function buildMenu() {
  return [
    {
      nombre: 'Desayunos',
      rol: 'main',
      productos: [
        {
          nombre: 'Pasteles',
          precio: 3.5,
          descripcion: 'Pastel fresco. Elige el relleno.',
          opciones_menu: withGroups([
            flavorGroup('Relleno', [
              'Pollo',
              'Mechada',
              'Molida',
              'Plátano y queso',
            ]),
          ]),
        },
        {
          nombre: 'Panquecas con fruta y miel',
          precio: 4.5,
          descripcion: 'Panquecas acompañadas de fruta y miel.',
          opciones_menu: withGroups([
            flavorGroup('Sabor', ['Avena y cambur', 'Vainilla']),
          ]),
        },
        {
          nombre: 'Waffles',
          precio: 5,
          descripcion: 'Waffles con frutas y miel.',
          opciones_menu: withGroups([
            flavorGroup('Sabor', [
              'Avena y cambur (frutas y miel)',
              'Vainilla (frutas y miel)',
            ]),
          ]),
        },
        {
          nombre: 'Keto',
          precio: 7,
          descripcion:
            'Pollo, zanahoria, huevo, champiñones, queso mozzarella, acompañado de aguacate.',
        },
        {
          nombre: 'Omelette 3 huevos',
          precio: 5,
          descripcion: 'Omelette de 3 huevos. Elige el relleno.',
          opciones_menu: withGroups([
            flavorGroup('Relleno', [
              'Tomate y cebolla',
              'Champiñones y cebolla salteada',
              'Calabacín y cebolla',
            ]),
          ]),
        },
        {
          nombre: 'Americano',
          precio: 6.5,
          descripcion: '3 panquecas, tocineta, 2 huevos, mermelada.',
        },
        {
          nombre: 'Criollo',
          precio: 6.5,
          descripcion: '3 arepas, 100gr de proteína, caraotas, queso blanco.',
        },
        {
          nombre: 'Trío Perfecto',
          precio: 7.5,
          descripcion:
            '3 arepas, 100gr de proteína, 2 huevos, queso blanco, aguacate.',
        },
      ],
    },
    {
      nombre: 'Almuerzos',
      rol: 'main',
      productos: [
        {
          nombre: 'Pabellón Criollo',
          precio: 8,
          descripcion:
            '90gr de proteína, queso blanco, huevos, tajada, arroz, caraotas negras.',
        },
        { nombre: 'Carpaccio de Lomito', precio: 9 },
        { nombre: 'Tiradito de Pescado', precio: 9 },
        {
          nombre: 'Hamburguesa de Res',
          precio: 8,
          descripcion:
            'Blend de punta trasera y solomo, lechuga, tomate, cebolla, facilistas, pan de batata hecho en casa.',
        },
        {
          nombre: 'Hamburguesa de Pollo',
          precio: 7.5,
          descripcion:
            'Pechuga de pollo al grill, lechuga, tomate, cebolla, facilistas, pan de batata hecho en casa.',
        },
        {
          nombre: 'Suprema de Pollo al Grill',
          precio: 8,
          opciones_menu: withGroups([guarnicionGroup(1, 2)]),
        },
        {
          nombre: 'Churrasco de Pollo al Grill',
          precio: 8,
          opciones_menu: withGroups([guarnicionGroup(1, 2)]),
        },
        {
          nombre: 'Solomo al Grill',
          precio: 9,
          opciones_menu: withGroups([guarnicionGroup(1, 2)]),
        },
        {
          nombre: 'Punta Trasera al Grill',
          precio: 9,
          opciones_menu: withGroups([guarnicionGroup(1, 2)]),
        },
        {
          nombre: 'Lomito al Grill',
          precio: 12,
          opciones_menu: withGroups([guarnicionGroup(1, 2)]),
        },
        {
          nombre: 'Pescado Blanco al Grill',
          precio: 9,
          opciones_menu: withGroups([guarnicionGroup(1, 2)]),
        },
        {
          nombre: 'Atún al Grill',
          precio: 11,
          opciones_menu: withGroups([guarnicionGroup(1, 2)]),
        },
        {
          nombre: 'Salmón al Grill',
          precio: 13,
          opciones_menu: withGroups([guarnicionGroup(1, 2)]),
        },
        { nombre: 'Ceviche', precio: 9 },
        { nombre: 'Tartar de Atún', precio: 11 },
        { nombre: 'Tartar de Salmón', precio: 11 },
      ],
    },
    {
      nombre: 'Guarniciones',
      rol: 'side',
      productos: GUARNICIONES.map((nombre) => ({
        nombre,
        precio: 2.5,
      })),
    },
    {
      nombre: 'Adicionales',
      rol: 'side',
      productos: [
        { nombre: 'Queso blanco (30gr)', precio: 1.5 },
        { nombre: 'Huevos (2 huevos)', precio: 2 },
        {
          nombre: 'Arepas',
          precio: 2.5,
          descripcion:
            '3 arepas: auyama, remolacha, espinaca, zanahoria, plátano, yuca y avena.',
        },
        {
          nombre: 'Panquecas adicionales',
          precio: 3,
          descripcion: '3 panquecas: plátano, auyama, avena, cambur.',
        },
        { nombre: 'Tocineta (80gr)', precio: 3 },
        {
          nombre: 'Proteína (90gr)',
          precio: 3.5,
          descripcion: 'Elige mechada o pollo.',
          opciones_menu: withGroups([
            flavorGroup('Proteína', ['Mechada', 'Pollo']),
          ]),
        },
      ],
    },
    {
      nombre: 'Bowls de Ensaladas',
      rol: 'main',
      productos: [
        {
          nombre: 'Ensalada de Fruta',
          precio: 5,
          descripcion: 'Frutas variadas.',
        },
        {
          nombre: 'Ensalada Mixta',
          precio: 6,
          descripcion: 'Mix de lechuga, palmito, aguacate, tomate, cebolla.',
        },
        {
          nombre: 'Melocotones al Grill y Frutos Secos',
          precio: 7,
          descripcion:
            'Mix de lechuga, melocotón y frutos secos, aderezo de yogurt, miel y mostaza.',
        },
        {
          nombre: 'Yogurt Griego con Frutas, Granola y Miel',
          precio: 5.5,
        },
        {
          nombre: 'Ensalada Waldorf',
          precio: 6.5,
          descripcion: 'Mix de lechuga, manzana verde, nuez, celery.',
        },
        {
          nombre: 'Ensalada de Quinoa con Vegetales al Grill',
          precio: 7.5,
        },
        {
          nombre: 'César con Pollo',
          precio: 8.5,
          descripcion:
            'Mix de lechuga, crutons, suprema de pollo al grill, tocineta, queso pecorino, aderezo César.',
        },
        {
          nombre: 'César con Camarón',
          precio: 9.5,
          descripcion:
            'Mix de lechuga, crutons, camarones salteados, tocineta, queso pecorino, aderezo César.',
        },
      ],
    },
    {
      nombre: 'Café',
      rol: 'drink',
      productos: [
        { nombre: 'Espresso', precio: 1.5 },
        { nombre: 'Macchiato', precio: 2 },
        { nombre: 'Affogato', precio: 3 },
        { nombre: 'Americano', precio: 2 },
        { nombre: 'Latte', precio: 2.5 },
        { nombre: 'Capuccino', precio: 2.5 },
        { nombre: 'Mocca', precio: 3 },
        { nombre: 'Té caliente', precio: 1.5 },
        { nombre: 'Frapuccino', precio: 3.5 },
        { nombre: 'Latte frío', precio: 3 },
        { nombre: 'Mocca frío', precio: 3.5 },
        { nombre: 'Leche de almendras (extra)', precio: 0.8 },
        { nombre: 'Leche de avellanas (extra)', precio: 0.8 },
      ],
    },
    {
      nombre: 'Jugos Verdes',
      rol: 'drink',
      productos: [
        {
          nombre: 'Buenos Días',
          precio: 3.5,
          descripcion: 'Zanahoria, remolacha, jengibre, manzana verde.',
        },
        {
          nombre: 'Solo Verde',
          precio: 3.5,
          descripcion: 'Pepino, piña, manzana verde, limón, yerbabuena.',
        },
        {
          nombre: 'Verde Tropical',
          precio: 3.5,
          descripcion: 'Cambur, mango, piña, yerbabuena, limón.',
        },
      ],
    },
    {
      nombre: 'Bebidas',
      rol: 'drink',
      productos: [
        { nombre: 'Agua Minalba', precio: 1 },
        { nombre: 'Agua Minalba 1,5 Lt', precio: 2 },
        { nombre: 'Green Spot', precio: 1.5 },
        { nombre: 'Pepsi', precio: 1.5 },
        { nombre: 'Sparkling', precio: 1.5 },
        { nombre: 'Gatorade', precio: 2 },
        { nombre: 'Preworkout', precio: 3 },
        { nombre: 'Red Bull', precio: 3 },
        { nombre: 'Monster', precio: 3 },
        { nombre: 'Celsius', precio: 3 },
        { nombre: 'Rockstar', precio: 3 },
        { nombre: 'Té Matcha', precio: 3 },
        { nombre: 'Té de Jamaica', precio: 2 },
        { nombre: 'Batido de proteína', precio: 4 },
        { nombre: 'Tevia', precio: 2 },
      ],
    },
    {
      nombre: 'Jugos',
      rol: 'drink',
      productos: [
        'Fresa',
        'Melón',
        'Piña',
        'Lechoza',
        'Patilla',
        'Parchita',
        'Mora',
        'Limonada',
      ].map((nombre) => ({ nombre, precio: 2.5 })),
    },
  ];
}

function brandingPayload({ delivery, rates, modes, sources, adj }) {
  return {
    schema_version: 2,
    color_principal: COLOR,
    color_secundario: '#111111',
    fuente_titulos: 'Montserrat',
    fuente_cuerpo: 'Open Sans',
    estilo_botones: 'rounded',
    mood_tags: ['fitness', 'saludable', 'proteina', 'valencia', 'gym'],
    descripcion_visual:
      'MEAL4FIT — comida fresca, alta en proteína, dentro de 4 Av. Fitness (CC Piazza, Valencia).',
    layout_type: 'grid',
    colores_personalizados: {
      background: '#0A0A0A',
      card_surface: '#161616',
      text_on_primary: '#FFFFFF',
    },
    config_visual: {
      menu_sticky: true,
      show_images: true,
      items_per_row: 2,
    },
    config_negocio: {
      promovido: false,
      destacado_directorio: false,
      metodos_pago: ['efectivo', 'transferencia'],
      social_links: {
        instagram: INSTAGRAM,
        maps: 'https://www.google.com/maps/place/4+Av.+Fitness/@10.204485,-68.0286452,1070m',
      },
      order_management_mode: 'whatsapp_manual',
      whatsapp_order_format: 'detailed',
      checkout_currencies: ['USD', 'VES'],
      moneda_default: 'USD',
      inicio_menu: {
        redes: true,
        catalogo: true,
        delivery: true,
        ver_menu: false,
        ubicacion: true,
        comer_aqui: true,
        para_llevar: true,
        calificacion: true,
        ver_metodos_pago: true,
      },
      delivery_config: delivery,
      exchange_rates: rates,
      exchange_rate_modes: modes,
      exchange_rate_sources: sources,
      exchange_rate_adjustments: adj || undefined,
    },
  };
}

function paymentRows(comercioId) {
  return [
    {
      comercio_id: comercioId,
      tipo: 'efectivo__usd',
      nombre: 'Divisas (efectivo USD)',
      descripcion: 'Pago en efectivo en dólares.',
      detalles: 'Por favor, usa billetes en buen estado.',
    },
    {
      comercio_id: comercioId,
      tipo: 'transferencia__usd__1',
      nombre: 'Pago digital: Zelle',
      descripcion: 'Pago con Zelle',
      detalles: digital('Zelle', [
        { type: 'telefono', label: 'Teléfono / Zelle', value: '7867258688' },
        {
          type: 'texto',
          label: 'Titular',
          value: 'Pedro Luis Guevara',
        },
      ]),
    },
    {
      comercio_id: comercioId,
      tipo: 'transferencia__usd__2',
      nombre: 'Pago digital: Binance',
      descripcion: 'Pago en USD por Binance.',
      detalles: digital('Binance', [
        {
          type: 'correo',
          label: 'Email',
          value: 'P.L.guevara.g@gmail.com',
        },
      ]),
    },
    {
      comercio_id: comercioId,
      tipo: 'transferencia__ves__1',
      nombre: 'Pago digital: Pago Móvil',
      descripcion: 'Pago Móvil · Tasa € BCV',
      detalles: digital('Pago Móvil', [
        {
          type: 'texto',
          label: 'Titular',
          value: 'Guevara Gullo Pedro Luis',
        },
        { type: 'id', label: 'Cédula', value: 'V-19108017' },
        { type: 'telefono', label: 'Teléfono', value: '0414-9415116' },
        { type: 'texto', label: 'Banco', value: '0191 - BNC' },
        { type: 'nota', label: 'Tasa', value: 'Tasa € BCV' },
      ]),
    },
    {
      comercio_id: comercioId,
      tipo: 'efectivo__ves',
      nombre: 'Efectivo',
      descripcion: 'Pago en efectivo en bolívares.',
      detalles: 'Por favor, usa billetes en buen estado.',
    },
  ];
}

/** Heuristic image aliases: product name → compressed filename substring */
const IMAGE_HINTS = {
  'Pasteles': ['pastel', 'DSC077'],
  'Panquecas con fruta y miel': ['panquec', 'waffle'],
  'Waffles': ['waffle'],
  'Keto': ['keto'],
  'Omelette 3 huevos': ['omelet', 'huevo'],
  'Americano': ['americano', 'panquec'],
  'Criollo': ['criollo', 'arepa'],
  'Trío Perfecto': ['trio', 'perfecto'],
  'Pabellón Criollo': ['pabell'],
  'Carpaccio de Lomito': ['carpac'],
  'Tiradito de Pescado': ['tirad'],
  'Hamburguesa de Res': ['hamburg', 'burger', 'res'],
  'Hamburguesa de Pollo': ['hamburg', 'pollo'],
  'Suprema de Pollo al Grill': ['suprema'],
  'Churrasco de Pollo al Grill': ['churrasc'],
  'Solomo al Grill': ['solomo'],
  'Punta Trasera al Grill': ['punta'],
  'Lomito al Grill': ['lomito'],
  'Pescado Blanco al Grill': ['pescado'],
  'Atún al Grill': ['atun', 'atún', 'ensaladas'],
  'Salmón al Grill': ['salmon', 'salmón'],
  'Ceviche': ['ceviche'],
  'Tartar de Atún': ['tartar', 'atun'],
  'Tartar de Salmón': ['tartar', 'salmon'],
  'Ensalada de Fruta': ['fruta', 'ensaladas'],
  'Ensalada Mixta': ['mixta', 'ensaladas'],
  'Melocotones al Grill y Frutos Secos': ['melocot', 'ensaladas'],
  'Yogurt Griego con Frutas, Granola y Miel': ['yogurt', 'granola'],
  'Ensalada Waldorf': ['waldorf'],
  'Ensalada de Quinoa con Vegetales al Grill': ['quinoa'],
  'César con Pollo': ['cesar', 'césar'],
  'César con Camarón': ['cesar', 'camar'],
};

function listCompressedImages() {
  if (!existsSync(COMPRESSED_DIR)) return [];
  return readdirSync(COMPRESSED_DIR)
    .filter((f) => /\.jpe?g$/i.test(f))
    .map((f) => join(COMPRESSED_DIR, f));
}

function pickImage(productName, pool, used) {
  const hints = IMAGE_HINTS[productName] || [];
  for (const hint of hints) {
    const hit = pool.find(
      (p) =>
        !used.has(p) && p.toLowerCase().includes(String(hint).toLowerCase()),
    );
    if (hit) return hit;
  }
  return null;
}

async function main() {
  const MENU = buildMenu();
  const productCount = MENU.reduce((n, c) => n + c.productos.length, 0);
  console.log(`Menu: ${MENU.length} categories, ${productCount} products`);
  console.log(`Logo: ${LOGO_PATH} exists=${existsSync(LOGO_PATH)}`);
  console.log(
    `Compressed images: ${listCompressedImages().length} in ${COMPRESSED_DIR}`,
  );

  const { data: existing } = await supabase
    .from('comercios')
    .select('id,slug')
    .eq('slug', SLUG)
    .maybeSingle();
  if (existing) {
    console.error(`Slug ${SLUG} already exists (${existing.id}). Aborting.`);
    process.exit(1);
  }

  const { data: alegria, error: alegriaErr } = await supabase
    .from('comercios')
    .select(
      'branding_ia,exchange_rate_mode,exchange_rate_source,exchange_rate_value,tasa_cambio_pesos,last_rate_update,moneda,moneda_principal',
    )
    .eq('id', ALEGRIA_ID)
    .single();
  if (alegriaErr) throw alegriaErr;

  const { data: eurRef } = await supabase
    .from('comercios')
    .select('exchange_rate_value,last_rate_update')
    .eq('exchange_rate_source', 'bcv_eur')
    .eq('exchange_rate_mode', 'auto')
    .gt('exchange_rate_value', 1)
    .order('last_rate_update', { ascending: false })
    .limit(1)
    .maybeSingle();

  const eurRate = Number(eurRef?.exchange_rate_value);
  if (!Number.isFinite(eurRate) || eurRate <= 0) {
    throw new Error('Could not resolve a live BCV EUR rate');
  }
  console.log(`BCV EUR rate: ${eurRate} VES`);

  const alegriaCfg = alegria.branding_ia?.config_negocio || {};
  const deliveryFull = structuredClone(alegriaCfg.delivery_config || {});
  const delivery = {
    ...deliveryFull,
    pricing_type: 'zones',
    currency: 'USD',
    enabled: true,
    area_zones: [],
    area_zones_fallback: { enabled: false, price: 0 },
  };
  // Ensure minimum delivery is $3 (Alegría already starts at 3)
  if (Array.isArray(delivery.zones)) {
    for (const z of delivery.zones) {
      if (Number(z.price) < 3) z.price = 3;
    }
  }

  const rates = { VES: eurRate };
  const modes = { VES: 'auto' };
  const sources = { VES: 'bcv_eur' };
  const adj = structuredClone(alegriaCfg.exchange_rate_adjustments || {});

  console.log(
    'Delivery zones:',
    (delivery.zones || [])
      .slice(0, 3)
      .map((z) => `${z.name}: $${z.price}`)
      .join(', '),
    '…',
  );

  if (dryRun) {
    console.log('Dry run OK. Would create', EMAIL, SLUG, NOMBRE);
    console.log('Coords', LAT, LNG);
    console.log('Sample products:', MENU[0].productos.slice(0, 3));
    return;
  }

  let ownerId = null;
  const { data: listed } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  const existingUser = (listed?.users || []).find(
    (u) => (u.email || '').toLowerCase() === EMAIL.toLowerCase(),
  );
  if (existingUser) {
    ownerId = existingUser.id;
    const { error: pwError } = await supabase.auth.admin.updateUserById(
      ownerId,
      { password: PASSWORD, email_confirm: true },
    );
    if (pwError) throw pwError;
    console.log('Owner reused', ownerId, EMAIL);
  } else {
    const { data: createdUser, error: userError } =
      await supabase.auth.admin.createUser({
        email: EMAIL,
        password: PASSWORD,
        email_confirm: true,
        user_metadata: { full_name: NOMBRE, commerce_slug: SLUG },
      });
    if (userError) throw userError;
    ownerId = createdUser.user.id;
    console.log('Owner created', ownerId, EMAIL);
  }

  const branding = brandingPayload({ delivery, rates, modes, sources, adj });
  const { data: comercio, error: comercioError } = await supabase
    .from('comercios')
    .insert({
      owner_id: ownerId,
      nombre: NOMBRE,
      slug: SLUG,
      categoria: CATEGORIA,
      color_principal: COLOR,
      direccion: DIRECCION,
      latitud: LAT,
      longitud: LNG,
      whatsapp: WHATSAPP,
      telefonos: WHATSAPP,
      moneda: 'USD',
      moneda_principal: 'USD',
      exchange_rate_quote_currency: 'VES',
      exchange_rate_mode: 'auto',
      exchange_rate_source: 'bcv_eur',
      exchange_rate_value: eurRate,
      last_rate_update: eurRef?.last_rate_update || new Date().toISOString(),
      permite_delivery: true,
      recibe_pedidos_whatsapp: true,
      mostrar_en_directorio_publico: true,
      negocio_virtual: false,
      onboarding_completed: true,
      ai_enabled: true,
      en_linea: false,
      metodos_pago: ['Efectivo', 'Transferencia'],
      metodo_pago_predeterminado: 'Transferencia',
      estados_operacion: ['carabobo'],
      horarios: buildHorarios(),
      branding_ia: branding,
    })
    .select('id,slug,nombre')
    .single();
  if (comercioError) throw comercioError;
  console.log('Comercio', comercio.id);

  if (existsSync(LOGO_PATH)) {
    const bytes = await sharp(readFileSync(LOGO_PATH))
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    const objectPath = `${ownerId}/${SLUG}_${Date.now()}.jpg`;
    const { error: upErr } = await supabase.storage
      .from(LOGO_BUCKET)
      .upload(objectPath, bytes, { contentType: 'image/jpeg', upsert: true });
    if (upErr) console.warn('Logo upload failed:', upErr.message);
    else {
      const logoUrl = supabase.storage.from(LOGO_BUCKET).getPublicUrl(objectPath)
        .data.publicUrl;
      await supabase
        .from('comercios')
        .update({ logo_url: logoUrl })
        .eq('id', comercio.id);
      console.log('Logo', logoUrl);
    }
  }

  const { error: payErr } = await supabase
    .from('metodos_pago')
    .insert(paymentRows(comercio.id));
  if (payErr) throw payErr;
  console.log('Payment methods inserted');

  const { data: issued, error: issueError } = await supabase.rpc(
    'issue_gift_cards',
    {
      p_count: 1,
      p_months: 1,
      p_batch_label: 'meal4fit-launch',
      p_expires_at: null,
      p_note: 'Activación MEAL4FIT',
      p_plan_code: 'menu_monthly',
    },
  );
  if (issueError) throw issueError;
  const card = issued?.cards?.[0];
  if (!card?.id || !card?.code) throw new Error('Gift card issue failed');
  console.log('Gift card code:', card.code);

  const { data: grant, error: grantError } = await supabase.rpc(
    'grant_subscription_period',
    {
      p_business_id: comercio.id,
      p_plan_code: 'menu_monthly',
      p_months: 1,
      p_provider: 'gift_card',
      p_order_id: `gift:${card.id}`,
      p_amount: 0,
      p_currency: 'USD',
    },
  );
  if (grantError) throw grantError;

  const { error: redeemMarkError } = await supabase
    .from('gift_cards')
    .update({
      status: 'redeemed',
      redeemed_by_business: comercio.id,
      redeemed_by_user: ownerId,
      redeemed_at: new Date().toISOString(),
    })
    .eq('id', card.id);
  if (redeemMarkError) throw redeemMarkError;
  console.log('Subscription', grant?.period_end || grant);

  const { data: catalog, error: catalogError } = await supabase
    .from('catalogos')
    .insert({
      comercio_id: comercio.id,
      nombre: 'Menú principal',
      activo: true,
      orden: 0,
    })
    .select('id')
    .single();
  if (catalogError) throw catalogError;

  const categoryIds = new Map();
  let ordenCat = 0;
  for (const cat of MENU) {
    const { data: category, error } = await supabase
      .from('categorias')
      .insert({
        comercio_id: comercio.id,
        catalogo_id: catalog.id,
        nombre: cat.nombre,
        orden: ordenCat++,
        activo: true,
        rol: cat.rol,
      })
      .select('id')
      .single();
    if (error) throw error;
    categoryIds.set(cat.nombre, category.id);
  }

  /** @type {Array<{id:string,nombre:string}>} */
  const inserted = [];
  for (const cat of MENU) {
    let orden = 0;
    for (const p of cat.productos) {
      const { data: product, error } = await supabase
        .from('productos')
        .insert({
          comercio_id: comercio.id,
          categoria_id: categoryIds.get(cat.nombre),
          nombre: p.nombre,
          descripcion: p.descripcion || null,
          precio: p.precio,
          disponible: true,
          orden: orden++,
          imagen_source_type: 'manual',
          ...(p.opciones_menu ? { opciones_menu: p.opciones_menu } : {}),
        })
        .select('id,nombre')
        .single();
      if (error) throw error;
      inserted.push({ id: product.id, nombre: product.nombre });
    }
    console.log(`  + ${cat.nombre}: ${cat.productos.length}`);
  }

  const pool = listCompressedImages();
  const used = new Set();
  let imgOk = 0;
  for (const item of inserted) {
    const path = pickImage(item.nombre, pool, used);
    if (!path) continue;
    used.add(path);
    const bytes = await sharp(path)
      .resize(1400, 1400, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    const objectPath = `${comercio.id}/m4f_${item.id}.jpg`;
    const { error: upErr } = await supabase.storage
      .from(PRODUCT_BUCKET)
      .upload(objectPath, bytes, { contentType: 'image/jpeg', upsert: true });
    if (upErr) {
      console.warn('Image upload fail', item.nombre, upErr.message);
      continue;
    }
    const publicUrl = supabase.storage
      .from(PRODUCT_BUCKET)
      .getPublicUrl(objectPath).data.publicUrl;
    await supabase
      .from('productos')
      .update({ imagen_url: publicUrl, imagen_source_type: 'manual' })
      .eq('id', item.id);
    imgOk += 1;
  }
  console.log(`Product images uploaded: ${imgOk}`);

  const drinksId = categoryIds.get('Bebidas');
  const sidesId = categoryIds.get('Guarniciones');
  const suggestionKinds = ['acompanamiento', 'bebida'];
  const reglas = [...categoryIds.entries()].map(([nombre, categoria_id]) => ({
    categoria_id,
    categoria_origen: nombre,
    sugerir_tipos:
      nombre === 'Bebidas' ||
      nombre === 'Guarniciones' ||
      nombre === 'Adicionales'
        ? ['acompanamiento']
        : suggestionKinds,
  }));
  const upsell_config = {
    upselling: true,
    pre_checkout: {
      activo: true,
      tipos: suggestionKinds,
      max_productos: 12,
      categorias: [
        { id: sidesId, tipo: 'acompanamiento' },
        { id: drinksId, tipo: 'bebida' },
      ],
      reglas,
    },
  };

  const { error: upsellErr } = await supabase
    .from('comercios')
    .update({
      upsell_config,
      en_linea: true,
      onboarding_completed: true,
      updated_at: new Date().toISOString(),
    })
    .eq('id', comercio.id);
  if (upsellErr) throw upsellErr;

  const { error: settingsErr } = await supabase.from('upsell_settings').upsert(
    {
      comercio_id: comercio.id,
      enabled: true,
      show_add_to_cart: true,
      show_cart: true,
      show_checkout: true,
      max_add_suggestions: 2,
      max_cart_suggestions: 3,
      max_checkout_suggestions: 2,
      free_delivery_order_types: ['delivery'],
    },
    { onConflict: 'comercio_id' },
  );
  if (settingsErr) throw settingsErr;

  console.log('\n=== DONE ===');
  console.log(`URL: https://elmenuxfa.com/v/${SLUG}`);
  console.log(`Admin: https://app.elmenuxfa.com`);
  console.log(`Email: ${EMAIL}`);
  console.log(`Password: ${PASSWORD}`);
  console.log(`WhatsApp: ${WHATSAPP}`);
  console.log(`Instagram: ${INSTAGRAM}`);
  console.log(`Products: ${productCount}`);
  console.log(`FX: BCV EUR ${eurRate} VES (auto)`);
  console.log(`Delivery min: $3 (zones from Alegría)`);
  console.log(`Gift card (redeemed): ${card.code}`);
  console.log(`Comercio id: ${comercio.id}`);
  console.log(
    'NOTE: Precios son provisionales (PDF sin precios). Admin puede editarlos.',
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
