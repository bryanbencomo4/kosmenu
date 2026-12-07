import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';
import { verifyConfirmToken } from '../app/api/asistente-negocio/_lib/confirm';

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const menuAssetsState = vi.hoisted(() => ({ cartaOk: true }));

/** Fake PostgREST chain: supports eq/in filters, maybeSingle and awaiting the list. */
function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  for (const m of ['select', 'order', 'limit', 'gte', 'lte', 'gt', 'lt', 'neq', 'not', 'is']) chain[m] = self;
  chain.eq = (col: string, val: unknown) => {
    filters.push((r) => String(r[col]) === String(val));
    return chain;
  };
  chain.in = (col: string, vals: unknown[]) => {
    filters.push((r) => vals.map(String).includes(String(r[col])));
    return chain;
  };
  const rows = () => (db[table] || []).filter((r) => filters.every((f) => f(r)));
  chain.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
  chain.single = async () => ({ data: rows()[0] ?? null, error: null });
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null });
  return chain;
}

const authUsers: Record<string, { email: string; user_metadata?: Record<string, unknown> }> = {};

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({
    from: (table: string) => builder(table),
    rpc: async () => ({ data: null, error: null }),
    auth: { admin: { getUserById: async (id: string) => ({ data: { user: authUsers[id] ?? null }, error: null }) } },
  }),
}));

vi.mock('../app/api/asistente-negocio/_lib/menu-assets', () => ({
  ensureMenuPrintKitPdfUrl: async () => {
    throw new Error('kit_down');
  },
  ensureMenuCartaPdfUrl: async () => {
    if (!menuAssetsState.cartaOk) throw new Error('carta_down');
    return {
      menuUrl: 'https://elmenuxfa.com/v/tienda-prueba?src=qr',
      plainUrl: 'https://elmenuxfa.com/v/tienda-prueba',
      pdfUrl: 'https://cdn.example/carta.pdf',
    };
  },
}));

const {
  submitProductForm,
  proposeCreateProduct,
  proposeUpdateProduct,
  readDeliveryConfig,
  listPromoRules,
  readKioskSettings,
  readMenuPdfHint,
  readAiCredits,
  readNotificationStatus,
  listStaff,
  proposeRevokeStaff,
  proposeInviteStaff,
} = await import(
  '../app/api/asistente-negocio/_lib/propose-extended'
);

const { readHours, proposeHours, proposeEnLinea, readOrderDetail } = await import(
  '../app/api/asistente-negocio/_lib/tools'
);
const { executeCardAction } = await import('../app/api/asistente-negocio/_lib/card-actions');

const owner = {
  comercioId: 'c-test',
  nombre: 'Tienda de prueba',
  slug: 'tienda-prueba',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
  logoUrl: null,
} as BusinessShop;
const staff = { ...owner, role: 'empleado' } as BusinessShop;

beforeEach(() => {
  menuAssetsState.cartaOk = true;
  db.productos = [
    {
      id: 'p1',
      comercio_id: 'c-test',
      nombre: 'Campesina',
      precio: 6,
      disponible: true,
      descripcion: 'Maíz y queso',
      categoria_id: 'k1',
      precio_comparacion: null,
    },
    {
      id: 'p2',
      comercio_id: 'c-test',
      nombre: 'Refresco',
      precio: 2,
      disponible: true,
      descripcion: null,
      categoria_id: 'k2',
      precio_comparacion: null,
    },
  ];
  db.categorias = [
    { id: 'k1', comercio_id: 'c-test', nombre: 'Pizzas' },
    { id: 'k2', comercio_id: 'c-test', nombre: 'Bebidas' },
    { id: 'kx', comercio_id: 'otro', nombre: 'Ajena' },
  ];
});

describe('1. product form card', () => {
  it('create comes with a prefilled form and no premature confirm token', async () => {
    const r = await proposeCreateProduct('u1', owner, 'crea un producto QA Temporal en Pizzas a 35', {
      nameHint: 'QA Temporal',
      price: 35,
      categoryHint: 'Pizzas',
    });
    expect(r.proposal).toBeUndefined();
    expect(r.card?.type).toBe('product_form');
    if (r.card?.type !== 'product_form') return;
    expect(r.card.mode).toBe('create');
    expect(r.card.values).toMatchObject({ nombre: 'QA Temporal', precio: 35, categoriaId: 'k1' });
    expect(r.card.categories.map((c) => c.id)).toEqual(['k1', 'k2']);
    expect(r.text).toMatch(/Revisar cambios/);
  });

  it('create without price shows the form instead of guessing', async () => {
    const r = await proposeCreateProduct('u1', owner, 'agrega una pizza margarita', {});
    expect(r.proposal).toBeUndefined();
    expect(r.card?.type).toBe('product_form');
  });

  it('submit validates: name, positive price, category of this shop, struck price > price', async () => {
    const bad = await submitProductForm('u1', owner, {
      mode: 'create',
      nombre: 'x',
      precio: '-5',
      categoriaId: 'kx',
      precioComparacion: '1',
    });
    expect(bad.proposal).toBeUndefined();
    expect(bad.text).toMatch(/nombre/);
    expect(bad.text).toMatch(/mayor que 0/);
    expect(bad.text).toMatch(/categoría/);
  });

  it('submit create issues a token-bound proposal with description and struck price', async () => {
    const r = await submitProductForm('u1', owner, {
      mode: 'create',
      nombre: '  QA   Temporal ',
      precio: '35,5',
      categoriaId: 'k2',
      descripcion: 'Prueba',
      precioComparacion: '40',
    });
    expect(r.proposal?.action).toBe('create_product');
    const v = verifyConfirmToken(r.proposal!.confirmToken, { userId: 'u1', comercioId: 'c-test' });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.payload.data).toEqual({
      nombre: 'QA Temporal',
      precio: 35.5,
      categoriaId: 'k2',
      descripcion: 'Prueba',
      precioComparacion: 40,
    });
    expect(r.text).toMatch(/Precio tachado/);
  });

  it('submit edit only proposes the fields that changed', async () => {
    const r = await submitProductForm('u1', owner, {
      mode: 'edit',
      productId: 'p1',
      nombre: 'Campesina',
      precio: '7',
      categoriaId: 'k1',
      descripcion: 'Maíz y queso',
      precioComparacion: '',
    });
    expect(r.proposal?.action).toBe('update_product');
    const v = verifyConfirmToken(r.proposal!.confirmToken, { userId: 'u1', comercioId: 'c-test' });
    if (!v.ok) throw new Error('token');
    expect(v.payload.data).toEqual({ productId: 'p1', productName: 'Campesina', precio: 7 });
  });

  it('edit of a product from another shop is refused', async () => {
    const r = await submitProductForm('u1', { ...owner, comercioId: 'otro' } as BusinessShop, {
      mode: 'edit',
      productId: 'p1',
      nombre: 'Campesina',
      precio: '7',
    });
    expect(r.proposal).toBeUndefined();
  });

  it('staff without catalog rights cannot submit', async () => {
    const r = await submitProductForm('u1', staff, { mode: 'create', nombre: 'Algo', precio: '3' });
    expect(r.proposal).toBeUndefined();
    expect(r.card).toBeUndefined();
  });

  it('“qué le cambiamos” on an exact product returns the edit form with current values', async () => {
    const r = await proposeUpdateProduct('u1', owner, 'editar producto Campesina', { productHint: 'Campesina' });
    expect(r.card?.type).toBe('product_form');
    if (r.card?.type !== 'product_form') return;
    expect(r.card.mode).toBe('edit');
    expect(r.card.values).toMatchObject({ nombre: 'Campesina', precio: 6, categoriaId: 'k1' });
  });
});

const weekdays = (open: boolean, start = '10:00', end = '22:00') => ({ open, ranges: open ? [{ start, end }] : [] });
const fullWeek = (sat = weekdays(true, '12:00', '23:00'), sun = weekdays(false)) => ({
  monday: weekdays(true),
  tuesday: weekdays(true),
  wednesday: weekdays(true),
  thursday: weekdays(true),
  friday: weekdays(true),
  saturday: sat,
  sunday: sun,
});
const withHours = { ...owner, horarios: { timezone: 'America/Caracas', days: fullWeek() } } as BusinessShop;

describe('2. hours card', () => {
  it('read returns a 7-day card with status, edit rights and public link', async () => {
    const r = await readHours(withHours);
    expect(r.card?.type).toBe('hours');
    if (r.card?.type !== 'hours') return;
    expect(r.card.days.map((d) => d.key)).toEqual([
      'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
    ]);
    expect(r.card.days[5]).toMatchObject({ label: 'Sábado', open: true, ranges: [{ start: '12:00', end: '23:00' }] });
    expect(r.card.days[6]!.open).toBe(false);
    expect(r.card).toMatchObject({ enLinea: true, canEdit: true, hasSchedule: true, publicUrl: 'https://elmenuxfa.com/v/tienda-prueba' });
  });

  it('missing or free-text hours are explicit, not invented', async () => {
    const none = await readHours(owner);
    if (none.card?.type !== 'hours') throw new Error('card');
    expect(none.card.hasSchedule).toBe(false);
    expect(none.card.days.every((d) => !d.open)).toBe(true);
    const legacy = await readHours({ ...owner, horarios: 'Lun a Vie 9 a 5' } as BusinessShop);
    if (legacy.card?.type !== 'hours') throw new Error('card');
    expect(legacy.card.legacyText).toBe('Lun a Vie 9 a 5');
  });

  it('staff sees the card read-only', async () => {
    const r = await readHours({ ...withHours, role: 'empleado' } as BusinessShop);
    if (r.card?.type !== 'hours') throw new Error('card');
    expect(r.card.canEdit).toBe(false);
  });

  it('text proposal carries the proposed schedule in the card', async () => {
    const r = await proposeHours('u1', owner, 'Lun-Vie 11:00-21:00');
    expect(r.proposal?.action).toBe('set_hours');
    if (r.card?.type !== 'hours') throw new Error('card');
    expect(r.card.proposed).toBe(true);
    expect(r.card.days[0]).toMatchObject({ open: true, ranges: [{ start: '11:00', end: '21:00' }] });
  });

  it('card submit validates times and refuses bad days', async () => {
    const r = await executeCardAction({
      action: {
        type: 'hours',
        data: { days: { ...fullWeek(), monday: { open: true, ranges: [{ start: '25:00', end: '22:00' }] }, tuesday: { open: true, ranges: [] } } },
      },
      userId: 'u1',
      shop: withHours,
    });
    expect(r.proposal).toBeUndefined();
    expect(r.text).toMatch(/Lunes: hora inválida/);
    expect(r.text).toMatch(/Martes: está abierto pero sin horas/);
  });

  it('card submit with two shifts proposes a token-bound set_hours', async () => {
    const days = { ...fullWeek(), sunday: { open: true, ranges: [{ start: '12:00', end: '15:00' }, { start: '18:00', end: '22:00' }] } };
    const r = await executeCardAction({ action: { type: 'hours', data: { days } }, userId: 'u1', shop: withHours });
    expect(r.proposal?.action).toBe('set_hours');
    expect(r.text).toContain('Dom 12:00–15:00, 18:00–22:00');
    const v = verifyConfirmToken(r.proposal!.confirmToken, { userId: 'u1', comercioId: 'c-test' });
    if (!v.ok) throw new Error('token');
    const schedule = v.payload.data.schedule as { days: Record<string, unknown> };
    expect(schedule.days.sunday).toEqual(days.sunday);
    expect(schedule.days.monday).toEqual(days.monday);
  });

  it('unchanged schedule is not re-proposed', async () => {
    const r = await executeCardAction({ action: { type: 'hours', data: { days: fullWeek() } }, userId: 'u1', shop: withHours });
    expect(r.proposal).toBeUndefined();
    expect(r.text).toMatch(/no hay cambios/);
  });

  it('open/close buttons go through the en_linea proposal and respect roles', async () => {
    const close = await executeCardAction({ action: { type: 'hours', data: { enLinea: false } }, userId: 'u1', shop: withHours });
    expect(close.proposal?.action).toBe('set_en_linea');
    const denied = await executeCardAction({
      action: { type: 'hours', data: { days: fullWeek(weekdays(false)) } },
      userId: 'u1',
      shop: { ...withHours, role: 'empleado' } as BusinessShop,
    });
    expect(denied.proposal).toBeUndefined();
    const status = await proposeEnLinea('u1', withHours);
    expect(status.card?.type).toBe('hours');
  });
});

describe('3. delivery card', () => {
  const setDelivery = (delivery_config: Record<string, unknown>, permite_delivery = true) => {
    db.comercios = [{ id: 'c-test', permite_delivery, branding_ia: { config_negocio: { delivery_config } } }];
  };
  const zonesCfg = {
    enabled: true,
    pricing_type: 'zones',
    zones: [
      { name: 'Cerca', min_distance: 0, max_distance: 3, price: 2 },
      { name: 'Lejos', min_distance: 3, max_distance: 8, price: 4 },
    ],
    min_order: 5,
  };
  const submit = (data: Record<string, unknown>, shop: BusinessShop = owner) =>
    executeCardAction({ action: { type: 'delivery', data }, userId: 'u1', shop });

  it('read shows status, mode, every interval with its cost and minimum order', async () => {
    setDelivery(zonesCfg);
    const r = await readDeliveryConfig(owner);
    expect(r.text).toContain('Por intervalos de distancia');
    expect(r.text).toContain('Cerca: 0–3 km → *2 USD*');
    expect(r.text).toContain('Pedido mínimo: *5 USD*');
    if (r.card?.type !== 'delivery') throw new Error('card');
    expect(r.card.values.enabled).toBe(true);
    expect(r.card.values.zones).toHaveLength(2);
    expect(r.card.canEdit).toBe(true);
  });

  it('missing config reads as inactive fixed, not invented', async () => {
    db.comercios = [{ id: 'c-test', permite_delivery: false, branding_ia: null }];
    const r = await readDeliveryConfig(owner);
    if (r.card?.type !== 'delivery') throw new Error('card');
    expect(r.card.values).toMatchObject({ enabled: false, pricingType: 'fixed', zones: [] });
  });

  it('submit validates overlapping/inverted intervals and negative prices', async () => {
    setDelivery(zonesCfg);
    const r = await submit({
      enabled: true,
      pricingType: 'zones',
      zones: [
        { name: 'A', minDistance: '0', maxDistance: '5', price: '2' },
        { name: 'B', minDistance: '4', maxDistance: '9', price: '-1' },
        { name: 'C', minDistance: '9', maxDistance: '9', price: '3' },
      ],
    });
    expect(r.proposal).toBeUndefined();
    expect(r.text).toMatch(/se solapan/);
    expect(r.text).toMatch(/0 o más/);
    expect(r.text).toMatch(/“hasta” debe ser mayor/);
  });

  it('submit fixed fee proposes a token-bound set_delivery_config with exact values', async () => {
    setDelivery(zonesCfg);
    const r = await submit({
      enabled: true,
      pricingType: 'fixed',
      fixedPrice: '2,5',
      minOrder: '',
      freeDelivery: { enabled: true, minimumOrder: '30' },
    });
    expect(r.proposal?.action).toBe('set_delivery_config');
    expect(r.text).toContain('Tarifa: *2.5 USD*');
    expect(r.text).toContain('Gratis desde *30 USD*');
    const v = verifyConfirmToken(r.proposal!.confirmToken, { userId: 'u1', comercioId: 'c-test' });
    if (!v.ok) throw new Error('token');
    expect(v.payload.data).toMatchObject({ enabled: true, pricingType: 'fixed', fixedPrice: 2.5, minOrder: 0, freeDelivery: { enabled: true, minimumOrder: 30 } });
  });

  it('free delivery needs a minimum, map zones cannot be created from chat', async () => {
    setDelivery(zonesCfg);
    const r = await submit({ enabled: true, pricingType: 'area_zones', freeDelivery: { enabled: true, minimumOrder: '0' } });
    expect(r.proposal).toBeUndefined();
    expect(r.text).toMatch(/mapa se dibujan en el panel/);
    expect(r.text).toMatch(/mayor que 0/);
  });

  it('unchanged config is not re-proposed; staff cannot submit', async () => {
    setDelivery(zonesCfg);
    const same = await submit({
      enabled: true,
      pricingType: 'zones',
      zones: [
        { name: 'Cerca', minDistance: 0, maxDistance: 3, price: 2 },
        { name: 'Lejos', minDistance: 3, maxDistance: 8, price: 4 },
      ],
      minOrder: 5,
    });
    expect(same.proposal).toBeUndefined();
    expect(same.text).toMatch(/no hay cambios/);
    const denied = await submit({ enabled: false, pricingType: 'fixed', fixedPrice: 1 }, staff);
    expect(denied.proposal).toBeUndefined();
  });
});

describe('4. order detail card', () => {
  const order = (over: Record<string, unknown> = {}) => ({
    id: 'aaaabbbb-1111-2222-3333-444455556666',
    comercio_id: 'c-test',
    estado: 'pendiente',
    total: 14,
    created_at: '2026-12-07T15:00:00Z',
    nombre_cliente: 'Ana',
    telefono_cliente: '+58 412 0000000',
    costo_delivery: 2,
    archived_at: null,
    detalles: {
      order_id: 'K7X2',
      moneda_base: 'USD',
      items: [
        { nombre: 'Campesina', cantidad: 2, precio: 6, notas: 'sin cebolla' },
        { nombre: 'Refresco', cantidad: 1, precio: 0 },
      ],
      subtotal: 12,
      metodo_pago: { nombre: 'Pago móvil', datos: ['0102 secreto'] },
      referencia_pago: '123456',
      comprobantes: ['https://cdn.example/proof.jpg'],
      delivery: { mode: 'delivery', address: 'Av. Principal 1', reference: 'Casa azul' },
      ...((over.detalles as Record<string, unknown>) || {}),
    },
    ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'detalles')),
  });

  it('detail shows code, items with quantities, totals, payment, delivery and valid next states', async () => {
    db.pedidos = [order()];
    const r = await readOrderDetail(owner, 'detalle pedido #K7X2');
    if (r.card?.type !== 'order_detail') throw new Error('card');
    const c = r.card;
    expect(c.code).toBe('#K7X2');
    expect(c.items[0]).toMatchObject({ name: 'Campesina', quantity: 2, unitPrice: 6, lineTotal: 12, notes: 'sin cebolla' });
    expect(c).toMatchObject({ subtotal: 12, deliveryCost: 2, total: 14, currency: 'USD' });
    expect(c.payment).toMatchObject({ method: 'Pago móvil', reference: '123456', proofUrl: 'https://cdn.example/proof.jpg' });
    expect(c.delivery).toMatchObject({ mode: 'delivery', address: 'Av. Principal 1', reference: 'Casa azul' });
    expect(c.nextStatuses.map((s) => s.status)).toEqual(['confirmado', 'cancelado']);
    expect(r.text).toContain('2× Campesina');
    expect(JSON.stringify(c)).not.toContain('secreto');
  });

  it('pickup order has no delivery fee; closed order has no actions; staff without orders role sees no actions', async () => {
    db.pedidos = [order({ estado: 'entregado', detalles: { delivery: { mode: 'pickup' } } })];
    const r = await readOrderDetail(owner, 'detalle pedido K7X2');
    if (r.card?.type !== 'order_detail') throw new Error('card');
    expect(r.card.delivery.mode).toBe('pickup');
    expect(r.card.deliveryCost).toBeNull();
    expect(r.card.nextStatuses).toEqual([]);
    db.pedidos = [order()];
    const viewer = await readOrderDetail({ ...owner, role: 'viewer' } as BusinessShop, 'detalle pedido K7X2');
    if (viewer.card?.type !== 'order_detail') throw new Error('card');
    expect(viewer.card.nextStatuses).toEqual([]);
  });

  it('status button proposes only valid transitions for an order of this shop', async () => {
    db.pedidos = [order()];
    const ok = await executeCardAction({
      action: { type: 'order_status', data: { orderId: order().id, nextStatus: 'confirmado' } },
      userId: 'u1',
      shop: owner,
    });
    expect(ok.proposal?.action).toBe('set_order_status');
    const v = verifyConfirmToken(ok.proposal!.confirmToken, { userId: 'u1', comercioId: 'c-test' });
    if (!v.ok) throw new Error('token');
    expect(v.payload.data).toMatchObject({ orderId: order().id, nextStatus: 'confirmado', fromStatus: 'pendiente' });

    const skip = await executeCardAction({
      action: { type: 'order_status', data: { orderId: order().id, nextStatus: 'entregado' } },
      userId: 'u1',
      shop: owner,
    });
    expect(skip.proposal).toBeUndefined();
    expect(skip.text).toMatch(/no es una transición válida/);

    const foreign = await executeCardAction({
      action: { type: 'order_status', data: { orderId: order().id, nextStatus: 'confirmado' } },
      userId: 'u1',
      shop: { ...owner, comercioId: 'otro' } as BusinessShop,
    });
    expect(foreign.proposal).toBeUndefined();
  });

  it('a bare “detalle pedido” does not open a random order', async () => {
    db.pedidos = [order()];
    const r = await readOrderDetail(owner, 'detalle pedido');
    expect(r.card).toBeUndefined();
  });

  it('WhatsApp-managed orders show no status actions and refuse the button', async () => {
    db.pedidos = [order({ detalles: { management_mode: 'whatsapp_manual' } })];
    const r = await readOrderDetail(owner, 'detalle pedido K7X2');
    if (r.card?.type !== 'order_detail') throw new Error('card');
    expect(r.card.whatsappManual).toBe(true);
    expect(r.card.nextStatuses).toEqual([]);
    const b = await executeCardAction({
      action: { type: 'order_status', data: { orderId: order().id, nextStatus: 'confirmado' } },
      userId: 'u1',
      shop: owner,
    });
    expect(b.proposal).toBeUndefined();
  });
});

describe('5. promos card', () => {
  const promo = (r: BusinessShop = owner, data: Record<string, unknown>) =>
    executeCardAction({ action: { type: 'promo', data }, userId: 'u1', shop: r });
  beforeEach(() => {
    db.upsell_rules = [
      {
        id: 'r1',
        comercio_id: 'c-test',
        name: 'Combo bebida',
        enabled: true,
        trigger_type: 'category',
        trigger_category_id: 'k1',
        trigger_min_qty: 1,
        surface: 'checkout',
        min_cart_amount: 10,
        order_type: 'delivery',
        created_at: '2026-12-01',
      },
      { id: 'r2', comercio_id: 'c-test', name: 'Postre', enabled: false, trigger_type: 'cart', surface: 'cart', created_at: '2026-11-01' },
      { id: 'rx', comercio_id: 'otro', name: 'Ajena', enabled: true, trigger_type: 'cart', surface: 'cart' },
    ];
    db.upsell_rule_targets = [
      { rule_id: 'r1', product_id: 'p1' },
      { rule_id: 'r1', product_id: 'p2' },
    ];
  });

  it('list shows status, readable scope, conditions, targets and honest validity (no IDs in text)', async () => {
    const r = await listPromoRules(owner);
    if (r.card?.type !== 'promos') throw new Error('card');
    expect(r.card.rules.map((x) => x.name)).toEqual(['Combo bebida', 'Postre']);
    expect(r.card.rules[0]).toMatchObject({
      enabled: true,
      surfaceLabel: 'Antes de pagar',
      triggerLabel: 'Al pedir de Pizzas',
      conditions: ['Carritos desde 10 USD', 'Solo delivery'],
      targets: 2,
    });
    expect(r.card.rules[0]!.validityLabel).toMatch(/Sin fecha de fin/);
    expect(r.card.rules[1]!.enabled).toBe(false);
    expect(r.text).not.toMatch(/\br1\b|\br2\b/);
  });

  it('pause / reactivate / delete propose for rules of this shop only', async () => {
    const pause = await promo(owner, { op: 'toggle', ruleId: 'r1', enabled: false });
    expect(pause.proposal?.action).toBe('toggle_promo_rule');
    const again = await promo(owner, { op: 'toggle', ruleId: 'r2', enabled: false });
    expect(again.proposal).toBeUndefined();
    expect(again.text).toMatch(/ya está pausada/);
    const del = await promo(owner, { op: 'delete', ruleId: 'r2' });
    expect(del.proposal?.action).toBe('delete_promo_rule');
    const foreign = await promo(owner, { op: 'delete', ruleId: 'rx' });
    expect(foreign.proposal).toBeUndefined();
  });

  it('create validates name, surface, category ownership and required suggested products', async () => {
    const bad = await promo(owner, { op: 'create', name: 'promo', surface: 'toString', categoryId: 'kx' });
    expect(bad.proposal).toBeUndefined();
    expect(bad.text).toMatch(/nombre concreto/);
    expect(bad.text).toMatch(/dónde se muestra/);
    expect(bad.text).toMatch(/no es de este negocio/);
    const noTargets = await promo(owner, { op: 'create', name: 'Combo postre', surface: 'cart', categoryId: 'k1' });
    expect(noTargets.proposal).toBeUndefined();
    expect(noTargets.text).toMatch(/producto sugerido/);
    const ok = await promo(owner, {
      op: 'create',
      name: '  Combo  postre ',
      surface: 'cart',
      categoryId: 'k1',
      minCartAmount: '12',
      orderType: 'delivery',
      targetProductIds: ['p1', 'p2'],
    });
    expect(ok.proposal?.action).toBe('upsert_promo_rule');
    const v = verifyConfirmToken(ok.proposal!.confirmToken, { userId: 'u1', comercioId: 'c-test' });
    if (!v.ok) throw new Error('token');
    expect(v.payload.data).toMatchObject({
      name: 'Combo postre',
      triggerType: 'category',
      triggerCategoryId: 'k1',
      surface: 'cart',
      minCartAmount: 12,
      orderType: 'delivery',
      targetProductIds: ['p1', 'p2'],
    });
  });

  it('list card includes products for the create form', async () => {
    const r = await listPromoRules(owner);
    if (r.card?.type !== 'promos') throw new Error('card');
    expect(r.card.products.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('marketing role sees the list; kitchen does not', async () => {
    const r = await listPromoRules({ ...owner, role: 'cocina' } as BusinessShop);
    expect(r.card).toBeUndefined();
  });

  it('marketing role can use it; kitchen cannot', async () => {
    const mk = await promo({ ...owner, role: 'marketing' } as BusinessShop, { op: 'toggle', ruleId: 'r1', enabled: false });
    expect(mk.proposal?.action).toBe('toggle_promo_rule');
    const k = await promo({ ...owner, role: 'cocina' } as BusinessShop, { op: 'toggle', ruleId: 'r1', enabled: false });
    expect(k.proposal).toBeUndefined();
  });
});

describe('6. kiosk card', () => {
  const kioskSubmit = (values: Record<string, boolean>, shop: BusinessShop = owner) =>
    executeCardAction({ action: { type: 'kiosk', data: { values } }, userId: 'u1', shop });
  beforeEach(() => {
    db.comercios = [
      {
        id: 'c-test',
        branding_ia: { config_negocio: { inicio_menu: { comer_aqui: true, para_llevar: false, delivery: true, ver_menu: false, catalogo: false } } },
      },
    ];
  });

  it('read returns all nine switches, preview data and public link', async () => {
    const r = await readKioskSettings(owner);
    if (r.card?.type !== 'kiosk') throw new Error('card');
    expect(Object.keys(r.card.values).sort()).toEqual(
      ['calificacion', 'catalogo', 'comerAqui', 'delivery', 'paraLlevar', 'redes', 'ubicacion', 'verMenu', 'verMetodosPago'],
    );
    expect(r.card.values).toMatchObject({ comerAqui: true, paraLlevar: false, delivery: true });
    expect(r.card.publicUrl).toBe('https://elmenuxfa.com/v/tienda-prueba');
    expect(r.card.canEdit).toBe(true);
  });

  it('submit proposes only the switches that changed', async () => {
    const r = await kioskSubmit({ comerAqui: true, paraLlevar: true, delivery: false, verMenu: false, catalogo: false });
    expect(r.proposal?.action).toBe('set_kiosk_home');
    const v = verifyConfirmToken(r.proposal!.confirmToken, { userId: 'u1', comercioId: 'c-test' });
    if (!v.ok) throw new Error('token');
    expect(v.payload.data).toEqual({ paraLlevar: true, delivery: false });
    if (r.card?.type !== 'kiosk') throw new Error('card');
    expect(r.card.proposed).toBe(true);
  });

  it('refuses turning every entry button off; unchanged is not re-proposed; staff denied', async () => {
    const none = await kioskSubmit({ comerAqui: false, paraLlevar: false, delivery: false, verMenu: false, catalogo: false });
    expect(none.proposal).toBeUndefined();
    expect(none.text).toMatch(/al menos un botón/);
    const same = await kioskSubmit({ comerAqui: true, delivery: true });
    expect(same.proposal).toBeUndefined();
    expect(same.text).toMatch(/no hay cambios/);
    const denied = await kioskSubmit({ paraLlevar: true }, staff);
    expect(denied.proposal).toBeUndefined();
  });
});

describe('7. staff card', () => {
  const staffAction = (data: Record<string, unknown>, userId = 'u-owner', shop: BusinessShop = owner) =>
    executeCardAction({ action: { type: 'staff', data }, userId, shop });
  beforeEach(() => {
    db.comercios = [{ id: 'c-test', owner_id: 'u-owner' }];
    db.comercio_members = [
      { id: 'mem-1', comercio_id: 'c-test', user_id: 'u-ana', role: 'caja', status: 'active' },
      { id: 'mem-2', comercio_id: 'c-test', user_id: 'u-admin', role: 'administrador', status: 'active' },
    ];
    db.comercio_member_invites = [{ id: 'inv-1', comercio_id: 'c-test', email: 'Luis@Correo.com', role: 'cocina', status: 'pending' }];
    Object.assign(authUsers, {
      'u-owner': { email: 'dueno@tienda.com', user_metadata: { full_name: 'Dueño Prueba' } },
      'u-ana': { email: 'ana@tienda.com', user_metadata: { name: 'Ana Pérez' } },
      'u-admin': { email: 'admin@tienda.com' },
    });
  });

  it('cards show name/email, readable role and status — never internal IDs', async () => {
    const r = await listStaff(owner, 'u-admin');
    if (r.card?.type !== 'staff') throw new Error('card');
    expect(r.card.people.map((p) => [p.name || p.email, p.roleLabel, p.statusLabel, p.canRevoke])).toEqual([
      ['Dueño Prueba', 'Propietario', 'Activo', false],
      ['Ana Pérez', 'Caja', 'Activo', true],
      ['admin@tienda.com', 'Administrador', 'Activo', false],
      ['luis@correo.com', 'Cocina', 'Invitación pendiente', true],
    ]);
    expect(r.card.people[2]!.isYou).toBe(true);
    const visible =
      JSON.stringify(r.card.people.map((p) => [p.name, p.email, p.roleLabel, p.statusLabel])) + r.text;
    expect(visible).not.toMatch(/mem-|inv-|u-ana|u-owner/);
  });

  it('revoke from the card: member and invite propose; owner and self are refused; foreign ref unknown', async () => {
    const card = (await listStaff(owner, 'u-admin')).card;
    if (card?.type !== 'staff') throw new Error('card');
    const ref = (kind: string, i = 0) => card.people.filter((p) => p.kind === kind)[i]!.ref;
    const m = await staffAction({ op: 'revoke', ref: ref('member') }, 'u-admin');
    expect(m.proposal?.action).toBe('revoke_staff');
    const v = verifyConfirmToken(m.proposal!.confirmToken, { userId: 'u-admin', comercioId: 'c-test' });
    if (!v.ok) throw new Error('token');
    expect(v.payload.data).toMatchObject({ memberId: 'mem-1', email: 'ana@tienda.com' });
    const inv = await staffAction({ op: 'revoke', ref: ref('invite') }, 'u-admin');
    expect(inv.text).toMatch(/Cancelamos la invitación/);
    const own = await staffAction({ op: 'revoke', ref: 'owner' }, 'u-admin');
    expect(own.proposal).toBeUndefined();
    const self = await staffAction({ op: 'revoke', ref: ref('member', 1) }, 'u-admin');
    expect(self.proposal).toBeUndefined();
    const foreign = await staffAction({ op: 'revoke', ref: 'm:other' }, 'u-admin');
    expect(foreign.proposal).toBeUndefined();
  });

  it('invite validates email, role and duplicates', async () => {
    const bad = await staffAction({ op: 'invite', email: 'no-es-correo', role: 'owner' });
    expect(bad.proposal).toBeUndefined();
    expect(bad.text).toMatch(/correo válido/);
    expect(bad.text).toMatch(/Elige un rol/);
    const dup = await staffAction({ op: 'invite', email: 'ANA@tienda.com', role: 'caja' });
    expect(dup.text).toMatch(/ya está en el equipo/);
    const ok = await staffAction({ op: 'invite', email: ' Nuevo@Tienda.com ', role: 'mesero' });
    expect(ok.proposal?.action).toBe('invite_staff');
    const v = verifyConfirmToken(ok.proposal!.confirmToken, { userId: 'u-owner', comercioId: 'c-test' });
    if (!v.ok) throw new Error('token');
    expect(v.payload.data).toEqual({ email: 'nuevo@tienda.com', role: 'mesero' });
  });

  it('chat revoke now finds active members, protects the owner, and refuses “invite as owner”', async () => {
    const r = await proposeRevokeStaff('u-admin', owner, 'revoca a ana@tienda.com');
    expect(r.proposal?.action).toBe('revoke_staff');
    const o = await proposeRevokeStaff('u-admin', owner, 'revoca a dueno@tienda.com');
    expect(o.proposal).toBeUndefined();
    expect(o.text).toMatch(/propietario/);
    const inv = await proposeInviteStaff('u-owner', owner, 'invita hack@qa.test como owner');
    expect(inv.proposal).toBeUndefined();
  });

  it('chat invite refuses duplicates before confirmation', async () => {
    const member = await proposeInviteStaff('u-owner', owner, 'invita ANA@tienda.com como marketing');
    expect(member.proposal).toBeUndefined();
    expect(member.text).toMatch(/ya está en el equipo|ya tiene una invitación/);
    const pending = await proposeInviteStaff('u-owner', owner, 'invita luis@correo.com como caja');
    expect(pending.proposal).toBeUndefined();
    expect(pending.text).toMatch(/invitación pendiente|ya está en el equipo/);
  });

  it('(8) PDF request returns the share card: ready carta with link, failed kit without dead link', async () => {
    db.comercios = [{ id: 'c-test', moneda: 'USD', logo_url: null }];
    const r = await readMenuPdfHint(owner);
    if (r.card?.type !== 'share') throw new Error('card');
    expect(r.card.pdfs[0]).toMatchObject({ kind: 'carta', status: 'ready', url: 'https://cdn.example/carta.pdf' });
    expect(r.card.pdfs[1]).toMatchObject({ kind: 'kit', status: 'failed', url: null });
    expect(r.card.productCount).toBe(2);
    expect(r.card.plainUrl).toBe('https://elmenuxfa.com/v/tienda-prueba');
  });

  it('(8b) total PDF failure still returns a share card with failed statuses for retry', async () => {
    menuAssetsState.cartaOk = false;
    db.comercios = [{ id: 'c-test', moneda: 'USD', logo_url: null }];
    const r = await readMenuPdfHint(owner);
    if (r.card?.type !== 'share') throw new Error('card');
    expect(r.card.pdfs.map((p) => [p.kind, p.status, p.url])).toEqual([
      ['carta', 'failed', null],
      ['kit', 'failed', null],
    ]);
    expect(r.card.pdfs[0]!.errorHint).toBeTruthy();
    expect(r.card.pdfs[1]!.errorHint).toBeTruthy();
    expect(r.card.plainUrl).toBe('https://elmenuxfa.com/v/tienda-prueba');
    expect(r.text).toMatch(/Reintentar PDFs/);
    expect(r.text).toMatch(/Falló la \*carta\*/);
  });

  it('(9) AI credits: balance, used and history with readable labels (no raw reason codes)', async () => {
    db.ai_credits_wallet = [{ commerce_id: 'c-test', credits_balance: 3.7, credits_used: 27 }];
    db.ai_credits_transactions = [
      { commerce_id: 'c-test', type: 'debit', amount: -1, reason: 'ai_category_cover', metadata: null, created_at: '2026-12-06T10:00:00Z' },
      { commerce_id: 'c-test', type: 'debit', amount: 1, reason: 'ai_image_generation_queue', metadata: { product_name: 'Campesina' }, created_at: '2026-12-05T10:00:00Z' },
      { commerce_id: 'c-test', type: 'credit', amount: 30, reason: 'initial_signup_credits', metadata: null, created_at: '2026-11-01T10:00:00Z' },
    ];
    const r = await readAiCredits(owner);
    if (r.card?.type !== 'ai_credits') throw new Error('card');
    expect(r.card).toMatchObject({ balance: 3, used: 27, lowBalance: true });
    expect(r.card.history.map((h) => [h.title, h.amount])).toEqual([
      ['Portada de categoría con IA', -1],
      ['Foto con IA · Campesina', -1],
      ['Créditos de bienvenida', 30],
    ]);
    expect(JSON.stringify(r.card) + r.text).not.toMatch(/ai_category_cover|ai_image_generation_queue|initial_signup/);
  });

  it('(10) notifications: real registered devices for this user, never another user’s', async () => {
    db.user_tokens = [
      { user_id: 'u-owner', device_type: 'android', updated_at: '2026-12-06T10:00:00Z', fcm_token: 'tok-secret-1' },
      { user_id: 'u-otro', device_type: 'ios', updated_at: '2026-12-06T10:00:00Z', fcm_token: 'tok-secret-2' },
    ];
    const r = await readNotificationStatus(owner, 'u-owner');
    if (r.card?.type !== 'notifications') throw new Error('card');
    expect(r.card.devicesKnown).toBe(true);
    expect(r.card.devices.map((d) => d.label)).toEqual(['Android']);
    expect(r.text).toMatch(/1\* dispositivo/);
    expect(JSON.stringify(r.card) + r.text).not.toMatch(/tok-secret/);
    const none = await readNotificationStatus(owner, 'u-sin');
    if (none.card?.type !== 'notifications') throw new Error('card');
    expect(none.card.devices).toEqual([]);
    expect(none.text).toMatch(/ningún dispositivo tuyo/);
    const unknown = await readNotificationStatus(owner);
    if (unknown.card?.type !== 'notifications') throw new Error('card');
    expect(unknown.card.devicesKnown).toBe(false);
  });

  it('cashier role cannot see or manage the team', async () => {
    const r = await listStaff({ ...owner, role: 'caja' } as BusinessShop, 'u-ana');
    expect(r.card).toBeUndefined();
    const a = await staffAction({ op: 'invite', email: 'x@y.com', role: 'caja' }, 'u-ana', { ...owner, role: 'caja' } as BusinessShop);
    expect(a.proposal).toBeUndefined();
  });
});
