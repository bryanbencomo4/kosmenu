/**
 * A product name is not an attribute. "perro caliente pequeño" is a hot dog in the small size;
 * it must never match "Toddy caliente" just because both say "caliente", and chatter such as
 * "me gustaría … dónde lo puedo comprar" must never be read as ingredients or options.
 */
import { describe, expect, it } from 'vitest';

import { attributeWords, offerLines, offerQuick, resolveConfiguredOffer } from '../app/api/wa-master/_lib/brain/offer';
import { buildMenuSnapshot } from '../app/api/wa-master/_lib/brain/menu';

const BEBIDAS = 'cat-bebidas';
const PERROS = 'cat-perros';

const source = (nombre: string, categorias: unknown[], productos: unknown[]) =>
  buildMenuSnapshot({
    comercio: { id: `shop-${nombre}`, slug: nombre.toLowerCase().replace(/\W+/g, '-'), nombre, moneda: 'COP', en_linea: true },
    categorias,
    productos,
    checkoutExchange: { currencies: ['COP'] },
    isOnline: true,
  } as never);

const komais = source(
  "Pa' Que Komais",
  [{ id: BEBIDAS, nombre: 'Bebidas' }],
  [
    { id: 'p_toddy', nombre: 'Toddy caliente', descripcion: '', precio: 7000, disponible: true, categoria_id: BEBIDAS },
    { id: 'p_jugo', nombre: 'Jugo natural', descripcion: '', precio: 5000, disponible: true, categoria_id: BEBIDAS },
  ],
);

const perrera = source(
  'La Perrera',
  [
    { id: PERROS, nombre: 'Perros calientes' },
    { id: BEBIDAS, nombre: 'Bebidas' },
  ],
  [
    {
      id: 'p_clasico',
      nombre: 'Clásico',
      descripcion: '',
      precio: 4000,
      disponible: true,
      categoria_id: PERROS,
      opciones_menu: {
        activadas: true,
        grupos: [
          {
            id: 'g_tam',
            nombre: 'Tamaño',
            tipo: 'unica',
            obligatorio: true,
            min: 1,
            max: 1,
            opciones: [
              { id: 'o_peq', nombre: 'Pequeño', precio: 0, activo: true },
              { id: 'o_gra', nombre: 'Grande', precio: 2500, activo: true },
            ],
          },
        ],
      },
    },
    { id: 'p_toddy2', nombre: 'Toddy caliente', descripcion: '', precio: 6000, disponible: true, categoria_id: BEBIDAS },
  ],
);

const SAID = 'me gustaría un perro caliente pequeño, donde lo puedo comprar ?';

describe('product name vs attributes', () => {
  it('chatter is not an ingredient or an option', () => {
    const words = attributeWords(SAID);
    for (const noise of ['gustaria', 'comprar', 'puedo', 'donde']) expect(words).not.toContain(noise);
    expect(words).toEqual(expect.arrayContaining(['perro', 'caliente', 'pequeno']));
  });

  it('a hot dog is not "Toddy caliente": the shop without hot dogs does not match', () => {
    const offer = resolveConfiguredOffer(komais, SAID);
    expect(offer.kind).toBe('absent');
    expect(offer.productName).toBeNull();
    expect(offer.unknown).toEqual([]);
  });

  it('the shop with hot dogs matches by its category and prices the small size', () => {
    const offer = resolveConfiguredOffer(perrera, SAID);
    expect(offer.productName).toBe('Clásico');
    expect(offer.categoryName).toBe('Perros calientes');
    expect(offer.kind).toBe('configured');
    expect(offer.price).toBe(4000);
    expect(offer.unknown).toEqual([]);
    const text = offerLines(perrera, offer).join('\n');
    expect(text).not.toMatch(/gustaria|comprar|No está publicado/);
  });

  it('the answer is short and pretty, with real next steps', () => {
    const offer = resolveConfiguredOffer(perrera, SAID);
    const text = offerLines(perrera, offer).join('\n');
    expect(text).toMatch(/🍽️ \*Clásico\* · \*Pequeño\*/);
    expect(text).toMatch(/💰 \*4\.000/);
    expect(text.length).toBeLessThan(220);
    expect(offerQuick(perrera, offer).map((o) => o.say)).toEqual(['quiero pedir', 'muéstrame otros']);
  });

  it('the restaurant name in the sentence ("el de La Perrera") is not a flavor', () => {
    const offer = resolveConfiguredOffer(perrera, 'el de La Perrera');
    expect(offer.kind).not.toBe('absent');
    expect(offer.unknown).toEqual([]);
  });

  it('a drink that really is hot chocolate still matches by name', () => {
    const offer = resolveConfiguredOffer(perrera, 'quiero un toddy caliente grande');
    expect(offer.productName).toBe('Toddy caliente');
  });
});
