import { describe, expect, it } from 'vitest';

import { prepareCartLineProposal } from '../app/api/chat/_lib/cart-proposals';
import {
  buildCatalogDigest,
  digestSizeOnlyMaxPrice,
} from '../app/api/chat/_lib/catalog-digest';
import { searchCatalog } from '../app/api/chat/_lib/catalog-search';
import { buildChatSystemPrompt } from '../app/api/chat/_lib/prompt';
import {
  executeChatTool,
  type ChatToolContext,
} from '../app/api/chat/_lib/tools';
import type { LoadedPublicMenu } from '../app/api/menu/_lib/load-public-menu';
import { getProductMaximumPrice } from '../app/_lib/menu-product-options';

const COMMERCE = '22222222-2222-4222-8222-222222222222';

const pizzaWithExtra = {
  activadas: true,
  grupos: [
    {
      id: 'tam',
      nombre: 'Tamaño',
      tipo: 'unica',
      obligatorio: true,
      min: 1,
      max: 1,
      opciones: [
        { id: 'n', nombre: 'Normal', precio: 0, activo: true },
        { id: 'g', nombre: 'Grande', precio: 5.25, activo: true },
      ],
    },
    {
      id: 'ex',
      nombre: 'Extras',
      tipo: 'unica',
      obligatorio: false,
      min: 0,
      max: 1,
      opciones: [
        {
          id: 'extra',
          nombre: 'Añadir extra',
          precio: 0.44,
          activo: true,
          reglas_precio: [
            { grupo: 'tam', opcion: 'n', precio: 0.44 },
            { grupo: 'tam', opcion: 'g', precio: 1.09 },
          ],
        },
      ],
    },
  ],
};

function flavorGroup(id: string, required: boolean) {
  return {
    activadas: true,
    grupos: [
      {
        id: `sab-${id}`,
        nombre: 'Sabores',
        tipo: 'unica',
        obligatorio: required,
        min: required ? 1 : 0,
        max: 1,
        opciones: [
          { id: `coca-${id}`, nombre: 'Coca-Cola', precio: 0, activo: true },
          { id: `pepsi-${id}`, nombre: 'Pepsi', precio: 0, activo: true },
        ],
      },
    ],
  };
}

function menu(): LoadedPublicMenu {
  return {
    resolvedComercioId: COMMERCE,
    ownerId: 'o',
    isOnline: true,
    comercioRow: { id: COMMERCE },
    comercio: { nombre: 'Trueno', moneda: 'USD', en_linea: true } as any,
    categorias: [
      { id: 'c-pizza', nombre: 'PIZZAS' },
      { id: 'c-beb', nombre: 'BEBIDAS' },
    ],
    productos: [
      {
        id: 'p-jq',
        categoria_id: 'c-pizza',
        nombre: 'Jamón y Queso',
        descripcion: 'Jamón y queso mozzarella',
        precio: 3.51,
        disponible: true,
        opciones_menu: pizzaWithExtra,
      },
      {
        id: 'p-1l',
        categoria_id: 'c-beb',
        nombre: 'Refresco de 1 L',
        precio: 1.31,
        disponible: true,
        opciones_menu: flavorGroup('1l', true),
      },
      {
        id: 'p-15l',
        categoria_id: 'c-beb',
        nombre: 'Refresco de 1.5L',
        precio: 1.53,
        disponible: true,
        opciones_menu: flavorGroup('15l', true),
      },
      {
        id: 'p-2lt',
        categoria_id: 'c-beb',
        nombre: 'Refresco de 2 Lt.',
        precio: 1.75,
        disponible: true,
        opciones_menu: flavorGroup('2lt', false),
      },
    ],
    metodosPago: [],
    checkoutExchange: {} as any,
    marketRates: null,
    upsellSettings: null,
    upsellRules: [],
    bundles: [],
    preCheckoutUpsell: null as any,
  };
}

describe('price + availability stability (ronda 4)', () => {
  const m = menu();
  const ctx: ChatToolContext = { menu: m, commerceId: COMMERCE };

  it('price_max for sized pizza is Grande-only (8.76), not Grande+extra (9.85)', () => {
    const hit = executeChatTool(ctx, 'search_products', {
      query: 'Jamón y Queso',
      limit: 3,
    }) as any;
    const row = hit.results[0];
    expect(row.name).toMatch(/Jamón y Queso/i);
    expect(row.price_max).toBeCloseTo(8.76, 2);
    expect(row.price_max_with_extras).toBeCloseTo(9.85, 2);
    expect(row.size_price_labels.some((l: string) => /Grande.*8[,.]76/i.test(l))).toBe(
      true,
    );
  });

  it('prepare Grande quotes 8.76 consistently', () => {
    const r = prepareCartLineProposal(m, COMMERCE, {
      product_name: 'Jamón y Queso',
      option_labels: ['Grande'],
      quantity: 1,
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.action.unit_price).toBeCloseTo(8.76, 2);
  });

  it('bare Coca-Cola search is ambiguous across 1L/1.5L/2L — does not hide 2L', () => {
    const found = searchCatalog(m, { query: 'Coca-Cola', limit: 6 });
    expect(found.ambiguous).toBe(true);
    expect(found.note).toMatch(/1 L|2 Lt|presentaciones/i);
    expect(found.hits.some((h) => /2\s*Lt/i.test(h.product.nombre || ''))).toBe(
      true,
    );
  });

  it('prepare Coca-Cola without size asks for presentation (does not lock 1L)', () => {
    const r = prepareCartLineProposal(m, COMMERCE, {
      product_name: 'Coca-Cola',
      quantity: 1,
    });
    expect(r.status).toBe('needs_options');
    if (r.status !== 'needs_options') return;
    expect(r.message).toMatch(/1 L|1\.5L|2 Lt/i);
    expect(r.missing_groups[0]?.choices.some((c) => /2\s*Lt/i.test(c))).toBe(
      true,
    );
  });

  it('equal score prefers available SKU over agotado flavor twin', () => {
    const menuWithGone = {
      ...m,
      productos: m.productos.map((p: any) =>
        p.id === 'p-1l' ? { ...p, disponible: false } : p,
      ),
    } as typeof m;
    const r = prepareCartLineProposal(menuWithGone, COMMERCE, {
      product_name: 'Coca-Cola',
      option_labels: ['2 litros'],
      quantity: 1,
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.action.product_card.name).toMatch(/2\s*Lt/i);
    expect(r.action.product_card.available).toBe(true);
  });

  it('Hawaiana + Grande stays on Hawaiana (not agotado via size fold)', () => {
    const r = prepareCartLineProposal(m, COMMERCE, {
      product_name: 'Jamón y Queso',
      option_labels: ['Grande'],
      quantity: 1,
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.action.product_card.name).toMatch(/Jam[oó]n y Queso/i);
    expect(r.action.unit_price).toBeCloseTo(8.76, 2);
  });

  it('prepare Coca-Cola + 2 litros resolves Refresco 2L at 1.75', () => {
    const r = prepareCartLineProposal(m, COMMERCE, {
      product_name: 'Coca-Cola',
      option_labels: ['2 litros'],
      quantity: 1,
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.action.product_card.name).toMatch(/2\s*Lt/i);
    expect(r.action.unit_price).toBeCloseTo(1.75, 2);
  });

  it('stale product_id of 1L + 2 litros still resolves 2L', () => {
    const r = prepareCartLineProposal(m, COMMERCE, {
      product_id: 'p-1l',
      product_name: 'Coca-Cola',
      option_labels: ['2 litros'],
      quantity: 1,
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.action.product_card.name).toMatch(/2\s*Lt/i);
    expect(r.action.unit_price).toBeCloseTo(1.75, 2);
  });

  it('stale product_id of 1L without size still asks for presentation', () => {
    const r = prepareCartLineProposal(m, COMMERCE, {
      product_id: 'p-1l',
      product_name: 'Coca-Cola',
      quantity: 1,
    });
    expect(r.status).toBe('needs_options');
    if (r.status !== 'needs_options') return;
    expect(r.missing_groups[0]?.choices.some((c) => /2\s*Lt/i.test(c))).toBe(
      true,
    );
  });

  it('get_product_details for Coca-Cola returns all bottle variants', () => {
    const d = executeChatTool(ctx, 'get_product_details', {
      product_name: 'Coca-Cola',
    }) as any;
    expect(d.found).toBe(true);
    expect(d.ambiguous).toBe(true);
    expect(d.variants?.length).toBeGreaterThanOrEqual(3);
    expect(
      d.variants.some((v: any) => /2\s*Lt/i.test(v.name)),
    ).toBe(true);
  });

  it('get_product_details stays ambiguous with stale 1L product_id + bare Coca-Cola', () => {
    const d = executeChatTool(ctx, 'get_product_details', {
      product_id: 'p-1l',
      product_name: 'Coca-Cola',
    }) as any;
    expect(d.found).toBe(true);
    expect(d.ambiguous).toBe(true);
    expect(d.variants?.length).toBeGreaterThanOrEqual(3);
  });

  it('convert_menu_price with stale 1L id + 2 litros uses the 2L amount', () => {
    const hit = executeChatTool(ctx, 'convert_menu_price', {
      product_id: 'p-1l',
      product_name: 'Coca-Cola',
      option_labels: ['2 litros'],
      target_currency: 'USD',
    }) as any;
    expect(hit.ok).toBe(true);
    expect(Number(hit.amount_menu ?? hit.amount)).toBeCloseTo(1.75, 2);
    expect(String(hit.size_note || hit.note || '')).toMatch(/2\s*litros/i);
  });

  it('prompt forbids quoting price_max_with_extras as a size', () => {
    const prompt = buildChatSystemPrompt({
      businessName: 'Trueno',
      currency: 'USD',
    });
    expect(prompt).toMatch(/price_max_with_extras/i);
    expect(prompt).toMatch(/NUNCA digas que solo hay una/i);
  });

  it('catalog digest uses size-only max (8.76), not Grande+extra (9.85)', () => {
    const pizza = m.productos.find((p: any) => p.id === 'p-jq')!;
    const withExtras = getProductMaximumPrice(pizza);
    expect(withExtras).toBeCloseTo(9.85, 2);
    expect(digestSizeOnlyMaxPrice(pizza)).toBeCloseTo(8.76, 2);

    const digest = buildCatalogDigest(m);
    expect(digest).toMatch(/Jam[oó]n y Queso/i);
    expect(digest).toMatch(/8[,.]76/);
    expect(digest).not.toMatch(/9[,.]85/);
    expect(digest).toMatch(/sin extras opcionales/i);
  });
});
