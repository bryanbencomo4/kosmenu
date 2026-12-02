import { describe, expect, it } from 'vitest';

import { buildMenuCartFromHandoff } from '../app/_lib/menu-handoff-cart';
import { buildWaHandoffUrl } from '../app/api/_lib/wa-handoff';

describe('buildWaHandoffUrl commerce openChatbot gate', () => {
  const base = {
    destination: 'commerce_chatbot' as const,
    code: 'abcXYZ123',
    consumerBaseUrl: 'https://elmenuxfa.com/asistente',
    businessAssistantBaseUrl: 'https://app.elmenuxfa.com/asistente',
    slug: 'salsamentaria-pork-belly',
  };

  it('keeps chatbot=1 by default (assistant active / inbox)', () => {
    expect(buildWaHandoffUrl(base)).toBe(
      'https://elmenuxfa.com/v/salsamentaria-pork-belly?chatbot=1&h=abcXYZ123',
    );
  });

  it('omits chatbot=1 when openChatbot=false (menu-only with cart seed)', () => {
    expect(buildWaHandoffUrl({ ...base, openChatbot: false })).toBe(
      'https://elmenuxfa.com/v/salsamentaria-pork-belly?h=abcXYZ123',
    );
  });
});

describe('buildMenuCartFromHandoff', () => {
  const products = [
    {
      id: 'p-cesar',
      nombre: 'Ensalada César con pork belly',
      precio: 12,
      disponible: true,
      categoria_id: 'c-ensaladas',
    },
    {
      id: 'p-casa',
      nombre: 'Ensalada de la casa',
      precio: 8,
      disponible: true,
      categoria_id: 'c-ensaladas',
    },
    {
      id: 'p-agotada',
      nombre: 'Ensalada César clásica',
      precio: 10,
      disponible: false,
      categoria_id: 'c-ensaladas',
    },
  ];
  const categories = [{ id: 'c-ensaladas', nombre: 'Ensaladas' }];

  it('matches exact product name and qty', () => {
    const result = buildMenuCartFromHandoff({
      comercioId: 'shop-1',
      products,
      categories,
      ctx: {
        comercioId: 'shop-1',
        items: [{ name: 'Ensalada César con pork belly', qty: 1 }],
      },
    });
    expect(result.lines).toEqual([
      { productId: 'p-cesar', quantity: 1, selection: {} },
    ]);
    expect(result.unresolved).toEqual([]);
  });

  it('fails closed across shops', () => {
    const result = buildMenuCartFromHandoff({
      comercioId: 'shop-1',
      products,
      categories,
      ctx: {
        comercioId: 'other-shop',
        items: [{ name: 'Ensalada César con pork belly', qty: 1 }],
      },
    });
    expect(result.lines).toEqual([]);
    expect(result.unresolved).toHaveLength(1);
  });

  it('never picks unavailable products; falls through to category default', () => {
    const result = buildMenuCartFromHandoff({
      comercioId: 'shop-1',
      products,
      categories,
      ctx: {
        comercioId: 'shop-1',
        items: [{ name: 'Ensaladas', qty: 2 }],
      },
    });
    // Cheapest available in category (casa $8 before cesar $12); not the sold-out one.
    expect(result.lines[0]?.productId).toBe('p-casa');
    expect(result.lines[0]?.quantity).toBe(2);
  });

  it('sets delivery fulfillment from open questions', () => {
    const result = buildMenuCartFromHandoff({
      comercioId: 'shop-1',
      products,
      categories,
      ctx: {
        comercioId: 'shop-1',
        items: [{ name: 'Ensalada César con pork belly', qty: 1 }],
        openQuestions: ['¿Delivery o retiro? Confirmar dirección'],
      },
    });
    expect(result.fulfillment).toBe('delivery');
  });

  it('fills required option groups with the first published choice', () => {
    const withOpts = [
      {
        id: 'p-burger',
        nombre: 'Smash Clásica',
        precio: 5,
        disponible: true,
        categoria_id: 'c-burgers',
        opciones_menu: {
          activadas: true,
          grupos: [
            {
              id: 'g-size',
              nombre: 'Tamaño',
              tipo: 'unica',
              obligatorio: true,
              min: 1,
              max: 1,
              opciones: [
                { id: 'o-s', nombre: 'Sencilla', precio: 0 },
                { id: 'o-d', nombre: 'Doble', precio: 2 },
              ],
            },
          ],
        },
      },
    ];
    const result = buildMenuCartFromHandoff({
      comercioId: 'shop-1',
      products: withOpts,
      categories: [{ id: 'c-burgers', nombre: 'Hamburguesas' }],
      ctx: {
        comercioId: 'shop-1',
        items: [{ name: 'Smash Clásica', qty: 1 }],
      },
    });
    expect(result.lines[0]?.selection).toEqual({ grupos: { 'g-size': ['o-s'] } });
  });
});
