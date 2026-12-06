import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';
import {
  BUSINESS_LOGO_TARGET,
  CATEGORY_COVER_PREFIX,
  categoryCoverTargetId,
  parseBusinessIntent,
  wantsBusinessLogo,
  wantsCategoryCover,
  wantsClearCategoryCover,
} from '../app/api/asistente-negocio/_lib/intents';

type Row = Record<string, unknown>;
const db: {
  productos: Row[];
  categorias: Row[];
  comercios: Row[];
  updates: Array<{ table: string; patch: Row; ids?: string[] }>;
} = { productos: [], categorias: [], comercios: [], updates: [] };

function builder(table: string) {
  let patch: Row | null = null;
  let ids: string[] | undefined;
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  for (const m of ['select', 'eq', 'order', 'limit']) chain[m] = self;
  chain.in = (_col: string, v: string[]) => {
    ids = v;
    return chain;
  };
  chain.update = (p: Row) => {
    patch = p;
    return chain;
  };
  const rows = () => (table === 'productos' ? db.productos : table === 'categorias' ? db.categorias : db.comercios);
  const finish = () => {
    if (patch) db.updates.push({ table, patch, ids });
  };
  chain.maybeSingle = async () => {
    finish();
    return { data: patch ? { id: 'c-test', nombre: 'Qrolls' } : (rows()[0] ?? null), error: null };
  };
  chain.then = (resolve: (v: unknown) => unknown) => {
    finish();
    return resolve({ data: ids ? ids.map((id) => ({ id })) : rows(), error: null });
  };
  return chain;
}

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({ from: (table: string) => builder(table) }),
}));

const {
  proposeUpdateProduct,
  proposeProductImage,
  proposeClearCategoryCover,
} = await import('../app/api/asistente-negocio/_lib/propose-extended');
const { applyExtendedOp } = await import('../app/api/asistente-negocio/_lib/apply-extended');
const { guideChangeImage, guideChangeCategoryCover } = await import(
  '../app/api/asistente-negocio/_lib/tools'
);

const owner = {
  comercioId: 'c-test',
  nombre: 'Qrolls',
  slug: 'qrolls',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
} as BusinessShop;

beforeEach(() => {
  db.updates.length = 0;
  db.productos = [
    { id: 'p1', nombre: 'Box 4 roles', precio: 15, disponible: true, descripcion: null, categoria_id: 'k1' },
    { id: 'p2', nombre: 'Box Qrolls', precio: 11, disponible: true, descripcion: null, categoria_id: 'k1' },
    { id: 'p3', nombre: 'Bites', precio: 6, disponible: true, descripcion: null, categoria_id: 'k2' },
    { id: 'p4', nombre: 'Roll clásico', precio: 3.5, disponible: true, descripcion: null, categoria_id: 'k1' },
  ];
  db.categorias = [
    { id: 'k1', nombre: 'Rolls', imagen_url: null },
    { id: 'k2', nombre: 'Postres', imagen_url: 'https://cdn.example/postres.jpg' },
    { id: 'k3', nombre: 'Boxes', imagen_url: null },
  ];
  db.comercios = [{ id: 'c-test', logo_url: null }];
});

describe('moving several dishes to one category in a single confirmation', () => {
  it('a list of exact dishes becomes ONE proposal', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'x', {
      productHint: 'Box 4 roles, Box Qrolls y Bites',
      category: 'Boxes',
    });
    expect(res.proposal?.action).toBe('update_product');
    expect(res.proposal?.details).toMatchObject({ productIds: ['p1', 'p2', 'p3'], categoriaId: 'k3' });
    expect(res.text).toMatch(/Movemos 3 productos a \*Boxes\*/);
  });

  it('if any part of the list is not exactly one dish, nothing is proposed', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'x', {
      productHint: 'Box 4 roles, Hamburguesa triple',
      category: 'Boxes',
    });
    expect(res.proposal).toBeUndefined();
  });

  it('dishes already in that category are left out; all already there → nothing to do', async () => {
    db.productos[0]!.categoria_id = 'k3';
    const some = await proposeUpdateProduct('u1', owner, 'x', { productHint: 'Box 4 roles, Box Qrolls', category: 'Boxes' });
    expect(some.proposal?.details).toMatchObject({ productIds: ['p2'] });
    db.productos[1]!.categoria_id = 'k3';
    const none = await proposeUpdateProduct('u1', owner, 'x', { productHint: 'Box 4 roles, Box Qrolls', category: 'Boxes' });
    expect(none.proposal).toBeUndefined();
    expect(none.text).toMatch(/ya están/);
  });

  it('a category that does not exist yet says how to create it first', async () => {
    const res = await proposeUpdateProduct('u1', owner, 'x', { productHint: 'Box 4 roles', category: 'Combos' });
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/crea la categoría Combos/);
  });

  it('applying it moves only those dishes of this shop, and only the category', async () => {
    const sb = { from: (t: string) => builder(t) } as unknown as Parameters<typeof applyExtendedOp>[0]['sb'];
    const out = await applyExtendedOp({
      sb,
      shop: owner,
      op: 'update_product',
      data: { productIds: ['p1', 'p2'], categoriaId: 'k3' },
    });
    expect(out.text).toMatch(/Moví 2 productos a/);
    const upd = db.updates.find((u) => u.table === 'productos')!;
    expect(upd.patch).toEqual({ categoria_id: 'k3' });
    expect(upd.ids).toEqual(['p1', 'p2']);
  });
});

describe('business logo from the chat', () => {
  it('recognises the owner talking about the logo / profile picture', () => {
    expect(wantsBusinessLogo('quiero cambiar el logo de mi negocio')).toBe(true);
    expect(wantsBusinessLogo('cambiar la foto de perfil')).toBe(true);
    expect(wantsBusinessLogo('cambiar la foto de Bites')).toBe(false);
  });

  it('"cambiar el logo" opens the picker for the business, not for a dish', async () => {
    const res = await guideChangeImage(owner, 'quiero cambiar el logo de mi negocio');
    expect(res.awaitPhoto?.productId).toBe(BUSINESS_LOGO_TARGET);
    expect(res.awaitPhoto?.productName).toBe('Logo de Qrolls');
    expect(res.productsSample).toBeUndefined();
  });

  it('the picture sent for the logo becomes a confirm card that only sets logo_url', async () => {
    const res = await proposeProductImage('u1', owner, 'logo', 'https://cdn.example/logo.png', BUSINESS_LOGO_TARGET);
    expect(res.proposal?.action).toBe('update_business_profile');
    expect(res.proposal?.details).toEqual({ logoUrl: 'https://cdn.example/logo.png' });

    const sb = { from: (t: string) => builder(t) } as unknown as Parameters<typeof applyExtendedOp>[0]['sb'];
    const out = await applyExtendedOp({
      sb,
      shop: owner,
      op: 'update_business_profile',
      data: { logoUrl: 'https://cdn.example/logo.png' },
    });
    expect(out.text).toMatch(/Logo actualizado/);
    expect(db.updates.find((u) => u.table === 'comercios')!.patch).toEqual({ logo_url: 'https://cdn.example/logo.png' });
  });

  it('rejects a logo that is not an https link and respects roles', async () => {
    const bad = await proposeProductImage('u1', owner, 'logo', 'data:image/png;base64,xx', BUSINESS_LOGO_TARGET);
    expect(bad.proposal).toBeUndefined();
    const cashier = { ...owner, role: 'caja' } as BusinessShop;
    const denied = await proposeProductImage('u1', cashier, 'logo', 'https://cdn.example/logo.png', BUSINESS_LOGO_TARGET);
    expect(denied.proposal).toBeUndefined();
  });
});

describe('category cover from the chat', () => {
  it('detects portada / foto de categoría without stealing product photos', () => {
    expect(wantsCategoryCover('cambia la portada de Bebidas')).toBe(true);
    expect(wantsCategoryCover('foto de la categoría Pizzas')).toBe(true);
    expect(wantsCategoryCover('quita la portada de Postres')).toBe(true);
    expect(wantsClearCategoryCover('quita la portada de Postres')).toBe(true);
    expect(wantsCategoryCover('cambiar la foto de Bites')).toBe(false);
    expect(wantsCategoryCover('cambiar el logo del negocio')).toBe(false);
    expect(parseBusinessIntent('portada de la categoría Rolls').kind).toBe('change_image');
  });

  it('opens the picker for the category, not a dish', async () => {
    const res = await guideChangeCategoryCover(owner, 'cambia la portada de Rolls');
    expect(res.awaitPhoto?.productId).toBe(categoryCoverTargetId('k1'));
    expect(res.awaitPhoto?.productName).toBe('Portada · Rolls');
    expect(res.awaitPhoto?.productId.startsWith(CATEGORY_COVER_PREFIX)).toBe(true);
  });

  it('guideChangeImage routes category cover away from products', async () => {
    const res = await guideChangeImage(owner, 'foto de la categoría Postres');
    expect(res.awaitPhoto?.productId).toBe(categoryCoverTargetId('k2'));
    expect(res.productsSample).toBeUndefined();
  });

  it('uploaded photo for category cover proposes update_category.imagenUrl', async () => {
    const res = await proposeProductImage(
      'u1',
      owner,
      'portada',
      'https://cdn.example/rolls-cover.png',
      categoryCoverTargetId('k1'),
    );
    expect(res.proposal?.action).toBe('update_category');
    expect(res.proposal?.details).toMatchObject({
      categoryId: 'k1',
      imagenUrl: 'https://cdn.example/rolls-cover.png',
    });

    const sb = { from: (t: string) => builder(t) } as unknown as Parameters<typeof applyExtendedOp>[0]['sb'];
    const out = await applyExtendedOp({
      sb,
      shop: owner,
      op: 'update_category',
      data: { categoryId: 'k1', imagenUrl: 'https://cdn.example/rolls-cover.png' },
    });
    expect(out.text).toMatch(/Portada actualizada/);
    expect(db.updates.find((u) => u.table === 'categorias')!.patch).toEqual({
      imagen_url: 'https://cdn.example/rolls-cover.png',
    });
  });

  it('clearing the cover proposes imagenUrl null and applies', async () => {
    const res = await proposeClearCategoryCover('u1', owner, 'quita la portada de Postres');
    expect(res.proposal?.action).toBe('update_category');
    expect(res.proposal?.details).toMatchObject({ categoryId: 'k2', imagenUrl: null });

    const sb = { from: (t: string) => builder(t) } as unknown as Parameters<typeof applyExtendedOp>[0]['sb'];
    const out = await applyExtendedOp({
      sb,
      shop: owner,
      op: 'update_category',
      data: { categoryId: 'k2', imagenUrl: null },
    });
    expect(out.text).toMatch(/Portada quitada/);
    expect(db.updates.find((u) => u.table === 'categorias')!.patch).toEqual({ imagen_url: null });
  });

  it('caja cannot change category covers', async () => {
    const cashier = { ...owner, role: 'caja' } as BusinessShop;
    const guide = await guideChangeCategoryCover(cashier, 'portada de Rolls');
    expect(guide.awaitPhoto).toBeUndefined();
    const prop = await proposeProductImage(
      'u1',
      cashier,
      'portada',
      'https://cdn.example/x.png',
      categoryCoverTargetId('k1'),
    );
    expect(prop.proposal).toBeUndefined();
  });
});
