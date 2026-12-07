import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (orig) => {
  const real = await orig<typeof import('node:fs')>();
  const existsSync = () => false;
  return { ...real, default: { ...real, existsSync }, existsSync };
});

describe('menu PDFs without DM Sans files (cold Vercel trace)', () => {
  afterEach(async () => {
    delete process.env.VERCEL;
    delete process.env.MENU_PDF_FORCE_HELVETICA;
    const { __resetMenuPdfFontsForTests } = await import(
      '../app/api/asistente-negocio/_lib/menu-pdf-fonts'
    );
    __resetMenuPdfFontsForTests();
  });

  it('carta and QR kit still render with the Helvetica fallback', async () => {
    const { renderToBuffer } = await import('@react-pdf/renderer');
    const { ensureMenuPdfFonts, __resetMenuPdfFontsForTests } = await import(
      '../app/api/asistente-negocio/_lib/menu-pdf-fonts'
    );
    __resetMenuPdfFontsForTests();
    expect(ensureMenuPdfFonts()).toBe('Helvetica');
    const { MenuCartaDocument, MenuPrintKitDocument } = await import(
      '../app/api/asistente-negocio/_lib/menu-pdf-docs'
    );
    const carta = Buffer.from(
      await renderToBuffer(
        React.createElement(MenuCartaDocument, {
          businessName: 'Pizzas El Trueno',
          currency: 'USD',
          menuUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
          plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
          products: [
            { name: 'Campesina', priceLabel: 'USD 6', available: true, category: 'Pizzas' },
          ],
        }),
      ),
    );
    expect(carta.subarray(0, 4).toString('utf8')).toBe('%PDF');

    const qr =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const kit = Buffer.from(
      await renderToBuffer(
        React.createElement(MenuPrintKitDocument, {
          businessName: 'Pizzas El Trueno',
          menuUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
          plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
          qrDataUri: qr,
        }),
      ),
    );
    expect(kit.subarray(0, 4).toString('utf8')).toBe('%PDF');
  }, 30_000);

  it('VERCEL=1 forces Helvetica even if font files would exist', async () => {
    process.env.VERCEL = '1';
    const { ensureMenuPdfFonts, __resetMenuPdfFontsForTests } = await import(
      '../app/api/asistente-negocio/_lib/menu-pdf-fonts'
    );
    __resetMenuPdfFontsForTests();
    expect(ensureMenuPdfFonts()).toBe('Helvetica');
  });
});
