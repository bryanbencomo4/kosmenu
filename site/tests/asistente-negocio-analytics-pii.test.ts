import { describe, expect, it } from 'vitest';

import {
  enforceFinancialAnalyticsOnTurn,
  mapGeminiClassifyToTurn,
} from '../app/api/asistente-negocio/_lib/gemini-nlu';
import {
  looksLikeFinancialAnalytics,
  parseAnalyticsPeriodDays,
  parseBusinessIntent,
} from '../app/api/asistente-negocio/_lib/intents';

describe('asistente-negocio analytics PII guard', () => {
  it('parseBusinessIntent routes period compare to home_metrics analytics, not recent_orders', () => {
    for (const q of [
      'últimos 7 días vs 7 anteriores',
      'compara con la semana anterior',
      'análisis de ventas últimos 7 días',
      'horas pico de la semana',
      'mejores productos últimos 7 días',
    ]) {
      expect(looksLikeFinancialAnalytics(q), q).toBe(true);
      const i = parseBusinessIntent(q);
      expect(i.kind, q).toBe('home_metrics');
      if (i.kind === 'home_metrics') {
        expect(i.focus, q).not.toBe('all');
        expect(['analytics', 'period_compare', 'peak_hours', 'top_sellers']).toContain(i.focus);
      }
    }
    expect(parseBusinessIntent('últimos pedidos').kind).toBe('recent_orders');
  });

  it('parseAnalyticsPeriodDays defaults to 7 and respects explicit counts', () => {
    expect(parseAnalyticsPeriodDays('últimos 7 días')).toBe(7);
    expect(parseAnalyticsPeriodDays('últimos 14 días')).toBe(14);
    expect(parseAnalyticsPeriodDays('esta semana')).toBe(7);
    expect(parseAnalyticsPeriodDays('este mes')).toBe(30);
    expect(parseAnalyticsPeriodDays('hola')).toBe(7);
  });

  it('reporte de finanzas asks for PDF analytics with period filter', () => {
    const i = parseBusinessIntent('reporte de finanzas últimos 14 días');
    expect(i).toMatchObject({
      kind: 'home_metrics',
      focus: 'analytics',
      periodDays: 14,
      wantPdf: true,
    });
    expect(parseBusinessIntent('finanzas últimos 30 días')).toMatchObject({
      kind: 'home_metrics',
      focus: 'analytics',
      periodDays: 30,
    });
  });

  it('gemini recent_orders remapped to analytics when financial language', () => {
    const q = 'últimos 7 días vs semana anterior';
    const turn = mapGeminiClassifyToTurn({ intent: 'recent_orders', filter: 'all' }, q);
    const fixed = enforceFinancialAnalyticsOnTurn(turn, q);
    expect(fixed?.intent).toMatchObject({
      kind: 'home_metrics',
      focus: 'period_compare',
      periodDays: 7,
    });
  });

  it('financial analytics turn never uses order_detail', () => {
    const fixed = enforceFinancialAnalyticsOnTurn(
      {
        intent: { kind: 'order_detail', hint: 'ventas últimos 7 días' },
        source: 'gemini',
      },
      'ventas últimos 7 días',
    );
    expect(fixed?.intent).toMatchObject({ kind: 'home_metrics', focus: 'analytics' });
  });

  it('multi-metric 7d ask stays on full analytics (not peak_hours only)', () => {
    const q =
      'últimos 7 días vs semana anterior: ingresos, ticket, mejores productos y horas pico';
    const i = parseBusinessIntent(q);
    expect(i).toMatchObject({ kind: 'home_metrics', focus: 'analytics', periodDays: 7 });
  });

  it('notificaciones routes to read_notifications', () => {
    expect(parseBusinessIntent('notificaciones').kind).toBe('read_notifications');
  });
});