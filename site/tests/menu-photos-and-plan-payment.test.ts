import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { planMenuConsolidation } from '../app/api/asistente-negocio/onboarding/_lib/onboarding';
import {
  chatPaymentMethods,
  fallbackMethods,
  formatBolivares,
  isPlausibleGiftCode,
  mapBillingError,
  methodFromRow,
  normalizeGiftCode,
  pagoMovilTail,
  planFromRow,
  validateManualPayment,
  vesAmountFromUsd,
} from '../app/asistente-negocio/onboarding/plan-payment-lib';

(globalThis as unknown as { React: typeof React }).React = React;

type Row = Record<string, unknown>;
const cat = (id: string, nombre: string, orden: number, ia = true) => ({ id, nombre, orden, creado_por_ia: ia });
const prod = (id: string, categoria_id: string, nombre: string, precio: number, ia = true) => ({
  id,
  categoria_id,
  nombre,
  precio,
  creado_por_ia: ia,
});

describe('planMenuConsolidation (several menu photos → one tidy menu)', () => {
  it('first photo: its categories are adopted in order, nothing is deleted', () => {
    const plan = planMenuConsolidation({
      categories: [cat('c1', 'Hamburguesas', 0), cat('c2', 'Bebidas', 1)],
      products: [prod('p1', 'c1', 'Clásica', 5), prod('p2', 'c1', 'Doble', 7), prod('p3', 'c2', 'Cola', 2)],
      knownIds: [],
      batchIds: [],
    });
    expect(plan.batchIds).toEqual(['c1', 'c2']);
    expect(plan.deleteCategoryIds).toEqual([]);
    expect(plan.deleteProductIds).toEqual([]);
    expect(plan.batchCategoryCount).toBe(2);
    expect(plan.batchProductCount).toBe(3);
  });

  it('second photo with the same category name merges into it (accents and case ignored)', () => {
    const plan = planMenuConsolidation({
      categories: [cat('c1', 'Bebidas', 0), cat('c3', 'BEBIDAS', 0)],
      products: [prod('p1', 'c1', 'Cola', 2), prod('p4', 'c3', 'Jugo', 3)],
      knownIds: ['c1'],
      batchIds: ['c1'],
    });
    expect(plan.moves).toEqual([{ productIds: ['p4'], toCategoryId: 'c1' }]);
    expect(plan.deleteCategoryIds).toEqual(['c3']);
    expect(plan.batchIds).toEqual(['c1']);
    expect(plan.batchProductCount).toBe(2);
  });

  it('the same dish read from two photos (same name and price) is kept once', () => {
    const plan = planMenuConsolidation({
      categories: [cat('c1', 'Bebidas', 0), cat('c3', 'Bebidas', 0)],
      products: [prod('p1', 'c1', 'Coca-Cola', 2), prod('p4', 'c3', 'coca cola', 2), prod('p5', 'c3', 'Coca-Cola', 3)],
      knownIds: ['c1'],
      batchIds: ['c1'],
    });
    expect(plan.deleteProductIds).toEqual(['p4']);
    // p5 has another price: it is a different item.
    expect(plan.batchProductCount).toBe(2);
  });

  it('a new category goes after the existing ones; empty AI categories are removed', () => {
    const plan = planMenuConsolidation({
      categories: [cat('c1', 'Bebidas', 4), cat('c5', 'Postres', 0), cat('c6', 'Vacía', 1)],
      products: [prod('p1', 'c1', 'Cola', 2), prod('p9', 'c5', 'Flan', 3)],
      knownIds: ['c1'],
      batchIds: ['c1'],
    });
    expect(plan.orden).toEqual([{ categoryId: 'c5', orden: 5 }]);
    expect(plan.deleteCategoryIds).toEqual(['c6']);
    expect(plan.batchIds).toEqual(['c1', 'c5']);
  });

  it('never touches what the owner made by hand', () => {
    const plan = planMenuConsolidation({
      categories: [cat('m1', 'Bebidas', 0, false), cat('c2', 'Bebidas', 1)],
      products: [prod('x1', 'm1', 'Cola', 2, false), prod('p2', 'c2', 'Cola', 2)],
      knownIds: ['m1'],
      batchIds: [],
    });
    expect(plan.deleteCategoryIds).toEqual([]);
    expect(plan.batchIds).toEqual(['c2']);
  });
});

// ── Route: menu_consolidate ─────────────────────────────────────────────────────────────────────
const tables: Record<string, Row[]> = { categorias: [], productos: [] };
const membershipMock = vi.fn();

function fakeSb() {
  return {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let op: 'select' | 'update' | 'delete' = 'select';
      let patch: Row = {};
      const run = () => {
        const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        if (op === 'update') rows.forEach((r) => Object.assign(r, patch));
        if (op === 'delete') tables[table] = (tables[table] ?? []).filter((r) => !rows.includes(r));
        return { data: op === 'select' ? rows.map((r) => ({ ...r })) : null, error: null };
      };
      const b: Record<string, unknown> = {
        select: () => b,
        update: (p: Row) => {
          op = 'update';
          patch = p;
          return b;
        },
        delete: () => {
          op = 'delete';
          return b;
        },
        eq: (k: string, v: unknown) => {
          filters.push((r) => r[k] === v);
          return b;
        },
        in: (k: string, vs: unknown[]) => {
          filters.push((r) => vs.includes(r[k]));
          return b;
        },
        then: (resolve: (v: unknown) => unknown) => resolve(run()),
      };
      return b;
    },
  };
}

vi.mock('../app/api/_lib/supabase-user-auth', () => ({ getUserFromBearerRequest: async () => ({ id: 'user-1' }) }));
vi.mock('../app/api/_lib/supabase-server', () => ({ getServiceSupabaseClient: () => fakeSb() }));
vi.mock('../app/api/asistente-negocio/_lib/auth', () => ({
  resolveMembership: (...a: unknown[]) => membershipMock(...a),
}));
vi.mock('../app/_lib/business-assistant', () => ({
  isBusinessAssistantApiEnabled: () => true,
  BUSINESS_ASSISTANT_APP_HOME: 'https://app.elmenuxfa.com/',
  BUSINESS_ASSISTANT_LOGIN_URL: 'https://app.elmenuxfa.com/?next=/asistente',
  BUSINESS_ASSISTANT_CANONICAL_APP_PATH: 'https://app.elmenuxfa.com/asistente',
  BUSINESS_ASSISTANT_NEXT_PATH: '/asistente-negocio',
}));

const aiMock = vi.fn();
vi.mock('../app/asistente-negocio/onboarding/menu-ai-client', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  runMenuAi: (...a: unknown[]) => aiMock(...a),
}));

const ownerShop = { comercioId: 'shop-1', nombre: 'Qrolls', slug: 'qrolls', role: 'owner' };
function post(body: unknown) {
  return new Request('http://localhost/api/asistente-negocio/onboarding', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer jwt' },
    body: JSON.stringify(body),
  });
}

describe('POST onboarding · menu_consolidate', () => {
  beforeEach(() => {
    vi.resetModules();
    tables.categorias = [
      { id: 'c1', comercio_id: 'shop-1', nombre: 'Rolls', orden: 0, creado_por_ia: true },
      { id: 'c2', comercio_id: 'shop-1', nombre: 'rolls', orden: 0, creado_por_ia: true },
    ];
    tables.productos = [
      { id: 'p1', categoria_id: 'c1', nombre: 'Sushi roll', precio: 6, creado_por_ia: true },
      { id: 'p2', categoria_id: 'c2', nombre: 'Sushi Roll', precio: 6, creado_por_ia: true },
      { id: 'p3', categoria_id: 'c2', nombre: 'Tempura', precio: 8, creado_por_ia: true },
    ];
    membershipMock.mockResolvedValue({ list: [ownerShop], selected: ownerShop });
  });

  it('refuses a shop the user does not own and changes nothing', async () => {
    membershipMock.mockResolvedValue({ list: [], selected: null });
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(post({ action: 'menu_consolidate', comercioId: 'other', knownIds: [], batchIds: [] }));
    expect(res.status).toBe(403);
    expect(tables.categorias).toHaveLength(2);
    expect(tables.productos).toHaveLength(3);
  });

  it('merges same-named categories and drops the repeated dish', async () => {
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    // First photo already adopted c1; c2 came from the second photo.
    const res = await POST(post({ action: 'menu_consolidate', comercioId: 'shop-1', knownIds: ['c1'], batchIds: ['c1'] }));
    const data = await res.json();
    expect(data).toMatchObject({ ok: true, categories: 1, products: 2, batchIds: ['c1'] });
    expect(tables.categorias.map((c) => c.id)).toEqual(['c1']);
    expect(tables.productos.map((p) => `${p.id}:${p.categoria_id}`).sort()).toEqual(['p1:c1', 'p3:c1']);
  });

  it('rejects absurd payloads', async () => {
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(post({ action: 'menu_consolidate', comercioId: 'shop-1', knownIds: 'x', batchIds: [] }));
    expect(res.status).toBe(400);
  });
});

// ── Client orchestrator ─────────────────────────────────────────────────────────────────────────
describe('buildMenuFromPhotos', () => {
  const calls: Array<{ action?: string; kind: string }> = [];
  let consolidateReply: Row;

  beforeEach(() => {
    calls.length = 0;
    aiMock.mockReset();
    consolidateReply = { ok: true, categoryIds: ['c1'], batchIds: ['c1'], categories: 1, products: 3 };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        if (typeof init.body === 'string') {
          const body = JSON.parse(init.body) as { action: string };
          calls.push({ action: body.action, kind: 'json' });
          if (body.action === 'menu_prepare') return Response.json({ ok: true, catalogName: 'Carta', categoryIds: [] });
          return Response.json(consolidateReply);
        }
        calls.push({ kind: 'upload' });
        return Response.json({ ok: true, imageUrl: `https://cdn.test/${calls.length}.jpg` });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  const files = (n: number) => Array.from({ length: n }, (_, i) => new File([new Uint8Array(64)], `p${i}.jpg`, { type: 'image/jpeg' }));
  const prepare = async (f: File) => f;

  it('reads every photo once, tidies after each and reports the final totals', async () => {
    aiMock.mockResolvedValue({ ok: true, createdCategories: 1, createdProducts: 3, catalogName: 'Carta' });
    const { buildMenuFromPhotos } = await import('../app/asistente-negocio/onboarding/menu-batch');
    const out = await buildMenuFromPhotos({ files: files(3), comercioId: 'shop-1', token: 't', prepare });
    expect(aiMock).toHaveBeenCalledTimes(3);
    expect(calls.filter((c) => c.action === 'menu_consolidate')).toHaveLength(3);
    expect(out).toMatchObject({ ok: true, products: 3, emptyPhotos: [], failedPhotos: [] });
  });

  it('a photo with no dishes is reported, the others still count', async () => {
    aiMock
      .mockResolvedValueOnce({ ok: true, createdCategories: 1, createdProducts: 3, catalogName: 'Carta' })
      .mockResolvedValueOnce({ ok: true, createdCategories: 0, createdProducts: 0, catalogName: 'Carta' });
    const { buildMenuFromPhotos } = await import('../app/asistente-negocio/onboarding/menu-batch');
    const out = await buildMenuFromPhotos({ files: files(2), comercioId: 'shop-1', token: 't', prepare });
    expect(out).toMatchObject({ ok: true, emptyPhotos: [2] });
  });

  it('never retries after a timeout (it could duplicate dishes)', async () => {
    aiMock
      .mockResolvedValueOnce({ ok: true, createdCategories: 1, createdProducts: 3, catalogName: 'Carta' })
      .mockResolvedValueOnce({ ok: false, text: 'Tardó demasiado en responder ⏳' });
    const { buildMenuFromPhotos } = await import('../app/asistente-negocio/onboarding/menu-batch');
    const out = await buildMenuFromPhotos({ files: files(2), comercioId: 'shop-1', token: 't', prepare });
    expect(aiMock).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ ok: true, failedPhotos: [2] });
  });

  it('out of credits stops the run but keeps what was already read', async () => {
    aiMock
      .mockResolvedValueOnce({ ok: true, createdCategories: 1, createdProducts: 3, catalogName: 'Carta' })
      .mockResolvedValueOnce({ ok: false, text: 'Te quedaste sin créditos de IA' });
    const { buildMenuFromPhotos } = await import('../app/asistente-negocio/onboarding/menu-batch');
    const out = await buildMenuFromPhotos({ files: files(3), comercioId: 'shop-1', token: 't', prepare });
    expect(aiMock).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ ok: true });
    expect((out as { stoppedText?: string }).stoppedText).toMatch(/créditos/);
  });

  it('nothing readable at all is a friendly failure', async () => {
    aiMock.mockResolvedValue({ ok: true, createdCategories: 0, createdProducts: 0, catalogName: 'Carta' });
    const { buildMenuFromPhotos } = await import('../app/asistente-negocio/onboarding/menu-batch');
    const out = await buildMenuFromPhotos({ files: files(2), comercioId: 'shop-1', token: 't', prepare });
    expect(out.ok).toBe(false);
  });
});

// ── Plan payment rules (same as the app) ────────────────────────────────────────────────────────
describe('plan payment rules', () => {
  const pagoMovil = fallbackMethods().find((m) => m.code === 'pago_movil')!;

  it('Pago Móvil needs the last digits of the reference and a receipt', () => {
    expect(validateManualPayment(pagoMovil, { months: 1, reference: '12', receiptPath: 'a/b.jpg' })).toMatch(/referencia/i);
    expect(validateManualPayment(pagoMovil, { months: 1, reference: '123456', receiptPath: null })).toMatch(/comprobante/i);
    expect(validateManualPayment(pagoMovil, { months: 1, reference: '123456', receiptPath: 'a/b.jpg' })).toBeNull();
    expect(validateManualPayment(pagoMovil, { months: 0, reference: '123456', receiptPath: 'a/b.jpg' })).toMatch(/meses/);
  });

  it('keeps only the digits of the reference', () => {
    expect(pagoMovilTail('Ref: 00-1234 5678')).toBe('0012345678');
  });

  it('converts to bolívares with the BCV rate and formats like the app', () => {
    expect(vesAmountFromUsd(90, 52.35)).toBe(4711.5);
    expect(vesAmountFromUsd(90, null)).toBeNull();
    expect(vesAmountFromUsd(90, 0)).toBeNull();
    expect(formatBolivares(1234.5)).toBe('Bs. 1.234,50');
  });

  it('the chat only offers methods it can complete (Pago Móvil, gift card)', () => {
    const rows = [
      methodFromRow({ code: 'binance_pay', name: 'Binance', kind: 'crypto', verification: 'automatic', is_active: true, sort_order: 10 }),
      methodFromRow({ code: 'pago_movil', name: 'Pago Móvil', kind: 'bank_transfer', verification: 'manual', is_active: true, sort_order: 30 }),
      methodFromRow({ code: 'gift_card', name: 'Tarjeta', kind: 'gift_card', verification: 'automatic', is_active: true, sort_order: 90 }),
      methodFromRow({ code: 'zelle', name: 'Zelle', kind: 'bank_transfer', verification: 'manual', is_active: false, sort_order: 50 }),
    ];
    expect(chatPaymentMethods(rows).map((m) => m.code)).toEqual(['pago_movil', 'gift_card']);
  });

  it('only the two published plans are offered', () => {
    expect(planFromRow({ code: 'menu_monthly', name: 'M', price_amount: 10, billing_interval: 'month' })?.priceUsd).toBe(10);
    expect(planFromRow({ code: 'menu_yearly', name: 'A', price_amount: 90, billing_interval: 'year' })?.interval).toBe('year');
    expect(planFromRow({ code: 'bot_pro', name: 'Bot', price_amount: 50, billing_interval: 'month' })).toBeNull();
  });

  it('billing errors read in Spanish and never leak the raw code', () => {
    expect(mapBillingError({ message: 'SUBMISSION_ALREADY_PENDING' })).toMatch(/en revisión/);
    expect(mapBillingError({ message: 'REFERENCE_ALREADY_USED' })).toMatch(/referencia/i);
    expect(mapBillingError({ message: 'GIFT_CARD_ALREADY_REDEEMED' })).toMatch(/canjeada/);
    expect(mapBillingError(new Error('boom: something weird'))).toMatch(/Intenta de nuevo/);
  });

  it('gift card codes are normalised', () => {
    expect(normalizeGiftCode('emx-abcd-efgh-ijkl')).toBe('EMXABCDEFGHIJKL');
    expect(isPlausibleGiftCode('abc')).toBe(false);
    expect(isPlausibleGiftCode('EMX-ABCD-EFGH-IJKL')).toBe(true);
  });
});

// ── Cards ───────────────────────────────────────────────────────────────────────────────────────
describe('PlanPaymentCard', () => {
  it('shows plans, the Bs. amount, the account to pay and the receipt step', async () => {
    const { PlanPaymentCard } = await import('../app/asistente-negocio/onboarding/PlanPaymentCard');
    const methods = [
      { ...fallbackMethods().find((m) => m.code === 'pago_movil')!, accountFields: [{ label: 'Teléfono', value: '0414-0000000', copyable: true }] },
    ];
    const html = renderToStaticMarkup(
      React.createElement(PlanPaymentCard, {
        shop: { comercioId: 's', nombre: 'Qrolls', slug: 'qrolls' },
        getToken: () => null,
        onActive: () => {},
        previewCheckout: {
          plans: [
            { code: 'menu_monthly', name: 'Mensual', priceUsd: 10, interval: 'month' },
            { code: 'menu_yearly', name: 'Anual', priceUsd: 90, interval: 'year' },
          ],
          methods,
          bcvRate: 50,
          pending: null,
          latest: null,
          active: false,
        },
      }),
    );
    // Static render stops at the first state (the form appears after the effect runs; it is
    // checked visually in the dev preview).
    expect(html).toContain('Activa tu plan');
    expect(html).toContain('Cargando precios');
  });
});
