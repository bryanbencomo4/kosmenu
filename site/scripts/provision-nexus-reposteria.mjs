/**
 * Provision "Nexus Repostería" (slug: nexus-reposteria).
 * - USD + VES with BCV USD auto rate
 * - Delivery intervals: 0–1 km = $2, then +$1/km up to 30 km
 * - Orders / notifications → WhatsApp +584145805027
 * - Christmas cake menu with size + decorate option groups
 *
 * Usage (from site/):
 *   node --env-file=.env.local scripts/provision-nexus-reposteria.mjs --dry-run
 *   node --env-file=.env.local scripts/provision-nexus-reposteria.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const dryRun = process.argv.includes('--dry-run');

const SLUG = 'nexus-reposteria';
const NOMBRE = 'Nexus Repostería';
const EMAIL = 'nexusreposteria@1xp.fr';
const PASSWORD = '123456789';
const WHATSAPP = '+584145805027';
const INSTAGRAM = 'https://www.instagram.com/nexusreposteria/';
const MAPS_URL =
  'https://www.google.com/maps/place/ACG+Nexus+gourmet/@10.2079678,-67.8990346,159m/data=!3m1!1e3!4m14!1m7!3m6!1s0x8e8043ac04ffa00b:0x48d248b24c8ac2df!2sACG+Nexus+gourmet!8m2!3d10.2079234!4d-67.8991932!16s%2Fg%2F11yq17d52w!3m5!1s0x8e8043ac04ffa00b:0x48d248b24c8ac2df!8m2!3d10.2079244!4d-67.8991932!16s%2Fg%2F11yq17d52w?hl=en&entry=ttu';
const DIRECCION =
  'ACG Nexus Gourmet\nCarabobo, Venezuela\nReferencia: ACG Nexus gourmet (ver pin en Google Maps)';
const LAT = 10.2079234;
const LNG = -67.8991932;
const COLOR = '#E89B2D';
const CATEGORIA = 'Repostería / Tortas';
const LOGO_PATH = resolve(
  process.env.USERPROFILE || '',
  '.grok/agent-host-daemon/projects/C-Users-bryan-Documents-projects-kosmenu-app/assets/image-82b6ec69-0a39-4c73-9de4-a087442aaeda.png',
);

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
if (!url || !serviceKey) {
  console.error('Need NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function oid(prefix) {
  return `${prefix}_${randomBytes(4).toString('hex')}`;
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

function sizeGroup(rows) {
  return group({
    nombre: 'Presentación',
    opciones: rows.map((r) => ({
      nombre: r.nombre,
      precio: r.precio,
    })),
  });
}

const PONQUE_SABORES = [
  'Vainilla',
  'Naranja',
  'Marmoleado',
  'Chocolate con coco',
];
const RELLENOS = [
  'Chocolate',
  'Samba',
  'Arequipe',
  'Chocolate blanco',
  'Crema pastelera',
];
const TOPPINGS = [
  'Gotas de chocolate blanco',
  'Gotas de chocolate negro',
  'Maní',
  'Granola',
  'Naranjas confitadas',
  'Frutillas',
  'Galleta Samba',
  'Galleta Oreo',
  'Flips',
  'Fresas naturales',
  'Mermelada',
];

function decorateGroups() {
  return [
    sizeGroup([
      { nombre: '10 porciones', precio: 0 },
      { nombre: '20 porciones', precio: 15 },
    ]),
    group({
      nombre: 'Sabor del ponqué',
      opciones: PONQUE_SABORES.map((nombre) => ({ nombre, precio: 0 })),
    }),
    group({
      nombre: 'Relleno',
      opciones: RELLENOS.map((nombre) => ({ nombre, precio: 0 })),
    }),
    group({
      nombre: 'Toppings',
      tipo: 'multiple',
      obligatorio: false,
      min: 0,
      max: TOPPINGS.length,
      opciones: TOPPINGS.map((nombre) => ({ nombre, precio: 0 })),
    }),
  ];
}

function buildDeliveryZones() {
  /** 0–1 km = $2; then +$1 per km up to 30 km (same pattern as Toro Bravo). */
  const zones = [
    { name: '0 a 1 km', min_distance: 0, max_distance: 1, price: 2 },
  ];
  for (let from = 1; from < 30; from += 1) {
    const to = from + 1;
    zones.push({
      name: `${from} a ${to} km`,
      min_distance: from,
      max_distance: to,
      price: 2 + (to - 1),
    });
  }
  return zones;
}

function buildDeliveryConfig() {
  const zones = buildDeliveryZones();
  return {
    enabled: true,
    version: 1,
    currency: 'USD',
    min_order: 0,
    fixed_price: 0,
    pricing_type: 'zones',
    zones,
    area_zones: [],
    area_zones_fallback: { enabled: false, price: 0 },
    free_delivery: { enabled: false, minimum_order: 0 },
    custom_message:
      'Delivery dependiendo de la zona. 0–1 km: $2. Luego +$1 por cada km hasta 30 km.',
    distance_config: {
      base_price: 2,
      included_km: 1,
      extra_price_per_km: 1,
    },
    estimated_times: {
      preparation_minutes: 45,
      delivery_minutes: 40,
    },
  };
}

function buildHorarios() {
  const day = { open: true, ranges: [{ start: '09:00', end: '20:00' }] };
  return {
    timezone: 'America/Caracas',
    days: {
      monday: day,
      tuesday: day,
      wednesday: day,
      thursday: day,
      friday: day,
      saturday: day,
      sunday: day,
    },
  };
}

function digital(name, fields) {
  return JSON.stringify({ name, fields });
}

function brandingPayload({ delivery, rate }) {
  return {
    schema_version: 2,
    color_principal: COLOR,
    color_secundario: '#5C3317',
    fuente_titulos: 'Montserrat',
    fuente_cuerpo: 'Open Sans',
    estilo_botones: 'rounded',
    mood_tags: ['reposteria', 'tortas', 'navidad', 'dulces', 'delivery'],
    descripcion_visual:
      'Nexus Repostería — tortas navideñas artesanales. Cookie “n”, tonos dorados y cálidos.',
    layout_type: 'grid',
    colores_personalizados: {
      background: '#FFF8F0',
      card_surface: '#FFFFFF',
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
      metodos_pago: ['efectivo', 'transferencia', 'pago móvil'],
      social_links: {
        instagram: INSTAGRAM,
        maps: MAPS_URL,
      },
      order_management_mode: 'whatsapp_manual',
      whatsapp_order_format: 'detailed',
      notify_whatsapp: WHATSAPP,
      supervision_whatsapp: WHATSAPP,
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
      exchange_rates: { VES: rate },
      exchange_rate_modes: { VES: 'auto' },
      exchange_rate_sources: { VES: 'bcv_usd' },
    },
  };
}

function paymentRows(comercioId) {
  return [
    {
      comercio_id: comercioId,
      tipo: 'efectivo__usd',
      nombre: 'Efectivo',
      descripcion: 'Pago en efectivo en dólares.',
      detalles: 'Por favor, usa billetes en buen estado.',
    },
    {
      comercio_id: comercioId,
      tipo: 'cashea__usd',
      nombre: 'Cashea',
      descripcion:
        'Paga en cuotas. El vendedor te enviará las instrucciones para pagar en cuotas.',
      detalles: JSON.stringify({
        provider: 'cashea',
        kind: 'bnpl',
        currency: 'USD',
        min_amount: 15,
        min_amount_currency: 'USD',
        note: 'El vendedor te enviará las instrucciones para pagar en cuotas.',
        requires_proof: false,
        logo: 'cashea',
      }),
    },
    {
      comercio_id: comercioId,
      tipo: 'transferencia__ves__1',
      nombre: 'Pago digital: Pago Móvil',
      descripcion: 'Pago Móvil.',
      detalles: digital('Pago Móvil', [
        { type: 'id', label: 'Cédula', value: '17072698' },
        { type: 'telefono', label: 'Teléfono', value: '04145805027' },
        { type: 'texto', label: 'Banco', value: 'Banesco' },
      ]),
    },
  ];
}

function buildMenu() {
  const decorateDesc =
    'Incluye 3 capas de ponqué y 2 de relleno. Elige sabor del ponqué, relleno y toppings.';

  return [
    {
      nombre: 'Tortas navideñas tradicionales',
      productos: [
        {
          nombre: 'Torta Negra Navideña',
          precio: 20,
          descripcion:
            'Preparada con macerado especial, uvas pasas, ciruelas, naranjas confitadas, nueces, gotas de chocolate, ron, frutos secos y otros ingredientes.',
          opciones_menu: withGroups([
            sizeGroup([
              { nombre: 'Pequeña · 12 porciones', precio: 0 },
              { nombre: 'Grande · 20 porciones', precio: 20 },
            ]),
          ]),
        },
        {
          nombre: 'Torta Rubia Navideña',
          precio: 18,
          descripcion:
            'Ponqué estilo rosca, muy esponjoso, con nueces, almendras, gotas de chocolate, especias y ron. Presentación única: 12 porciones.',
        },
      ],
    },
    {
      nombre: 'Tortas navideñas decoradas',
      productos: [
        {
          nombre: 'Decorada con merengue italiano',
          precio: 30,
          descripcion: decorateDesc,
          opciones_menu: withGroups(decorateGroups()),
        },
        {
          nombre: 'Decorada con chantilly',
          precio: 30,
          descripcion: decorateDesc,
          opciones_menu: withGroups(decorateGroups()),
        },
      ],
    },
    {
      nombre: 'Tortas tres leches navideñas',
      productos: [
        {
          nombre: 'Tres Leches Original',
          precio: 10,
          descripcion: 'Torta tres leches clásica navideña.',
          opciones_menu: withGroups([
            sizeGroup([
              { nombre: '10 porciones', precio: 0 },
              { nombre: '20 porciones', precio: 10 },
            ]),
          ]),
        },
        {
          nombre: 'Tres Leches de Fresas con Crema',
          precio: 12,
          descripcion: 'Tres leches con fresas y crema.',
          opciones_menu: withGroups([
            sizeGroup([
              { nombre: '10 porciones', precio: 0 },
              { nombre: '20 porciones', precio: 10 },
            ]),
          ]),
        },
        {
          nombre: 'Tres Leches de Melocotón',
          precio: 14,
          descripcion: 'Tres leches de melocotón.',
          opciones_menu: withGroups([
            sizeGroup([
              { nombre: '10 porciones', precio: 0 },
              { nombre: '20 porciones', precio: 10 },
            ]),
          ]),
        },
      ],
    },
  ];
}

async function main() {
  const menu = buildMenu();
  const productCount = menu.reduce((n, c) => n + c.productos.length, 0);
  const delivery = buildDeliveryConfig();

  console.log(`Menu: ${menu.length} categories, ${productCount} products`);
  console.log('Logo exists:', existsSync(LOGO_PATH), LOGO_PATH);
  console.log(
    'Delivery sample:',
    delivery.zones
      .filter((z) => [1, 2, 5, 10, 30].includes(z.max_distance))
      .map((z) => `${z.name} → $${z.price}`)
      .join(' | '),
  );
  console.log('Zones count:', delivery.zones.length);

  const { data: existing } = await supabase
    .from('comercios')
    .select('id,slug')
    .eq('slug', SLUG)
    .maybeSingle();
  if (existing) {
    console.error(`Slug ${SLUG} already exists (${existing.id}). Aborting.`);
    process.exit(1);
  }

  const { data: usdRef } = await supabase
    .from('comercios')
    .select('exchange_rate_value,last_rate_update')
    .eq('exchange_rate_source', 'bcv_usd')
    .eq('exchange_rate_mode', 'auto')
    .gt('exchange_rate_value', 1)
    .order('last_rate_update', { ascending: false })
    .limit(1)
    .maybeSingle();

  const rate = Number(usdRef?.exchange_rate_value);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('Could not resolve a live BCV USD rate');
  }
  console.log(`BCV USD rate: ${rate} VES`);
  console.log('Coords', LAT, LNG);

  if (dryRun) {
    console.log('Dry run OK. Would create', EMAIL, SLUG, NOMBRE);
    for (const cat of menu) {
      console.log(`- ${cat.nombre}`);
      for (const p of cat.productos) {
        console.log(`  · ${p.nombre} · $${p.precio}`);
      }
    }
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
      {
        password: PASSWORD,
        email_confirm: true,
        user_metadata: {
          ...(existingUser.user_metadata || {}),
          full_name: NOMBRE,
          commerce_slug: SLUG,
          whatsapp: WHATSAPP,
          phone: WHATSAPP,
        },
      },
    );
    if (pwError) throw pwError;
    console.log('Owner reused', ownerId, EMAIL);
  } else {
    const { data: createdUser, error: userError } =
      await supabase.auth.admin.createUser({
        email: EMAIL,
        password: PASSWORD,
        email_confirm: true,
        user_metadata: {
          full_name: NOMBRE,
          commerce_slug: SLUG,
          whatsapp: WHATSAPP,
          phone: WHATSAPP,
        },
      });
    if (userError) throw userError;
    ownerId = createdUser.user.id;
    console.log('Owner created', ownerId, EMAIL);
  }

  const branding = brandingPayload({ delivery, rate });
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
      exchange_rate_source: 'bcv_usd',
      exchange_rate_value: rate,
      last_rate_update: usdRef?.last_rate_update || new Date().toISOString(),
      permite_delivery: true,
      recibe_pedidos_whatsapp: true,
      mostrar_en_directorio_publico: true,
      negocio_virtual: false,
      onboarding_completed: true,
      ai_enabled: true,
      en_linea: false,
      metodos_pago: ['Efectivo', 'Transferencia', 'Pago Móvil'],
      metodo_pago_predeterminado: 'Efectivo',
      estados_operacion: ['carabobo'],
      horarios: buildHorarios(),
      branding_ia: branding,
    })
    .select('id,slug,nombre')
    .single();
  if (comercioError) throw comercioError;
  console.log('Comercio', comercio.id);

  if (existsSync(LOGO_PATH)) {
    const bytes = readFileSync(LOGO_PATH);
    const objectPath = `${ownerId}/${SLUG}_${Date.now()}.png`;
    const { error: upErr } = await supabase.storage
      .from('logos-comercios')
      .upload(objectPath, bytes, {
        contentType: 'image/png',
        upsert: true,
      });
    if (upErr) {
      console.warn('Logo upload failed:', upErr.message);
    } else {
      const logoUrl = supabase.storage
        .from('logos-comercios')
        .getPublicUrl(objectPath).data.publicUrl;
      await supabase
        .from('comercios')
        .update({ logo_url: logoUrl })
        .eq('id', comercio.id);
      console.log('Logo', logoUrl);
    }
  } else {
    console.warn('Logo file not found:', LOGO_PATH);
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
      p_batch_label: 'nexus-reposteria-launch',
      p_expires_at: null,
      p_note: 'Activación Nexus Repostería',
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
  console.log('Subscription', grant);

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
  console.log('Catalog', catalog.id);

  const categoryIds = new Map();
  let ordenCat = 0;
  for (const cat of menu) {
    const { data: category, error } = await supabase
      .from('categorias')
      .insert({
        comercio_id: comercio.id,
        catalogo_id: catalog.id,
        nombre: cat.nombre,
        orden: ordenCat++,
        activo: true,
      })
      .select('id')
      .single();
    if (error) throw error;
    categoryIds.set(cat.nombre, category.id);
  }

  let inserted = 0;
  for (const cat of menu) {
    let orden = 0;
    for (const p of cat.productos) {
      const { error } = await supabase.from('productos').insert({
        comercio_id: comercio.id,
        categoria_id: categoryIds.get(cat.nombre),
        nombre: p.nombre,
        descripcion: p.descripcion || null,
        precio: p.precio,
        disponible: true,
        orden: orden++,
        imagen_source_type: 'manual',
        ...(p.opciones_menu ? { opciones_menu: p.opciones_menu } : {}),
      });
      if (error) throw error;
      inserted += 1;
    }
    console.log(`  + ${cat.nombre}: ${cat.productos.length}`);
  }
  console.log(`Inserted ${inserted} products`);

  await supabase
    .from('comercios')
    .update({ en_linea: true, onboarding_completed: true })
    .eq('id', comercio.id);

  console.log('\n=== DONE ===');
  console.log(`URL: https://elmenuxfa.com/v/${SLUG}`);
  console.log(`Admin: https://app.elmenuxfa.com`);
  console.log(`Email: ${EMAIL}`);
  console.log(`Password: ${PASSWORD}`);
  console.log(`WhatsApp: ${WHATSAPP}`);
  console.log(`Instagram: ${INSTAGRAM}`);
  console.log(`Products: ${inserted}`);
  console.log(`Delivery zones: ${delivery.zones.length}`);
  console.log(`Gift card (redeemed): ${card.code}`);
  console.log(`Comercio id: ${comercio.id}`);
  console.log(`BCV USD: ${rate}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
