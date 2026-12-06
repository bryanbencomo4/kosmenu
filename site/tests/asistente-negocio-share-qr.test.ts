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
  });
});
