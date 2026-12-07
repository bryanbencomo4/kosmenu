/**
 * Menu carta + QR kit PDFs via pdf-lib (pure JS, embedded StandardFonts).
 * No filesystem font metrics — reliable on Vercel where pdfkit/react-pdf fail.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import type { CartaProductLine } from './menu-pdf-types';

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const MARGIN = 42;
const ACCENT = rgb(0.91, 0.365, 0.016); // #e85d04
const INK = rgb(0.08, 0.08, 0.08);
const MUTED = rgb(0.35, 0.35, 0.35);
const LINK = rgb(0.12, 0.29, 0.6);
const FAINT = rgb(0.54, 0.54, 0.54);
const BAND = rgb(1, 0.969, 0.941); // #fff7f0

function sanitize(text: string): string {
  // StandardFonts use WinAnsi: keep ASCII + Latin-1, replace the rest.
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split('')
    .map((ch) => {
      const c = ch.charCodeAt(0);
      if (c >= 0x20 && c <= 0x7e) return ch;
      if (c >= 0xa0 && c <= 0xff) return ch;
      return '?';
    })
    .join('')
    .trim();
}

export async function renderMenuCartaPdfLib(input: {
  businessName: string;
  currency: string;
  menuUrl: string;
  plainUrl: string;
  products: CartaProductLine[];
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - 28;

  const ensureSpace = (need: number) => {
    if (y - need < MARGIN + 28) {
      page = pdf.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
  };

  page.drawRectangle({ x: 0, y: PAGE_H - 6, width: PAGE_W, height: 6, color: ACCENT });
  y = PAGE_H - 44;
  page.drawText('CARTA / MENU · ELMENUXFA', {
    x: MARGIN,
    y,
    size: 10,
    font,
    color: MUTED,
  });
  y -= 26;
  const title = sanitize(input.businessName || 'Menu');
  page.drawText(title.slice(0, 60), { x: MARGIN, y, size: 22, font: bold, color: INK });
  y -= 18;
  page.drawText(
    sanitize(`Moneda: ${input.currency || '-'} · Precios desde (config minima)`),
    { x: MARGIN, y, size: 10, font, color: MUTED },
  );
  y -= 14;
  const plain = sanitize(input.plainUrl || '');
  if (plain) {
    page.drawText(plain.slice(0, 90), { x: MARGIN, y, size: 9, font, color: LINK });
    y -= 18;
  }

  const byCat = new Map<string, CartaProductLine[]>();
  for (const p of input.products.slice(0, 250)) {
    const cat = sanitize(p.category || 'Otros') || 'Otros';
    const list = byCat.get(cat) || [];
    list.push(p);
    byCat.set(cat, list);
  }

  if (!byCat.size) {
    ensureSpace(20);
    page.drawText('No hay productos disponibles para listar.', {
      x: MARGIN,
      y,
      size: 10,
      font,
      color: INK,
    });
    y -= 16;
  } else {
    for (const [cat, items] of byCat) {
      ensureSpace(36);
      y -= 8;
      page.drawText(cat.toUpperCase().slice(0, 48), {
        x: MARGIN,
        y,
        size: 11,
        font: bold,
        color: INK,
      });
      y -= 6;
      page.drawLine({
        start: { x: MARGIN, y },
        end: { x: PAGE_W - MARGIN, y },
        thickness: 0.6,
        color: rgb(0.91, 0.91, 0.91),
      });
      y -= 14;
      for (const item of items) {
        ensureSpace(18);
        const name = sanitize(
          `${item.name}${item.available ? '' : ' (agotado)'}`,
        ).slice(0, 54);
        const price = sanitize(item.priceLabel || '').slice(0, 16);
        const nameColor = item.available ? INK : FAINT;
        page.drawText(name, { x: MARGIN, y, size: 10, font, color: nameColor });
        if (price) {
          const pw = bold.widthOfTextAtSize(price, 10);
          page.drawText(price, {
            x: PAGE_W - MARGIN - pw,
            y,
            size: 10,
            font: bold,
            color: INK,
          });
        }
        y -= 14;
      }
    }
  }

  ensureSpace(40);
  y -= 8;
  page.drawText(sanitize(`QR del menu: ${input.menuUrl}`).slice(0, 100), {
    x: MARGIN,
    y,
    size: 8,
    font,
    color: FAINT,
  });
  y -= 12;
  page.drawText('Los precios pueden variar; el menu digital confirma.', {
    x: MARGIN,
    y,
    size: 8,
    font,
    color: FAINT,
  });
  page.drawText(plain.slice(0, 60) || 'elmenuxfa.com', {
    x: MARGIN,
    y: 24,
    size: 8,
    font,
    color: FAINT,
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}

export async function renderMenuPrintKitPdfLib(input: {
  businessName: string;
  menuUrl: string;
  plainUrl: string;
  qrPng: Buffer;
  logoPng?: Buffer | null;
}): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.addPage([PAGE_W, PAGE_H]);

  page.drawRectangle({ x: 0, y: PAGE_H - 6, width: PAGE_W, height: 6, color: ACCENT });

  let headerY = PAGE_H - 44;
  page.drawText('MENU DIGITAL · ELMENUXFA', {
    x: MARGIN,
    y: headerY,
    size: 10,
    font,
    color: MUTED,
  });
  headerY -= 26;
  const title = sanitize(input.businessName || 'Tu negocio').slice(0, 48);
  page.drawText(title, { x: MARGIN, y: headerY, size: 22, font: bold, color: INK });
  headerY -= 16;
  page.drawText('Escanea para ver el menu', {
    x: MARGIN,
    y: headerY,
    size: 10,
    font,
    color: MUTED,
  });
  headerY -= 14;
  page.drawText(sanitize(input.menuUrl).slice(0, 90), {
    x: MARGIN,
    y: headerY,
    size: 9,
    font,
    color: LINK,
  });

  if (input.logoPng?.length) {
    try {
      const logo = await pdf.embedPng(input.logoPng);
      const fit = logo.scale(1);
      const max = 68;
      const scale = Math.min(max / fit.width, max / fit.height, 1);
      const w = fit.width * scale;
      const h = fit.height * scale;
      page.drawImage(logo, {
        x: PAGE_W - MARGIN - w,
        y: PAGE_H - 44 - h,
        width: w,
        height: h,
      });
    } catch {
      /* logo optional */
    }
  }

  const bandTop = Math.min(headerY - 28, PAGE_H - 200);
  const bandHeight = 340;
  const bandY = bandTop - bandHeight;
  page.drawRectangle({
    x: MARGIN,
    y: bandY,
    width: PAGE_W - MARGIN * 2,
    height: bandHeight,
    color: BAND,
  });

  let qrImage;
  try {
    qrImage = await pdf.embedPng(input.qrPng);
  } catch (e) {
    throw new Error(`kit_qr_embed:${e instanceof Error ? e.message : String(e)}`);
  }
  const qrSize = 268;
  const qrX = (PAGE_W - qrSize) / 2;
  const qrY = bandY + bandHeight - 28 - qrSize;
  page.drawImage(qrImage, { x: qrX, y: qrY, width: qrSize, height: qrSize });

  const caption = 'Escanea para ver el menu';
  const capW = font.widthOfTextAtSize(caption, 12);
  page.drawText(caption, {
    x: (PAGE_W - capW) / 2,
    y: qrY - 22,
    size: 12,
    font,
    color: MUTED,
  });
  const url = sanitize(input.menuUrl).slice(0, 80);
  const urlW = font.widthOfTextAtSize(url, 9);
  page.drawText(url, {
    x: (PAGE_W - urlW) / 2,
    y: qrY - 38,
    size: 9,
    font,
    color: LINK,
  });

  page.drawText(sanitize(input.plainUrl || 'elmenuxfa.com').slice(0, 60), {
    x: MARGIN,
    y: 24,
    size: 8,
    font,
    color: FAINT,
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}
