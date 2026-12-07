import { describe, expect, it } from 'vitest';

import { buildProductSheetCard } from '../app/api/asistente-negocio/_lib/product-sheet-card';
import type { ProductRow } from '../app/api/asistente-negocio/_lib/product-match';

describe('product_sheet card builder', () => {
  it('builds a read-only sheet with price, availability and description', () => {
    const product: ProductRow = {
      id: 'p1',
      nombre: 'Campesina',
      precio: 4.8,
      disponible: true,
      descripcion: 'Maíz, queso y carne',
      imagen_url: 'https://example.com/c.png',
      categoria_id: 'c1',
    };
    const card = buildProductSheetCard({
      shopName: 'pizzas el trueno',
      currency: 'USD',
      product,
      category: { id: 'c1', nombre: 'Pizzas' },
      productHint: 'cuanto cuesta la Campesina',
    });
    expect(card.type).toBe('product_sheet');
    expect(card.productName).toBe('Campesina');
    expect(card.basePrice).toBe(4.8);
    expect(card.available).toBe(true);
    expect(card.description).toMatch(/Maíz/i);
    expect(card.categoryName).toBe('Pizzas');
    expect(card.imageUrl).toContain('example.com');
    expect(card.sizes).toEqual([]);
  });

  it('lists sizes and highlights Grande when asked', () => {
    const product: ProductRow = {
      id: 'p2',
      nombre: 'Hawaiana',
      precio: 3,
      disponible: true,
      opciones_menu: {
        tamanos: [
          { id: 'n', label: 'Normal', precio: 3 },
          { id: 'g', label: 'Grande', precio: 5 },
        ],
      },
    };
    const card = buildProductSheetCard({
      shopName: 'pizzas el trueno',
      currency: 'usd',
      product,
      category: null,
      productHint: 'Hawaiana grande cuanto cuesta',
    });
    expect(card.sizes.length).toBe(2);
    expect(card.highlightedSize).toBe('Grande');
    expect(card.currency).toBe('USD');
  });
});
