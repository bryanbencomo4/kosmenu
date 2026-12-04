/**
 * H6-A · BL-G2 — Semilla de carrito desde payload de handoff (puro / dry-run friendly).
 * No toca BD ni WhatsApp. Mapea ConversationContext.items → propose_add validados.
 */
import type {
  ConversationContext,
  ConversationContextItem,
} from '../../_lib/conversation-context';
import type { LoadedPublicMenu } from '../../menu/_lib/load-public-menu';
import { parseProductMenuOptions } from '../../../_lib/menu-product-options';
import {
  prepareCartLineProposal,
  summarizeCartSnapshot,
  type ChatCartAction,
  type ChatCartSnapshotLine,
  type PrepareCartLineResult,
} from './cart-proposals';

type ProductRow = {
  id: string;
  categoria_id?: string | null;
  nombre?: string | null;
  precio?: number | null;
  disponible?: boolean | null;
  opciones_menu?: unknown;
};

export type HandoffSeedLineResult = {
  source: ConversationContextItem;
  resolution: 'sku' | 'category_default' | 'unresolved';
  prepare: PrepareCartLineResult;
};

export type HandoffCartSeedResult = {
  comercioId: string;
  lines: HandoffSeedLineResult[];
  /** propose_add listos para UI / confirmación. */
  readyActions: Array<Extract<ChatCartAction, { type: 'propose_add' }>>;
  unresolved: ConversationContextItem[];
  needsOptions: ConversationContextItem[];
  deliveryHint: boolean;
};

function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function asProducts(menu: LoadedPublicMenu): ProductRow[] {
  return (menu.productos as ProductRow[]) || [];
}

function asCategories(menu: LoadedPublicMenu): Array<{ id: string; nombre: string }> {
  return (menu.categorias as Array<{ id: string; nombre: string }>) || [];
}

/**
 * Si el handoff trae un nombre de categoría (p. ej. HAMBURGUESAS), elige el
 * primer producto disponible de esa categoría (precio ascendente) — política
 * explícita de desambiguación para autocarrito.
 */
export function resolveCategoryDefaultProduct(
  menu: LoadedPublicMenu,
  nameHint: string,
): ProductRow | null {
  const want = norm(nameHint);
  if (!want) return null;
  const cats = asCategories(menu);
  const cat = cats.find((c) => {
    const n = norm(c.nombre || '');
    return n === want || n.includes(want) || want.includes(n);
  });
  if (!cat) return null;
  const products = asProducts(menu)
    .filter((p) => p.categoria_id === cat.id && p.disponible !== false)
    .sort((a, b) => Number(a.precio) - Number(b.precio));
  return products[0] || null;
}

function notesToExclusions(notes: string | null | undefined): string[] {
  const n = (notes || '').trim();
  if (!n) return [];
  // "sin cebolla" / "sin cebolla ni salsa"
  const m = /sin\s+(.+)/i.exec(n);
  if (!m) return [];
  return m[1]!
    .split(/\s+y\s+|,\s*|\s+ni\s+/i)
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 4);
}

/** Defaults for required option groups (handoff auto-cart policy). */
function defaultOptionLabelsForProduct(product: ProductRow): string[] {
  const opts = parseProductMenuOptions(product.opciones_menu);
  if (!opts?.grupos?.length) return [];
  const labels: string[] = [];
  for (const g of opts.grupos) {
    if (!(g.obligatorio || g.min > 0)) continue;
    // Options are already filtered to active during parseProductMenuOptions.
    const first = (g.opciones || [])[0];
    if (first?.nombre) labels.push(first.nombre);
  }
  return labels;
}

function findProductById(menu: LoadedPublicMenu, id: string): ProductRow | null {
  return asProducts(menu).find((p) => p.id === id) || null;
}

/**
 * Genera propuestas de carrito a partir del contexto de handoff.
 * Aísla por comercioId del menú; no mezcla tenants.
 */
export function seedHandoffCartFromContext(
  menu: LoadedPublicMenu,
  ctx: ConversationContext,
): HandoffCartSeedResult {
  const comercioId = menu.resolvedComercioId;
  const bound =
    ctx.comercioId || ctx.candidateComercioId || null;
  if (bound && bound !== comercioId) {
    return {
      comercioId,
      lines: [],
      readyActions: [],
      unresolved: [...(ctx.items || [])],
      needsOptions: [],
      deliveryHint: false,
    };
  }

  const items = ctx.items || [];
  const lines: HandoffSeedLineResult[] = [];
  const readyActions: Array<Extract<ChatCartAction, { type: 'propose_add' }>> = [];
  const unresolved: ConversationContextItem[] = [];
  const needsOptions: ConversationContextItem[] = [];
  const seenKeys = new Set<string>();

  for (const item of items) {
    const qty = item.qty && item.qty > 0 ? item.qty : 1;
    const optionLabels = item.size ? [item.size] : [];
    const exclude = notesToExclusions(item.notes);

    let prepare = prepareCartLineProposal(menu, comercioId, {
      product_name: item.name,
      quantity: qty,
      option_labels: optionLabels,
      exclude_ingredients: exclude,
    });

    let resolution: HandoffSeedLineResult['resolution'] = 'sku';
    if (prepare.status === 'not_found') {
      const fallback = resolveCategoryDefaultProduct(menu, item.name);
      if (fallback) {
        const defaults = [
          ...optionLabels,
          ...defaultOptionLabelsForProduct(fallback),
        ];
        prepare = prepareCartLineProposal(menu, comercioId, {
          product_id: fallback.id,
          quantity: qty,
          option_labels: defaults,
          exclude_ingredients: exclude,
        });
        resolution = 'category_default';
      } else {
        resolution = 'unresolved';
      }
    }

    // Si quedó en needs_options, completar con defaults (grupos del producto + missing_groups).
    if (prepare.status === 'needs_options' && prepare.product_card?.product_id) {
      const product = findProductById(menu, prepare.product_card.product_id);
      const fromMissing = (prepare.missing_groups || [])
        .map((g) => g.choices?.[0])
        .filter((x): x is string => Boolean(x));
      const defaults = [
        ...optionLabels,
        ...(product ? defaultOptionLabelsForProduct(product) : []),
        ...fromMissing,
      ];
      const uniqueDefaults = [...new Set(defaults)];
      if (product && uniqueDefaults.length) {
        const retried = prepareCartLineProposal(menu, comercioId, {
          product_id: product.id,
          quantity: qty,
          option_labels: uniqueDefaults,
          exclude_ingredients: exclude,
        });
        if (retried.status === 'ready') {
          prepare = retried;
          if (resolveCategoryDefaultProduct(menu, item.name)) {
            resolution = 'category_default';
          }
        }
      }
    }

    // Si el nombre era categoría y aún no hay ready, forzar producto default de categoría.
    if (prepare.status !== 'ready') {
      const fallback = resolveCategoryDefaultProduct(menu, item.name);
      if (fallback) {
        const fromOpts = defaultOptionLabelsForProduct(fallback);
        const retried = prepareCartLineProposal(menu, comercioId, {
          product_id: fallback.id,
          quantity: qty,
          option_labels: [...optionLabels, ...fromOpts],
          exclude_ingredients: exclude,
        });
        if (retried.status === 'needs_options') {
          const fromMissing = (retried.missing_groups || [])
            .map((g) => g.choices?.[0])
            .filter((x): x is string => Boolean(x));
          const again = prepareCartLineProposal(menu, comercioId, {
            product_id: fallback.id,
            quantity: qty,
            option_labels: [...optionLabels, ...fromOpts, ...fromMissing],
            exclude_ingredients: exclude,
          });
          if (again.status === 'ready') {
            prepare = again;
            resolution = 'category_default';
          }
        } else if (retried.status === 'ready') {
          prepare = retried;
          resolution = 'category_default';
        }
      }
    }

    lines.push({ source: item, resolution, prepare });

    if (prepare.status === 'ready') {
      const key = prepare.action.cart_key || prepare.action.product_id;
      if (seenKeys.has(key)) {
        // Evitar duplicar la misma línea: sumar qty en la acción existente.
        const existing = readyActions.find(
          (a) => (a.cart_key || a.product_id) === key,
        );
        if (existing) {
          existing.quantity = Math.min(99, existing.quantity + prepare.action.quantity);
          existing.line_total =
            Math.round(existing.unit_price * existing.quantity * 100) / 100;
          existing.label = existing.label.replace(
            /\d+×/,
            `${existing.quantity}×`,
          );
        }
        continue;
      }
      seenKeys.add(key);
      readyActions.push({ ...prepare.action });
    } else if (prepare.status === 'needs_options') {
      needsOptions.push(item);
    } else {
      unresolved.push(item);
    }
  }

  const deliveryHint =
    (ctx.openQuestions || []).some((q) => /delivery|direcci|retiro/i.test(q)) ||
    /delivery/i.test(ctx.conversationHint || '') ||
    /delivery/i.test(ctx.intent || '');

  return {
    comercioId,
    lines,
    readyActions,
    unresolved,
    needsOptions,
    deliveryHint,
  };
}

/** Materializa líneas de carrito a partir de propose_add listos (simula “recibió productos”). */
export function materializeCartFromHandoffSeed(
  menu: LoadedPublicMenu,
  seed: HandoffCartSeedResult,
): ReturnType<typeof summarizeCartSnapshot> {
  const lines: ChatCartSnapshotLine[] = seed.readyActions.map((a) => ({
    productId: a.product_id,
    quantity: a.quantity,
    selection: a.selection,
  }));
  return summarizeCartSnapshot(menu, seed.comercioId, lines);
}

/** Apéndice de system prompt para continuidad post-handoff (BL-G3). */
export function buildHandoffContinuityAppendix(ctx: ConversationContext): string {
  const shop = ctx.businessNameDraft || 'este restaurante';
  const items = ctx.items || [];
  const list = items
    .map((it) => {
      const qty = it.qty && it.qty > 1 ? `${it.qty}× ` : '';
      const size = it.size ? ` (${it.size})` : '';
      return `${qty}${it.name}${size}`;
    })
    .join(', ');
  const lines = [
    'Contexto de continuidad (handoff WhatsApp → este chat). NO lo ignores:',
    `- Restaurante fijado: ${shop}. No ofrezcas ni confundes con otro local.`,
    list
      ? `- Pedido ya acordado: ${list}. No pidas “qué deseas pedir” de cero; retoma qty/producto.`
      : '- Aún no hay líneas concretas; usa conversationHint/transcript si existen.',
    ctx.conversationHint ? `- Hint: ${ctx.conversationHint}` : '',
    ctx.openQuestions?.length
      ? `- Preguntas abiertas: ${ctx.openQuestions.join(' | ')}`
      : '',
    'Si el cliente cambia de tema (bebidas, horario, etc.), responde y LUEGO ofrece retomar el pedido pendiente sin perder qty/productos.',
    'Si pide “¿siguen las 2 hamburguesas?” o similar, confirma con el pedido acordado; no inventes otro restaurante.',
  ].filter(Boolean);
  return lines.join('\n');
}
