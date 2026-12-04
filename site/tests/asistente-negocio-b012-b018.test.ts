import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';
import {
  inferFollowUpIntent,
  isDeterministicBusinessIntent,
  parseBusinessIntent,
  parseBusinessIntents,
  splitMultiUtterance,
  wantsHideFromMenu,
  wantsPermanentProductDelete,
} from '../app/api/asistente-negocio/_lib/intents';
import { mapGeminiClassifyToTurn } from '../app/api/asistente-negocio/_lib/gemini-nlu';

type Row = Record<string, unknown>;
const db: { productos: Row[]; categorias: Row[] } = {
  productos: [],
  categorias: [],
};

function builder(table: string) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  for (const m of ['select', 'eq', 'order', 'limit', 'in']) chain[m] = self;
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.then = (resolve: (v: unknown) => unknown) =>
    resolve({ data: table === 'productos' ? db.productos : db.categorias, error: null });
  return chain;
}

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({ from: (table: string) => builder(table) }),
}));

const shop = {
  comercioId: 'c1',
  nombre: 'Pizzeria',
  slug: 'pizzeria',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
} as BusinessShop;

const { showProductSheet, listMenu } = await import('../app/api/asistente-negocio/_lib/tools');

beforeEach(() => {
  db.productos = [
    {
      id: 'p1',
      nombre: 'Campesina',
      precio: 9,
      disponible: true,
      descripcion: 'Queso y jamón',
      categoria_id: 'k1',
      imagen_url: 'https://x/y.jpg',
    },
    {
      id: 'p2',
      nombre: 'Carne Ahumada',
      precio: 11,
      disponible: true,
      descripcion: null,
      categoria_id: 'k2',
    },
    {
      id: 'p3',
      nombre: 'Agua 1L',
      precio: 1.5,
      disponible: true,
      categoria_id: 'k3',
    },
  ];
  db.categorias = [
    { id: 'k1', nombre: 'Pizzas', orden: 1 },
    { id: 'k2', nombre: 'Especialidades', orden: 2 },
    { id: 'k3', nombre: 'Bebidas', orden: 3 },
  ];
});

describe('B-012 read_product ficha', () => {
  it('parseBusinessIntent routes ficha reads', () => {
    expect(parseBusinessIntent('ficha de la Campesina').kind).toBe('read_product');
    expect(parseBusinessIntent('qué lleva la Campesina').kind).toBe('read_product');
    expect(parseBusinessIntent('descripción de la Campesina').kind).toBe('read_product');
    expect(parseBusinessIntent('en qué categoría está la Campesina').kind).toBe('read_product');
  });

  it('showProductSheet returns fields without proposal', async () => {
    const res = await showProductSheet(shop, 'Campesina');
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/Ficha/);
    expect(res.text).toMatch(/Campesina/);
    expect(res.text).toMatch(/Pizzas/);
    expect(res.text).toMatch(/Foto: Sí/);
  });
});

describe('B-013 sacala del menú', () => {
  it('classifies hide vs permanent delete', () => {
    expect(wantsHideFromMenu('sácala del menú')).toBe(true);
    expect(wantsPermanentProductDelete('elimina la pizza del catálogo para siempre')).toBe(true);
    expect(parseBusinessIntent('sácala del menú').kind).toBe('propose_availability');
    expect(parseBusinessIntent('eliminar producto Campesina').kind).toBe('delete_product');
  });

  it('gemini delete_product validator hides when not permanent', () => {
    const turn = mapGeminiClassifyToTurn(
      { intent: 'delete_product', productHint: 'Campesina' },
      'sácala del menú',
    );
    expect(turn?.intent.kind).toBe('propose_availability');
  });
});

describe('B-014 inventory filters', () => {
  it('parseBusinessIntent maps filters', () => {
    expect(parseBusinessIntent('cuántas pizzas tengo')).toMatchObject({
      kind: 'list_menu',
      filter: { categoryHint: 'pizzas', countOnly: true },
    });
    expect(parseBusinessIntent('solo bebidas')).toMatchObject({
      kind: 'list_menu',
      filter: { categoryHint: 'bebidas' },
    });
    expect(parseBusinessIntent('sin foto').filter).toEqual({ noImage: true });
    expect(parseBusinessIntent('más caros').filter).toEqual({ sortPrice: 'desc' });
    expect(parseBusinessIntent('busca Carne Ahumada').filter?.searchHint).toMatch(/Carne Ahumada/);
  });

  it('listMenu search filter', async () => {
    const res = await listMenu(shop, { filter: { searchHint: 'Carne Ahumada' } });
    expect(res.text).toMatch(/\*1\* resultado/);
    expect(res.menuView?.products).toHaveLength(1);
    expect(res.menuView?.products[0]?.name).toBe('Carne Ahumada');
  });
});

describe('B-015 business profile', () => {
  it('negocio descripción is update_profile not product', () => {
    expect(
      parseBusinessIntent('cambia la descripción del negocio a la mejor pizza de la ciudad'),
    ).toMatchObject({ kind: 'update_profile', descripcionVisual: expect.any(String) });
  });

  it('gemini extracts literal whatsapp', () => {
    const turn = mapGeminiClassifyToTurn(
      { intent: 'update_profile' },
      'cambia whatsapp del negocio a +584141234567',
    );
    expect(turn?.intent).toMatchObject({
      kind: 'update_profile',
      whatsapp: '+584141234567',
    });
  });
});

describe('B-016 logo', () => {
  it('logo del negocio routes to update_profile for logo flow', () => {
    expect(parseBusinessIntent('logo del negocio').kind).toBe('update_profile');
  });

  it('gemini change_image on logo becomes update_profile', () => {
    const turn = mapGeminiClassifyToTurn({ intent: 'change_image' }, 'cambiar el logo del negocio');
    expect(turn?.intent.kind).toBe('update_profile');
  });
});

describe('B-018 follow-up product name after price review', () => {
  it('bare product name → propose_price', () => {
    const f = inferFollowUpIntent('Campesina', '¿De cuál producto quieres cambiar el precio? 💵', [
      'voy a revisar precios',
    ]);
    expect(f).toEqual({ kind: 'propose_price', productHint: 'Campesina' });
  });

  it('gemini order_detail on product name becomes read', () => {
    const turn = mapGeminiClassifyToTurn({ intent: 'order_detail', productHint: 'Campesina' }, 'Campesina');
    expect(turn?.intent.kind).toBe('read_product');
  });
});

describe('Audit Dec 3 — precio / tasa / multi-consulta', () => {
  it('brief price consult is propose_price, not solo-filter list_menu', () => {
    const q = '¿Cuánto cuesta la Hawaiana? Solo consúltalo; no cambies nada.';
    const intent = parseBusinessIntent(q);
    expect(intent.kind).toBe('propose_price');
    expect(isDeterministicBusinessIntent(intent, q)).toBe(true);
  });

  it('tasa chip text is deterministic currency (not payments)', () => {
    const q = '¿cuál es la tasa de cambio configurada? Solo consulta';
    const intent = parseBusinessIntent(q);
    expect(intent.kind).toBe('currency');
    expect(isDeterministicBusinessIntent(intent, q)).toBe(true);
    const remapped = mapGeminiClassifyToTurn({ intent: 'list_payments' }, 'tasa de cambio');
    expect(remapped?.intent.kind).toBe('currency');
    expect(
      mapGeminiClassifyToTurn({ intent: 'payment_examples' }, 'quiero cambiar la tasa de cambio')
        ?.intent.kind,
    ).toBe('currency');
    expect(
      mapGeminiClassifyToTurn({ intent: 'list_payments' }, 'quiero cambiar la tasa')?.intent.kind,
    ).toBe('currency');
  });

  it('enlace + horario splits into two read intents', () => {
    const q =
      '¿Cuál es el enlace público del menú y cuál es el horario configurado? Solo consúltalos.';
    expect(splitMultiUtterance(q).length).toBe(2);
    expect(parseBusinessIntents(q).map((i) => i.kind)).toEqual(['share_menu', 'read_hours']);
  });
});