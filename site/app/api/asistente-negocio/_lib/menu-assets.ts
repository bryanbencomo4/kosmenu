/**
 * First-party menu QR PNG + print-kit PDF for the business assistant.
 * Uploads to Supabase `product-images` (same bucket as product photos).
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import sharp from 'sharp';

import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import { publicMenuPlainUrl, publicMenuQrUrl } from './menu-asset-urls';

export { publicMenuPlainUrl, publicMenuQrUrl } from './menu-asset-urls';

const BUCKET = 'product-images';

export async function generateMenuQrPng(menuUrl: string, width = 512): Promise<Buffer> {
  const raw = await QRCode.toBuffer(menuUrl, {
    type: 'png',
    width,
    margin: 2,
    errorCorrectionLevel: 'M',
  });
  return sharp(raw).png().toBuffer();
}

async function uploadPublicBytes(
  comercioId: string,
  filename: string,
  bytes: Buffer,
  contentType: string,
): Promise<string> {
  const path = `${comercioId}/${filename}`;
  const sb = getServiceSupabaseClient();
  const { error } = await sb.storage.from(BUCKET).upload(path, bytes, {
    contentType,
    upsert: true,
  });
  if (error) throw new Error(error.message);
  const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
  const url = data?.publicUrl;
  if (!url) throw new Error('public_url_missing');
  return url;
}

export async function ensureMenuQrPublicUrl(
  comercioId: string,
  slug: string,
): Promise<{ menuUrl: string; plainUrl: string; imageUrl: string }> {
  const menuUrl = publicMenuQrUrl(slug);
  const plainUrl = publicMenuPlainUrl(slug);
  if (!menuUrl) throw new Error('slug_missing');
  const png = await generateMenuQrPng(menuUrl, 512);
  const imageUrl = await uploadPublicBytes(
    comercioId,
    'menu_qr.png',
    png,
    'image/png',
  );
  return { menuUrl, plainUrl, imageUrl };
}

export async function ensureMenuPrintKitPdfUrl(input: {
  comercioId: string;
  slug: string;
  businessName: string;
  logoUrl?: string | null;
}): Promise<{ menuUrl: string; plainUrl: string; pdfUrl: string; imageUrl: string }> {
  const menuUrl = publicMenuQrUrl(input.slug);
  const plainUrl = publicMenuPlainUrl(input.slug);
  if (!menuUrl) throw new Error('slug_missing');

  const qrPng = await generateMenuQrPng(menuUrl, 420);
  const imageUrl = await uploadPublicBytes(
    input.comercioId,
    'menu_qr.png',
    qrPng,
    'image/png',
  );

  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]); // A4
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdf.embedFont(StandardFonts.Helvetica);
  const { width, height } = page.getSize();

  const title = 'Menú digital · elmenuxfa';
  page.drawText(title, {
    x: 48,
    y: height - 56,
    size: 14,
    font: fontReg,
    color: rgb(0.35, 0.35, 0.35),
  });

  const name = (input.businessName || 'Tu negocio').slice(0, 60);
  page.drawText(name, {
    x: 48,
    y: height - 96,
    size: 22,
    font,
    color: rgb(0.1, 0.1, 0.1),
  });

  if (input.logoUrl) {
    try {
      const res = await fetch(input.logoUrl, { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        let embedded;
        if (contentType.includes('png') || input.logoUrl.toLowerCase().includes('.png')) {
          embedded = await pdf.embedPng(buf);
        } else {
          embedded = await pdf.embedJpg(buf);
        }
        const logoW = 72;
        const scale = logoW / embedded.width;
        page.drawImage(embedded, {
          x: width - 48 - logoW,
          y: height - 48 - embedded.height * scale,
          width: logoW,
          height: embedded.height * scale,
        });
      }
    } catch {
      // Logo is optional — print kit still works without it.
    }
  }

  const qrImage = await pdf.embedPng(qrPng);
  const qrSize = 280;
  page.drawImage(qrImage, {
    x: (width - qrSize) / 2,
    y: height / 2 - qrSize / 2,
    width: qrSize,
    height: qrSize,
  });

  page.drawText('Escanea para ver el menú', {
    x: 48,
    y: height / 2 - qrSize / 2 - 36,
    size: 12,
    font: fontReg,
    color: rgb(0.25, 0.25, 0.25),
  });
  page.drawText(menuUrl.slice(0, 90), {
    x: 48,
    y: height / 2 - qrSize / 2 - 56,
    size: 10,
    font: fontReg,
    color: rgb(0.15, 0.15, 0.55),
  });
  page.drawText(`También: ${plainUrl}`.slice(0, 90), {
    x: 48,
    y: 48,
    size: 9,
    font: fontReg,
    color: rgb(0.4, 0.4, 0.4),
  });

  const pdfBytes = Buffer.from(await pdf.save());
  const pdfUrl = await uploadPublicBytes(
    input.comercioId,
    'menu_printkit.pdf',
    pdfBytes,
    'application/pdf',
  );
  return { menuUrl, plainUrl, pdfUrl, imageUrl };
}
