import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToBuffer } from '@react-pdf/renderer';

import { FinanceReportDocument } from '../app/api/asistente-negocio/_lib/finance-pdf-docs';
import {
  __resetMenuPdfFontsForTests,
  ensureMenuPdfFonts,
} from '../app/api/asistente-negocio/_lib/menu-pdf-fonts';

describe('finance PDF render', () => {
  it('registers DM Sans when font files exist', () => {
    __resetMenuPdfFontsForTests();
    expect(ensureMenuPdfFonts()).toBe('DMSans');
  });

  it('renders a non-empty PDF buffer', async () => {
    const el = React.createElement(FinanceReportDocument, {
      businessName: 'Pizzas El Trueno',
      currency: 'USD',
      periodDays: 30,
      periodLabel: 'Últimos 30 días',
      generatedAtLabel: '6 dic 2026',
      current: { orders: 10, sales: 100, avgTicket: 10 },
      previous: { orders: 8, sales: 80, avgTicket: 10 },
      pctSales: 25,
      pctOrders: 25,
      topProducts: [{ name: 'Margarita', quantity: 5 }],
      peakHours: [{ hour: 19, orders: 4 }],
    });
    const buf = Buffer.from(await renderToBuffer(el));
    expect(buf.length).toBeGreaterThan(500);
    expect(buf.subarray(0, 4).toString('utf8')).toBe('%PDF');
  }, 30_000);
});
