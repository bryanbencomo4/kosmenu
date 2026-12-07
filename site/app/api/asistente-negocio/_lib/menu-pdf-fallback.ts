/**
 * Zero-dependency PDF writer (Helvetica Type1 only).
 * Last-resort fallback when pdf-lib cannot load on the serverless runtime.
 */

function pdfEscape(text: string): string {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?')
    .slice(0, 120);
}

function buildSimplePdf(lines: string[]): Buffer {
  const contentLines: string[] = ['BT', '/F1 11 Tf', '50 780 Td', '14 TL'];
  let first = true;
  for (const raw of lines.slice(0, 80)) {
    const line = pdfEscape(raw);
    if (!first) contentLines.push('T*');
    contentLines.push(`(${line}) Tj`);
    first = false;
  }
  contentLines.push('ET');
  const stream = contentLines.join('\n');
  const objs: string[] = [];
  objs.push('1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj');
  objs.push('2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj');
  objs.push(
    '3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj',
  );
  objs.push(`4 0 obj<< /Length ${Buffer.byteLength(stream, 'utf8')} >>stream\n${stream}\nendstream endobj`);
  objs.push('5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj');

  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const o of objs) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += `${o}\n`;
  }
  const xrefStart = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objs.length + 1}\n`;
  body += '0000000000 65535 f \n';
  for (let i = 1; i <= objs.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  return Buffer.from(body, 'utf8');
}

export function renderMenuCartaPdfFallback(input: {
  businessName: string;
  currency: string;
  plainUrl: string;
  products: { name: string; priceLabel: string; available: boolean; category: string }[];
}): Buffer {
  const lines: string[] = [
    `Carta / Menu · ${input.businessName || 'Menu'}`,
    `Moneda: ${input.currency || '-'}`,
    input.plainUrl || '',
    '',
  ];
  let lastCat = '';
  for (const p of input.products.slice(0, 60)) {
    const cat = (p.category || 'Otros').trim() || 'Otros';
    if (cat !== lastCat) {
      lines.push('');
      lines.push(cat.toUpperCase());
      lastCat = cat;
    }
    const flag = p.available ? '' : ' (agotado)';
    lines.push(`${p.name}${flag}  ${p.priceLabel || ''}`.trim());
  }
  lines.push('', 'Generado por elmenuxfa (fallback).');
  return buildSimplePdf(lines);
}

export function renderMenuPrintKitPdfFallback(input: {
  businessName: string;
  menuUrl: string;
  plainUrl: string;
}): Buffer {
  return buildSimplePdf([
    'Menu digital · ELMENUXFA',
    input.businessName || 'Tu negocio',
    '',
    'Escanea o abre el enlace del menu:',
    input.menuUrl || input.plainUrl || '',
    '',
    'El PNG del QR se descarga aparte en la tarjeta Compartir.',
    '',
    input.plainUrl || 'elmenuxfa.com',
  ]);
}
