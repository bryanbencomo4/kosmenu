import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';

const uploads: Array<{ path: string; contentType: string }> = [];

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({
    storage: {
      from: () => ({
        upload: async (path: string, _bytes: Buffer, opts: { contentType: string }) => {
          uploads.push({ path, contentType: opts.contentType });
          return { error: null };
        },
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://cdn.example/${path}` },
        }),
      }),
    },
  }),
}));

vi.mock('qrcode', () => ({
  default: {
    toBuffer: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
}));

vi.mock('sharp', () => ({
  default: () => ({
    png: () => ({
      toBuffer: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    }),
  }),
}));

const { buildShareMenuResult } = await import('../app/api/asistente-negocio/_lib/tools');

const shop = {
  comercioId: 'c-test',
  nombre: 'Pizzas El Trueno',
  slug: 'pizzas-el-trueno',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
} as BusinessShop;

describe('share menu QR as image + downloadable file', () => {
  beforeEach(() => {
    uploads.length = 0;
  });

  it('returns public PNG imageUrl and fileAttachment for download', async () => {
    const res = await buildShareMenuResult(shop);
    expect(res.imageUrl).toMatch(/menu_qr\.png/);
    expect(res.fileAttachment).toMatchObject({
      url: res.imageUrl,
      mime: 'image/png',
      name: 'qr-pizzas-el-trueno.png',
    });
    expect(res.text).toMatch(/PNG del QR/i);
    expect(uploads.some((u) => u.contentType === 'image/png')).toBe(true);
  });

  it('without slug does not invent a QR file', async () => {
    const res = await buildShareMenuResult({ ...shop, slug: null });
    expect(res.imageUrl).toBeUndefined();
    expect(res.fileAttachment).toBeUndefined();
    expect(res.card).toBeUndefined();
  });

  it('share card: link, tracked QR, PNG and PDFs offered (not generated yet)', async () => {
    const res = await buildShareMenuResult(shop);
    if (res.card?.type !== 'share') throw new Error('card');
    expect(res.card.plainUrl).toBe('https://elmenuxfa.com/v/pizzas-el-trueno');
    expect(res.card.qrUrl).toBe('https://elmenuxfa.com/v/pizzas-el-trueno?src=qr');
    expect(res.card.qrImageUrl).toBe(res.imageUrl);
    expect(res.card.pdfs.map((p) => [p.kind, p.status])).toEqual([
      ['carta', 'not_requested'],
      ['kit', 'not_requested'],
    ]);
  });
});

describe('share card statuses', () => {
  it('ready PDFs carry links; failed ones never get a dead link', async () => {
    const { buildShareCard } = await import('../app/api/asistente-negocio/_lib/share-card');
    const card = buildShareCard(shop, {
      plainUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno',
      qrUrl: 'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
      qrImageUrl: null,
      carta: { url: 'https://cdn.example/carta.pdf' },
      kit: { url: null },
      productCount: 12,
    });
    expect(card.pdfs[0]).toMatchObject({ status: 'ready', url: 'https://cdn.example/carta.pdf', fileName: 'carta-pizzas-el-trueno.pdf' });
    expect(card.pdfs[1]).toMatchObject({ status: 'failed', url: null });
    expect(card.productCount).toBe(12);
  });
});
