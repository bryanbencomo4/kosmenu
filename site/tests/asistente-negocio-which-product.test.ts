import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';
import { inferFollowUpIntent, parseBusinessIntent } from '../app/api/asistente-negocio/_lib/intents';
import { formatHoursForChat } from '../app/api/asistente-negocio/_lib/orders-view';
import { productNameWords } from '../app/api/asistente-negocio/_lib/product-match';

type Row = Record<string, unknown>;
const db: { productos: Row[] } = { productos: [] };

function builder() {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'order', 'limit', 'in']) chain[m] = () => chain;
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: db.productos, error: null });
  return chain;
}

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({ from: () => builder() }),
}));

const { proposePrice, proposeAvailability, proposeHours, guideChangeImage } = await import(
  '../app/api/asistente-negocio/_lib/tools'
);
const { proposeDeleteProduct } = await import('../app/api/asistente-negocio/_lib/propose-extended');

const shop = {
  comercioId: 'c-test',
  nombre: 'pizzas el trueno',
  slug: 'pizzas-el-trueno',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
} as BusinessShop;

beforeEach(() => {
  db.productos = [
    { id: 'p1', nombre: 'Agua 1 Lt.', precio: 1.5, disponible: true },
    { id: 'p2', nombre: 'Agua 200 ml.', precio: 1, disponible: true },
    { id: 'p3', nombre: 'Pizza Margarita', precio: 8, disponible: true },
  ];
});

describe('a request without a product name is a question, not "not found"', () => {
  it('generic requests name no product', () => {
    for (const text of [
      'Puedo cambiar el precio ?',
      'Quiero cambiar el precio de un producto',
      '¿Se puede cambiar los precios?',
      'necesito agotar un plato',
      'quiero eliminar un producto',
      'cambiar la foto de un producto',
    ]) {
      expect(productNameWords(text), text).toEqual([]);
    }
    expect(productNameWords('cambia el precio de la pizza margarita')).toEqual(['pizza', 'margarita']);
    expect(productNameWords('Agua 1 Lt.')).toContain('agua');
  });

  it.each(['Puedo cambiar el precio ?', 'Quiero cambiar el precio de un producto'])(
    'price: "%s" asks which product with chips',
    async (text) => {
      const res = await proposePrice('u1', shop, { productHint: text });
      expect(res.text).not.toMatch(/No encontré/);
      expect(res.text).toMatch(/De cuál producto quieres cambiar el precio/);
      expect(res.productsSample?.map((p) => p.nombre)).toContain('Agua 1 Lt.');
      expect(res.proposal).toBeUndefined();
    },
  );

  it('price: a named product that does not exist says what was searched', async () => {
    const res = await proposePrice('u1', shop, { productHint: 'cambia el precio de la hamburguesa doble' });
    expect(res.text).toMatch(/No encontré “hamburguesa doble” en tu menú/);
    expect(res.text).toMatch(/De cuál producto/);
  });

  it('price: a real product still goes straight to the confirmation', async () => {
    const res = await proposePrice('u1', shop, { productHint: 'pizza margarita', newPrice: 9 });
    expect(res.proposal?.details).toMatchObject({ productId: 'p3', newPrice: 9 });
  });

  it('sold out / delete / photo without a product ask which one', async () => {
    const off = await proposeAvailability('u1', shop, { productHint: 'quiero agotar un producto', available: false });
    expect(off.text).toMatch(/De cuál producto\? Lo marcamos como agotado/);
    expect(off.text).not.toMatch(/No encontré/);

    const del = await proposeDeleteProduct('u1', shop, 'quiero eliminar un producto');
    expect(del.text).toMatch(/De cuál producto\? Lo quito del menú/);
    expect(del.productsSample?.length).toBeGreaterThan(0);

    const img = await guideChangeImage(shop, 'cambiar la foto de un producto');
    expect(img.text).toMatch(/De cuál producto es la foto/);
    expect(img.menuView?.products.length).toBe(3);
    expect(img.menuView?.pickAction?.promptPrefix).toBe('Cambiar foto de ');

    const missingImg = await guideChangeImage(shop, 'de una hamburguesa porfa');
    expect(missingImg.text).toMatch(/No encontré “hamburguesa” en tu menú/);
    expect(missingImg.menuView?.products.length).toBe(3);
    expect(missingImg.menuView?.pickAction?.promptPrefix).toBe('Cambiar foto de ');
  });

  it('a shop with no dishes is told how to add them', async () => {
    db.productos = [];
    const res = await proposePrice('u1', shop, { productHint: 'Puedo cambiar el precio ?' });
    expect(res.text).toMatch(/Todavía no tienes platos/);
  });
});

describe('answering "which product?" continues the original request', () => {
  const asked = '¿De cuál producto quieres cambiar el precio? 💵\n\nEscríbeme el nombre o tócalo abajo.';

  it('the product name (chip) continues the price change', () => {
    const f = inferFollowUpIntent('Agua 1 Lt.', asked, ['Puedo cambiar el precio ?']);
    expect(f).toMatchObject({ kind: 'propose_price', productHint: 'Agua 1 Lt.' });
    expect((f as { newPrice?: number }).newPrice).toBeUndefined();
  });

  it('name + price in the answer carries the price, the "1" of the name is not a price', () => {
    const f = inferFollowUpIntent('Agua 1 Lt. a 2', asked, ['Quiero cambiar el precio de un producto']);
    expect(f).toMatchObject({ kind: 'propose_price', productHint: 'Agua 1 Lt. a 2', newPrice: 2 });
  });

  it('a tapped product chip is not a command by itself, so it reaches the follow-up', () => {
    for (const name of ['Agua 1 Lt.', 'Agua 200 ml.', 'Pizza Margarita']) {
      expect(parseBusinessIntent(name).kind, name).toBe('help');
    }
  });

  it('edit continues with the chosen product', () => {
    const f = inferFollowUpIntent('Pizza Margarita', '¿De cuál producto? Dime cuál quieres editar ✏️', [
      'algo que el modelo entendió',
    ]);
    expect(f).toMatchObject({ kind: 'update_product', productHint: 'Pizza Margarita' });
  });

  it('delete continues with the chosen product', () => {
    const f = inferFollowUpIntent('Pizza Margarita', '¿De cuál producto? Lo quito del menú 🗑️', [
      'quiero eliminar un producto',
    ]);
    expect(f).toMatchObject({ kind: 'delete_product', productHint: 'Pizza Margarita' });
  });
});

describe('model output is validated against the text', () => {
  it('"sold out" for an unnamed dish asks which dish, it never closes the business', async () => {
    const { mapGeminiClassifyToTurn } = await import('../app/api/asistente-negocio/_lib/gemini-nlu');
    const turn = mapGeminiClassifyToTurn(
      { intent: 'propose_availability', available: false } as never,
      'quiero poner agotado un plato',
    );
    expect(turn?.intent).toMatchObject({ kind: 'propose_availability', available: false });
    const closeShop = mapGeminiClassifyToTurn(
      { intent: 'propose_availability', available: false } as never,
      'vamos a cerrar la pizzería por hoy',
    );
    expect(closeShop?.intent).toMatchObject({ kind: 'propose_en_linea', enLinea: false });
  });
});

describe('hours: asking to change them without the new hours', () => {
  it('"¿Se puede cambiar el horario?" shows the current one and asks for the new one', async () => {
    const res = await proposeHours('u1', shop, 'Se puede cambaor el horario ?');
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/Claro que sí/);
    expect(res.text).toMatch(/Cuál es el horario nuevo/);
    expect(res.text).not.toMatch(/No pude armar/);
  });

  it('with real hours it still proposes the change', async () => {
    const res = await proposeHours('u1', shop, 'Lun-Vie 10:00-22:00');
    expect(res.proposal).toBeDefined();
  });

  it('the typo request is understood as an hours topic by the fallback rules', () => {
    expect(['read_hours', 'propose_hours']).toContain(parseBusinessIntent('Se puede cambaor el horario ?').kind);
  });

  it('a schedule with every day closed reads as "not loaded", never "Sin horario legible"', () => {
    const closed = {
      timezone: 'America/Caracas',
      days: Object.fromEntries(
        ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [
          d,
          { open: false, ranges: [] },
        ]),
      ),
    };
    expect(formatHoursForChat(closed)).toBe('Sin horario cargado todavía.');
    expect(formatHoursForChat({})).toBe('Sin horario cargado todavía.');
  });
});
