import type { BusinessShop } from './auth';
import type { ShareCard } from './cards';

type PdfInput = { url: string | null } | null | undefined;

/** `undefined` PDF input = not generated yet (button), `{url:null}` = generation failed. */
export function buildShareCard(
  shop: BusinessShop,
  input: {
    plainUrl: string;
    qrUrl: string;
    qrImageUrl: string | null;
    carta?: PdfInput;
    kit?: PdfInput;
    productCount?: number | null;
  },
): ShareCard {
  const slug = shop.slug || 'menu';
  const status = (v: PdfInput): ShareCard['pdfs'][number]['status'] =>
    v === undefined ? 'not_requested' : v?.url ? 'ready' : 'failed';
  return {
    type: 'share',
    shopName: shop.nombre,
    plainUrl: input.plainUrl,
    qrUrl: input.qrUrl,
    qrImageUrl: input.qrImageUrl,
    pdfs: [
      {
        kind: 'carta',
        label: 'Carta en PDF',
        description: 'Categorías y precios, para imprimir o enviar.',
        status: status(input.carta),
        url: input.carta?.url ?? null,
        fileName: `carta-${slug}.pdf`,
      },
      {
        kind: 'kit',
        label: 'Kit QR (póster A4)',
        description: 'Póster con el QR para las mesas.',
        status: status(input.kit),
        url: input.kit?.url ?? null,
        fileName: `qr-${slug}.pdf`,
      },
    ],
    productCount: input.productCount ?? null,
  };
}
