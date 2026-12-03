import { describe, expect, it } from 'vitest';

import {
  enforceBusinessNluValidators,
  enforceCashSaleHonestyOnTurn,
  enforceFinancialAnalyticsOnTurn,
  mapGeminiClassifyToTurn,
} from '../app/api/asistente-negocio/_lib/gemini-nlu';
import {
  inferFollowUpIntent,
  looksLikeManualCashSale,
  manualCashSaleHonestText,
  parseBusinessIntent,
} from '../app/api/asistente-negocio/_lib/intents';
import { parseTargetOrderStatus } from '../app/api/asistente-negocio/_lib/order-status';
import { resolveProductMatch, type ProductRow } from '../app/api/asistente-negocio/_lib/product-match';

const catalog: ProductRow[] = [
  { id: '1', nombre: 'Pizza Cuatro Quesos', descripcion: 'Mozzarella y mezcla de quesos', disponible: true },
  { id: '2', nombre: 'Carne Ahumada Premium', descripcion: 'Ahumada 12h', disponible: true },
  { id: '3', nombre: 'Hawaiana', descripcion: 'Jamón y piña', disponible: true },
];

describe('asistente-negocio finance honesty', () => {
  it('parseBusinessIntent routes manual cash sales to propose_cash_sale', () => {
    for (const q of [
      'registra una venta de 20$',
      'cobré 15 por una hawaiana',
      'apúnta una venta de caja',
      'anota venta de 10 dolares',
    ]) {
      expect(looksLikeManualCashSale(q), q).toBe(true);
      const i = parseBusinessIntent(q);
      expect(i.kind, q).toBe('propose_cash_sale');
      if (i.kind === 'propose_cash_sale' && q.includes('20')) expect(i.amount).toBe(20);
    }
    expect(looksLikeManualCashSale('cuánto entró hoy')).toBe(false);
  });

  it('gemini chat claiming registration is remapped to propose_cash_sale (no fake success)', () => {
    const user = 'registra una venta de 20$';
    const turn = mapGeminiClassifyToTurn({
      intent: 'chat',
      reply: 'Listo, quedó registrada la venta de 20$ en caja',
    }, user);
    expect(turn?.intent.kind).toBe('propose_cash_sale');

    const sanitized = enforceCashSaleHonestyOnTurn(
      {
        intent: { kind: 'chat', reply: 'Ya lo registré en tu caja ✅' },
        source: 'gemini',
      },
      user,
    );
    expect(sanitized?.intent.kind).toBe('propose_cash_sale');
    expect(manualCashSaleHonestText).toMatch(/confirmación/i);
  });

  it('enforceBusinessNluValidators chains financial + cash validators', () => {
    const q = 'últimos 7 días ventas';
    const turn = enforceBusinessNluValidators(
      { intent: { kind: 'recent_orders', filter: 'all' }, source: 'gemini' },
      q,
    );
    expect(turn?.intent).toMatchObject({ kind: 'home_metrics', focus: 'analytics' });
    expect(enforceFinancialAnalyticsOnTurn(null, q)).toBeNull();
  });

  it('panorama / finanzas intents → home_metrics extended focus', () => {
    expect(parseBusinessIntent('mis números').kind).toBe('home_metrics');
    expect(parseBusinessIntent('mis números')).toMatchObject({ kind: 'home_metrics', focus: 'panorama' });
    expect(parseBusinessIntent('finanzas').kind).toBe('home_metrics');
    expect(parseBusinessIntent('panorama del negocio').kind).toBe('home_metrics');
    expect(parseBusinessIntent('qué se vendió más').kind).toBe('home_metrics');
    expect(parseBusinessIntent('qué se vendió más')).toMatchObject({ focus: 'top_sellers' });
    expect(parseBusinessIntent('compara con ayer')).toMatchObject({ focus: 'compare' });
    expect(parseBusinessIntent('esta semana')).toMatchObject({ kind: 'home_metrics', focus: 'week' });
    expect(parseBusinessIntent('el mes')).toMatchObject({ kind: 'home_metrics', focus: 'month' });

    const g = mapGeminiClassifyToTurn({ intent: 'home_metrics', focus: 'panorama' }, 'finanzas');
    expect(g?.intent).toMatchObject({ kind: 'home_metrics', focus: 'panorama' });
  });

  it('VE slang en camino → set_order_status', () => {
    for (const q of ['mándalo a camino', 'ponlo en camino', 'a camino']) {
      expect(parseBusinessIntent(q).kind, q).toBe('set_order_status');
    }
    expect(parseTargetOrderStatus('mándalo a camino')).toBe('en_camino');
    expect(parseTargetOrderStatus('ponlo en camino')).toBe('en_camino');
  });

  it('bájale / súbele continues propose_price in price context', () => {
    expect(
      inferFollowUpIntent('bájale', 'Campesina está en 4.8 USD. ¿A cuánto lo dejamos?', ['campesina']),
    ).toMatchObject({ kind: 'propose_price', productHint: 'Campesina' });
    const prior = 'sube el precio de la margarita a 12';
    const f = inferFollowUpIntent('bájale', '¿A cuánto lo dejamos? *Margarita*', [prior]);
    expect(f?.kind).toBe('propose_price');
    if (f?.kind === 'propose_price') {
      expect(f.productHint).toMatch(/margarita/i);
    }
  });

  it('product nicknames resolve to catalog, not order_detail', () => {
    expect(parseBusinessIntent('esa del queso').kind).toBe('read_product');
    expect(parseBusinessIntent('el ahumado ese').kind).toBe('read_product');
    expect(parseBusinessIntent('esa del queso').kind).not.toBe('order_detail');

    const q = resolveProductMatch(catalog, 'esa del queso');
    expect(q.status).toBe('exact');
    if (q.status === 'exact') expect(String(q.product.nombre)).toMatch(/queso/i);

    const a = resolveProductMatch(catalog, 'el ahumado ese');
    expect(a.status).toBe('exact');
    if (a.status === 'exact') expect(String(a.product.nombre)).toMatch(/ahumad/i);

    const od = mapGeminiClassifyToTurn({ intent: 'order_detail', productHint: 'esa del queso' }, 'esa del queso');
    expect(od?.intent.kind).not.toBe('order_detail');
    expect(['read_product', 'propose_price']).toContain(od?.intent.kind);
  });
});