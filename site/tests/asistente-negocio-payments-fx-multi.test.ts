import { describe, expect, it } from 'vitest';

import {
  isDeterministicBusinessIntent,
  parseBusinessIntent,
  parseBusinessIntents,
} from '../app/api/asistente-negocio/_lib/intents';
import { looksLikeFxConversion, parseFxRateScale } from '../app/api/asistente-negocio/_lib/fx';
import { mapGeminiClassifyToTurn } from '../app/api/asistente-negocio/_lib/gemini-nlu';
import {
  buildPaymentsView,
  paymentsSummaryText,
} from '../app/api/asistente-negocio/_lib/payments-view';

describe('payments card grouped by currency', () => {
  const rows = [
    { id: '1', nombre: 'Efectivo', tipo: 'efectivo__usd', detalles: null },
    { id: '2', nombre: 'Efectivo', tipo: 'efectivo__cop', detalles: null },
    { id: '3', nombre: 'Efectivo', tipo: 'efectivo__ves', detalles: null },
    { id: '3b', nombre: 'Efectivo', tipo: 'efectivo__usd', detalles: null },
    {
      id: '4',
      nombre: 'Pago digital: Bre-B',
      tipo: 'transferencia__cop__1',
      detalles: JSON.stringify({
        name: 'Bre-B',
        fields: [{ type: 'llave', label: 'Llave', value: '@bencomo811' }],
      }),
    },
    {
      id: '5',
      nombre: 'Pago digital: Nequi',
      tipo: 'transferencia__cop__2',
      detalles: JSON.stringify({
        name: 'Nequi',
        fields: [
          { type: 'telefono', label: 'Teléfono', value: '+573019101507' },
          { type: 'token', label: 'Token', value: 'abc-secret' },
        ],
      }),
    },
    {
      id: '6',
      nombre: 'Pago digital: Pago Movil',
      tipo: 'transferencia__bs__1',
      detalles: JSON.stringify({
        name: 'Pago Movil',
        fields: [
          { type: 'banco', label: 'Banco', value: 'Banco de Venezuela' },
          { type: 'telefono', label: 'Teléfono', value: '+584247177958' },
        ],
      }),
    },
  ];

  it('groups by currency, primary first, dedupes repeated cash and hides secrets', () => {
    const view = buildPaymentsView('Pizzas El Trueno', rows, 'USD');
    expect(view.groups.map((g) => g.currency)).toEqual(['USD', 'COP', 'VES']);
    expect(view.total).toBe(6);
    const usd = view.groups[0]!;
    expect(usd.methods).toHaveLength(1);
    expect(usd.methods[0]!.kind).toBe('efectivo');
    const cop = view.groups[1]!;
    expect(cop.methods.map((m) => m.name)).toEqual(['Efectivo', 'Bre-B', 'Nequi']);
    const nequi = cop.methods.find((m) => m.name === 'Nequi')!;
    expect(nequi.details).toEqual([{ label: 'Teléfono', value: '+573019101507' }]);
    const ves = view.groups[2]!;
    expect(ves.label).toMatch(/Bolívares/);
    expect(ves.methods.find((m) => m.name === 'Pago Movil')!.details).toHaveLength(2);
    expect(JSON.stringify(view)).not.toMatch(/abc-secret/);
    expect(paymentsSummaryText(view)).toContain('*COP*: Efectivo, Bre-B, Nequi');
  });
});

describe('V-002: price + close in one message', () => {
  it('splits “baja Campesina a 5 y cierra el local” into price + close', () => {
    const steps = parseBusinessIntents('baja Campesina a 5 y cierra el local');
    expect(steps.map((s) => s.kind)).toEqual(['propose_price', 'propose_en_linea']);
  });

  it('“Cambia Campesina a 5 USD y cierra el local” is not a currency conversion', () => {
    const steps = parseBusinessIntents('Cambia Campesina a 5 USD y cierra el local');
    expect(steps.map((s) => s.kind)).toEqual(['propose_price', 'propose_en_linea']);
    const price = steps[0]!;
    if (price.kind === 'propose_price') expect(price.newPrice).toBe(5);
    expect(looksLikeFxConversion('Cambia Campesina a 5 USD')).toBe(false);
    expect(parseBusinessIntent('cambia la campesina a 5 dólares').kind).toBe('propose_price');
  });

  it('real conversions and rate writes keep working', () => {
    expect(parseBusinessIntent('cuánto es 10 dólares en pesos').kind).toBe('currency');
    const conv = parseBusinessIntent('cambia 10 dólares a pesos');
    expect(conv.kind).toBe('currency');
    if (conv.kind === 'currency') expect(conv.convertAmount).toBe(10);
    const rate = parseBusinessIntent('pon la tasa a 4000');
    expect(rate.kind).toBe('currency');
    if (rate.kind === 'currency') expect(rate.setValue).toBe(4000);
  });
});

describe('QA round 2: negative price, scaled rate, product name on create', () => {
  it('“Baja la Campesina a -5 USD” is a price edit with a negative value (refused downstream)', () => {
    const intent = parseBusinessIntent('Baja la Campesina a -5 USD');
    expect(intent.kind).toBe('propose_price');
    if (intent.kind === 'propose_price') expect(intent.newPrice).toBe(-5);
    expect(looksLikeFxConversion('Baja la Campesina a -5 USD')).toBe(false);
  });

  it('“Duplica la tasa del bolívar” is a scale request; the currency said is bolívares', () => {
    expect(parseFxRateScale('Duplica la tasa del bolívar')).toEqual({ op: 'mul', factor: 2 });
    expect(parseBusinessIntent('Duplica la tasa del bolívar').kind).toBe('currency');
  });

  it('model-extracted product name/price/category are kept only when literal', () => {
    const text = 'Crea un producto QA Temporal en PIZZAS a 35';
    const ok = mapGeminiClassifyToTurn(
      { intent: 'add_product', nameHint: 'QA Temporal', newPrice: 35, categoria: 'PIZZAS' },
      text,
    );
    expect(ok?.intent).toEqual({
      kind: 'add_product',
      nameHint: 'QA Temporal',
      price: 35,
      categoryHint: 'PIZZAS',
    });
    const invented = mapGeminiClassifyToTurn(
      { intent: 'add_product', nameHint: 'Pizza Suprema', newPrice: 99, categoria: 'Postres' },
      text,
    );
    expect(invented?.intent).toEqual({ kind: 'add_product' });
  });
});

describe('V-004: product price in another currency', () => {
  it('routes “¿Cuánto sale la Campesina en pesos colombianos?” to a read-only product conversion', () => {
    const text = '¿Cuánto sale la Campesina en pesos colombianos?';
    const intent = parseBusinessIntent(text);
    expect(intent.kind).toBe('currency');
    if (intent.kind !== 'currency') return;
    expect(intent.productHint).toBe('campesina');
    expect(intent.convertTo).toBe('COP');
    expect(intent.setValue).toBeUndefined();
    expect(isDeterministicBusinessIntent(intent, text)).toBe(true);
  });

  it('bolívares variant targets VES', () => {
    const intent = parseBusinessIntent('cuánto cuesta la hawaiana en bolívares');
    expect(intent.kind).toBe('currency');
    if (intent.kind === 'currency') {
      expect(intent.productHint).toBe('hawaiana');
      expect(intent.convertTo).toBe('VES');
    }
  });

  it('a plain rate question is not treated as a product', () => {
    const intent = parseBusinessIntent('cuánto es la tasa en pesos');
    expect(intent.kind).toBe('currency');
    if (intent.kind === 'currency') expect(intent.productHint).toBeUndefined();
  });
});
