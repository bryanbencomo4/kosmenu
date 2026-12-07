import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';
import {
  __setBusinessGeminiClassifierForTests,
  mapGeminiClassifyToTurn,
  numberIsLiteralInText,
} from '../app/api/asistente-negocio/_lib/gemini-nlu';
import {
  isDeterministicBusinessIntent,
  parseBusinessIntent,
} from '../app/api/asistente-negocio/_lib/intents';

/** Fake PostgREST-ish client: every chain resolves to the table rows, updates are recorded. */
type Row = Record<string, unknown>;
const db: { productos: Row[]; categorias: Row[]; updates: Array<{ table: string; patch: Row }> } = {
  productos: [],
  categorias: [],
  updates: [],
};

function builder(table: string) {
  let patch: Row | null = null;
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  for (const m of ['select', 'eq', 'order', 'limit', 'in']) chain[m] = self;
  chain.update = (p: Row) => {
    patch = p;
    return chain;
  };
  chain.maybeSingle = async () => {
    if (patch) {
      db.updates.push({ table, patch });
      return { data: { id: 'p1', nombre: 'Torta de chocolate', precio: 5, disponible: true }, error: null };
    }
    return { data: null, error: null };
  };
  chain.then = (resolve: (v: unknown) => unknown) =>
    resolve({ data: table === 'productos' ? db.productos : db.categorias, error: null });
  return chain;
}

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({ from: (table: string) => builder(table) }),
}));

const { proposeUpdateProduct } = await import('../app/api/asistente-negocio/_lib/propose-extended');
const { applyExtendedOp } = await import('../app/api/asistente-negocio/_lib/apply-extended');

const owner = {
  comercioId: 'c-test',
  nombre: 'Tienda de prueba',
  slug: 'tienda-prueba',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
} as BusinessShop;

beforeEach(() => {
  __setBusinessGeminiClassifierForTests(null);
  db.updates.length = 0;
  db.productos = [
    { id: 'p1', nombre: 'Torta de chocolate', precio: 5, disponible: true, descripcion: 'Clásica', categoria_id: 'k1' },
    { id: 'p2', nombre: 'Pizza Margarita', precio: 8, disponible: true, descripcion: null, categoria_id: 'k2' },
  ];
  db.categorias = [
    { id: 'k1', nombre: 'Dulces' },
    { id: 'k2', nombre: 'Pizzas' },
    { id: 'k3', nombre: 'Postres' },
  ];
});

describe('deterministic core vs model-first interpretation', () => {
  it('confirmations, refusals, handoffs and navigation never go to the model', () => {
    expect(isDeterministicBusinessIntent({ kind: 'confirm_apply' })).toBe(true);
    expect(isDeterministicBusinessIntent({ kind: 'cancel_confirm' })).toBe(true);
    expect(isDeterministicBusinessIntent({ kind: 'refuse_sensitive' })).toBe(true);
    expect(isDeterministicBusinessIntent({ kind: 'escalate_human', reason: 'x' })).toBe(true);
    expect(isDeterministicBusinessIntent({ kind: 'select_comercio', nameHint: 'x' })).toBe(true);
    expect(isDeterministicBusinessIntent({ kind: 'set_product_image' })).toBe(true);
  });

  it('writes are interpreted by the model (they still end in a confirm card)', () => {
    const write = parseBusinessIntent('cambia el precio de la torta a 6');
    expect(write.kind).toBe('propose_price');
    expect(isDeterministicBusinessIntent(write, 'cambia el precio de la torta a 6')).toBe(false);
    expect(
      isDeterministicBusinessIntent(
        { kind: 'update_product', description: 'con chocolate' },
        'cambia la descripción de la torta a con chocolate',
      ),
    ).toBe(false);
  });

  it('short chip-like reads are deterministic; long read questions go to the model', () => {
    expect(isDeterministicBusinessIntent({ kind: 'list_menu' }, 'ver menú')).toBe(true);
    expect(isDeterministicBusinessIntent({ kind: 'recent_orders', filter: 'all' }, 'pedidos')).toBe(true);
    expect(
      isDeterministicBusinessIntent(
        { kind: 'recent_orders', filter: 'all' },
        'cuántos pedidos me llegaron hoy por delivery y cuáles siguen pendientes',
      ),
    ).toBe(false);
  });

  it('a follow-up answer to the assistant question stays deterministic', () => {
    expect(
      isDeterministicBusinessIntent({ kind: 'propose_price', productHint: 'x', newPrice: 3 }, '3', {
        fromFollowUp: true,
      }),
    ).toBe(true);
  });
});

describe('rules as fallback understand ficha edits (descripción, categoría, precio tachado)', () => {
  it('description', () => {
    expect(parseBusinessIntent('cambia la descripción de la torta a con chocolate belga')).toMatchObject({
      kind: 'update_product',
      productHint: 'torta',
      description: 'con chocolate belga',
    });
  });

  it('category, both phrasings', () => {
    expect(parseBusinessIntent('cambia la categoría de la torta a Postres')).toMatchObject({
      kind: 'update_product',
      productHint: 'torta',
      category: 'Postres',
    });
    expect(parseBusinessIntent('mueve la torta a la categoría Postres')).toMatchObject({
      kind: 'update_product',
      productHint: 'torta',
      category: 'Postres',
    });
  });

  it('compare-at price ("precio tachado") never becomes the sale price', () => {
    const i = parseBusinessIntent('pon el precio tachado de la torta a 9');
    expect(i.kind).toBe('update_product');
    expect(i).toMatchObject({ compareAtPrice: 9, productHint: 'torta' });
  });

  it('plain price change is still a price change', () => {
    expect(parseBusinessIntent('cambia el precio de la torta a 6').kind).toBe('propose_price');
  });

  it('renaming keeps working', () => {
    expect(parseBusinessIntent('renombra la torta a Torta Negra')).toMatchObject({
      kind: 'update_product',
      newName: 'Torta Negra',
    });
  });
});

describe('model output is validated by code', () => {
  it('a number the model invents is dropped when the message has digits and none match', () => {
    const turn = mapGeminiClassifyToTurn(
      { intent: 'propose_price', productHint: 'Margarita', newPrice: 12 },
      'cambia la margarita a 15',
    );
    expect(turn?.intent).toEqual({ kind: 'propose_price', productHint: 'Margarita', newPrice: undefined });
  });

  it('a literal number is kept', () => {
    const turn = mapGeminiClassifyToTurn(
      { intent: 'propose_price', productHint: 'Margarita', newPrice: 12 },
      'ponla a 12 dólares',
    );
    expect(turn?.intent).toMatchObject({ kind: 'propose_price', newPrice: 12 });
  });

  it('decimal and thousands separators are read like the owner writes them', () => {
    expect(numberIsLiteralInText(5000, 'recibir el peso a 5.000')).toBe(true);
    expect(numberIsLiteralInText(42.5, 'tasa 42,5')).toBe(true);
    expect(numberIsLiteralInText(42, 'tasa 42,5')).toBe(false);
  });

  it('"5 mil" and "2 millones" are read as the amounts they mean', () => {
    expect(numberIsLiteralInText(5000, 'el dólar a 5 mil bolívares')).toBe(true);
    expect(numberIsLiteralInText(2000000, 'tasa de 2 millones')).toBe(true);
  });

  it('spelled-out numbers are accepted; a number with no support in the text is not', () => {
    expect(numberIsLiteralInText(12, 'ponla en doce dólares')).toBe(true);
    expect(numberIsLiteralInText(99, 'pon la torta con precio tachado')).toBe(false);
  });

  it('description containing a number does not turn into a price change', () => {
    const turn = mapGeminiClassifyToTurn(
      { intent: 'update_product', productHint: 'Torta', descripcion: 'para 5 personas' },
      'cambia la descripción de la torta a para 5 personas',
    );
    expect(turn?.intent).toMatchObject({
      kind: 'update_product',
      productHint: 'Torta',
      description: 'para 5 personas',
    });
  });

  it('ficha fields from the model are mapped, compare-at price only when literal', () => {
    const turn = mapGeminiClassifyToTurn(
      {
        intent: 'update_product',
        productHint: 'Torta',
        descripcion: 'con chocolate belga',
        categoria: 'Postres',
        precioTachado: 9,
      },
      'a la torta ponle precio tachado 9, categoría postres y descripción con chocolate belga',
    );
    expect(turn?.intent).toMatchObject({
      kind: 'update_product',
      productHint: 'Torta',
      description: 'con chocolate belga',
      category: 'Postres',
      compareAtPrice: 9,
    });
    const invented = mapGeminiClassifyToTurn(
      { intent: 'update_product', productHint: 'Torta', precioTachado: 99 },
      'pon la torta con precio tachado',
    );
    expect(invented?.intent).toMatchObject({ kind: 'update_product', compareAtPrice: undefined });
  });
});

describe('ficha edit becomes one confirmation with every change', () => {
  it('description + category + compare-at price prefill the form without a premature token', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'x', {
      productHint: 'torta de chocolate',
      description: 'con chocolate belga',
      category: 'Postres',
      compareAtPrice: 9,
    });
    expect(res.proposal).toBeUndefined();
    expect(res.card?.type).toBe('product_form');
    if (res.card?.type !== 'product_form') return;
    expect(res.card.values).toMatchObject({
      descripcion: 'con chocolate belga',
      categoriaId: 'k3',
      precioComparacion: 9,
    });
    expect(res.text).toMatch(/Descripción/);
    expect(res.text).toMatch(/Categoría: Dulces → \*Postres\*/);
    expect(res.text).toMatch(/Precio tachado/);
    expect(res.text).toMatch(/Revisar cambios/);
  });

  it('a rename keeps its short wording and still requires Revisar cambios', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'renombra la torta a Torta Negra', {
      productHint: 'torta de chocolate',
      newName: 'Torta Negra',
    });
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/¿Renombramos \*Torta de chocolate\* a \*Torta Negra\*/);
    expect(res.text).toMatch(/Revisar cambios/);
    expect(res.card?.type).toBe('product_form');
    if (res.card?.type !== 'product_form') return;
    expect(res.card.values.nombre).toBe('Torta Negra');
  });

  it('an unknown category is not invented: it lists the real ones and proposes nothing', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'x', {
      productHint: 'torta de chocolate',
      category: 'Bebidas',
    });
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/No encontré la categoría \*Bebidas\*/);
    expect(res.text).toMatch(/Dulces, Pizzas, Postres/);
  });

  it('an unknown product asks for the exact name', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'x', {
      productHint: 'hamburguesa triple',
      description: 'x',
    });
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/No encontré “hamburguesa triple”/);
    expect(res.text).toMatch(/De cuál producto/);
  });

  it('no product named → asks which one (not "not found") with tappable products', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'quiero cambiar la descripción de un producto', {});
    expect(res.proposal).toBeUndefined();
    expect(res.text).not.toMatch(/No encontré/);
    expect(res.text).toMatch(/De cuál producto/);
    expect(res.productsSample?.length).toBeGreaterThan(0);
  });

  it('nothing to change asks what to change instead of failing', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'x', { productHint: 'torta de chocolate' });
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/¿qué le cambiamos\?/);
  });

  it('the same description does not produce a no-op change', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'x', {
      productHint: 'torta de chocolate',
      description: 'Clásica',
    });
    expect(res.proposal).toBeUndefined();
  });
});

describe('applying the ficha edit writes every field the panel writes', () => {
  it('update_product writes description, category, compare-at price and availability together', async () => {
    const sb = { from: (table: string) => builder(table) } as unknown as Parameters<typeof applyExtendedOp>[0]['sb'];
    const out = await applyExtendedOp({
      sb,
      shop: owner,
      op: 'update_product',
      data: {
        productId: 'p1',
        descripcion: 'con chocolate belga',
        categoriaId: 'k3',
        precioComparacion: 9,
        disponible: false,
      },
    });
    expect(out?.text).toMatch(/Actualizado/);
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]!.patch).toEqual({
      descripcion: 'con chocolate belga',
      categoria_id: 'k3',
      precio_comparacion: 9,
      disponible: false,
    });
    expect(out?.text).toMatch(/descripción, precio tachado, categoría, disponibilidad/);
  });

  it('create_product persists description and compare-at price from the confirm token', async () => {
    const inserts: Row[] = [];
    const sb = {
      from: (table: string) => {
        if (table !== 'productos') return builder(table);
        const chain: Record<string, unknown> = {};
        const self = () => chain;
        for (const m of ['select', 'eq', 'order', 'limit']) chain[m] = self;
        chain.insert = (row: Row) => {
          inserts.push(row);
          return chain;
        };
        chain.maybeSingle = async () => ({
          data: inserts.length ? { id: 'p-new', nombre: inserts[0]!.nombre, precio: inserts[0]!.precio } : null,
          error: null,
        });
        return chain;
      },
    } as unknown as Parameters<typeof applyExtendedOp>[0]['sb'];
    const out = await applyExtendedOp({
      sb,
      shop: owner,
      op: 'create_product',
      data: {
        nombre: 'QA Temporal',
        precio: 9,
        categoriaId: 'k2',
        descripcion: 'Con queso',
        precioComparacion: 12,
      },
    });
    expect(out?.text).toMatch(/Producto creado/);
    expect(inserts[0]).toMatchObject({
      nombre: 'QA Temporal',
      precio: 9,
      categoria_id: 'k2',
      descripcion: 'Con queso',
      precio_comparacion: 12,
    });
  });
});
