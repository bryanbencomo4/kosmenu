/**
 * First-party menu QR PNG + print-kit / carta PDFs for the business assistant.
 * QR PNG → product-images (images only).
 * PDFs → menu-scans (already allows application/pdf; product-images rejects PDF MIME).
 * Render: pdf-lib (+ zero-dep fallback). Finance PDF: @react-pdf/renderer.
 */
import React from 'react';
import QRCode from 'qrcode';
import sharp from 'sharp';

import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import { publicMenuPlainUrl, publicMenuQrUrl } from './menu-asset-urls';

export { publicMenuPlainUrl, publicMenuQrUrl } from './menu-asset-urls';
export type { CartaProductLine } from './menu-pdf-types';

/** Images only (PNG/JPEG/WebP). Rejects application/pdf. */
const IMAGE_BUCKET = 'product-images';
/** Onboarding menu scans — allows image/* and application/pdf. */
const PDF_BUCKET = 'menu-scans';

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
  bucket: string,
  comercioId: string,
  filename: string,
  bytes: Buffer,
  contentType: string,
): Promise<string> {
  const path = `${comercioId}/${filename}`;
  const sb = getServiceSupabaseClient();
  const { error } = await sb.storage.from(bucket).upload(path, bytes, {
    contentType,
    upsert: true,
    cacheControl: '3600',
  });
  if (error) throw new Error(error.message);
  const { data } = sb.storage.from(bucket).getPublicUrl(path);
  const url = data?.publicUrl;
  if (!url) throw new Error('public_url_missing');
  return url;
}

async function renderPdfToBuffer(element: React.ReactElement): Promise<Buffer> {
  const { renderToBuffer } = await import('@react-pdf/renderer');
  const bytes = await renderToBuffer(element);
  return Buffer.from(bytes);
}

function stageError(stage: string, e: unknown): Error {
  let msg = '';
  if (e instanceof Error) {
    msg = e.message || e.name || 'Error';
  } else if (typeof e === 'string') {
    msg = e;
  } else {
    try {
      msg = JSON.stringify(e);
    } catch {
      msg = Object.prototype.toString.call(e);
    }
  }
  if (!msg || msg === '{}' || msg === 'null' || msg === 'undefined') {
    msg = 'unknown_render_error';
  }
  return new Error(`menu_pdf_${stage}:${msg.slice(0, 160)}`);
}

async function logoPngBuffer(logoUrl: string | null | undefined): Promise<Buffer | null> {
  const url = (logoUrl || '').trim();
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return sharp(buf).resize(256, 256, { fit: 'inside' }).png().toBuffer();
  } catch {
    return null;
  }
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
    IMAGE_BUCKET,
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

  let qrPng: Buffer;
  try {
    qrPng = await generateMenuQrPng(menuUrl, 420);
  } catch (e) {
    throw stageError('kit_qr', e);
  }
  let imageUrl: string;
  try {
    imageUrl = await uploadPublicBytes(
      IMAGE_BUCKET,
      input.comercioId,
      'menu_qr.png',
      qrPng,
      'image/png',
    );
  } catch (e) {
    throw stageError('kit_qr_upload', e);
  }
  const logoPng = await logoPngBuffer(input.logoUrl);
  let pdfBytes: Buffer;
  try {
    try {
      const { renderMenuPrintKitPdfLib } = await import('./menu-pdf-pdflib');
      pdfBytes = await renderMenuPrintKitPdfLib({
        businessName: input.businessName,
        menuUrl,
        plainUrl,
        qrPng,
        logoPng,
      });
    } catch (primary) {
      const { renderMenuPrintKitPdfFallback } = await import('./menu-pdf-fallback');
      pdfBytes = renderMenuPrintKitPdfFallback({
        businessName: input.businessName,
        menuUrl,
        plainUrl,
      });
      console.error(
        '[asistente-negocio] menu_pdf_kit_fallback',
        primary instanceof Error ? primary.message.slice(0, 160) : String(primary),
      );
    }
  } catch (e) {
    throw stageError('kit_render', e);
  }
  if (!pdfBytes?.length) throw new Error('menu_pdf_kit_empty');
  let pdfUrl: string;
  try {
    pdfUrl = await uploadPublicBytes(
      PDF_BUCKET,
      input.comercioId,
      'menu_printkit.pdf',
      pdfBytes,
      'application/pdf',
    );
  } catch (e) {
    throw stageError('kit_upload', e);
  }
  return { menuUrl, plainUrl, pdfUrl, imageUrl };
}

export async function ensureMenuCartaPdfUrl(input: {
  comercioId: string;
  slug: string;
  businessName: string;
  currency: string;
  products: import('./menu-pdf-types').CartaProductLine[];
}): Promise<{ menuUrl: string; plainUrl: string; pdfUrl: string }> {
  const menuUrl = publicMenuQrUrl(input.slug);
  const plainUrl = publicMenuPlainUrl(input.slug);
  if (!menuUrl) throw new Error('slug_missing');

  let pdfBytes: Buffer;
  try {
    try {
      const { renderMenuCartaPdfLib } = await import('./menu-pdf-pdflib');
      pdfBytes = await renderMenuCartaPdfLib({
        businessName: input.businessName,
        currency: input.currency,
        menuUrl,
        plainUrl,
        products: input.products,
      });
    } catch (primary) {
      const { renderMenuCartaPdfFallback } = await import('./menu-pdf-fallback');
      pdfBytes = renderMenuCartaPdfFallback({
        businessName: input.businessName,
        currency: input.currency,
        plainUrl,
        products: input.products,
      });
      console.error(
        '[asistente-negocio] menu_pdf_carta_fallback',
        primary instanceof Error ? primary.message.slice(0, 160) : String(primary),
      );
    }
  } catch (e) {
    throw stageError('carta_render', e);
  }
  if (!pdfBytes?.length) throw new Error('menu_pdf_carta_empty');
  let pdfUrl: string;
  try {
    pdfUrl = await uploadPublicBytes(
      PDF_BUCKET,
      input.comercioId,
      'menu_carta.pdf',
      pdfBytes,
      'application/pdf',
    );
  } catch (e) {
    throw stageError('carta_upload', e);
  }
  return { menuUrl, plainUrl, pdfUrl };
}

export async function ensureFinanceReportPdfUrl(input: {
  comercioId: string;
  report: import('./finance-pdf-docs').FinancePdfInput;
}): Promise<{ pdfUrl: string }> {
  const { FinanceReportDocument } = await import('./finance-pdf-docs');
  let pdfBytes: Buffer;
  try {
    pdfBytes = await renderPdfToBuffer(
      React.createElement(FinanceReportDocument, input.report),
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`finance_pdf_render:${msg.slice(0, 120)}`);
  }
  if (!pdfBytes?.length) throw new Error('finance_pdf_empty');
  const stamp = Date.now().toString(36);
  try {
    const pdfUrl = await uploadPublicBytes(
      PDF_BUCKET,
      input.comercioId,
      `finance_report_${input.report.periodDays}d_${stamp}.pdf`,
      pdfBytes,
      'application/pdf',
    );
    return { pdfUrl };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`finance_pdf_upload:${msg.slice(0, 120)}`);
  }
}
