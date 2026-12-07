import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';

describe('menu PDFs via pdf-lib', () => {
  it('carta and QR kit render real PDF buffers with Latin-1 names', async () => {
    const { renderMenuCartaPdfLib, renderMenuPrintKitPdfLib } = await import(
      '../app/api/asistente-negocio/_lib/menu-pdf-pdflib'
    );

    const carta = await renderMenuCartaPdfLib({
      businessName: 'Pizzas El Trueno',
      currency: 'USD',
      menuUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
      plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
      products: [
        { name: 'Jamón y Queso', priceLabel: 'USD 3.51', available: true, category: 'Pizzas' },
        { name: 'Refresco 2 Lt.', priceLabel: 'USD 1.75', available: false, category: 'Bebidas' },
      ],
    });
    expect(carta.subarray(0, 4).toString('utf8')).toBe('%PDF');
    expect(carta.length).toBeGreaterThan(500);

    const qrPng = await QRCode.toBuffer('https://elmenuxfa.com/v/pizzas-el-trueno?src=qr', {
      type: 'png',
      width: 420,
      margin: 2,
    });
    const kit = await renderMenuPrintKitPdfLib({
      businessName: 'Pizzas El Trueno',
      menuUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
      plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
      qrPng,
    });
    expect(kit.subarray(0, 4).toString('utf8')).toBe('%PDF');
    expect(kit.length).toBeGreaterThan(1000);
  }, 30_000);
});
