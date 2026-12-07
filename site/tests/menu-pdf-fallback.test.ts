import { describe, expect, it } from 'vitest';

describe('menu PDF zero-dep fallback', () => {
  it('builds valid carta and kit PDF buffers', async () => {
    const {
      renderMenuCartaPdfFallback,
      renderMenuPrintKitPdfFallback,
    } = await import('../app/api/asistente-negocio/_lib/menu-pdf-fallback');

    const carta = renderMenuCartaPdfFallback({
      businessName: 'Pizzas El Trueno',
      currency: 'USD',
      plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
      products: [
        { name: 'Campesina', priceLabel: 'USD 6', available: true, category: 'Pizzas' },
      ],
    });
    expect(carta.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(carta.includes(Buffer.from('%%EOF'))).toBe(true);

    const kit = renderMenuPrintKitPdfFallback({
      businessName: 'Pizzas El Trueno',
      menuUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
      plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
    });
    expect(kit.subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });
});
