import { describe, expect, it } from 'vitest';

import { prepareCartLineProposal } from '../app/api/chat/_lib/cart-proposals';
import {
  buildBudgetPackage,
  recommendFromCatalog,
} from '../app/api/chat/_lib/commercial-strategy';
import { buildChatSystemPrompt } from '../app/api/chat/_lib/prompt';
import type { LoadedPublicMenu } from '../app/api/menu/_lib/load-public-menu';

const COMMERCE = '11111111-1111-4111-8111-111111111111';

const sizeGrupos = {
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
        { id: 'g', nombre: 'Grande', precio: 5, activo: true },
      ],
    },
  ],
  personalizacion: {
    version: 1,
    exclusiones: {
      activadas: true,
      titulo: '¿Quieres quitar algún ingrediente?',
      ingredientes: [
        { id: 'r_jamon', nombre: 'Jamón' },
        { id: 'r_champ', nombre: 'Champiñones' },
        { id: 'r_salsa', nombre: 'Salsa' },
        { id: 'r_ajo', nombre: 'Ajonjolí' },
      ],
      pregunta_activada: true,
    },
  },
};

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
        id: 'p-veg',
        categoria_id: 'c-pizza',
        nombre: 'Queso y Bocadillo',
        descripcion: 'Vegetariana, queso y bocadillo',
        precio: 3.5,
        disponible: true,
        opciones_menu: sizeGrupos,
      },
      {
        id: 'p-jc',
        categoria_id: 'c-pizza',
        nombre: 'Jamón, Queso y Champiñones',
        descripcion: 'Jamón, Queso, Champiñones',
        precio: 3.5,
        disponible: true,
        opciones_menu: sizeGrupos,
      },
      {
        id: 'p-haw',
        categoria_id: 'c-pizza',
        nombre: 'Hawaiana',
        descripcion: 'Jamón, Queso, Piña',
        precio: 3.5,
        disponible: true,
        opciones_menu: sizeGrupos,
      },
      {
        id: 'p-coca',
        categoria_id: 'c-beb',
        nombre: 'Coca-Cola botella',
        descripcion: '350 ml',
        precio: 1.0,
        disponible: true,
      },
    ],
  } as unknown as LoadedPublicMenu;
}

describe('chatbot budget package + exclusions', () => {
  it('allows removing Jamón when exclusiones are configured', () => {
    const r = prepareCartLineProposal(menu(), COMMERCE, {
      product_name: 'Jamón, Queso y Champiñones',
      option_labels: ['Normal'],
      exclude_ingredients: ['el jamón'],
    });
    expect(r.status).toBe('ready');
    if (r.status !== 'ready') return;
    expect(r.action.selection.exclusionesIds).toContain('r_jamon');
  });

  it('does not map “sin sal” → Salsa or “sin ajo” → Ajonjolí', () => {
    const sal = prepareCartLineProposal(menu(), COMMERCE, {
      product_name: 'Jamón, Queso y Champiñones',
      option_labels: ['Normal'],
      exclude_ingredients: ['sal'],
    });
    expect(sal.status).toBe('invalid_options');
    if (sal.status === 'invalid_options') {
      expect(sal.message).toMatch(/No se puede quitar «sal»/i);
    }

    const ajo = prepareCartLineProposal(menu(), COMMERCE, {
      product_name: 'Jamón, Queso y Champiñones',
      option_labels: ['Normal'],
      exclude_ingredients: ['ajo'],
    });
    expect(ajo.status).toBe('invalid_options');
  });

  it('builds a package under max_order_total without inventing drink sizes', () => {
    const pkg = buildBudgetPackage(menu(), {
      party_size: 6,
      max_order_total: 20,
      want_ingredients: ['vegetariana'],
      avoid_ingredients: ['piña'],
    });
    expect(pkg.fits).toBe(true);
    expect(pkg.estimated_total).toBeLessThanOrEqual(20);
    expect(pkg.lines.some((l) => /bocadillo/i.test(l.name))).toBe(true);
    expect(pkg.lines.every((l) => l.size_label !== 'Grande')).toBe(true);
    for (const line of pkg.lines) {
      if (/bebida|coca/i.test(line.name)) {
        expect(line.size_label).toBeNull();
      }
    }
  });

  it('recommend_products attaches suggested_package for party + budget', () => {
    const rec = recommendFromCatalog(menu(), {
      party_size: 6,
      max_order_total: 20,
      avoid_ingredients: ['piña'],
      want_ingredients: ['vegetariana'],
    });
    expect(rec.suggested_package?.fits).toBe(true);
    expect(rec.must_follow_package).toBe(true);
    expect(rec.suggested_package!.estimated_total).toBeLessThanOrEqual(20);
    expect(rec.intent_hint).toMatch(/OBLIGATORIO|suggested_package/i);
    const packageIds = new Set(
      rec.suggested_package!.lines.map((l) => l.product_id),
    );
    expect(rec.results.length).toBeGreaterThan(0);
    expect(rec.results.every((r) => packageIds.has(r.id))).toBe(true);
    expect(rec.results.every((r) => !/grande/i.test(r.suggested_option_labels.join(' ')))).toBe(
      true,
    );
    expect(
      rec.results.every((r) => (r as { package_unit_price?: number }).package_unit_price != null),
    ).toBe(true);
  });

  it('named product query keeps results (does not replace with package-only)', () => {
    const rec = recommendFromCatalog(menu(), {
      query: 'Coca-Cola',
      party_size: 6,
      max_order_total: 20,
    });
    expect(rec.suggested_package?.fits).toBe(true);
    expect(rec.must_follow_package).toBe(false);
    expect(rec.results.some((r) => /coca/i.test(r.name))).toBe(true);
  });

  it('prompt requires checking removable ingredients and order budget', () => {
    const p = buildChatSystemPrompt({ businessName: 'Trueno', currency: 'USD' });
    expect(p).toMatch(/removable_ingredients|exclude_ingredients/i);
    expect(p).toMatch(/max_order_total/i);
    expect(p).toMatch(/NUNCA inventes tamaños/i);
    expect(p).toMatch(/must_follow_package/i);
  });
});
