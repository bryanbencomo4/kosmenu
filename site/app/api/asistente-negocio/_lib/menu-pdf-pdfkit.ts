/**
 * Menu carta + QR kit PDFs via pdfkit (no React).
 * Standard fonts are registered from inlined modules so Vercel/NFT does not need
 * Helvetica metrics on disk (that miss → carta_render / kit_render).
 */
import * as pdfkitNs from 'pdfkit';
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold';

import type { CartaProductLine } from './menu-pdf-docs';

type PdfKitCtor = new (options?: object) => PDFKit.PDFDocument;
type PdfKitApi = {
  PDFDocument?: PdfKitCtor;
  default?: PdfKitCtor | PdfKitApi;
  registerStdFonts?: (...fonts: unknown[]) => void;
};

const pdfkit = pdfkitNs as unknown as PdfKitApi;
const PDFDocument: PdfKitCtor =
  pdfkit.PDFDocument ||
  (typeof pdfkit.default === 'function'
    ? pdfkit.default
    : (pdfkit.default as PdfKitApi | undefined)?.PDFDocument)!;
const registerStdFonts =
  pdfkit.registerStdFonts ||
  ((typeof pdfkit.default === 'object' && pdfkit.default?.registerStdFonts) ||
    (() => {
      throw new Error('pdfkit_registerStdFonts_missing');
    }));

let stdFontsReady = false;

function ensureStdFonts(): void {
  if (stdFontsReady) return;
  registerStdFonts(Helvetica, HelveticaBold);
  stdFontsReady = true;
}

function collectPdf(doc: PDFKit.PDFDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

function createDoc(title: string): PDFKit.PDFDocument {
  ensureStdFonts();
  return new PDFDocument({
    size: 'A4',
    margin: 42,
    font: 'Helvetica',
    info: { Title: title, Author: 'elmenuxfa' },
  });
}

export async function renderMenuCartaPdfKit(input: {
  businessName: string;
  currency: string;
  menuUrl: string;
  plainUrl: string;
  products: CartaProductLine[];
}): Promise<Buffer> {
  const doc = createDoc(`${input.businessName} · Carta`);
  const done = collectPdf(doc);

  doc.rect(0, 0, doc.page.width, 6).fill('#e85d04');

  doc.fillColor('#5a5a5a').fontSize(10).text('CARTA / MENÚ · ELMENUXFA', 42, 44);
  doc.fillColor('#141414').font('Helvetica-Bold').fontSize(22).text(input.businessName || 'Menú', { width: 510 });
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#5a5a5a')
    .text(`Moneda: ${input.currency || '—'} · Precios “desde” (configuración mínima)`);
  doc.fillColor('#1f4b99').fontSize(9).text(input.plainUrl, { link: input.plainUrl, underline: false });
  doc.moveDown(0.8);

  const byCat = new Map<string, CartaProductLine[]>();
  for (const p of input.products.slice(0, 250)) {
    const cat = (p.category || 'Otros').trim() || 'Otros';
    const list = byCat.get(cat) || [];
    list.push(p);
    byCat.set(cat, list);
  }

  if (!byCat.size) {
    doc.fillColor('#141414').fontSize(10).text('No hay productos disponibles para listar.');
  } else {
    for (const [cat, items] of byCat) {
      doc.moveDown(0.4);
      if (doc.y > doc.page.height - 80) doc.addPage();
      doc
        .fillColor('#141414')
        .font('Helvetica-Bold')
        .fontSize(11)
        .text(cat.toUpperCase(), { width: 510 });
      doc
        .moveTo(42, doc.y)
        .lineTo(doc.page.width - 42, doc.y)
        .strokeColor('#e8e8e8')
        .stroke();
      doc.moveDown(0.3);
      for (const item of items) {
        if (doc.y > doc.page.height - 60) doc.addPage();
        const name = `${item.name}${item.available ? '' : ' (agotado)'}`;
        const price = item.priceLabel || '';
        const y = doc.y;
        doc
          .font('Helvetica')
          .fontSize(10)
          .fillColor(item.available ? '#141414' : '#8c8c8c')
          .text(name, 42, y, { width: 400, continued: false });
        const afterNameY = doc.y;
        doc
          .font('Helvetica-Bold')
          .fillColor('#141414')
          .text(price, 450, y, { width: 100, align: 'right' });
        doc.y = Math.max(afterNameY, doc.y);
        doc.moveDown(0.15);
      }
    }
  }

  doc.moveDown(0.8);
  doc.font('Helvetica').fontSize(8).fillColor('#8a8a8a').text(`QR del menú: ${input.menuUrl}`);
  doc.text('Los precios pueden variar con tamaños/extras; el menú digital confirma.');

  const footerY = doc.page.height - 36;
  doc.fontSize(8).fillColor('#8a8a8a').text(input.plainUrl || 'elmenuxfa.com', 42, footerY, { lineBreak: false });

  doc.end();
  return done;
}

export async function renderMenuPrintKitPdfKit(input: {
  businessName: string;
  menuUrl: string;
  plainUrl: string;
  qrPng: Buffer;
  logoPng?: Buffer | null;
}): Promise<Buffer> {
  const doc = createDoc(`${input.businessName} · QR`);
  const done = collectPdf(doc);

  doc.rect(0, 0, doc.page.width, 6).fill('#e85d04');

  const headerTop = 44;
  doc.fillColor('#5a5a5a').fontSize(10).text('MENÚ DIGITAL · ELMENUXFA', 42, headerTop);
  doc
    .fillColor('#141414')
    .font('Helvetica-Bold')
    .fontSize(22)
    .text(input.businessName || 'Tu negocio', { width: input.logoPng ? 420 : 510 });
  doc.font('Helvetica').fontSize(10).fillColor('#5a5a5a').text('Escanea para ver el menú');
  doc.fillColor('#1f4b99').fontSize(9).text(input.menuUrl, { link: input.menuUrl });

  if (input.logoPng?.length) {
    try {
      doc.image(input.logoPng, doc.page.width - 42 - 68, headerTop, { fit: [68, 68] });
    } catch {
      /* logo optional */
    }
  }

  const bandTop = Math.max(doc.y + 28, 160);
  const bandHeight = 340;
  doc.roundedRect(42, bandTop, doc.page.width - 84, bandHeight, 8).fill('#fff7f0');
  const qrSize = 268;
  const qrX = (doc.page.width - qrSize) / 2;
  const qrY = bandTop + 28;
  try {
    doc.image(input.qrPng, qrX, qrY, { width: qrSize, height: qrSize });
  } catch (e) {
    throw new Error(`kit_qr_embed:${e instanceof Error ? e.message : String(e)}`);
  }
  doc
    .fillColor('#5a5a5a')
    .font('Helvetica')
    .fontSize(12)
    .text('Escanea para ver el menú', 42, qrY + qrSize + 16, {
      width: doc.page.width - 84,
      align: 'center',
    });
  doc
    .fillColor('#1f4b99')
    .fontSize(9)
    .text(input.menuUrl, 42, doc.y + 4, {
      width: doc.page.width - 84,
      align: 'center',
      link: input.menuUrl,
    });

  doc
    .fontSize(8)
    .fillColor('#8a8a8a')
    .text(input.plainUrl || 'elmenuxfa.com', 42, doc.page.height - 36, { lineBreak: false });

  doc.end();
  return done;
}
