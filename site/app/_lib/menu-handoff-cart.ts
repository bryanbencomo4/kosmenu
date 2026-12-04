/**
 * Build a traditional-menu cart from a WhatsApp commerce handoff payload.
 * Pure / fail-closed: only products of the open menu; never invents SKUs.
 * Used when the restaurant chatbot is OFF — the public menu must still open
 * with the order already assembled so the customer only confirms and pays.
 */
import type { ConversationContext, ConversationContextItem } from '../api/_lib/conversation-context';
import {
  parseProductMenuOptions,
  type CartLineSelection,
} from './menu-product-options';

export type MenuHandoffProduct = {
  id: string;
  nombre?: string | null;
  precio?: number | null;
  disponible?: boolean | null;
  categoria_id?: string | null;
  opciones_menu?: unknown;
};

export type MenuHandoffCategory = {
  id: string;
  nombre?: string | null;
};

export type MenuHandoffCartLine = {
  productId: string;
  quantity: number;
  selection: CartLineSelection;
};

export type MenuHandoffCartResult = {
  lines: MenuHandoffCartLine[];
  unresolved: ConversationContextItem[];
  fulfillment: 'delivery' | 'takeaway' | null;
};

function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();
}

function qtyOf(item: ConversationContextItem): number {
  const q = Number(item.qty);
  if (!Number.isFinite(q) || q < 1) return 1;
  return Math.min(99, Math.floor(q));
}

function matchProduct(
  products: MenuHandoffProduct[],
  nameHint: string,
): MenuHandoffProduct | null {
  const want = fold(nameHint);
  if (!want) return null;
  const available = products.filter((p) => p.disponible !== false);
  const exact = available.find((p) => fold(String(p.nombre || '')) === want);
  if (exact) return exact;
  const includes = available
    .filter((p) => {
      const n = fold(String(p.nombre || ''));
      return n.includes(want) || want.includes(n);
    })
    .sort((a, b) => Number(a.precio) - Number(b.precio));
  return includes[0] || null;
}

function matchCategoryDefault(
  products: MenuHandoffProduct[],
  categories: MenuHandoffCategory[],
  nameHint: string,
): MenuHandoffProduct | null {
  const want = fold(nameHint);
  if (!want) return null;
  const cat = categories.find((c) => {
    const n = fold(String(c.nombre || ''));
    return n === want || n.includes(want) || want.includes(n);
  });
  if (!cat) return null;
  const inCat = products
    .filter((p) => p.categoria_id === cat.id && p.disponible !== false)
    .sort((a, b) => Number(a.precio) - Number(b.precio));
  return inCat[0] || null;
}

/**
 * Same auto-cart policy as the chatbot seed: pick the first active option of
 * each required group so the traditional menu line is orderable as-is.
 * Never invents option IDs outside the product's published menu options.
 */
function defaultSelectionForProduct(product: MenuHandoffProduct): CartLineSelection {
  const opts = parseProductMenuOptions(product.opciones_menu);
  const grupos: Record<string, string[]> = {};
  for (const g of opts?.grupos || []) {
    if (!(g.obligatorio || g.min > 0)) continue;
    const first = (g.opciones || [])[0];
    if (first?.id) grupos[g.id] = [first.id];
  }
  return Object.keys(grupos).length ? { grupos } : {};
}

/**
 * Map handoff items → cart lines for the traditional public menu.
 * Tenant isolation: if the payload names another comercioId, return empty.
 */
export function buildMenuCartFromHandoff(params: {
  comercioId: string;
  products: MenuHandoffProduct[];
  categories: MenuHandoffCategory[];
  ctx: ConversationContext;
}): MenuHandoffCartResult {
  const bound = params.ctx.comercioId || params.ctx.candidateComercioId || null;
  if (bound && bound !== params.comercioId) {
    return {
      lines: [],
      unresolved: [...(params.ctx.items || [])],
      fulfillment: null,
    };
  }

  const items = params.ctx.items || [];
  const lines: MenuHandoffCartLine[] = [];
  const unresolved: ConversationContextItem[] = [];
  const byProduct = new Map<string, MenuHandoffCartLine>();

  for (const item of items) {
    const qty = qtyOf(item);
    const product =
      matchProduct(params.products, item.name) ||
      matchCategoryDefault(params.products, params.categories, item.name);
    if (!product) {
      unresolved.push(item);
      continue;
    }
    const selection = defaultSelectionForProduct(product);
    const existing = byProduct.get(product.id);
    if (existing) {
      existing.quantity = Math.min(99, existing.quantity + qty);
    } else {
      const line = { productId: product.id, quantity: qty, selection };
      byProduct.set(product.id, line);
      lines.push(line);
    }
  }

  const wantsDelivery =
    (params.ctx.openQuestions || []).some((q) => /delivery|direcci/i.test(q)) ||
    /delivery|domicilio/i.test(params.ctx.conversationHint || '') ||
    /delivery|domicilio/i.test(params.ctx.intent || '');

  return {
    lines,
    unresolved,
    fulfillment: wantsDelivery ? 'delivery' : null,
  };
}
