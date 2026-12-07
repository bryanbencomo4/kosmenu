/**
 * Build a read-only product_sheet card for exact price / ficha consults.
 */
import type { ProductSheetCard } from './cards';
import type { ProductRow } from './product-match';
import {
  parseProductMenuOptions,
  resolveCartLineUnitPrice,
  type CartLineSelection,
} from '../../../_lib/menu-product-options';

type CategoryRow = {
  id: unknown;
  nombre: unknown;
  opciones_menu?: unknown;
};

export function buildProductSheetCard(input: {
  shopName: string;
  currency: string;
  product: ProductRow;
  category: CategoryRow | null;
  productHint?: string;
}): ProductSheetCard {
  const match = input.product;
  const catRow = input.category;
  const mon = (input.currency || 'USD').toUpperCase();
  const hintFold = String(input.productHint || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const wantsGrande = /\bgrande\b/.test(hintFold);
  const wantsNormal = /\bnormal\b/.test(hintFold) || /\bpersonal\b/.test(hintFold);

  const options = parseProductMenuOptions(
    (match as { opciones_menu?: unknown }).opciones_menu,
  );
  const sizes: Array<{ label: string; price: number }> = [];
  if (options?.grupos?.length || options?.tamanos?.length) {
    const sizeGroup =
      options.grupos?.find((g) => /tamano|tamaño|size/i.test(g.nombre || '')) || null;
    const choices =
      sizeGroup?.opciones?.map((o) => ({ id: o.id, nombre: o.nombre || '', precio: o.precio })) ||
      options.tamanos?.map((t) => ({
        id: t.id,
        nombre: t.label || t.id,
        precio: t.precio,
      })) ||
      [];
    for (const c of choices) {
      const selection: CartLineSelection = sizeGroup
        ? { grupos: { [sizeGroup.id]: [c.id] }, exclusionesIds: [] }
        : { tamanoId: c.id, exclusionesIds: [] };
      const unit = resolveCartLineUnitPrice(
        {
          precio: typeof match.precio === 'number' ? match.precio : Number(match.precio) || null,
          opciones_menu: match.opciones_menu,
          nombre: match.nombre != null ? String(match.nombre) : null,
          id: String(match.id),
        },
        catRow
          ? {
              nombre: catRow.nombre != null ? String(catRow.nombre) : null,
              opciones_menu: catRow.opciones_menu,
            }
          : null,
        selection,
      );
      sizes.push({ label: String(c.nombre || c.id), price: unit });
    }
  }

  const baseRaw =
    typeof match.precio === 'number' ? match.precio : Number(match.precio);
  const basePrice = Number.isFinite(baseRaw) ? (baseRaw as number) : null;
  const desc =
    match.descripcion != null && String(match.descripcion).trim()
      ? String(match.descripcion).trim()
      : null;
  const highlightedSize = wantsGrande ? 'Grande' : wantsNormal ? 'Normal' : null;

  return {
    type: 'product_sheet',
    shopName: input.shopName,
    productName: String(match.nombre || 'Producto'),
    currency: mon,
    basePrice,
    sizes,
    highlightedSize,
    available: typeof match.disponible === 'boolean' ? match.disponible : null,
    description: desc,
    categoryName:
      catRow?.nombre != null && String(catRow.nombre).trim()
        ? String(catRow.nombre).trim()
        : null,
    imageUrl:
      match.imagen_url != null && String(match.imagen_url).trim()
        ? String(match.imagen_url).trim()
        : null,
  };
}
