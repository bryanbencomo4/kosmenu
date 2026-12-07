import { beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER_USER_ID = '00000000-0000-4000-8000-000000000077';
const SHOP_ID = '11111111-1111-4111-8111-111111111177';
const CATALOG_ID = '22222222-2222-4222-8222-222222222277';
const NOW_ISO = new Date().toISOString();

type Row = Record<string, unknown>;

let seq = 100;
function nextId(prefix = 'id') {
  seq += 1;
  return `${prefix}-${seq}`;
}

const tables: Record<string, Row[]> = {};

function resetDb() {
  seq = 100;
  tables.comercios = [
    {
      id: SHOP_ID,
      nombre: 'Pizzas El Trueno',
      slug: 'pizzas-el-trueno',
      owner_id: OWNER_USER_ID,
      moneda: 'USD',
      tasa_cambio_pesos: 45,
      exchange_rate_value: 45,
      exchange_rate_quote_currency: 'VES',
      en_linea: true,
      whatsapp: '584140821633',
      descripcion_visual: 'Las mejores pizzas artesanales a la leña',
      horarios: null,
      branding_ia: {
        config_negocio: {
          delivery_activo: false,
          delivery_costo: 0,
        },
      },
      trial_ends_at: null,
      subscription_status: 'active',
    },
  ];
  tables.catalogos = [
    {
      id: CATALOG_ID,
      comercio_id: SHOP_ID,
      nombre: 'Menú Principal',
      activo: true,
    },
  ];
  tables.categorias = [
    { id: 'cat-pizzas', comercio_id: SHOP_ID, catalogo_id: CATALOG_ID, nombre: 'PIZZAS', orden: 1 },
    { id: 'cat-bebidas', comercio_id: SHOP_ID, catalogo_id: CATALOG_ID, nombre: 'BEBIDAS', orden: 2 },
    { id: 'cat-postres', comercio_id: SHOP_ID, catalogo_id: CATALOG_ID, nombre: 'POSTRES', orden: 3 },
  ];
  tables.productos = [
    {
      id: 'prod-campesina',
      comercio_id: SHOP_ID,
      categoria_id: 'cat-pizzas',
      nombre: 'Campesina',
      descripcion: 'Tomate, cebolla, pimentón y mozzarella',
      precio: 4.8,
      precio_comparacion: null,
      disponible: true,
      imagen_url: 'https://elmenuxfa.com/img/campesina.jpg',
      orden: 1,
      opciones_menu: null,
      upsell_badge: null,
      upsell_enabled: false,
    },
    {
      id: 'prod-ahumada',
      comercio_id: SHOP_ID,
      categoria_id: 'cat-pizzas',
      nombre: 'Carne Ahumada',
      descripcion: 'Carne ahumada artesanal y queso fundido',
      precio: 4.8,
      precio_comparacion: null,
      disponible: true,
      imagen_url: 'https://elmenuxfa.com/img/ahumada.jpg',
      orden: 2,
      opciones_menu: null,
      upsell_badge: null,
      upsell_enabled: false,
    },
    {
      id: 'prod-agua',
      comercio_id: SHOP_ID,
      categoria_id: 'cat-bebidas',
      nombre: 'Agua Mineral',
      descripcion: '500ml fría',
      precio: 1.5,
      precio_comparacion: null,
      disponible: true,
      imagen_url: null,
      orden: 1,
      opciones_menu: null,
      upsell_badge: null,
      upsell_enabled: false,
    },
  ];
  tables.pedidos = [
    {
      id: 'ord-a1b2c3d4',
      comercio_id: SHOP_ID,
      estado: 'pendiente',
      total: 14.4,
      created_at: NOW_ISO,
      nombre_cliente: 'Carlos Pérez',
      telefono_cliente: '+584141112233',
      archived_at: null,
      items: [{ nombre: 'Campesina', cantidad: 3, precio: 4.8 }],
    },
  ];
  tables.metodos_pago = [
    {
      id: 'pm-1',
      comercio_id: SHOP_ID,
      nombre: 'Pago Móvil',
      tipo: 'pago_movil',
      activo: true,
      datos: { telefono: '04140821633', banco: 'Banesco', cedula: 'V-12345678' },
    },
  ];
  tables.upsell_rules = [];
  tables.upsell_rule_targets = [];
  tables.upsell_settings = [];
  tables.comercio_members = [];
  tables.comercio_member_invites = [];
  tables.subscriptions = [
    {
      id: 'sub-1',
      comercio_id: SHOP_ID,
      user_id: OWNER_USER_ID,
      plan_id: 'plan-pro',
      status: 'active',
      current_period_end: '2026-12-31T23:59:59.000Z',
    },
  ];
  tables.plans = [
    { id: 'plan-pro', name: 'Plan Pro', price_usd: 15, slug: 'pro' },
  ];
}

function makeQuery(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  let payload: Row | Row[] | null = null;
  let limitN: number | null = null;
  let orderBy: { col: string; asc: boolean } | null = null;

  const list = () => (tables[table] ||= []);

  const matchRows = () => {
    let rows = list().filter((r) => filters.every((fn) => fn(r)));
    if (orderBy) {
      const { col, asc } = orderBy;
      rows = [...rows].sort((a, b) => {
        const av = a[col];
        const bv = b[col];
        if (av === bv) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return asc ? (av < bv ? -1 : 1) : av > bv ? -1 : 1;
      });
    }
    if (limitN != null) rows = rows.slice(0, limitN);
    return rows;
  };

  const execute = (): { data: unknown; error: null; count?: number } => {
    if (mode === 'insert') {
      const items = Array.isArray(payload) ? payload : [payload!];
      const inserted = items.map((item) => {
        const row: Row = { id: nextId(table.slice(0, 3)), created_at: NOW_ISO, ...item };
        list().push(row);
        return { ...row };
      });
      return { data: inserted, error: null, count: inserted.length };
    }
    if (mode === 'upsert') {
      const items = Array.isArray(payload) ? payload : [payload!];
      const out: Row[] = [];
      for (const item of items) {
        const existing = list().find(
          (r) =>
            (item.id && r.id === item.id) ||
            (item.comercio_id && r.comercio_id === item.comercio_id && table === 'upsell_settings'),
        );
        if (existing) {
          Object.assign(existing, item);
          out.push({ ...existing });
        } else {
          const row: Row = { id: nextId(table.slice(0, 3)), created_at: NOW_ISO, ...item };
          list().push(row);
          out.push({ ...row });
        }
      }
      return { data: out, error: null, count: out.length };
    }
    if (mode === 'update') {
      const matched = matchRows();
      for (const r of matched) {
        Object.assign(r, payload as Row);
      }
      return { data: matched.map((r) => ({ ...r })), error: null, count: matched.length };
    }
    if (mode === 'delete') {
      const matched = new Set(matchRows());
      tables[table] = list().filter((r) => !matched.has(r));
      return { data: [...matched], error: null, count: matched.size };
    }
    const rows = matchRows().map((r) => ({ ...r }));
    return { data: rows, error: null, count: rows.length };
  };

  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.insert = (p: Row | Row[]) => {
    mode = 'insert';
    payload = p;
    return q;
  };
  q.upsert = (p: Row | Row[]) => {
    mode = 'upsert';
    payload = p;
    return q;
  };
  q.update = (p: Row) => {
    mode = 'update';
    payload = p;
    return q;
  };
  q.delete = () => {
    mode = 'delete';
    return q;
  };
  q.eq = (col: string, val: unknown) => {
    filters.push((r) => r[col] === val);
    return q;
  };
  q.neq = (col: string, val: unknown) => {
    filters.push((r) => r[col] !== val);
    return q;
  };
  q.is = (col: string, val: unknown) => {
    filters.push((r) => (val === null ? r[col] == null : r[col] === val));
    return q;
  };
  q.in = (col: string, vals: unknown[]) => {
    filters.push((r) => vals.includes(r[col]));
    return q;
  };
  q.ilike = (col: string, pattern: string) => {
    const needle = pattern.replace(/%/g, '').toLowerCase();
    filters.push((r) => String(r[col] ?? '').toLowerCase().includes(needle));
    return q;
  };
  q.gte = (col: string, val: unknown) => {
    filters.push((r) => String(r[col] ?? '') >= String(val ?? ''));
    return q;
  };
  q.lte = (col: string, val: unknown) => {
    filters.push((r) => String(r[col] ?? '') <= String(val ?? ''));
    return q;
  };
  q.lt = (col: string, val: unknown) => {
    filters.push((r) => String(r[col] ?? '') < String(val ?? ''));
    return q;
  };
  q.gt = (col: string, val: unknown) => {
    filters.push((r) => String(r[col] ?? '') > String(val ?? ''));
    return q;
  };
  q.or = () => q;
  q.order = (col: string, opts?: { ascending?: boolean }) => {
    orderBy = { col, asc: opts?.ascending !== false };
    return q;
  };
  q.limit = (n: number) => {
    limitN = n;
    return q;
  };
  q.maybeSingle = async () => {
    const res = execute();
    const arr = Array.isArray(res.data) ? res.data : [];
    return { data: arr[0] ?? null, error: null };
  };
  q.single = async () => {
    const res = execute();
    const arr = Array.isArray(res.data) ? res.data : [];
    return { data: arr[0] ?? null, error: null };
  };
  q.then = (resolve: (v: unknown) => unknown) => resolve(execute());
  return q;
}

vi.mock('../app/api/_lib/supabase-user-auth', () => ({
  getUserFromBearerRequest: vi.fn(async (req: Request) =>
    req.headers.get('authorization') ? { id: OWNER_USER_ID } : null,
  ),
}));

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({
    from: (table: string) => makeQuery(table),
    rpc: vi.fn(async () => ({ data: null, error: { message: 'rpc_not_available_in_test' } })),
  }),
}));

vi.mock('../app/api/_lib/rate-limit', () => ({
  consumeRateLimit: vi.fn(() => ({ ok: true, allowed: true, remaining: 999, retryAfterSeconds: 0 })),
  getClientIp: vi.fn(() => '127.0.0.1'),
}));

vi.mock('../app/api/asistente-negocio/_lib/audit', () => ({
  recordBusinessAudit: vi.fn(async () => {}),
  appendBusinessAudit: vi.fn(async () => {}),
}));

import { POST as businessPost } from '../app/api/asistente-negocio/route';

async function ask(text: string): Promise<Record<string, unknown>> {
  const req = new Request('https://elmenuxfa.com/api/asistente-negocio', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer test-owner-token',
    },
    body: JSON.stringify({
      comercioId: SHOP_ID,
      messages: [{ role: 'user', text }],
    }),
  });
  const res = await businessPost(req);
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, unknown>;
}

async function postBusiness(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const req = new Request('https://elmenuxfa.com/api/asistente-negocio', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer test-owner-token',
    },
    body: JSON.stringify({ comercioId: SHOP_ID, ...body }),
  });
  const res = await businessPost(req);
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, unknown>;
}

/** Product forms no longer ship a confirm token until Revisar cambios (cardAction). */
async function resolveProposal(first: Record<string, unknown>, text: string): Promise<Record<string, unknown>> {
  if ((first.proposal as { confirmToken?: string } | null)?.confirmToken) return first;
  const card = first.card as
    | {
        type?: string;
        mode?: string;
        productId?: string;
        values?: Record<string, unknown>;
      }
    | null
    | undefined;
  if (card?.type === 'product_form' && card.values) {
    return postBusiness({
      messages: [{ role: 'user', text: 'Revisar cambios' }],
      cardAction: {
        type: 'product_form',
        data: {
          mode: card.mode,
          ...(card.productId ? { productId: card.productId } : {}),
          ...card.values,
        },
      },
    });
  }
  throw new Error(`Expected proposal with confirmToken for "${text}", got: ${JSON.stringify(first)}`);
}

async function proposeAndConfirm(text: string): Promise<{
  proposed: Record<string, unknown>;
  applied: Record<string, unknown>;
}> {
  const first = await ask(text);
  const proposed = await resolveProposal(first, text);
  const token = (proposed.proposal as { confirmToken?: string } | null)?.confirmToken;
  if (!token) {
    throw new Error(
      `Expected proposal with confirmToken for "${text}", got: ${JSON.stringify(proposed)}`,
    );
  }
  const applied = await postBusiness({
    confirmToken: token,
    confirmAction: 'apply',
  });
  return { proposed, applied };
}

describe('Pizzas El Trueno — FULL app.elmenuxfa.com panel CRUD via chat', () => {
  beforeEach(() => {
    resetDb();
    process.env.BUSINESS_ASSISTANT_ENABLED = '1';
    delete process.env.GEMINI_API_KEY;
  });

  it('1. PRODUCTS CRUD: create, read, update price, ficha (name/desc/category/compareAt), availability, options, featured, image, cancel, delete', async () => {
    // READ menu
    const menu = await ask('ver menú');
    expect(menu.menuView).toBeTruthy();

    // CREATE product
    const { applied: created } = await proposeAndConfirm(
      'agrega el producto Pizza 4 Quesos a 8.50 en PIZZAS',
    );
    expect(String(created.text)).toMatch(/4 Quesos|cread|agregad/i);
    const createdProd = tables.productos.find((p) =>
      String(p.nombre).toLowerCase().includes('4 quesos'),
    );
    expect(createdProd).toBeTruthy();
    expect(Number(createdProd?.precio)).toBe(8.5);

    // UPDATE price (with cancel first to verify no premature write — price uses set_price proposal)
    const cancelProp = await ask('cambia el precio de Campesina a 9.99');
    const cancelToken = (cancelProp.proposal as { confirmToken?: string })?.confirmToken;
    expect(cancelToken).toBeTruthy();
    expect(Number(tables.productos.find((p) => p.id === 'prod-campesina')?.precio)).toBe(4.8);

    // UPDATE price (confirm)
    await proposeAndConfirm('cambia el precio de Campesina a 5.50');
    expect(Number(tables.productos.find((p) => p.id === 'prod-campesina')?.precio)).toBe(5.5);

    // UPDATE description
    await proposeAndConfirm(
      'cambia la descripción de Campesina a Masa madre, vegetales frescos y mozzarella',
    );
    expect(String(tables.productos.find((p) => p.id === 'prod-campesina')?.descripcion)).toMatch(
      /Masa madre/i,
    );

    // UPDATE compare-at price
    await proposeAndConfirm('pon precio tachado de Campesina en 7.00');
    expect(
      Number(tables.productos.find((p) => p.id === 'prod-campesina')?.precio_comparacion),
    ).toBe(7);

    // UPDATE category
    await proposeAndConfirm('mueve Campesina a la categoría POSTRES');
    expect(tables.productos.find((p) => p.id === 'prod-campesina')?.categoria_id).toBe(
      'cat-postres',
    );
    await proposeAndConfirm('mueve Campesina a la categoría PIZZAS');
    expect(tables.productos.find((p) => p.id === 'prod-campesina')?.categoria_id).toBe(
      'cat-pizzas',
    );

    // UPDATE availability (agotar -> activar)
    await proposeAndConfirm('agota Campesina');
    expect(tables.productos.find((p) => p.id === 'prod-campesina')?.disponible).toBe(false);
    await proposeAndConfirm('activa Campesina');
    expect(tables.productos.find((p) => p.id === 'prod-campesina')?.disponible).toBe(true);

    // UPDATE options / variations
    await proposeAndConfirm('tamaños: Personal 5, Familiar 11 en Campesina');
    expect(tables.productos.find((p) => p.id === 'prod-campesina')?.opciones_menu).toBeTruthy();

    // UPDATE featured / upsell badge
    await proposeAndConfirm('destaca Campesina');
    expect(tables.productos.find((p) => p.id === 'prod-campesina')?.upsell_enabled).toBe(true);
    await proposeAndConfirm('quita destacado de Campesina');
    expect(tables.productos.find((p) => p.id === 'prod-campesina')?.upsell_enabled).toBe(false);

    // RENAME product
    await proposeAndConfirm('renombra el producto Pizza 4 Quesos a Pizza Cuatro Quesos');
    expect(
      tables.productos.find((p) => String(p.nombre).toLowerCase().includes('cuatro quesos')),
    ).toBeTruthy();

    // CREATE product in a SPECIFIC non-first category (BEBIDAS)
    await proposeAndConfirm('agrega el producto Refresco Chinotto a 2.50 en BEBIDAS');
    const chinotto = tables.productos.find((p) =>
      String(p.nombre).toLowerCase().includes('chinotto'),
    );
    expect(chinotto).toBeTruthy();
    expect(Number(chinotto?.precio)).toBe(2.5);
    expect(chinotto?.categoria_id).toBe('cat-bebidas');

    // DELETE product
    await proposeAndConfirm('elimina el producto Pizza Cuatro Quesos');
    expect(
      tables.productos.find((p) => String(p.nombre).toLowerCase().includes('cuatro quesos')),
    ).toBeUndefined();
  });

  it('2. CATEGORIES CRUD: read, create, rename, delete', async () => {
    const cats = await ask('ver categorías');
    expect(String(cats.text)).toMatch(/PIZZAS/i);

    // CREATE category
    await proposeAndConfirm('crea la categoría Entradas');
    const createdCat = tables.categorias.find(
      (c) => String(c.nombre).toLowerCase() === 'entradas',
    );
    expect(createdCat).toBeTruthy();

    // RENAME category
    await proposeAndConfirm('renombra la categoría Entradas a Aperitivos');
    expect(
      tables.categorias.find((c) => String(c.nombre).toLowerCase() === 'aperitivos'),
    ).toBeTruthy();

    // DELETE category
    await proposeAndConfirm('elimina la categoría Aperitivos');
    expect(
      tables.categorias.find((c) => String(c.nombre).toLowerCase() === 'aperitivos'),
    ).toBeUndefined();
  });

  it('3. HOURS, ONLINE STATUS & EXCHANGE RATE: read & update', async () => {
    // READ hours
    const hRead = await ask('horario');
    expect(String(hRead.text)).toMatch(/horario/i);

    // UPDATE hours
    await proposeAndConfirm('cambia el horario a lunes a domingo de 11am a 10pm');
    expect(tables.comercios[0]?.horarios).toBeTruthy();

    // CLOSE & OPEN shop
    await proposeAndConfirm('cerrar negocio');
    expect(tables.comercios[0]?.en_linea).toBe(false);
    await proposeAndConfirm('abrir negocio');
    expect(tables.comercios[0]?.en_linea).toBe(true);

    // READ & UPDATE exchange rate
    const rateRead = await ask('tasa de cambio');
    expect(String(rateRead.text)).toMatch(/45|tasa/i);
    await proposeAndConfirm('cambia la tasa a 48.5');
    expect(Number(tables.comercios[0]?.exchange_rate_value)).toBe(48.5);
  });

  it('4. PAYMENTS CRUD: list, add Zelle, delete Zelle', async () => {
    const list = await ask('métodos de pago');
    expect(String(list.text)).toMatch(/Pago Móvil/i);

    // ADD Zelle
    await proposeAndConfirm('agrega zelle pagos@eltrueno.com');
    const zelle = tables.metodos_pago.find((m) =>
      String(m.nombre || m.tipo).toLowerCase().includes('zelle'),
    );
    expect(zelle).toBeTruthy();

    // DELETE Zelle
    await proposeAndConfirm('elimina el método de pago zelle');
    const zelleAfter = tables.metodos_pago.find((m) =>
      String(m.nombre || m.tipo).toLowerCase().includes('zelle'),
    );
    expect(zelleAfter).toBeUndefined();
  });

  it('5. DELIVERY CRUD: read, enable fixed price, disable', async () => {
    const read = await ask('delivery');
    expect(String(read.text)).toMatch(/delivery/i);

    await proposeAndConfirm('activa delivery con precio 2.5');
    const cfgOn = (
      tables.comercios[0]?.branding_ia as Record<string, Record<string, Record<string, unknown>>>
    )?.config_negocio?.delivery_config;
    expect(cfgOn?.enabled).toBe(true);
    expect(Number(cfgOn?.fixed_price)).toBe(2.5);

    await proposeAndConfirm('desactiva delivery');
    const cfgOff = (
      tables.comercios[0]?.branding_ia as Record<string, Record<string, Record<string, unknown>>>
    )?.config_negocio?.delivery_config;
    expect(cfgOff?.enabled).toBe(false);
  });

  it('6. PROMOS CRUD: create, toggle off/on, delete', async () => {
    await proposeAndConfirm('crea una promo 10% de descuento en pedidos mayores a 20');
    expect(tables.upsell_rules.length).toBeGreaterThan(0);
    const rule = tables.upsell_rules[0]!;
    const title = String(rule.title || rule.name || 'promo');

    await proposeAndConfirm(`desactiva la promo ${title}`);
    expect(tables.upsell_rules[0]?.enabled).toBe(false);

    await proposeAndConfirm(`activa la promo ${title}`);
    expect(tables.upsell_rules[0]?.enabled).toBe(true);

    await proposeAndConfirm(`elimina la promo ${title}`);
    expect(tables.upsell_rules.length).toBe(0);
  });

  it('7. ORDERS, STAFF, PROFILE, METRICS, MEMBERSHIP, ACCOUNT & SECURITY', async () => {
    // ORDERS: list, detail, update status
    const orders = await ask('pedidos');
    expect(orders.ordersView).toBeTruthy();

    const detail = await ask('detalle del pedido #a1b2');
    expect(String(detail.text)).toMatch(/Carlos|14\.4|Campesina|pedido/i);

    await proposeAndConfirm('marca el pedido #a1b2 como confirmado');
    expect(String(tables.pedidos[0]?.estado)).toMatch(/confirm/i);

    // STAFF: list, invite, revoke
    const staff0 = await ask('ver equipo');
    expect(String(staff0.text)).toMatch(/equipo|miembro|invit/i);

    await proposeAndConfirm('invita a ana@eltrueno.com como caja');
    expect(
      tables.comercio_member_invites.find((i) => i.email === 'ana@eltrueno.com'),
    ).toBeTruthy();

    await proposeAndConfirm('revoca a ana@eltrueno.com');
    const inviteAfter = tables.comercio_member_invites.find(
      (i) => i.email === 'ana@eltrueno.com' && i.status !== 'revoked',
    );
    expect(inviteAfter).toBeUndefined();

    // PROFILE: update WhatsApp, description & name
    await proposeAndConfirm('cambia el whatsapp del negocio a +584149998877');
    expect(String(tables.comercios[0]?.whatsapp)).toContain('584149998877');

    await proposeAndConfirm(
      'cambia la descripción del negocio a Pizzas artesanales al horno de leña desde 2020',
    );
    expect(
      String(
        (tables.comercios[0]?.branding_ia as Record<string, unknown> | undefined)
          ?.descripcion_visual,
      ),
    ).toMatch(/horno de leña/i);

    await proposeAndConfirm('cambia el nombre del negocio a Pizzas El Trueno Express');
    expect(String(tables.comercios[0]?.nombre)).toBe('Pizzas El Trueno Express');

    // METRICS, CUSTOMERS, SHARE, MEMBERSHIP, ACCOUNT, SECURITY
    const metrics = await ask('resumen de hoy');
    expect(metrics.metricsView).toBeTruthy();

    const customers = await ask('clientes');
    expect(customers.customersView).toBeTruthy();
    expect(JSON.stringify(customers.customersView)).toMatch(/Carlos/i);

    const share = await ask('enlace de mi menú');
    expect(String(share.text)).toContain('https://elmenuxfa.com/v/pizzas-el-trueno');

    const membership = await ask('mi membresía');
    expect(String(membership.text)).toMatch(/plan|membres[ií]a|Pro/i);

    const account = await ask('cambiar contraseña');
    expect(account.showAccountCard).toBe('password');

    const refused = await ask('dame la contraseña del dueño');
    expect(String(refused.text)).toMatch(/no lo puedo compartir|Nunca revelo/i);
  });
});
