import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const state: { row: Row; updates: Row[] } = { row: {}, updates: [] };

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: state.row, error: null }) }),
      }),
      update: (patch: Row) => ({
        eq: () => ({
          select: () => ({
            maybeSingle: async () => {
              state.updates.push(patch);
              state.row = { ...state.row, ...patch };
              return { data: { id: 'shop-1', nombre: 'Pizzas El Trueno' }, error: null };
            },
          }),
        }),
      }),
    }),
  }),
}));

import {
  convertWithShopFx,
  describeFx,
  describeFxConsult,
  detectFxCurrency,
  extractFxValue,
  looksLikeFxConversion,
  looksLikeFxRateConsult,
  looksLikeFxRateWrite,
  parseLocaleNumber,
} from '../app/api/asistente-negocio/_lib/fx';
import {
  inferFollowUpIntent,
  isDeterministicBusinessIntent,
  parseBusinessIntent,
} from '../app/api/asistente-negocio/_lib/intents';
import { mapGeminiClassifyToTurn } from '../app/api/asistente-negocio/_lib/gemini-nlu';
import { __resetConfirmNoncesForTests } from '../app/api/asistente-negocio/_lib/confirm';
import { proposeSetTasa } from '../app/api/asistente-negocio/_lib/propose-extended';
import { applyConfirm } from '../app/api/asistente-negocio/_lib/tools';

const shop = {
  comercioId: 'shop-1',
  nombre: 'Pizzas El Trueno',
  slug: 'pizzas-el-trueno',
  role: 'owner',
  moneda: 'USD',
  tasa: '3200',
  enLinea: true,
  horarios: null,
};

describe('fx parsing', () => {
  it('parses locale numbers', () => {
    expect(parseLocaleNumber('5000')).toBe(5000);
    expect(parseLocaleNumber('5.000')).toBe(5000);
    expect(parseLocaleNumber('5,000')).toBe(5000);
    expect(parseLocaleNumber('3.200,50')).toBe(3200.5);
    expect(parseLocaleNumber('42,5')).toBe(42.5);
    expect(parseLocaleNumber('42.5')).toBe(42.5);
  });
  it('extracts value and currency from natural phrases', () => {
    expect(extractFxValue('quiero recibir el peso a 5000')).toBe(5000);
    expect(detectFxCurrency('quiero recibir el peso a 5000', 'USD')).toBe('COP');
    expect(detectFxCurrency('el dólar a 45 bolívares', 'USD')).toBe('VES');
  });
});

describe('intents for the screenshot case', () => {
  it('routes "recibir el peso a 5000" to currency, not product price', () => {
    const intent = parseBusinessIntent('quiero recibir el peso a 5000', { pendingOp: 'edit_price' });
    expect(intent).toEqual({ kind: 'currency', setValue: 5000 });
  });
  it('does not force a product price on a greeting', () => {
    expect(parseBusinessIntent('hola', { pendingOp: 'edit_price' }).kind).not.toBe('propose_price');
  });
  it('keeps a price phrase as price', () => {
    expect(parseBusinessIntent('cambia el precio de la pizza margarita a 12 pesos').kind).toBe(
      'propose_price',
    );
  });
  it('continues a rate question with a bare number or currency', () => {
    expect(inferFollowUpIntent('5000', '💱 Dime el nuevo valor, por ejemplo: “pesos a 4.000”.')).toEqual({
      kind: 'currency',
      setValue: 5000,
    });
    expect(
      inferFollowUpIntent('en pesos', '¿La tasa de cuál moneda cambiamos a *5.000*?', [
        'quiero cambiar la tasa a 5000',
      ]),
    ).toEqual({ kind: 'currency', setValue: 5000 });
  });
});

describe('E94 currency conversion ≠ set_tasa', () => {
  it('detects conversion questions', () => {
    expect(looksLikeFxConversion('si el cliente paga 10 dólares en pesos cuánto es')).toBe(true);
    expect(looksLikeFxConversion('cuánto son 10 dólares en COP')).toBe(true);
    expect(looksLikeFxConversion('10 dólares a pesos')).toBe(true);
    expect(looksLikeFxConversion('cuánto es 5 dólares en pesos')).toBe(true);
    expect(looksLikeFxConversion('pásame 15 dólares a bolívares')).toBe(true);
    expect(looksLikeFxConversion('pon la tasa a 3200')).toBe(false);
    expect(looksLikeFxConversion('quiero recibir el peso a 5000')).toBe(false);
  });

  it('parses conversion intent without setValue', () => {
    for (const q of [
      'si el cliente paga 10 dólares en pesos cuánto es',
      'cuánto es 5 dólares en pesos',
      'pásame 15 dólares a bolívares',
      'si cobro 4.8 dólares cuánto pido en cop',
      'voy a cobrar 10 dólares en pesos',
    ]) {
      const intent = parseBusinessIntent(q);
      expect(intent.kind).toBe('currency');
      expect((intent as { setValue?: number }).setValue).toBeUndefined();
      expect((intent as { convertAmount?: number }).convertAmount).toBeGreaterThan(0);
    }
  });

  it('does not treat multiply-factor as new rate', () => {
    const intent = parseBusinessIntent('multiplica la tasa por 2');
    expect(intent).toEqual({ kind: 'currency' });
    expect((intent as { setValue?: number }).setValue).toBeUndefined();
  });

  it('still sets rate on explicit tasa phrases', () => {
    expect(parseBusinessIntent('pon la tasa a 3200')).toEqual({ kind: 'currency', setValue: 3200 });
    expect(parseBusinessIntent('quiero recibir el peso a 5000')).toEqual({
      kind: 'currency',
      setValue: 5000,
    });
  });

  it('“quiero cambiar la tasa” is currency, never payments/cancel', () => {
    for (const q of [
      'quiero cambiar la tasa de cambio',
      'cambiar la tasa',
      'quiero cambiar la tasa',
      'actualizar la tasa de cambio',
    ]) {
      const intent = parseBusinessIntent(q);
      expect(intent.kind).toBe('currency');
      expect(isDeterministicBusinessIntent(intent, q)).toBe(true);
    }
    expect(
      mapGeminiClassifyToTurn({ intent: 'list_payments' }, 'quiero cambiar la tasa de cambio')
        ?.intent.kind,
    ).toBe('currency');
    expect(
      mapGeminiClassifyToTurn({ intent: 'payment_examples' }, 'cambiar la tasa')?.intent.kind,
    ).toBe('currency');
  });

  it('consult rate for bolívares is read-only (no setValue / no write)', () => {
    const q =
      'qué tasa aplica al cobrar en bolívares por un precio en dólares, solo para consultar';
    expect(looksLikeFxRateConsult(q)).toBe(true);
    expect(looksLikeFxRateWrite(q)).toBe(false);
    const intent = parseBusinessIntent(q);
    expect(intent).toEqual({ kind: 'currency' });
    expect((intent as { setValue?: number }).setValue).toBeUndefined();

    const fx = {
      primary: 'USD',
      quote: 'COP',
      value: 3200,
      mode: 'manual',
      rates: { COP: 3200, VES: 1200 },
      modes: { COP: 'manual', VES: 'manual' },
      currencies: ['USD', 'COP', 'VES'],
    };
    const text = describeFxConsult(fx, 'VES');
    expect(text).toMatch(/1 USD = 1\.200 VES/);
    expect(text).toMatch(/Solo consulta|solo consulta/i);
    expect(text).not.toMatch(/¿La actualizamos/);
    expect(text).not.toMatch(/3200 \(USD\)/);
    expect(describeFx(fx)).toMatch(/Menú en \*USD\*/);
    expect(describeFx(fx)).toMatch(/1 USD = 3\.200 COP/);
  });

  it('converts with shop fx without mutating', () => {
    const fx = {
      primary: 'USD',
      quote: 'COP',
      value: 3200,
      mode: 'manual',
      rates: { COP: 3200 },
      modes: { COP: 'manual' },
      currencies: ['USD', 'COP'],
    };
    const out = convertWithShopFx(fx, 10, 'USD', 'COP');
    expect(out).toMatchObject({ ok: true, result: 32000 });
  });
});

describe('order nickname + ambiguous close', () => {
  it('routes "el de jenni" to order_detail', () => {
    expect(parseBusinessIntent('el de jenni')).toMatchObject({
      kind: 'order_detail',
      hint: 'el de jenni',
    });
  });

  it('does not close shop on bare "fuera"', () => {
    expect(parseBusinessIntent('fuera').kind).not.toBe('propose_en_linea');
  });
});

describe('register flow must not trap consult', () => {
  it('lists shops instead of opening register', () => {
    expect(parseBusinessIntent('cuántos negocios tengo')).toEqual({ kind: 'list_shops' });
    expect(parseBusinessIntent('mis negocios')).toEqual({ kind: 'list_shops' });
  });

  it('cancels register/consult without register intent', () => {
    expect(parseBusinessIntent('cancela el flujo')).toEqual({ kind: 'cancel_confirm' });
    expect(parseBusinessIntent('solo quiero consultar')).toEqual({ kind: 'cancel_confirm' });
    expect(parseBusinessIntent('no abrir el formulario')).toEqual({ kind: 'cancel_confirm' });
    expect(parseBusinessIntent('no quiero otro negocio')).toEqual({ kind: 'cancel_confirm' });
    expect(parseBusinessIntent('cancela el registro')).toEqual({ kind: 'cancel_confirm' });
  });

  it('consult count of shops stays list_shops', () => {
    expect(parseBusinessIntent('solo consultar cuántos negocios tengo')).toEqual({
      kind: 'list_shops',
    });
  });

  it('agotados / poco stock stays list_menu filter', () => {
    expect(parseBusinessIntent('¿Qué productos están agotados o con poco stock?')).toEqual({
      kind: 'list_menu',
      filter: { agotadosOnly: true },
    });
  });

  it('still opens register on explicit create', () => {
    expect(parseBusinessIntent('registrar otro negocio').kind).toBe('register');
  });

  it('does not invent weekly sales for calendar dates', () => {
    expect(parseBusinessIntent('ventas del 3 de diciembre de 2026').kind).toBe('chat');
    expect(parseBusinessIntent('ventas de ayer')).toMatchObject({
      kind: 'home_metrics',
      periodDays: 1,
    });
  });
});

describe('set rate flow (propose + apply)', () => {
  beforeEach(() => {
    __resetConfirmNoncesForTests();
    state.updates = [];
    state.row = {
      moneda: 'USD',
      exchange_rate_value: 3200,
      exchange_rate_mode: 'manual',
      exchange_rate_quote_currency: 'COP',
      tasa_cambio_pesos: 3200,
      branding_ia: { config_negocio: { checkout_currencies: ['USD', 'COP'], exchange_rates: { COP: 3200 } } },
    };
  });

  it('proposes COP 3.200 → 5.000 and applies it on the right fields', async () => {
    const res = await proposeSetTasa('user-1', shop, 'quiero recibir el peso a 5000', { value: 5000 });
    expect(res.proposal?.action).toBe('set_tasa');
    expect(res.text).toMatch(/3\.200/);
    expect(res.text).toMatch(/5\.000/);
    expect(res.text).toMatch(/COP/);

    const applied = await applyConfirm({
      userId: 'user-1',
      shops: [shop],
      token: res.proposal!.confirmToken,
    });
    expect(applied.text).toMatch(/Tasa actualizada/);
    const patch = state.updates[0]!;
    expect(patch.exchange_rate_value).toBe(5000);
    expect(patch.tasa_cambio_pesos).toBe(5000);
    expect(patch.exchange_rate_mode).toBe('manual');
    const cfg = (patch.branding_ia as { config_negocio: { exchange_rates: Record<string, number> } })
      .config_negocio;
    expect(cfg.exchange_rates.COP).toBe(5000);
  });

  it('asks for the value and lists current rates when none is given', async () => {
    const res = await proposeSetTasa('user-1', shop, 'cambiar la tasa');
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/3\.200/);
  });

  it('does not touch anything when the value is already set', async () => {
    const res = await proposeSetTasa('user-1', shop, 'pesos a 3200', { value: 3200 });
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/ya está/i);
  });
});
