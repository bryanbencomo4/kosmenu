import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';

describe('menu PDFs via pdfkit', () => {
  it('carta and QR kit render real PDF buffers', async () => {
    const {
      renderMenuCartaPdfKit,
      renderMenuPrintKitPdfKit,
    } = await import('../app/api/asistente-negocio/_lib/menu-pdf-pdfkit');

    const carta = await renderMenuCartaPdfKit({
      businessName: 'Pizzas El Trueno',
      currency: 'USD',
      menuUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
      plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
      products: [
        { name: 'Campesina', priceLabel: 'USD 6', available: true, category: 'Pizzas' },
        {
          name: 'Jamón y Queso con nombre bastante largo para wrap',
          priceLabel: 'USD 3.51',
          available: true,
          category: 'Pizzas',
        },
        { name: 'Refresco', priceLabel: 'USD 1.75', available: false, category: 'Bebidas' },
      ],
    });
    expect(carta.subarray(0, 4).toString('utf8')).toBe('%PDF');
    expect(carta.length).toBeGreaterThan(500);

    const qrPng = await QRCode.toBuffer('https://elmenuxfa.com/v/pizzas-el-trueno?src=qr', {
      type: 'png',
      width: 420,
      margin: 2,
    });
    const kit = await renderMenuPrintKitPdfKit({
      businessName: 'Pizzas El Trueno',
      menuUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
      plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
      qrPng,
    });
    expect(kit.subarray(0, 4).toString('utf8')).toBe('%PDF');
    expect(kit.length).toBeGreaterThan(1000);
  }, 30_000);
});
