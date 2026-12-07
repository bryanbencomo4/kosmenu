import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (orig) => {
  const real = await orig<typeof import('node:fs')>();
  const existsSync = () => false;
  return { ...real, default: { ...real, existsSync }, existsSync };
});

describe('finance PDF fonts without DM Sans files (cold Vercel trace)', () => {
  afterEach(async () => {
    delete process.env.VERCEL;
    delete process.env.MENU_PDF_FORCE_HELVETICA;
    const { __resetMenuPdfFontsForTests } = await import(
      '../app/api/asistente-negocio/_lib/menu-pdf-fonts'
    );
    __resetMenuPdfFontsForTests();
  });

  it('VERCEL=1 forces Helvetica even if font files would exist', async () => {
    process.env.VERCEL = '1';
    const { ensureMenuPdfFonts, __resetMenuPdfFontsForTests } = await import(
      '../app/api/asistente-negocio/_lib/menu-pdf-fonts'
    );
    __resetMenuPdfFontsForTests();
    expect(ensureMenuPdfFonts()).toBe('Helvetica');
  });

  it('missing font files still resolve to Helvetica', async () => {
    const { ensureMenuPdfFonts, __resetMenuPdfFontsForTests } = await import(
      '../app/api/asistente-negocio/_lib/menu-pdf-fonts'
    );
    __resetMenuPdfFontsForTests();
    expect(ensureMenuPdfFonts()).toBe('Helvetica');
  });
});
