import {
  assertQaCommerceWriteAllowed,
  isQaIsolationMode,
} from '../../_lib/qa-isolation';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import type { BusinessShop } from './auth';
import { getBusinessAssistantRuntimeConfig, type BusinessAllowedOp } from './config';
import {
  currencyLabel,
  describeFx,
  detectFxCurrency,
  extractFxValue,
  formatRate,
  looksLikeFxConversion,
  normalizeCurrency,
  parseFxRateScale,
  parseLocaleNumber,
  rateCurrencies,
  rateSentence,
  resolveFxTarget,
} from './fx';
import type {
  AiCreditsCard,
  DeliveryCard,
  DeliveryFormValues,
  KioskCard,
  KioskKey,
  NotificationsCard,
  ProductFormCard,
  ProductFormValues,
  PromoSurface,
  PromosCard,
  StaffCard,
  StaffRole,
} from './cards';
import { KIOSK_ENTRY_KEYS, KIOSK_KEYS, STAFF_ROLES } from './cards';
import { buildShareCard } from './share-card';
import { publicMenuPlainUrl, publicMenuQrUrl } from './menu-asset-urls';
import { describeAiCreditMovement } from '../../../admin/_lib/admin-ai-credit-labels';
import {
  parseDeliveryConfig,
  validateDeliveryConfig,
  type DeliveryConfig,
} from '../../../_lib/delivery-config';
import { loadShopFx } from './fx-load';
import { issueConfirmToken } from './confirm';
import {
  canManageCatalog,
  canManageMarketing,
  canManageOrders,
  canManageSettings,
  canManageStaff,
  denied,
} from './permissions';
import { buildMenuView } from './menu-view';
import { buildPaymentsView, paymentsSummaryText } from './payments-view';
import {
  NO_PRODUCTS_TEXT,
  productChips,
  productNameWords,
  resolveProductMatch,
  whichProductText,
  type ProductRow,
} from './product-match';
import {
  BUSINESS_LOGO_TARGET,
  extractCategoryCoverHint,
  foldText,
  parseCategoryCoverTargetId,
  wantsCategoryCover,
  wantsClearCategoryCover,
} from './intents';
import { UPSELL_KIND_LABEL, buildPreCheckoutConfig, classifyUpsellCategories } from './upsell-setup';
import {
  canTransitionOrderStatus,
  normalizeOrderStatus,
  orderStatusLabel,
  parseTargetOrderStatus,
  type CanonicalOrderStatus,
} from './order-status';
import { isWhatsappManualOrder } from '../../../_lib/order-management-mode';
import type { BusinessProposalCard, BusinessToolResult } from './tools';

function makeProposal(
  userId: string,
  shop: BusinessShop,
  op: BusinessAllowedOp,
  data: Record<string, unknown>,
  summary: string,
): BusinessProposalCard {
  assertQaCommerceWriteAllowed(shop.comercioId);
  const cfg = getBusinessAssistantRuntimeConfig();
  const issued = issueConfirmToken(
    { op, userId, comercioId: shop.comercioId, data },
    cfg.confirmTtlMs,
  );
  return {
    action: op,
    confirmToken: issued.token,
    expiresAt: issued.expiresAt,
    summary,
    details: data,
    panelUrl: cfg.panelUrl,
  };
}

/** Soft deny text when QA isolation blocks a write proposal. */
export function qaIsolationDeniedText(shop: BusinessShop): string | null {
  if (!isQaIsolationMode()) return null;
  try {
    assertQaCommerceWriteAllowed(shop.comercioId);
    return null;
  } catch (e) {
    return e instanceof Error
      ? `Aislamiento QA: no puedo proponer cambios en *${shop.nombre}* (${e.message}).`
      : `Aislamiento QA: comercio no permitido.`;
  }
}

function parsePriceFromText(text: string): number | undefined {
  const m = text.match(
    /(?:\b(?:a|por|precio(?:\s+a)?|en)\b|=)\s*\$?\s*(\d+(?:[.,]\d{1,2})?)/i,
  );
  if (m?.[1]) {
    const n = Number(m[1].replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }
  const bare = text.match(/\b(\d+(?:[.,]\d{1,2})?)\s*(?:usd|\$|dolares|dólares)?\b/i);
  if (!bare?.[1]) return undefined;
  const n = Number(bare[1].replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function extractQuotedOrName(text: string): string {
  const q = text.match(/[“"']([^”"']+)[”"']/);
  if (q?.[1]) return q[1].trim();
  // Prefer "pizza margarita" / "hamburguesa especial" spans.
  const dish = text.match(
    /\b((?:pizza|hamburguesa|arepa|jugo|refresco|empanada|combo)\s+[a-záéíóúñü0-9][\wáéíóúñü0-9 ]{1,40})/i,
  );
  if (dish?.[1]) {
    return dish[1]
      .replace(/\b(a|por|en)\s+\d+(?:[.,]\d{1,2})?.*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return text
    .replace(
      /\b(agrega(r|me)?|añade|añadir|crea(r)?|nuevo|nueva|producto|plato|categoria|categoría|llamad[oa]|llamado|llamada|de prueba|prueba|de|una?|un|el|la|los|las|a|por|precio|dolares?|dólares?|usd|\$|\d+(?:[.,]\d{1,2})?)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Topic words that must never become a promo's display name. */
function isGenericPromoName(name: string): boolean {
  const n = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  return /^(promos?|promocion(es)?|ofertas?|descuento(s)?|cupon(es)?)$/.test(n);
}

const PROMO_SURFACE_LABEL: Record<PromoSurface, string> = {
  add_to_cart: 'Al agregar un producto',
  cart: 'En el carrito',
  checkout: 'Antes de pagar',
};

async function buildPromosCard(shop: BusinessShop): Promise<PromosCard> {
  const sb = getServiceSupabaseClient();
  let rows: Array<Record<string, unknown>> = [];
  const full = await sb
    .from('upsell_rules')
    .select('id,name,enabled,trigger_type,trigger_product_id,trigger_category_id,trigger_min_qty,surface,min_cart_amount,order_type,created_at')
    .eq('comercio_id', shop.comercioId)
    .order('created_at', { ascending: false })
    .limit(30);
  if (full.error) {
    const minimal = await sb
      .from('upsell_rules')
      .select('id,name,enabled')
      .eq('comercio_id', shop.comercioId)
      .order('created_at', { ascending: false })
      .limit(30);
    rows = (minimal.data || []) as Array<Record<string, unknown>>;
  } else {
    rows = (full.data || []) as Array<Record<string, unknown>>;
  }
  const { data: cats } = await sb
    .from('categorias')
    .select('id,nombre')
    .eq('comercio_id', shop.comercioId)
    .order('orden', { ascending: true })
    .limit(50);
  const categories = ((cats || []) as Array<{ id: unknown; nombre: unknown }>).map((c) => ({
    id: String(c.id),
    nombre: String(c.nombre || 'Sin nombre'),
  }));
  const { data: allProds } = await sb
    .from('productos')
    .select('id,nombre')
    .eq('comercio_id', shop.comercioId)
    .order('nombre', { ascending: true })
    .limit(80);
  const products = ((allProds || []) as Array<{ id: unknown; nombre: unknown }>).map((p) => ({
    id: String(p.id),
    nombre: String(p.nombre || 'Producto'),
  }));
  const catName = new Map(categories.map((c) => [c.id, c.nombre]));
  const prodName = new Map(products.map((p) => [p.id, p.nombre]));
  const productIds = [...new Set(rows.map((r) => r.trigger_product_id).filter(Boolean).map(String))];
  const missingTriggerIds = productIds.filter((id) => !prodName.has(id));
  if (missingTriggerIds.length) {
    const { data: prods } = await sb
      .from('productos')
      .select('id,nombre')
      .eq('comercio_id', shop.comercioId)
      .in('id', missingTriggerIds);
    for (const p of (prods || []) as Array<{ id: unknown; nombre: unknown }>) prodName.set(String(p.id), String(p.nombre || ''));
  }
  const targetCount = new Map<string, number>();
  if (rows.length) {
    const { data: targets } = await sb
      .from('upsell_rule_targets')
      .select('rule_id')
      .in('rule_id', rows.map((r) => String(r.id)));
    for (const t of (targets || []) as Array<{ rule_id: unknown }>) {
      const k = String(t.rule_id);
      targetCount.set(k, (targetCount.get(k) || 0) + 1);
    }
  }
  const currency = shop.moneda || 'USD';
  return {
    type: 'promos',
    shopName: shop.nombre,
    categories,
    products,
    rules: rows.map((r) => {
      const rawSurface = String(r.surface || 'cart');
      const surface: PromoSurface = Object.hasOwn(PROMO_SURFACE_LABEL, rawSurface) ? (rawSurface as PromoSurface) : 'cart';
      const triggerLabel =
        r.trigger_type === 'category'
          ? `Al pedir de ${catName.get(String(r.trigger_category_id)) || 'una categoría'}`
          : r.trigger_type === 'product'
            ? `Al pedir ${prodName.get(String(r.trigger_product_id)) || 'un producto'}`
            : 'En cualquier pedido';
      const conditions: string[] = [];
      const minQty = Number(r.trigger_min_qty);
      if (Number.isFinite(minQty) && minQty > 1) conditions.push(`Desde ${minQty} unidades`);
      const minCart = Number(r.min_cart_amount);
      if (r.min_cart_amount != null && Number.isFinite(minCart) && minCart > 0) conditions.push(`Carritos desde ${minCart} ${currency}`);
      if (r.order_type === 'delivery') conditions.push('Solo delivery');
      if (r.order_type === 'pickup') conditions.push('Solo retiro');
      return {
        id: String(r.id),
        name: String(r.name || 'Promo'),
        enabled: r.enabled === true,
        surfaceLabel: PROMO_SURFACE_LABEL[surface],
        triggerLabel,
        conditions,
        targets: targetCount.get(String(r.id)) || 0,
        validityLabel: 'Sin fecha de fin — activa hasta que la pauses',
      };
    }),
  };
}

export async function listPromoRules(shop: BusinessShop): Promise<BusinessToolResult> {
  if (!canManageMarketing(shop)) return { text: denied('gestionar promociones', shop) };
  const card = await buildPromosCard(shop);
  if (!card.rules.length) {
    return {
      text: `Todavía no tienes promociones en *${shop.nombre}* 🏷️\n\nCrea la primera en la tarjeta de abajo o escríbeme (ej. «crea promo 2x1 en pizzas»).`,
      card,
    };
  }
  const lines = card.rules.map(
    (r) => `• *${r.name}* — ${r.enabled ? 'activa' : 'pausada'} · ${r.surfaceLabel.toLowerCase()} · ${r.triggerLabel.toLowerCase()}`,
  );
  return {
    text: `Promos de *${shop.nombre}*:\n${lines.join(
      '\n',
    )}\n\nPausa, reactiva o elimina desde la tarjeta, o crea una nueva.`,
    card,
  };
}

/** Promo card buttons: create / pause / reactivate / delete. Re-validated here; ends in a proposal. */
export async function submitPromoAction(
  userId: string,
  shop: BusinessShop,
  raw: Record<string, unknown>,
): Promise<BusinessToolResult> {
  if (!canManageMarketing(shop)) return { text: denied('gestionar promociones', shop) };
  const sb = getServiceSupabaseClient();
  const op = String(raw.op || '');
  if (op === 'toggle' || op === 'delete') {
    const ruleId = String(raw.ruleId || '');
    const { data: hit } = await sb
      .from('upsell_rules')
      .select('id,name,enabled')
      .eq('id', ruleId)
      .eq('comercio_id', shop.comercioId)
      .maybeSingle();
    if (!hit) return { text: 'No encontré esa promoción en este negocio 🏷️', card: await buildPromosCard(shop) };
    if (op === 'delete') {
      return {
        text: `¿Eliminamos la promoción *${hit.name}*? 🗑️\n\nNo se puede deshacer.`,
        proposal: makeProposal(userId, shop, 'delete_promo_rule', { ruleId: String(hit.id), name: String(hit.name) }, `Eliminar ${hit.name}`),
      };
    }
    const enabled = raw.enabled === true;
    if ((hit.enabled === true) === enabled) {
      return { text: `*${hit.name}* ya está ${enabled ? 'activa' : 'pausada'}.`, card: await buildPromosCard(shop) };
    }
    return {
      text: enabled ? `¿Reactivamos *${hit.name}*? 🟢` : `¿Pausamos *${hit.name}*? ⏸️`,
      proposal: makeProposal(
        userId,
        shop,
        'toggle_promo_rule',
        { ruleId: String(hit.id), enabled },
        enabled ? `Activar ${hit.name}` : `Pausar ${hit.name}`,
      ),
    };
  }
  if (op === 'create') {
    const errors: string[] = [];
    const name = String(raw.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (name.length < 2 || isGenericPromoName(name)) errors.push('Ponle un nombre concreto (ej. «Combo bebida + postre»).');
    const surface = String(raw.surface || 'cart') as PromoSurface;
    if (!Object.hasOwn(PROMO_SURFACE_LABEL, surface)) errors.push('Elige dónde se muestra.');
    const categoryId = raw.categoryId ? String(raw.categoryId) : null;
    let categoryName: string | null = null;
    if (categoryId) {
      const { data: cat } = await sb
        .from('categorias')
        .select('id,nombre')
        .eq('id', categoryId)
        .eq('comercio_id', shop.comercioId)
        .maybeSingle();
      if (!cat) errors.push('Esa categoría no es de este negocio.');
      else categoryName = String(cat.nombre);
    }
    const orderTypeRaw = String(raw.orderType ?? '').trim().toLowerCase();
    const orderType =
      orderTypeRaw === 'delivery' || orderTypeRaw === 'pickup' ? orderTypeRaw : orderTypeRaw === '' || orderTypeRaw === 'any' ? null : 'invalid';
    if (orderType === 'invalid') errors.push('El tipo de pedido debe ser delivery, retiro o cualquiera.');
    const minCartAmount = cardNumber(raw.minCartAmount);
    if (raw.minCartAmount != null && String(raw.minCartAmount).trim() !== '' && (minCartAmount == null || minCartAmount < 0)) {
      errors.push('El pedido mínimo del carrito debe ser un número válido (≥ 0).');
    }
    const targetRaw = Array.isArray(raw.targetProductIds) ? raw.targetProductIds : [];
    const targetProductIds = [...new Set(targetRaw.map((id) => String(id || '').trim()).filter(Boolean))];
    if (!targetProductIds.length) errors.push('Elige al menos un producto sugerido.');
    let targetNames: string[] = [];
    if (targetProductIds.length) {
      const { data: prods } = await sb
        .from('productos')
        .select('id,nombre')
        .eq('comercio_id', shop.comercioId)
        .in('id', targetProductIds);
      const found = new Map(
        ((prods || []) as Array<{ id: unknown; nombre: unknown }>).map((p) => [String(p.id), String(p.nombre || 'Producto')]),
      );
      const missing = targetProductIds.filter((id) => !found.has(id));
      if (missing.length) errors.push('Uno o más productos sugeridos no son de este negocio.');
      targetNames = targetProductIds.map((id) => found.get(id)!).filter(Boolean);
    }
    if (errors.length) {
      return {
        text: `Revisa la promoción 🏷️\n\n${errors.map((e) => `• ${e}`).join('\n')}\n\nNo preparé ningún cambio.`,
        card: await buildPromosCard(shop),
      };
    }
    const conditions: string[] = [];
    if (minCartAmount != null && minCartAmount > 0) conditions.push(`Carritos desde ${minCartAmount} ${shop.moneda || 'USD'}`);
    if (orderType === 'delivery') conditions.push('Solo delivery');
    if (orderType === 'pickup') conditions.push('Solo retiro');
    const proposal = makeProposal(
      userId,
      shop,
      'upsert_promo_rule',
      {
        name,
        enabled: true,
        triggerType: categoryId ? 'category' : 'cart',
        ...(categoryId ? { triggerCategoryId: categoryId } : {}),
        surface,
        priority: 'normal',
        maxSuggestions: Math.min(Math.max(targetProductIds.length, 1), 6),
        ...(minCartAmount != null && minCartAmount > 0 ? { minCartAmount } : {}),
        ...(orderType ? { orderType } : {}),
        targetProductIds,
      },
      `Crear promoción ${name}`,
    );
    return {
      text: [
        `¿Creamos la promoción *${name}*? 🏷️`,
        `• Se muestra: ${PROMO_SURFACE_LABEL[surface].toLowerCase()}`,
        `• ${categoryName ? `Al pedir de ${categoryName}` : 'En cualquier pedido'}`,
        ...conditions.map((c) => `• ${c}`),
        `• Sugiere: ${targetNames.slice(0, 4).join(', ')}${targetNames.length > 4 ? ` (+${targetNames.length - 4})` : ''}`,
        '',
        'Sin fecha de fin — activa hasta que la pauses. Confirma para guardarla.',
      ].join('\n'),
      proposal,
    };
  }
  return { text: 'Esa acción de promociones no está disponible.' };
}

export async function proposeCreateProduct(
  userId: string,
  shop: BusinessShop,
  userText: string,
  hints?: { nameHint?: string; price?: number; categoryHint?: string },
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('crear productos', shop) };
  const sb = getServiceSupabaseClient();
  const precio = hints?.price ?? parsePriceFromText(userText);
  let nombre = hints?.nameHint?.trim() || extractQuotedOrName(userText);
  // "pizza margarita" style — keep food words if extract stripped too much
  if (nombre.length < 2) {
    const m = userText.match(
      /\b(?:pizza|hamburguesa|arepa|jugo|refresco|empanada|combo)\s+([a-záéíóúñ0-9 ]{2,40})/i,
    );
    if (m) nombre = `${m[0]}`.replace(/\s+/g, ' ').trim();
  }
  const { data: cats } = await sb
    .from('categorias')
    .select('id,nombre')
    .eq('comercio_id', shop.comercioId)
    .order('orden', { ascending: true })
    .limit(50);
  const catList = ((cats || []) as Array<{ id: unknown; nombre: unknown }>).map((c) => ({
    id: String(c.id),
    nombre: String(c.nombre || 'Sin nombre'),
  }));
  const formCard = (values: Partial<ProductFormValues>): ProductFormCard => ({
    type: 'product_form',
    mode: 'create',
    currency: shop.moneda || 'USD',
    categories: catList,
    values: {
      nombre: values.nombre ?? '',
      precio: values.precio ?? null,
      categoriaId: values.categoriaId ?? catList[0]?.id ?? null,
      descripcion: values.descripcion ?? '',
      precioComparacion: null,
    },
  });
  if (nombre.length < 2) {
    return {
      text: `¿Cómo se llama el producto y a cuánto? 🍽️\n\nLlena la ficha de abajo o escríbeme: “Agrégame una pizza margarita a 8”.`,
      card: formCard({ precio: precio ?? null }),
    };
  }
  if (precio == null || !(precio > 0)) {
    return {
      text: `*${nombre}* — ¿a qué precio lo dejamos? Complétalo en la ficha de abajo (o escribe “a 8”).`,
      card: formCard({ nombre }),
    };
  }
  // Respect explicit "en <categoría>" when the merchant names an existing category.
  let chosenCat = catList[0] ?? null;
  const catMention =
    hints?.categoryHint ||
    userText.match(
      /\ben\s+(?:la\s+categor[ií]a\s+)?([a-záéíóúñü0-9][a-záéíóúñü0-9 ]{1,40}?)(?:\s+(?:a|por|precio|de)\s+\$?\s*\d[\d.,]*.*)?\s*$/i,
    )?.[1];
  if (catMention) {
    const wanted = foldText(catMention.trim());
    const matched = catList.find(
      (c) => foldText(c.nombre) === wanted || foldText(c.nombre).includes(wanted),
    );
    if (matched) {
      chosenCat = matched;
      // Never leave "en <categoría>" inside the product name, wherever it appeared.
      const esc = catMention.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      nombre = nombre
        .replace(new RegExp(`\\s*\\ben\\s+(?:la\\s+)?(?:categor[ií]a\\s+)?${esc}\\b`, 'i'), ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }
  if (nombre.length < 2) {
    return {
      text: `¿Cómo se llama el producto nuevo? 🍽️\n\nEscríbelo en la ficha de abajo.`,
      card: formCard({ precio, categoriaId: chosenCat?.id ?? null }),
    };
  }
  const categoriaId = chosenCat?.id ? String(chosenCat.id) : null;
  const catName = chosenCat?.nombre ? String(chosenCat.nombre) : 'sin categoría';
  // Form only — no confirm token until "Revisar cambios" (submitProductForm).
  // Otherwise Confirmar would save the stale token and drop edits made on the card.
  return {
    text: `¿Creamos este producto? 🍽️\n\n• *${nombre}*\n• Precio: *${precio}*${
      shop.moneda ? ` ${shop.moneda}` : ''
    }\n• Categoría: *${catName}*\n\nRevisa la ficha de abajo (puedes agregar descripción o precio tachado) y toca *Revisar cambios*.`,
    card: formCard({ nombre, precio, categoriaId }),
  };
}

export async function proposeDeleteProduct(
  userId: string,
  shop: BusinessShop,
  productHint: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('eliminar productos', shop) };
  const { wantsMassProductDelete } = await import('./intents');
  if (wantsMassProductDelete(productHint)) {
    return {
      text: [
        'No puedo borrar *todos* los productos de un golpe 🛑',
        '',
        'Si quieres quitar *uno*, dime el nombre (ej. “borra la Campesina”) y te pido confirmación.',
        'Para vaciar el menú entero usa el panel con cuidado — aquí no hay borrado masivo.',
      ].join('\n'),
    };
  }
  const cfg = getBusinessAssistantRuntimeConfig();
  const sb = getServiceSupabaseClient();
  const { data: products } = await sb
    .from('productos')
    .select('id,nombre,precio,disponible')
    .eq('comercio_id', shop.comercioId)
    .order('nombre')
    .limit(Math.max(cfg.maxProductsSample, 300));
  const cleaned = productHint
    .replace(
      /\b(elimina(r)?|borra(r)?|quita(r)?|el|la|los|las|producto|plato)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!products?.length) return { text: NO_PRODUCTS_TEXT };
  const match = productNameWords(cleaned || productHint).length
    ? resolveProductMatch(products, cleaned || productHint)
    : ({ status: 'none' } as const);
async function loadCatsForPicker(comercioId: string) {
  const sb = getServiceSupabaseClient();
  const { data } = await sb
    .from('categorias')
    .select('id, nombre, imagen_url')
    .eq('comercio_id', comercioId)
    .order('nombre', { ascending: true })
    .limit(60);
  return (data || []) as Array<{ id: unknown; nombre: unknown; imagen_url?: unknown }>;
}

  if (match.status === 'ambiguous') {
    const cats = await loadCatsForPicker(shop.comercioId);
    return {
      text: `Varios productos parecidos 👀\n${match.candidates
        .map((p) => `• ${p.nombre}`)
        .join('\n')}\n\nTócalo en tu menú aquí abajo o escribe el nombre exacto.`,
      productsSample: productChips(match.candidates),
      menuView: buildMenuView(shop, cats, match.candidates, {
        promptPrefix: 'Eliminar producto ',
        label: 'Toca el producto para quitarlo del menú',
      }),
    };
  }
  if (match.status !== 'exact') {
    const cats = await loadCatsForPicker(shop.comercioId);
    return {
      text: whichProductText('¿De cuál producto? Lo quito del menú 🗑️\n\nTócalo en tu menú aquí abajo o escríbeme el nombre.', cleaned || productHint),
      productsSample: productChips(products),
      menuView: buildMenuView(shop, cats, products, {
        promptPrefix: 'Eliminar producto ',
        label: 'Toca el producto para quitarlo del menú',
      }),
    };
  }
  const p = match.product;
  const proposal = makeProposal(
    userId,
    shop,
    'delete_product',
    { productId: String(p.id), productName: String(p.nombre) },
    `Eliminar ${p.nombre}`,
  );
  return {
    text: `¿Eliminamos *${p.nombre}* del menú? 🗑️\n\nEsto no se puede deshacer desde aquí. Confirma para borrar.`,
    proposal,
  };
}

export async function proposeCreateCategory(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('crear categorías', shop) };
  const nombre = extractQuotedOrName(userText) || userText.replace(/.*categor[ií]a\s*/i, '').trim();
  if (nombre.length < 2) {
    return { text: `¿Cómo se llama la categoría? (ej. “crea categoría Postres”)` };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'create_category',
    { nombre },
    `Crear categoría ${nombre}`,
  );
  return {
    text: `¿Creamos la categoría *${nombre}*? 📂\n\nConfirma y la agrego.`,
    proposal,
  };
}

export async function proposeDeleteCategory(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('eliminar categorías', shop) };
  const sb = getServiceSupabaseClient();
  const hint =
    userText
      .replace(
        /\b(elimina(r)?|borra(r)?|quita(r)?|la|el|las|los|categoria|categoría|categorias|categorías)\b/gi,
        ' ',
      )
      .replace(/\s+/g, ' ')
      .trim() || extractQuotedOrName(userText);
  const { data: cats } = await sb
    .from('categorias')
    .select('id,nombre')
    .eq('comercio_id', shop.comercioId)
    .limit(40);
  const folded = hint.toLowerCase();
  const hit =
    (cats || []).find((c) => String(c.nombre).toLowerCase() === folded) ||
    (cats || []).find((c) => String(c.nombre).toLowerCase().includes(folded));
  if (!hit) return { text: `No encontré esa categoría 📂` };
  const proposal = makeProposal(
    userId,
    shop,
    'delete_category',
    { categoryId: String(hit.id), nombre: String(hit.nombre) },
    `Eliminar categoría ${hit.nombre}`,
  );
  return {
    text: `¿Eliminamos la categoría *${hit.nombre}*? Solo si no tiene productos.`,
    proposal,
  };
}

function extractRenamePair(text: string): { from?: string; to?: string } {
  const m =
    text.match(
      /\b(?:renombra|cambia(?:r)?(?:\s+el)?\s+nombre(?:\s+de)?|modifica(?:r)?)\s+(?:la\s+)?(?:categor[ií]a\s+)?(.+?)\s+(?:a|por|como)\s+(.+)$/i,
    ) ||
    text.match(/\b(?:pasa|deja)\s+(.+?)\s+(?:a|como)\s+["']?([^"']+)["']?\s*$/i);
  if (!m) return {};
  return {
    from: m[1]?.replace(/\b(producto|categor[ií]a)\b/gi, '').trim(),
    to: m[2]?.trim().replace(/[.“"']+$/g, ''),
  };
}

/** Ficha del producto: lo que el panel permite editar (nombre, descripción, precio, precio tachado,
 * categoría, disponible). Una sola propuesta con todos los cambios y su confirmación. */
export type ProductEditHint = {
  productHint?: string;
  newName?: string;
  description?: string;
  category?: string;
  compareAtPrice?: number;
  price?: number;
  available?: boolean;
};

/**
 * A list of dishes ("A, B y C"): every part must match exactly one product, else null (the caller
 * falls back to asking which product). Distinct products only, at most 20.
 */
function resolveProductList<T extends ProductRow>(products: T[], hint: string): T[] | null {
  const parts = hint
    .split(/\s*,\s*|\s+y\s+|\s+e\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 2 || parts.length > 20) return null;
  const out: T[] = [];
  for (const part of parts) {
    const m = resolveProductMatch(products, part);
    if (m.status !== 'exact') return null;
    const prod = m.product as unknown as T;
    if (!out.some((x) => String(x.id) === String(prod.id))) out.push(prod);
  }
  return out.length >= 2 ? out : null;
}

function clipText(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

export async function proposeUpdateProduct(
  userId: string,
  shop: BusinessShop,
  userText: string,
  hint?: ProductEditHint,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('modificar productos', shop) };
  const cfg = getBusinessAssistantRuntimeConfig();
  const sb = getServiceSupabaseClient();
  const pair = extractRenamePair(userText);
  const productHint = hint?.productHint || pair.from || extractQuotedOrName(userText);
  const { data: products } = await sb
    .from('productos')
    .select('id,nombre,precio,disponible,descripcion,categoria_id,precio_comparacion')
    .eq('comercio_id', shop.comercioId)
    .order('nombre')
    .limit(Math.max(cfg.maxProductsSample, 300));
  if (!products?.length) return { text: NO_PRODUCTS_TEXT };
  const match = productNameWords(productHint).length
    ? resolveProductMatch(products, productHint)
    : ({ status: 'none' } as const);
  // "mueve A, B y C a Boxes": a list of dishes, each of which must match exactly one product.
  const wholeNameIsOneDish =
    match.status === 'exact' && foldText(String(match.product.nombre)) === foldText(productHint);
  const looksLikeDishList =
    Boolean(hint?.category) &&
    !wholeNameIsOneDish &&
    /\s*,\s*|\s+y\s+|\s+e\s+/i.test(productHint);
  const bulk = looksLikeDishList ? resolveProductList(products, productHint) : null;
  // Partial list (one dish known, another missing) → ask, never edit only the matched part.
  if (looksLikeDishList && !bulk) {
    return {
      text: whichProductText(
        'Para mover varios platos necesito que *cada* nombre coincida con uno del menú. Revisa la lista o tócalos abajo ✏️',
        productHint,
      ),
      productsSample: productChips(products),
    };
  }
  if (!bulk && match.status === 'ambiguous') {
    const sb = getServiceSupabaseClient();
    const { data: cats } = await sb
      .from('categorias')
      .select('id, nombre, imagen_url')
      .eq('comercio_id', shop.comercioId)
      .order('nombre', { ascending: true })
      .limit(60);
    return {
      text: `Varios productos parecidos 👀\n${match.candidates
        .map((p) => `• ${p.nombre}`)
        .join('\n')}\n\nTócalo en tu menú aquí abajo o escribe el nombre exacto.`,
      productsSample: productChips(match.candidates),
      menuView: buildMenuView(
        shop,
        (cats || []) as Array<{ id: unknown; nombre: unknown; imagen_url?: unknown }>,
        match.candidates,
        { promptPrefix: 'Editar producto ', label: 'Toca el producto para editarlo' },
      ),
    };
  }
  if (!bulk && match.status !== 'exact') {
    const sb = getServiceSupabaseClient();
    const { data: cats } = await sb
      .from('categorias')
      .select('id, nombre, imagen_url')
      .eq('comercio_id', shop.comercioId)
      .order('nombre', { ascending: true })
      .limit(60);
    return {
      text: whichProductText('¿De cuál producto? Dime cuál quieres editar ✏️\n\nTócalo en tu menú aquí abajo o escríbeme el nombre.', productHint),
      productsSample: productChips(products),
      menuView: buildMenuView(
        shop,
        (cats || []) as Array<{ id: unknown; nombre: unknown; imagen_url?: unknown }>,
        products,
        { promptPrefix: 'Editar producto ', label: 'Toca el producto para editarlo' },
      ),
    };
  }
  const p = bulk ? bulk[0]! : (match as Extract<typeof match, { status: 'exact' }>).product;
  const moneda = shop.moneda ? ` ${shop.moneda}` : '';

  const newName = (hint?.newName || pair.to || '').trim();
  const description =
    typeof hint?.description === 'string' ? hint.description.trim().slice(0, 1000) : undefined;
  const categoryWanted = (hint?.category || '').trim();
  const compareAt =
    typeof hint?.compareAtPrice === 'number' && Number.isFinite(hint.compareAtPrice) && hint.compareAtPrice >= 0
      ? hint.compareAtPrice
      : undefined;
  const price =
    typeof hint?.price === 'number' && Number.isFinite(hint.price) && hint.price >= 0 ? hint.price : undefined;

  let targetCategory: { id: string; nombre: string } | null = null;
  const { data: catRows } = await sb
    .from('categorias')
    .select('id,nombre')
    .eq('comercio_id', shop.comercioId)
    .order('orden', { ascending: true })
    .limit(60);
  const categories: Array<{ id: string; nombre: string }> = (catRows || []).map((c) => ({
    id: String(c.id),
    nombre: String(c.nombre),
  }));
  if (categoryWanted) {
    const wanted = foldText(categoryWanted);
    const exact = categories.filter((c) => foldText(c.nombre) === wanted);
    const hits = exact.length
      ? exact
      : categories.filter((c) => {
          const name = foldText(c.nombre);
          return name.includes(wanted) || (wanted.length >= 4 && wanted.includes(name));
        });
    if (hits.length === 0) {
      const names = categories.map((c) => c.nombre).join(', ') || '—';
      return {
        text: `No encontré la categoría *${categoryWanted}* 📂\n\nTus categorías son: ${names}.\n\nSi es nueva, primero dime “crea la categoría ${categoryWanted}” y luego los movemos.`,
      };
    }
    if (hits.length > 1) {
      return {
        text: `Varias categorías parecidas:\n${hits.map((c) => `• ${c.nombre}`).join('\n')}\n\n¿A cuál la movemos?`,
      };
    }
    targetCategory = hits[0]!;
  }

  if (bulk) {
    if (!targetCategory) return { text: `¿A qué categoría los movemos? 📂` };
    const moving = bulk.filter((x) => String(x.categoria_id ?? '') !== targetCategory!.id);
    if (!moving.length) return { text: `Todos esos ya están en *${targetCategory.nombre}* 👌` };
    const names = moving.map((x) => String(x.nombre));
    const proposal = makeProposal(
      userId,
      shop,
      'update_product',
      {
        productIds: moving.map((x) => String(x.id)),
        productName: names.join(', '),
        categoriaId: targetCategory.id,
      },
      `Mover ${names.join(', ')} → ${targetCategory.nombre}`,
    );
    return {
      text: `¿Movemos ${moving.length} productos a *${targetCategory.nombre}*? 📂\n\n${names.map((n) => `• ${n}`).join('\n')}\n\nConfirma y los actualizo.`,
      proposal,
    };
  }

  const data: Record<string, unknown> = {
    productId: String(p.id),
    productName: String(p.nombre),
  };
  const lines: string[] = [];

  if (newName.length >= 2 && newName !== String(p.nombre)) {
    data.nombre = newName;
    lines.push(`Nombre: *${p.nombre}* → *${newName}*`);
  }
  if (description !== undefined && description !== String(p.descripcion ?? '').trim()) {
    data.descripcion = description;
    lines.push(
      description ? `Descripción: «${clipText(description, 140)}»` : 'Descripción: quedará vacía',
    );
  }
  if (price !== undefined && price !== Number(p.precio)) {
    data.precio = price;
    lines.push(`Precio: *${p.precio ?? '—'}* → *${price}*${moneda}`);
  }
  if (compareAt !== undefined) {
    data.precioComparacion = compareAt;
    lines.push(`Precio tachado: *${compareAt}*${moneda}`);
  }
  if (targetCategory && targetCategory.id !== String(p.categoria_id ?? '')) {
    const current =
      categories.find((c) => c.id === String(p.categoria_id ?? ''))?.nombre ?? 'sin categoría';
    data.categoriaId = targetCategory.id;
    lines.push(`Categoría: ${current} → *${targetCategory.nombre}*`);
  }
  if (typeof hint?.available === 'boolean' && hint.available !== (p.disponible !== false)) {
    data.disponible = hint.available;
    lines.push(`Disponible: ${hint.available ? 'sí' : 'no (agotado)'}`);
  }

  const num = (v: unknown) => {
    const n = Number(v);
    return v != null && Number.isFinite(n) ? n : null;
  };
  const editCard: ProductFormCard = {
    type: 'product_form',
    mode: 'edit',
    productId: String(p.id),
    currency: shop.moneda || 'USD',
    categories,
    values: {
      nombre: String(data.nombre ?? p.nombre ?? ''),
      precio: num(data.precio ?? p.precio),
      categoriaId: (data.categoriaId as string | undefined) ?? (p.categoria_id ? String(p.categoria_id) : null),
      descripcion: String(data.descripcion ?? p.descripcion ?? ''),
      precioComparacion: num(data.precioComparacion ?? (p as { precio_comparacion?: unknown }).precio_comparacion),
    },
  };

  if (lines.length === 0) {
    if (/\b(renombra|renombrar|cambia(r)? (el )?nombre)\b/i.test(userText)) {
      return { text: `*${p.nombre}* — ¿cómo quieres que se llame ahora? Escríbelo en la ficha de abajo.`, card: editCard };
    }
    return {
      text: `*${p.nombre}* — ¿qué le cambiamos? Edita la ficha de abajo y toca *Revisar cambios*.`,
      card: editCard,
    };
  }

  const onlyRename = lines.length === 1 && data.nombre !== undefined;
  // Availability is not on the product form — keep a confirm token for those turns.
  // For form fields, skip the token until "Revisar cambios" so card edits are not lost.
  if (data.disponible !== undefined) {
    const proposal = makeProposal(
      userId,
      shop,
      'update_product',
      data,
      `Editar ${String(p.nombre)}: ${lines.map((l) => l.replace(/\*/g, '')).join(' · ')}`,
    );
    return {
      text: `¿Hacemos estos cambios en *${p.nombre}*? ✏️\n\n${lines.map((l) => `• ${l}`).join('\n')}\n\nConfirma y lo actualizo.`,
      proposal,
      card: editCard,
    };
  }
  return {
    text: onlyRename
      ? `¿Renombramos *${p.nombre}* a *${newName}*? ✏️\n\nRevisa la ficha y toca *Revisar cambios*.`
      : `Preparé estos cambios en *${p.nombre}* ✏️\n\n${lines.map((l) => `• ${l}`).join('\n')}\n\nRevisa la ficha de abajo y toca *Revisar cambios*.`,
    card: editCard,
  };
}

/** Card inputs arrive as strings (“35,5”) or numbers; null when empty or not a number. */
function cardNumber(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseLocaleNumber(String(v)) ?? Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/**
 * Structured submit from the product form card. Validates every field server-side and
 * returns a fresh confirm proposal (never writes directly).
 */
export async function submitProductForm(
  userId: string,
  shop: BusinessShop,
  raw: Record<string, unknown>,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('modificar productos', shop) };
  const sb = getServiceSupabaseClient();
  const mode = raw.mode === 'edit' ? 'edit' : 'create';
  const nombre = String(raw.nombre ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const descripcion = String(raw.descripcion ?? '').trim().slice(0, 1000);
  const toNum = cardNumber;
  const precio = toNum(raw.precio);
  const precioComparacion = toNum(raw.precioComparacion);
  const categoriaIdRaw = raw.categoriaId ? String(raw.categoriaId) : null;

  const { data: catRows } = await sb
    .from('categorias')
    .select('id,nombre')
    .eq('comercio_id', shop.comercioId)
    .order('orden', { ascending: true })
    .limit(60);
  const categories = (catRows || []).map((c) => ({ id: String(c.id), nombre: String(c.nombre) }));
  const cat = categoriaIdRaw ? categories.find((c) => c.id === categoriaIdRaw) ?? null : null;
  const moneda = shop.moneda ? ` ${shop.moneda}` : '';

  const errors: string[] = [];
  if (nombre.length < 2) errors.push('El *nombre* necesita al menos 2 letras.');
  if (precio == null || !(precio > 0)) errors.push('El *precio* tiene que ser mayor que 0.');
  if (categoriaIdRaw && !cat) errors.push('Esa *categoría* no existe en tu menú.');
  if (precioComparacion != null && precio != null && precioComparacion > 0 && precioComparacion <= precio) {
    errors.push('El *precio tachado* debe ser mayor que el precio (o déjalo vacío).');
  }
  const card: ProductFormCard = {
    type: 'product_form',
    mode,
    ...(mode === 'edit' && raw.productId ? { productId: String(raw.productId) } : {}),
    currency: shop.moneda || 'USD',
    categories,
    values: { nombre, precio, categoriaId: cat?.id ?? null, descripcion, precioComparacion },
  };
  if (errors.length) {
    return { text: `Revisa la ficha antes de seguir ✏️\n\n${errors.map((e) => `• ${e}`).join('\n')}`, card };
  }

  if (mode === 'create') {
    const data: Record<string, unknown> = { nombre, precio, categoriaId: cat?.id ?? null };
    if (descripcion) data.descripcion = descripcion;
    if (precioComparacion != null && precioComparacion > 0) data.precioComparacion = precioComparacion;
    const proposal = makeProposal(userId, shop, 'create_product', data, `Crear producto ${nombre} a ${precio}${moneda}`);
    return {
      text: `¿Creamos este producto? 🍽️\n\n• *${nombre}*\n• Precio: *${precio}*${moneda}\n• Categoría: *${cat?.nombre ?? 'sin categoría'}*${
        descripcion ? `\n• Descripción: «${clipText(descripcion, 140)}»` : ''
      }${
        precioComparacion != null && precioComparacion > 0
          ? `\n• Precio tachado: *${precioComparacion}*${moneda}`
          : ''
      }\n\nConfirma y lo guardo ✅`,
      proposal,
      card,
    };
  }

  const productId = String(raw.productId ?? '');
  const { data: p } = await sb
    .from('productos')
    .select('id,nombre,precio,descripcion,categoria_id,precio_comparacion')
    .eq('id', productId)
    .eq('comercio_id', shop.comercioId)
    .maybeSingle();
  if (!p) return { text: 'No encontré ese producto en tu menú 🤔 Pídemelo otra vez por su nombre.' };
  const data: Record<string, unknown> = { productId: String(p.id), productName: String(p.nombre) };
  const lines: string[] = [];
  if (nombre !== String(p.nombre)) {
    data.nombre = nombre;
    lines.push(`Nombre: *${p.nombre}* → *${nombre}*`);
  }
  if (precio !== toNum(p.precio)) {
    data.precio = precio;
    lines.push(`Precio: *${p.precio ?? '—'}* → *${precio}*${moneda}`);
  }
  if ((cat?.id ?? null) !== (p.categoria_id ? String(p.categoria_id) : null) && cat) {
    data.categoriaId = cat.id;
    lines.push(`Categoría → *${cat.nombre}*`);
  }
  if (descripcion !== String(p.descripcion ?? '').trim()) {
    data.descripcion = descripcion;
    lines.push(descripcion ? `Descripción: «${clipText(descripcion, 140)}»` : 'Descripción: quedará vacía');
  }
  const prevCompare = toNum(p.precio_comparacion);
  if ((precioComparacion ?? 0) !== (prevCompare ?? 0)) {
    data.precioComparacion = precioComparacion ?? 0;
    lines.push(precioComparacion ? `Precio tachado: *${precioComparacion}*${moneda}` : 'Precio tachado: se quita');
  }
  if (!lines.length) return { text: `No cambiaste nada en *${p.nombre}* 👌`, card };
  const plain = lines.map((l) => l.replace(/\*/g, ''));
  const proposal = makeProposal(userId, shop, 'update_product', data, `Editar ${String(p.nombre)}: ${plain.join(' · ')}`);
  return {
    text: `¿Hacemos estos cambios en *${p.nombre}*? ✏️\n\n${lines.map((l) => `• ${l}`).join('\n')}\n\nConfirma y lo actualizo.`,
    proposal,
    card,
  };
}

/** Rename category — confirmation required. */
export async function proposeUpdateCategory(
  userId: string,
  shop: BusinessShop,
  userText: string,
  hint?: { categoryHint?: string; newName?: string },
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('modificar categorías', shop) };
  const sb = getServiceSupabaseClient();
  const pair = extractRenamePair(userText);
  const categoryHint = hint?.categoryHint || pair.from || extractQuotedOrName(userText);
  const { data: cats } = await sb
    .from('categorias')
    .select('id,nombre')
    .eq('comercio_id', shop.comercioId)
    .limit(40);
  const folded = categoryHint.toLowerCase();
  const hits = (cats || []).filter(
    (c) =>
      String(c.nombre).toLowerCase() === folded ||
      String(c.nombre).toLowerCase().includes(folded),
  );
  if (hits.length > 1) {
    return {
      text: `Varias categorías parecidas:\n${hits
        .map((c) => `• ${c.nombre}`)
        .join('\n')}\n\n¿Cuál renombramos?`,
    };
  }
  const hit = hits[0];
  if (!hit) return { text: `No encontré esa categoría 📂` };
  const newName = (hint?.newName || pair.to || '').trim();
  if (newName.length < 2) {
    return { text: `*${hit.nombre}* — ¿cómo quieres que se llame ahora?` };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'update_category',
    {
      categoryId: String(hit.id),
      previousName: String(hit.nombre),
      nombre: newName,
    },
    `Renombrar categoría ${hit.nombre} → ${newName}`,
  );
  return {
    text: `¿Renombramos la categoría *${hit.nombre}* a *${newName}*? Confirma.`,
    proposal,
  };
}

export async function proposeSetTasa(
  userId: string,
  shop: BusinessShop,
  userText: string,
  hint?: { value?: number | null; currency?: string | null },
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('cambiar la tasa', shop) };
  // Safety net: conversion / scale phrases never take the raw literal as the new rate (E94/B01–B04).
  if (looksLikeFxConversion(userText)) {
    return {
      text: 'Eso suena a *convertir* un monto con la tasa actual, no a cambiarla. Pregúntame p. ej. “10 dólares en pesos cuánto es” y te hago la cuenta sin tocar la tasa.',
    };
  }
  if (parseFxRateScale(userText) && hint?.value == null) {
    return {
      text: 'Para *multiplicar/dividir* la tasa dime p. ej. “multiplica la tasa por 2” y te propongo el valor calculado (no uso el 2 como tasa nueva).',
    };
  }
  const fx = await loadShopFx(shop.comercioId);
  if (!fx) return { text: 'No pude leer la configuración de tasas de tu negocio. Intenta de nuevo en un momento 🙏' };

  // Nuclear: "N dólares" in the utterance is an amount, never the new rate value.
  const rawValue = hint?.value ?? extractFxValue(userText);
  if (
    rawValue != null &&
    /\d[\d.,]*\s*(dolares?|usd|dollars?)\b/i.test(
      userText.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    ) &&
    !/\b(tasa\s+(a|en)|recib|pon(er)?\s+la\s+tasa)\b/i.test(
      userText.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    )
  ) {
    return {
      text: `Eso parece *convertir ${rawValue} dólares*, no cambiar la tasa.\n\n${describeFx(fx)}\n\nSi sí quieres cambiar la tasa, dime p. ej. “pesos a 4.000”.`,
    };
  }
  const value = rawValue;
  const requested = normalizeCurrency(hint?.currency) || detectFxCurrency(userText, fx.primary);

  if (value == null) {
    const options = rateCurrencies(fx);
    if (!options.length) {
      return {
        text: `Tu menú solo muestra precios en *${fx.primary}*, así que no hay una tasa que cambiar.\n\nSi quieres mostrar también otra moneda (pesos, bolívares…), dime cuál y te explico cómo activarla.`,
      };
    }
    // Never show a bare number like “3200 (USD)” — always the pair “1 USD = N COP/VES”.
    return {
      text: `💱 Estas son tus tasas ahora:\n${describeFx(fx)}\n\nDime el nuevo valor con la moneda, por ejemplo: “${
        options.includes('VES')
          ? 'bolívares a 1.200'
          : options[0] === 'COP'
            ? 'pesos a 4.000'
            : `${options[0]!.toLowerCase()} a 40`
      }”.`,
    };
  }

  const target = resolveFxTarget(fx, requested);
  if (target.ok === false) {
    if (target.reason === 'ambiguous') {
      return {
        text: `¿La tasa de cuál moneda cambiamos a *${formatRate(value)}*? Tienes: ${target.options.map(currencyLabel).join(' y ')}.`,
      };
    }
    if (target.reason === 'not_enabled') {
      return {
        text: `Tu menú no cobra en ${requested ? currencyLabel(requested) : 'esa moneda'} todavía, así que primero hay que activarla en *Configuración → Tasas y cobros*. Monedas activas: ${fx.currencies.map(currencyLabel).join(', ')}.`,
      };
    }
    return {
      text: `Tu menú solo muestra precios en *${fx.primary}*, así que no hay una tasa que cambiar. Si quieres mostrar otra moneda, dime cuál.`,
    };
  }

  const currency = target.currency;
  const previous = fx.rates[currency] ?? null;
  if (previous != null && Math.abs(previous - value) < 1e-9) {
    return { text: `La tasa de ${currencyLabel(currency)} ya está en *${rateSentence(fx.primary, currency, value)}* ✅ No hay nada que cambiar.` };
  }
  const ratio = previous != null ? value / previous : 1;
  const warn =
    ratio > 3 || ratio < 1 / 3
      ? `\n\n⚠️ Ojo: es un cambio muy grande (antes *${formatRate(previous!)}*). Confírmalo solo si es correcto.`
      : '';
  const proposal = makeProposal(
    userId,
    shop,
    'set_tasa',
    { value, currency, primary: fx.primary, previous },
    `Tasa ${currency}: ${previous != null ? formatRate(previous) : '—'} → ${formatRate(value)}`,
  );
  return {
    text: `¿Cambiamos la tasa de ${currencyLabel(currency)}?\n\n• Antes: ${previous != null ? `*${rateSentence(fx.primary, currency, previous)}*` : 'sin tasa'}\n• Nueva: *${rateSentence(fx.primary, currency, value)}* (manual)${warn}\n\nConfirma abajo y la aplico en tu menú y checkout 💱`,
    proposal,
  };
}

export async function proposeOrderStatus(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageOrders(shop)) return { text: denied('cambiar pedidos', shop) };
  const next = parseTargetOrderStatus(userText);
  if (!next) {
    return {
      text: `¿A qué estado lo pasamos? 🧾\n\nPuedo: *confirmado*, *en camino/despachado*, *entregado* o *cancelado*.`,
    };
  }
  const sb = getServiceSupabaseClient();
  const codeMatch = userText.match(
    /\b(?:pedido|orden|#)\s*([a-z0-9-]{4,}|[0-9]{1,8})\b/i,
  );
  const hint = codeMatch?.[1] || '';
  let rows: Array<Record<string, unknown>> = [];
  {
    const full = await sb
      .from('pedidos')
      .select('id,estado,codigo_orden,nombre_cliente,cliente_nombre,detalles,created_at,archived_at')
      .eq('comercio_id', shop.comercioId)
      .order('created_at', { ascending: false })
      .limit(20);
    if (full.error) {
      const minimal = await sb
        .from('pedidos')
        .select('id,estado,nombre_cliente,cliente_nombre,detalles,created_at')
        .eq('comercio_id', shop.comercioId)
        .order('created_at', { ascending: false })
        .limit(20);
      rows = (minimal.data || []) as Array<Record<string, unknown>>;
    } else {
      rows = ((full.data || []) as Array<Record<string, unknown>>).filter(
        (r) => r.archived_at == null,
      );
    }
  }
  let order =
    rows.find((r) => {
      if (!hint) return false;
      const h = hint.toLowerCase();
      const detalles =
        r.detalles && typeof r.detalles === 'object'
          ? (r.detalles as Record<string, unknown>)
          : {};
      return (
        String(r.codigo_orden || '')
          .toLowerCase()
          .includes(h) ||
        String(r.id).startsWith(h) ||
        String(r.nombre_cliente || '')
          .toLowerCase()
          .includes(h) ||
        String(r.cliente_nombre || '')
          .toLowerCase()
          .includes(h) ||
        String(detalles.order_id || '')
          .toLowerCase()
          .includes(h)
      );
    }) || null;
  if (!order && rows.length === 1) order = rows[0]!;
  if (!order && next !== 'pendiente') {
    order =
      rows.find((r) => {
        const from = normalizeOrderStatus(String(r.estado || ''));
        return canTransitionOrderStatus(from, next);
      }) || null;
  }
  if (!order) {
    return {
      text: `No identifiqué el pedido 🙈\n\nDime el número/código o mira *pedidos pendientes*.`,
    };
  }
  return proposeOrderTransition(userId, shop, order, next);
}

function proposeOrderTransition(
  userId: string,
  shop: BusinessShop,
  order: Record<string, unknown>,
  next: CanonicalOrderStatus,
): BusinessToolResult {
  const from = normalizeOrderStatus(String(order.estado || ''));
  if (!canTransitionOrderStatus(from, next)) {
    return {
      text: `No puedo pasar de *${orderStatusLabel(from)}* a *${orderStatusLabel(
        next,
      )}* — no es una transición válida.`,
    };
  }
  const who = String(
    order.nombre_cliente || order.cliente_nombre || order.codigo_orden || order.id,
  ).slice(0, 40);
  const proposal = makeProposal(
    userId,
    shop,
    'set_order_status',
    { orderId: String(order.id), nextStatus: next, fromStatus: from },
    `Pedido ${who}: ${from} → ${next}`,
  );
  return {
    text: `¿Pasamos el pedido de *${who}* de *${orderStatusLabel(from)}* → *${orderStatusLabel(
      next,
    )}*? 🧾\n\nConfirma y lo actualizo.`,
    proposal,
  };
}

/** Status button on the order detail card: re-reads the order in this shop, then proposes. */
export async function submitOrderStatus(
  userId: string,
  shop: BusinessShop,
  raw: Record<string, unknown>,
): Promise<BusinessToolResult> {
  if (!canManageOrders(shop)) return { text: denied('cambiar pedidos', shop) };
  const orderId = String(raw.orderId ?? '').trim();
  const valid: CanonicalOrderStatus[] = ['pendiente', 'confirmado', 'en_camino', 'entregado', 'cancelado'];
  const next = valid.includes(raw.nextStatus as CanonicalOrderStatus) ? (raw.nextStatus as CanonicalOrderStatus) : null;
  if (!orderId || !next) return { text: 'No identifiqué el pedido o el estado nuevo 🙈' };
  const sb = getServiceSupabaseClient();
  const { data: order } = await sb
    .from('pedidos')
    .select('id,estado,nombre_cliente,detalles,archived_at')
    .eq('id', orderId)
    .eq('comercio_id', shop.comercioId)
    .maybeSingle();
  if (!order || order.archived_at != null) {
    return { text: 'No encontré ese pedido en este negocio 🙈\n\nEscribe *pedidos* para ver la lista.' };
  }
  if (isWhatsappManualOrder(order.detalles)) {
    return { text: 'Ese pedido se gestiona por WhatsApp; su estado no se cambia desde aquí.' };
  }
  return proposeOrderTransition(userId, shop, order as Record<string, unknown>, next);
}

export async function listPaymentMethods(shop: BusinessShop): Promise<BusinessToolResult> {
  const sb = getServiceSupabaseClient();
  const { data, error } = await sb
    .from('metodos_pago')
    .select('id,nombre,tipo,descripcion,detalles')
    .eq('comercio_id', shop.comercioId)
    .order('nombre')
    .limit(30);
  if (error) return { text: `No pude leer los métodos de pago 😅 (${error.message})` };
  if (!data?.length) return { text: `Aún no hay métodos de pago en *${shop.nombre}* 💳` };
  const paymentsView = buildPaymentsView(shop.nombre, data, shop.moneda);
  return { text: paymentsSummaryText(paymentsView), paymentsView };
}

export async function proposeUpsertPayment(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('gestionar pagos', shop) };
  const t = userText.toLowerCase();
  const currency = (shop.moneda || 'USD').toLowerCase();
  const sb = getServiceSupabaseClient();
  const { data: existing } = await sb
    .from('metodos_pago')
    .select('id,tipo,nombre,descripcion,detalles')
    .eq('comercio_id', shop.comercioId)
    .limit(40);

  // Flutter BusinessSetupScreen._syncPaymentMethods tipo encoding.
  let nombre = 'Pago digital';
  let tipo = `transferencia__${currency}__1`;
  let detalles: string | null = null;
  let descripcion: string | null = 'Cuenta de pago digital';

  if (/\bzelle\b/.test(t)) {
    nombre = 'Pago digital: Zelle';
    const email = userText.match(/[\w.+-]+@[\w.-]+\.\w+/);
    detalles = JSON.stringify({
      name: 'Zelle',
      fields: email
        ? [{ type: 'correo', label: 'Correo', value: email[0] }]
        : [{ type: 'nota', label: 'Nota', value: 'Completar datos en panel si falta correo' }],
    });
    const transferCount = (existing || []).filter((m) =>
      String(m.tipo || '')
        .toLowerCase()
        .startsWith(`transferencia__${currency}__`),
    ).length;
    tipo = `transferencia__${currency}__${Math.max(1, transferCount + 1)}`;
  } else if (/\bpago\s*movil|pago\s*móvil|pm\b/.test(t)) {
    nombre = 'Pago digital: Pago móvil';
    detalles = JSON.stringify({
      name: 'Pago móvil',
      fields: [{ type: 'nota', label: 'Nota', value: 'Completar teléfono/banco en panel si falta' }],
    });
    const transferCount = (existing || []).filter((m) =>
      String(m.tipo || '')
        .toLowerCase()
        .startsWith(`transferencia__${currency}__`),
    ).length;
    tipo = `transferencia__${currency}__${Math.max(1, transferCount + 1)}`;
  } else if (/\befectivo\b/.test(t)) {
    nombre = 'Efectivo';
    tipo = `efectivo__${currency}`;
    descripcion = null;
    detalles = null;
  } else {
    const nameGuess = extractQuotedOrName(userText);
    if (nameGuess.length >= 2) nombre = `Pago digital: ${nameGuess}`;
    const transferCount = (existing || []).filter((m) =>
      String(m.tipo || '')
        .toLowerCase()
        .startsWith(`transferencia__${currency}__`),
    ).length;
    tipo = `transferencia__${currency}__${Math.max(1, transferCount + 1)}`;
    detalles = JSON.stringify({ name: nameGuess || 'Pago digital', fields: [] });
  }

  // Sync path: keep existing managed methods + add/replace this one (Flutter rebuild).
  const managedRows: Array<Record<string, unknown>> = (existing || [])
    .filter((m) => {
      const tip = String(m.tipo || '').toLowerCase();
      return tip.startsWith('efectivo__') || tip.startsWith('transferencia__');
    })
    .filter((m) => String(m.tipo || '').toLowerCase() !== tipo.toLowerCase())
    .map((m) => ({
      nombre: m.nombre,
      tipo: m.tipo,
      descripcion: m.descripcion,
      detalles: m.detalles,
    }));
  managedRows.push({ nombre, tipo, descripcion, detalles });

  const proposal = makeProposal(
    userId,
    shop,
    'sync_payment_methods',
    { rows: managedRows },
    `Sincronizar método ${nombre}`,
  );
  return {
    text: `¿Agregamos el método *${nombre}*? 💳\n\nSe sincroniza como en el panel (sin secretos). Confirma para guardar.`,
    proposal,
  };
}

/**
 * Example payment methods for USD and Bs (demo / first setup). Every row that carries account
 * data is built from obviously fake values AND a visible note, so a customer can never send
 * money to a real person by following an example. Nothing already configured is touched: only
 * example rows whose `tipo` is not there yet are added (same sync path as the panel).
 */
export const PAYMENT_EXAMPLE_NOTE = 'Datos de ejemplo: el negocio los reemplaza por los reales.';

export function buildPaymentExampleRows(): Array<Record<string, unknown>> {
  const note = { type: 'nota', label: 'Nota', value: PAYMENT_EXAMPLE_NOTE };
  return [
    {
      nombre: 'Efectivo',
      tipo: 'efectivo__usd',
      descripcion: 'Paga en efectivo (dólares) al recibir o retirar tu pedido.',
      detalles: null,
    },
    {
      nombre: 'Pago digital: Zelle',
      tipo: 'transferencia__usd__1',
      descripcion: 'Cuenta de pago digital',
      detalles: JSON.stringify({
        name: 'Zelle',
        fields: [
          { type: 'correo', label: 'Correo', value: 'ejemplo@correo.com' },
          { type: 'texto', label: 'Titular', value: 'Nombre del titular' },
          note,
        ],
      }),
    },
    {
      nombre: 'Efectivo',
      tipo: 'efectivo__ves',
      descripcion: 'Paga en efectivo (bolívares) al recibir o retirar tu pedido.',
      detalles: null,
    },
    {
      nombre: 'Pago digital: Pago móvil',
      tipo: 'transferencia__ves__1',
      descripcion: 'Cuenta de pago digital',
      detalles: JSON.stringify({
        name: 'Pago móvil',
        fields: [
          { type: 'texto', label: 'Banco', value: 'Banco de ejemplo (0000)' },
          { type: 'telefono', label: 'Teléfono', value: '0400-0000000' },
          { type: 'texto', label: 'Cédula o RIF', value: 'V-00000000' },
          note,
        ],
      }),
    },
  ];
}

export async function proposePaymentExamples(
  userId: string,
  shop: BusinessShop,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('gestionar pagos', shop) };
  const sb = getServiceSupabaseClient();
  const { data: existing } = await sb
    .from('metodos_pago')
    .select('id,tipo,nombre,descripcion,detalles')
    .eq('comercio_id', shop.comercioId)
    .limit(60);

  const isManaged = (tipo: unknown) => {
    const tip = String(tipo || '').toLowerCase();
    return tip.startsWith('efectivo__') || tip.startsWith('transferencia__');
  };
  const have = new Set((existing || []).map((m) => String(m.tipo || '').toLowerCase()));
  const toAdd = buildPaymentExampleRows().filter((row) => !have.has(String(row.tipo)));
  if (!toAdd.length) {
    return { text: `*${shop.nombre}* ya tiene métodos de pago en USD y Bs 💳\n\nEscribe *métodos de pago* para verlos.` };
  }

  // Keep every managed method already there, then add the missing examples.
  const rows: Array<Record<string, unknown>> = (existing || [])
    .filter((m) => isManaged(m.tipo))
    .map((m) => ({ nombre: m.nombre, tipo: m.tipo, descripcion: m.descripcion, detalles: m.detalles }));
  rows.push(...toAdd);

  const label = (row: Record<string, unknown>) => {
    const cur = String(row.tipo).includes('__ves') ? 'Bs' : 'USD';
    return `• *${String(row.nombre).replace(/^Pago digital: /, '')}* (${cur})`;
  };
  const proposal = makeProposal(
    userId,
    shop,
    'sync_payment_methods',
    { rows },
    `Agregar ${toAdd.length} métodos de pago de ejemplo (USD y Bs)`,
  );
  return {
    text: [
      `¿Agregamos estos métodos de pago de *ejemplo* en *${shop.nombre}*? 💳`,
      '',
      ...toAdd.map(label),
      '',
      '⚠️ Los datos (correo, teléfono, cédula) son *ficticios* y llevan una nota visible de “datos de ejemplo”. Reemplázalos por los reales antes de cobrar.',
    ].join('\n'),
    proposal,
  };
}

export async function proposeDeletePayment(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('gestionar pagos', shop) };
  const sb = getServiceSupabaseClient();
  const { data } = await sb
    .from('metodos_pago')
    .select('id,nombre,tipo')
    .eq('comercio_id', shop.comercioId)
    .limit(30);
  const hint = extractQuotedOrName(userText).toLowerCase() || userText.toLowerCase();
  const hit = (data || []).find((m) => {
    const n = String(m.nombre).toLowerCase();
    if (hint.includes('zelle') && n.includes('zelle')) return true;
    if (hint.length >= 3 && (n.includes(hint) || hint.includes(n))) return true;
    return false;
  });
  if (!hit) return { text: `No encontré ese método 💳\n\nEscribe *métodos de pago* para ver la lista.` };
  const proposal = makeProposal(
    userId,
    shop,
    'delete_payment_method',
    { methodId: String(hit.id), nombre: String(hit.nombre) },
    `Eliminar método ${hit.nombre}`,
  );
  return {
    text: `¿Quitamos *${hit.nombre}*? 💳\n\nConfirma para eliminarlo.`,
    proposal,
  };
}

const DELIVERY_MODE_LABEL: Record<DeliveryConfig['pricingType'], string> = {
  fixed: 'Tarifa fija',
  distance: 'Por kilómetro',
  zones: 'Por intervalos de distancia',
  area_zones: 'Zonas en el mapa',
  free: 'Gratis',
};

async function loadDeliveryConfig(shop: BusinessShop): Promise<DeliveryConfig> {
  const sb = getServiceSupabaseClient();
  const { data } = await sb
    .from('comercios')
    .select('permite_delivery,branding_ia')
    .eq('id', shop.comercioId)
    .maybeSingle();
  const branding = data?.branding_ia && typeof data.branding_ia === 'object' ? (data.branding_ia as Record<string, unknown>) : {};
  const cn = branding.config_negocio && typeof branding.config_negocio === 'object' ? branding.config_negocio : {};
  const config = parseDeliveryConfig(cn);
  if (data?.permite_delivery === true) config.enabled = true;
  return config;
}

function deliveryValues(c: DeliveryConfig): DeliveryFormValues {
  return {
    enabled: c.enabled,
    pricingType: c.pricingType,
    fixedPrice: c.fixedPrice,
    distance: { ...c.distance },
    zones: c.zones.map((z) => ({ ...z })),
    minOrder: c.minOrder,
    freeDelivery: { ...c.freeDelivery },
  };
}

function buildDeliveryCard(shop: BusinessShop, c: DeliveryConfig, proposed?: DeliveryFormValues): DeliveryCard {
  return {
    type: 'delivery',
    shopName: shop.nombre,
    canEdit: canManageSettings(shop),
    currency: c.currency || shop.moneda || 'USD',
    values: proposed ?? deliveryValues(c),
    areaZones: c.areaZones.map((z) => ({ name: z.name, price: z.price })),
    estimatedTimes: { ...c.estimatedTimes },
    ...(proposed ? { proposed: true } : {}),
  };
}

function deliverySummaryLines(v: DeliveryFormValues, currency: string, areaZones: DeliveryCard['areaZones']): string[] {
  const m = (n: number) => `${n} ${currency}`;
  const lines = [`• Estado: ${v.enabled ? '🟢 activo' : '🔴 inactivo'}`, `• Modo: *${DELIVERY_MODE_LABEL[v.pricingType]}*`];
  if (v.pricingType === 'fixed') lines.push(`• Tarifa: *${m(v.fixedPrice)}*`);
  if (v.pricingType === 'distance') {
    lines.push(
      `• Base *${m(v.distance.basePrice)}* (incluye ${v.distance.includedKm} km) + *${m(v.distance.extraPricePerKm)}* por km extra`,
    );
  }
  if (v.pricingType === 'zones') {
    for (const z of v.zones) lines.push(`• ${z.name}: ${z.minDistance}–${z.maxDistance} km → *${m(z.price)}*`);
  }
  if (v.pricingType === 'area_zones') {
    for (const z of areaZones) lines.push(`• Zona ${z.name}: *${m(z.price)}*`);
  }
  if (v.minOrder > 0) lines.push(`• Pedido mínimo: *${m(v.minOrder)}*`);
  if (v.freeDelivery.enabled) lines.push(`• Gratis desde *${m(v.freeDelivery.minimumOrder)}*`);
  return lines;
}

export async function readDeliveryConfig(shop: BusinessShop): Promise<BusinessToolResult> {
  const config = await loadDeliveryConfig(shop);
  const card = buildDeliveryCard(shop, config);
  return {
    text: [
      `Delivery en *${shop.nombre}* 🛵`,
      ...deliverySummaryLines(card.values, card.currency, card.areaZones),
      '',
      card.canEdit
        ? 'Puedes ajustarlo en la tarjeta de abajo.'
        : 'Con tu rol puedes verlo; cambiarlo lo hace el dueño o un administrador.',
    ].join('\n'),
    card,
  };
}

/** Structured submit from the delivery card: validate like the panel, then propose (never writes). */
export async function submitDeliveryForm(
  userId: string,
  shop: BusinessShop,
  raw: Record<string, unknown>,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('configurar delivery', shop) };
  const current = await loadDeliveryConfig(shop);
  const errors: string[] = [];
  const num = (v: unknown, label: string, opts: { positive?: boolean } = {}): number => {
    const n = cardNumber(v);
    if (n == null) {
      errors.push(`${label}: escribe un número.`);
      return 0;
    }
    if (n < 0 || (opts.positive && n === 0)) errors.push(`${label}: tiene que ser ${opts.positive ? 'mayor que 0' : '0 o más'}.`);
    return n;
  };

  const modes = Object.keys(DELIVERY_MODE_LABEL) as DeliveryConfig['pricingType'][];
  const pricingType = modes.includes(raw.pricingType as DeliveryConfig['pricingType'])
    ? (raw.pricingType as DeliveryConfig['pricingType'])
    : null;
  if (!pricingType) errors.push('Elige un modo de tarifa válido.');
  if (pricingType === 'area_zones' && !current.areaZones.length) {
    errors.push('Las zonas en el mapa se dibujan en el panel; desde el chat elige otro modo.');
  }

  const dist = (raw.distance || {}) as Record<string, unknown>;
  const free = (raw.freeDelivery || {}) as Record<string, unknown>;
  const values: DeliveryFormValues = {
    enabled: raw.enabled === true,
    pricingType: pricingType ?? current.pricingType,
    fixedPrice: pricingType === 'fixed' ? num(raw.fixedPrice, 'Tarifa fija') : current.fixedPrice,
    distance:
      pricingType === 'distance'
        ? {
            basePrice: num(dist.basePrice, 'Precio base'),
            includedKm: num(dist.includedKm, 'Km incluidos'),
            extraPricePerKm: num(dist.extraPricePerKm, 'Precio por km extra'),
          }
        : { ...current.distance },
    zones: current.zones.map((z) => ({ ...z })),
    minOrder: raw.minOrder == null || raw.minOrder === '' ? 0 : num(raw.minOrder, 'Pedido mínimo'),
    freeDelivery: {
      enabled: free.enabled === true,
      minimumOrder: free.enabled === true ? num(free.minimumOrder, 'Monto para delivery gratis', { positive: true }) : 0,
    },
  };

  if (pricingType === 'zones') {
    const rows = Array.isArray(raw.zones) ? (raw.zones as Array<Record<string, unknown>>) : [];
    if (!rows.length) errors.push('Agrega al menos un intervalo con precio.');
    if (rows.length > 10) errors.push('Máximo 10 intervalos.');
    values.zones = rows.slice(0, 10).map((z, i) => {
      const label = `Intervalo ${i + 1}`;
      const minDistance = num(z.minDistance, `${label} (desde km)`);
      const maxDistance = num(z.maxDistance, `${label} (hasta km)`);
      if (maxDistance <= minDistance) errors.push(`${label}: “hasta” debe ser mayor que “desde”.`);
      return {
        name: String(z.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || `Zona ${i + 1}`,
        minDistance,
        maxDistance,
        price: num(z.price, `${label} (precio)`),
      };
    });
    const sorted = [...values.zones].sort((a, b) => a.minDistance - b.minDistance);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.minDistance < sorted[i - 1]!.maxDistance) {
        errors.push(`Los intervalos “${sorted[i - 1]!.name}” y “${sorted[i]!.name}” se solapan.`);
      }
    }
    values.zones = sorted;
  }

  if (!errors.length) {
    errors.push(...validateDeliveryConfig({ ...current, ...values, distance: values.distance, zones: values.zones }));
  }
  if (errors.length) {
    return {
      text: `Revisa el delivery antes de guardarlo 🛵\n\n${[...new Set(errors)].map((e) => `• ${e}`).join('\n')}\n\nNo preparé ningún cambio.`,
      card: buildDeliveryCard(shop, current),
    };
  }
  if (JSON.stringify(values) === JSON.stringify(deliveryValues(current))) {
    return {
      text: `El delivery de *${shop.nombre}* ya está así — no hay cambios que guardar.`,
      card: buildDeliveryCard(shop, current),
    };
  }

  const card = buildDeliveryCard(shop, current, values);
  const proposal = makeProposal(
    userId,
    shop,
    'set_delivery_config',
    {
      enabled: values.enabled,
      pricingType: values.pricingType,
      fixedPrice: values.fixedPrice,
      distance: values.distance,
      zones: values.zones,
      minOrder: values.minOrder,
      freeDelivery: values.freeDelivery,
    },
    values.enabled ? `Actualizar delivery (${DELIVERY_MODE_LABEL[values.pricingType]})` : 'Desactivar delivery',
  );
  return {
    text: [
      `¿Queda así el delivery de *${shop.nombre}*? 🛵`,
      '',
      ...deliverySummaryLines(values, card.currency, card.areaZones),
      '',
      'Confirma y lo guardo ✅',
    ].join('\n'),
    proposal,
    card,
  };
}

export async function proposeDeliveryToggle(
  userId: string,
  shop: BusinessShop,
  enabled: boolean,
  fixedPrice?: number,
  extra?: {
    pricingType?: string;
    zones?: Array<Record<string, unknown>>;
    areaZones?: Array<Record<string, unknown>>;
  },
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('configurar delivery', shop) };
  const data: Record<string, unknown> = { enabled };
  if (fixedPrice != null) data.fixedPrice = fixedPrice;
  if (extra?.pricingType) data.pricingType = extra.pricingType;
  if (extra?.zones?.length) data.zones = extra.zones;
  if (extra?.areaZones?.length) data.areaZones = extra.areaZones;

  // Sensible defaults when user asks for zones/polygons without JSON coords.
  if (enabled && extra?.pricingType === 'zones' && !extra.zones?.length) {
    const p = fixedPrice != null ? fixedPrice : 2;
    data.zones = [
      { name: 'Cerca', min_distance: 0, max_distance: 3, price: p },
      { name: 'Media', min_distance: 3, max_distance: 6, price: roundish(p * 1.5) },
      { name: 'Lejos', min_distance: 6, max_distance: 12, price: roundish(p * 2) },
    ];
  }
  if (enabled && extra?.pricingType === 'area_zones' && !extra.areaZones?.length) {
    // Tiny non-overlapping demo polygons near 0,0 — merchant should replace via panel map.
    // Validated by DeliveryConfig.validate (polygonsOverlap).
    data.areaZones = [
      {
        id: 'z_centro',
        name: 'Centro',
        price: fixedPrice != null ? fixedPrice : 2,
        polygon: [
          [10.48, -66.9],
          [10.48, -66.88],
          [10.5, -66.88],
          [10.5, -66.9],
        ],
      },
      {
        id: 'z_norte',
        name: 'Norte',
        price: fixedPrice != null ? fixedPrice + 1 : 3,
        polygon: [
          [10.51, -66.9],
          [10.51, -66.88],
          [10.53, -66.88],
          [10.53, -66.9],
        ],
      },
    ];
  }
  if (enabled && extra?.pricingType === 'distance') {
    data.distance = {
      base_price: fixedPrice != null ? fixedPrice : 1,
      included_km: 2,
      extra_price_per_km: 0.5,
    };
  }

  const proposal = makeProposal(
    userId,
    shop,
    'set_delivery_config',
    data,
    enabled ? `Activar delivery` : `Desactivar delivery`,
  );
  const mode = extra?.pricingType || (fixedPrice != null ? 'fixed' : 'toggle');
  return {
    text: enabled
      ? `¿Activamos el delivery (${mode})${
          fixedPrice != null ? ` con base *${fixedPrice}*` : ''
        }? 🛵\n\nSe valida con DeliveryConfig.validate antes de guardar.`
      : `¿Cerramos el delivery por ahora? 🔴`,
    proposal,
  };
}

function roundish(n: number) {
  return Math.round(n * 100) / 100;
}

export async function proposePromo(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageMarketing(shop)) return { text: denied('gestionar promociones', shop) };
  const pct = userText.match(/(\d+(?:[.,]\d+)?)\s*%/);
  const name = pct
    ? `Descuento ${pct[1]!.replace(',', '.')}%${/\ben todo\b/i.test(userText) ? ' en todo' : ''}`
    : extractQuotedOrName(userText) ||
      (/\b2\s*x\s*1|dos\s*por\s*uno\b/i.test(userText) ? '2x1' : '');
  if (!name || isGenericPromoName(name)) {
    return listPromoRules(shop);
  }
  const proposal = makeProposal(
    userId,
    shop,
    'upsert_promo_rule',
    {
      name,
      enabled: true,
      triggerType: 'cart',
      surface: 'cart',
      priority: 'normal',
      maxSuggestions: 3,
    },
    `Crear promoción ${name}`,
  );
  return {
    text: `¿Creamos la promoción *${name}*? 🏷️\n\nQueda como regla de venta activa en carrito. Confirma para guardarla.`,
    proposal,
  };
}

async function findPromoRule(shop: BusinessShop, userText: string) {
  const sb = getServiceSupabaseClient();
  const { data } = await sb
    .from('upsell_rules')
    .select('id,name,enabled')
    .eq('comercio_id', shop.comercioId)
    .order('created_at', { ascending: false })
    .limit(30);
  const afterPromo = userText.match(
    /\b(?:promo(?:ci[oó]n)?|oferta)\s+(.+?)(?:\s*[.?!]|$)/i,
  )?.[1]
    ?.trim()
    .toLowerCase();
  const quoted = extractQuotedOrName(userText).toLowerCase();
  const hint =
    afterPromo ||
    (quoted.length >= 2 && !/\b(desactiva|activa|elimina|borra)\b/i.test(quoted)
      ? quoted
      : '') ||
    userText
      .toLowerCase()
      .replace(
        /\b(desactiva|activa|elimina|borra|quita|pausa|reactiva|la|el|las|los|promo|promocion|promoción|oferta)\b/gi,
        ' ',
      )
      .replace(/\s+/g, ' ')
      .trim();
  const compact = (s: string) => s.replace(/[^a-z0-9%]/gi, '');
  return (data || []).find((r) => {
    const n = String(r.name || '').toLowerCase();
    if (!n || hint.length < 2) return false;
    if (n.includes(hint) || hint.includes(n)) return true;
    const cn = compact(n);
    const ch = compact(hint);
    return cn.length >= 2 && ch.length >= 2 && (cn.includes(ch) || ch.includes(cn));
  });
}

export async function proposeTogglePromo(
  userId: string,
  shop: BusinessShop,
  userText: string,
  enabled: boolean,
): Promise<BusinessToolResult> {
  if (!canManageMarketing(shop)) return { text: denied('gestionar promociones', shop) };
  const hit = await findPromoRule(shop, userText);
  if (!hit) {
    return { text: `No encontré esa promoción 🏷️. Dime el nombre exacto o créala primero.` };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'toggle_promo_rule',
    { ruleId: String(hit.id), enabled },
    enabled ? `Activar ${hit.name}` : `Pausar ${hit.name}`,
  );
  return {
    text: enabled
      ? `¿Reactivamos *${hit.name}*? 🟢`
      : `¿Pausamos *${hit.name}*? ⏸️`,
    proposal,
  };
}

export async function proposeDeletePromo(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageMarketing(shop)) return { text: denied('gestionar promociones', shop) };
  const hit = await findPromoRule(shop, userText);
  if (!hit) {
    return { text: `No encontré esa promoción para eliminar 🏷️.` };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'delete_promo_rule',
    { ruleId: String(hit.id), name: String(hit.name) },
    `Eliminar ${hit.name}`,
  );
  return {
    text: `¿Eliminamos la promoción *${hit.name}*? 🗑️`,
    proposal,
  };
}

const STAFF_ROLE_LABEL: Record<StaffRole, string> = {
  administrador: 'Administrador',
  caja: 'Caja',
  cocina: 'Cocina',
  marketing: 'Marketing',
  mesero: 'Mesero',
};

type TeamPerson = {
  ref: string;
  kind: 'owner' | 'member' | 'invite';
  userId: string | null;
  name: string | null;
  email: string | null;
  role: string;
};

/**
 * Owner + active members + pending invites, read directly (the `list_comercio_team` RPC needs
 * `auth.uid()`, which the service client does not have). Emails come from Auth admin, best effort.
 */
async function loadTeam(shop: BusinessShop): Promise<TeamPerson[]> {
  const sb = getServiceSupabaseClient();
  const [{ data: comercio }, { data: members }, { data: invites }] = await Promise.all([
    sb.from('comercios').select('id,owner_id').eq('id', shop.comercioId).maybeSingle(),
    sb
      .from('comercio_members')
      .select('id,role,status,user_id')
      .eq('comercio_id', shop.comercioId)
      .eq('status', 'active')
      .limit(30),
    sb
      .from('comercio_member_invites')
      .select('id,email,role,status')
      .eq('comercio_id', shop.comercioId)
      .eq('status', 'pending')
      .limit(30),
  ]);
  const ownerId = comercio?.owner_id ? String(comercio.owner_id) : null;
  const people: TeamPerson[] = [];
  if (ownerId) people.push({ ref: 'owner', kind: 'owner', userId: ownerId, name: null, email: null, role: 'propietario' });
  for (const m of (members || []) as Array<Record<string, unknown>>) {
    if (ownerId && String(m.user_id) === ownerId) continue;
    people.push({ ref: `m:${m.id}`, kind: 'member', userId: m.user_id ? String(m.user_id) : null, name: null, email: null, role: String(m.role || '') });
  }
  for (const i of (invites || []) as Array<Record<string, unknown>>) {
    people.push({ ref: `i:${i.id}`, kind: 'invite', userId: null, name: null, email: String(i.email || '').toLowerCase() || null, role: String(i.role || '') });
  }
  await Promise.all(
    people
      .filter((p) => p.userId)
      .slice(0, 20)
      .map(async (p) => {
        try {
          const { data } = await sb.auth.admin.getUserById(p.userId!);
          const u = data?.user;
          if (!u) return;
          p.email = u.email ? String(u.email).toLowerCase() : null;
          const meta = (u.user_metadata || {}) as Record<string, unknown>;
          const name = String(meta.full_name || meta.name || meta.nombre || '').trim();
          p.name = name ? name.slice(0, 60) : null;
        } catch {
          // Best effort: the card still shows role and status.
        }
      }),
  );
  return people;
}

function buildStaffCard(shop: BusinessShop, people: TeamPerson[], userId: string | null): StaffCard {
  return {
    type: 'staff',
    shopName: shop.nombre,
    roles: STAFF_ROLES.map((value) => ({ value, label: STAFF_ROLE_LABEL[value] })),
    people: people.map((p) => {
      const isYou = Boolean(userId && p.userId === userId);
      return {
        ref: p.ref,
        kind: p.kind,
        name: p.name,
        email: p.email,
        roleLabel: p.kind === 'owner' ? 'Propietario' : STAFF_ROLE_LABEL[p.role as StaffRole] || p.role || '—',
        statusLabel: p.kind === 'invite' ? 'Invitación pendiente' : 'Activo',
        isYou,
        canRevoke: p.kind !== 'owner' && !isYou,
      };
    }),
  };
}

export async function listStaff(shop: BusinessShop, userId?: string): Promise<BusinessToolResult> {
  if (!canManageStaff(shop)) return { text: denied('ver el equipo', shop) };
  const people = await loadTeam(shop);
  const card = buildStaffCard(shop, people, userId ?? null);
  if (card.people.length <= 1) {
    return {
      text: `Equipo de *${shop.nombre}*: solo el propietario por ahora 👥\n\nInvita a alguien desde la tarjeta de abajo (recibirá su propio acceso; nunca se comparten contraseñas).`,
      card,
    };
  }
  const lines = card.people.map(
    (p) => `• ${p.name || p.email || (p.kind === 'owner' ? 'Propietario' : 'Miembro sin correo visible')} — *${p.roleLabel}* (${p.statusLabel.toLowerCase()})`,
  );
  return { text: `Equipo de *${shop.nombre}* 👥\n\n${lines.join('\n')}`, card };
}

async function validateStaffInvite(
  shop: BusinessShop,
  emailRaw: string,
  roleRaw: string,
): Promise<{ ok: true; email: string; role: StaffRole; people: TeamPerson[] } | { ok: false; errors: string[]; people: TeamPerson[] }> {
  const email = emailRaw.trim().toLowerCase();
  const role = roleRaw as StaffRole;
  const errors: string[] = [];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) errors.push('Escribe un correo válido.');
  if (!STAFF_ROLES.includes(role)) errors.push('Elige un rol: Administrador, Caja, Cocina, Marketing o Mesero.');
  const people = await loadTeam(shop);
  if (!errors.length && people.some((p) => p.email === email)) {
    const hit = people.find((p) => p.email === email);
    errors.push(
      hit?.kind === 'invite'
        ? `*${email}* ya tiene una invitación pendiente.`
        : `*${email}* ya está en el equipo o invitado.`,
    );
  }
  if (errors.length) return { ok: false, errors, people };
  return { ok: true, email, role, people };
}

/** Staff card buttons: invite or revoke. Re-validated against this shop; ends in a proposal. */
export async function submitStaffAction(
  userId: string,
  shop: BusinessShop,
  raw: Record<string, unknown>,
): Promise<BusinessToolResult> {
  if (!canManageStaff(shop)) return { text: denied('gestionar el equipo', shop) };
  const op = String(raw.op || '');
  if (op === 'invite') {
    const checked = await validateStaffInvite(shop, String(raw.email ?? ''), String(raw.role ?? ''));
    if (checked.ok === false) {
      return {
        text: `Revisa la invitación 👥\n\n${checked.errors.map((e) => `• ${e}`).join('\n')}\n\nNo preparé ningún cambio.`,
        card: buildStaffCard(shop, checked.people, userId),
      };
    }
    const { email, role } = checked;
    return {
      text: `¿Invitamos a *${email}* como *${STAFF_ROLE_LABEL[role]}*? 👥\n\nRecibirá acceso propio — no se comparte contraseña.`,
      proposal: makeProposal(userId, shop, 'invite_staff', { email, role }, `Invitar ${email} como ${role}`),
    };
  }
  if (op === 'revoke') {
    const people = await loadTeam(shop);
    const hit = people.find((p) => p.ref === String(raw.ref || ''));
    if (!hit) return { text: 'No encontré a esa persona en este negocio 👥', card: buildStaffCard(shop, people, userId) };
    return proposeRevokePerson(userId, shop, hit);
  }
  return { text: 'Esa acción del equipo no está disponible.' };
}

function proposeRevokePerson(userId: string, shop: BusinessShop, hit: TeamPerson): BusinessToolResult {
  if (hit.kind === 'owner') return { text: 'No se puede revocar al propietario del negocio 👥' };
  if (hit.userId && hit.userId === userId) return { text: 'No puedes revocar tu propio acceso desde aquí 👥' };
  const who = hit.name || hit.email || 'este miembro';
  const id = hit.ref.slice(2);
  return {
    text:
      hit.kind === 'invite'
        ? `¿Cancelamos la invitación de *${who}* (*${STAFF_ROLE_LABEL[hit.role as StaffRole] || hit.role}*)? 👥`
        : `¿Revocamos el acceso de *${who}* (*${STAFF_ROLE_LABEL[hit.role as StaffRole] || hit.role}*)? 👥\n\nDejará de entrar al panel de este negocio.`,
    proposal: makeProposal(
      userId,
      shop,
      'revoke_staff',
      hit.kind === 'invite' ? { inviteId: id, email: hit.email } : { memberId: id, email: hit.email },
      `Revocar ${who}`,
    ),
  };
}

export async function proposeInviteStaff(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageStaff(shop)) return { text: denied('invitar trabajadores', shop) };
  const email = userText.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0];
  if (!email) {
    return {
      text: `¿A qué correo invitamos? 👥\n\nEj: “invita cajero@correo.com como caja”. Nunca comparto contraseñas.`,
    };
  }
  let role = 'caja';
  const t = userText.toLowerCase();
  if (/\b(owner|propietari[oa]|due[ñn][oa])\b/.test(t)) {
    return {
      text: 'No se puede invitar a alguien como propietario 👥\n\nRoles disponibles: *Administrador*, *Caja*, *Cocina*, *Marketing* o *Mesero*.',
    };
  }
  if (/\bcocin/.test(t)) role = 'cocina';
  else if (/\bmarket/.test(t)) role = 'marketing';
  else if (/\bmesero|waiter/.test(t)) role = 'mesero';
  else if (/\badmin/.test(t)) role = 'administrador';
  else if (/\bcaja|cajer/.test(t)) role = 'caja';
  const checked = await validateStaffInvite(shop, email, role);
  if (checked.ok === false) {
    return {
      text: `No preparé la invitación 👥\n\n${checked.errors.map((e) => `• ${e}`).join('\n')}`,
      card: buildStaffCard(shop, checked.people, userId),
    };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'invite_staff',
    { email: checked.email, role: checked.role },
    `Invitar ${checked.email} como ${checked.role}`,
  );
  return {
    text: `¿Invitamos a *${checked.email}* como *${STAFF_ROLE_LABEL[checked.role]}*? 👥\n\nRecibirá acceso propio — no se comparte contraseña.`,
    proposal,
  };
}

export async function proposeRevokeStaff(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageStaff(shop)) return { text: denied('revocar accesos', shop) };
  const email = userText.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0]?.toLowerCase();
  const hint = extractQuotedOrName(userText).toLowerCase();
  const people = await loadTeam(shop);
  const matches = (p: TeamPerson) => {
    const e = p.email || '';
    const n = (p.name || '').toLowerCase();
    if (email) return e === email;
    return hint.length >= 3 && ((e && e.includes(hint)) || (n && n.includes(hint)));
  };
  const hit = people.find((p) => p.kind !== 'owner' && matches(p)) || people.find(matches);
  if (!hit) {
    return {
      text: `No encontré a esa persona en el equipo 👥\n\nEscribe *equipo* para ver miembros e invitaciones.`,
    };
  }
  return proposeRevokePerson(userId, shop, hit);
}

export async function proposeProductOptions(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('editar variaciones', shop) };
  const cfg = getBusinessAssistantRuntimeConfig();
  const sb = getServiceSupabaseClient();
  const { data: products } = await sb
    .from('productos')
    .select('id,nombre,precio,disponible,opciones_menu')
    .eq('comercio_id', shop.comercioId)
    .limit(Math.max(cfg.maxProductsSample, 300));
  const match = resolveProductMatch(products || [], userText);
  if (match.status !== 'exact') {
    return {
      text: `¿De qué producto configuramos tamaños/extras? Dime el nombre exacto 🧩`,
    };
  }

  const t = userText.toLowerCase();
  const opcionesMenu: Record<string, unknown> = {};

  // Parse "tamaños: Personal 8, Familiar 15" or quoted sizes.
  const sizeChunk =
    userText.match(/tama[nñ]os?\s*[:=]\s*([^.]+)/i)?.[1] ||
    userText.match(/sizes?\s*[:=]\s*([^.]+)/i)?.[1];
  if (sizeChunk || /\btama[nñ]os?\b/.test(t)) {
    const raw = sizeChunk || 'Personal 0, Familiar 0';
    const parts = raw
      .replace(/\s+en\s+.+$/i, '')
      .split(/[,;|/]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const tamanos = parts.map((part, i) => {
      const priceMatch = part.match(/(\d+(?:[.,]\d{1,2})?)\s*$/);
      const precio = priceMatch ? Number(priceMatch[1].replace(',', '.')) : 0;
      const label = (priceMatch ? part.slice(0, priceMatch.index).trim() : part)
        .replace(/^[•\-]\s*/, '')
        .trim() || `Opción ${i + 1}`;
      return { id: `sz_${i + 1}`, label, precio: Number.isFinite(precio) ? precio : 0 };
    });
    if (tamanos.length) opcionesMenu.tamanos = tamanos;
  }

  const extraChunk =
    userText.match(/extras?\s*[:=]\s*([^.]+)/i)?.[1] ||
    userText.match(/complementos?\s*[:=]\s*([^.]+)/i)?.[1];
  if (extraChunk || /\bextras?\b/.test(t) || /\bcomplementos?\b/.test(t)) {
    const raw = extraChunk || 'Extra queso 1';
    const parts = raw.split(/[,;|/]+/).map((s) => s.trim()).filter(Boolean);
    const ajustes = parts.map((part, i) => {
      const priceMatch = part.match(/(\d+(?:[.,]\d{1,2})?)\s*$/);
      const precio = priceMatch ? Number(priceMatch[1].replace(',', '.')) : 0;
      const label = (priceMatch ? part.slice(0, priceMatch.index).trim() : part)
        .replace(/^[•\-]\s*/, '')
        .trim() || `Extra ${i + 1}`;
      return { id: `ex_${i + 1}`, label, precio: Number.isFinite(precio) ? precio : 0, tipo: 'checkbox' };
    });
    if (ajustes.length) opcionesMenu.ajustes = ajustes;
  }

  // Option groups (Flutter activadas + grupos)
  const groupName =
    userText.match(/grupo\s*[:=]\s*["“]?([^"”,.]+)["”]?/i)?.[1]?.trim() ||
    (/\bgrupo\b/.test(t) ? 'Opciones' : null);
  if (groupName) {
    const optsChunk = userText.match(/opciones?\s*[:=]\s*([^.]+)/i)?.[1] || 'Opción A, Opción B';
    const opts = optsChunk.split(/[,;|/]+/).map((s) => s.trim()).filter(Boolean);
    opcionesMenu.activadas = true;
    opcionesMenu.grupos = [
      {
        id: 'g_1',
        nombre: groupName,
        tipo: 'unica',
        obligatorio: true,
        min: 1,
        max: 1,
        opciones: opts.map((nombre, i) => ({
          id: `o_${i + 1}`,
          nombre,
          precio: 0,
        })),
      },
    ];
  }

  if (!Object.keys(opcionesMenu).length) {
    return {
      text: `Para *${match.product.nombre}* dime las opciones así:\n• “tamaños: Personal 8, Familiar 15”\n• “extras: Queso 1, Tocino 2”\n• “grupo: Bebida opciones: Coca, Pepsi”`,
    };
  }

  const proposal = makeProposal(
    userId,
    shop,
    'set_product_options',
    { productId: String(match.product.id), opcionesMenu },
    `Opciones de ${match.product.nombre}`,
  );
  return {
    text: `¿Guardamos estas variaciones en *${match.product.nombre}*? 🧩\n\nSe valida con el mismo parser del menú público.`,
    proposal,
  };
}

export async function proposeUpsellBadge(
  userId: string,
  shop: BusinessShop,
  userText: string,
  clear: boolean,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('destacar productos', shop) };
  const cfg = getBusinessAssistantRuntimeConfig();
  const sb = getServiceSupabaseClient();
  const { data: products } = await sb
    .from('productos')
    .select('id,nombre,precio,disponible')
    .eq('comercio_id', shop.comercioId)
    .limit(Math.max(cfg.maxProductsSample, 300));
  const match = resolveProductMatch(products || [], userText);
  if (match.status !== 'exact') {
    return { text: `¿Cuál producto destacamos? Dime el nombre exacto.` };
  }
  let badge: string | null = null;
  if (!clear) {
    const t = userText.toLowerCase();
    badge = /\bmejor\s*valor|ahorra\b/.test(t)
      ? 'mejor_valor'
      : /\bahorra\b/.test(t)
        ? 'ahorra'
        : 'mas_pedido';
  }
  const proposal = makeProposal(
    userId,
    shop,
    'set_upsell_badge',
    { productId: String(match.product.id), badge },
    badge ? `Destacar ${match.product.nombre}` : `Quitar destacado ${match.product.nombre}`,
  );
  return {
    text: badge
      ? `¿Marcamos *${match.product.nombre}* como destacado (*${badge}*)?`
      : `¿Quitamos el destacado de *${match.product.nombre}*?`,
    proposal,
  };
}

export async function proposeCategoryCoverImage(
  userId: string,
  shop: BusinessShop,
  categoryId: string,
  imageUrl: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('cambiar portadas de categoría', shop) };
  if (!imageUrl.startsWith('http')) {
    return { text: `Primero elige o toma la foto de la portada 🖼️` };
  }
  const sb = getServiceSupabaseClient();
  const { data: hit } = await sb
    .from('categorias')
    .select('id,nombre,imagen_url')
    .eq('id', categoryId)
    .eq('comercio_id', shop.comercioId)
    .maybeSingle();
  if (!hit) return { text: `No encontré esa categoría 📂` };
  const proposal = makeProposal(
    userId,
    shop,
    'update_category',
    {
      categoryId: String(hit.id),
      categoryName: String(hit.nombre),
      imagenUrl: imageUrl,
      previousUrl: hit.imagen_url ? String(hit.imagen_url) : null,
    },
    `Portada de ${hit.nombre}`,
  );
  return {
    text: `¿Usamos esta imagen como *portada* de *${hit.nombre}*? 🖼️\n\nConfirma para reemplazarla.`,
    proposal,
  };
}

export async function proposeClearCategoryCover(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('cambiar portadas de categoría', shop) };
  const sb = getServiceSupabaseClient();
  const hint = extractCategoryCoverHint(userText);
  const { data: cats } = await sb
    .from('categorias')
    .select('id,nombre,imagen_url')
    .eq('comercio_id', shop.comercioId)
    .limit(80);
  const folded = hint.toLowerCase();
  const hits = folded
    ? (cats || []).filter((c) => {
        const n = String(c.nombre || '').toLowerCase();
        return n === folded || n.includes(folded) || folded.includes(n);
      })
    : [];
  if (hits.length > 1) {
    return {
      text: `Varias categorías parecidas:\n${hits
        .map((c) => `• ${c.nombre}`)
        .join('\n')}\n\n¿A cuál le quitamos la portada?`,
    };
  }
  const hit = hits[0];
  if (!hit) {
    return {
      text: `¿Portada de qué categoría quieres quitar? Dime el nombre (ej. “quita la portada de Bebidas”).`,
    };
  }
  if (!hit.imagen_url) {
    return { text: `*${hit.nombre}* ya no tiene portada propia.` };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'update_category',
    {
      categoryId: String(hit.id),
      categoryName: String(hit.nombre),
      imagenUrl: null,
      previousUrl: String(hit.imagen_url),
    },
    `Quitar portada de ${hit.nombre}`,
  );
  return {
    text: `¿Quitamos la *portada* de *${hit.nombre}*? Confirma y vuelve a usarse la del primer producto.`,
    proposal,
  };
}

export async function proposeProductImage(
  userId: string,
  shop: BusinessShop,
  productHint: string,
  imageUrl: string,
  productId?: string,
): Promise<BusinessToolResult> {
  if (productId === BUSINESS_LOGO_TARGET) return proposeBusinessLogo(userId, shop, imageUrl);
  const categoryIdFromTarget = parseCategoryCoverTargetId(productId);
  if (categoryIdFromTarget) {
    return proposeCategoryCoverImage(userId, shop, categoryIdFromTarget, imageUrl);
  }
  if (wantsCategoryCover(productHint)) {
    if (wantsClearCategoryCover(productHint)) {
      return proposeClearCategoryCover(userId, shop, productHint);
    }
    const hint = extractCategoryCoverHint(productHint);
    const sb = getServiceSupabaseClient();
    const { data: cats } = await sb
      .from('categorias')
      .select('id,nombre')
      .eq('comercio_id', shop.comercioId)
      .limit(80);
    const folded = hint.toLowerCase();
    const hit = (cats || []).find((c) => {
      const n = String(c.nombre || '').toLowerCase();
      return n === folded || n.includes(folded);
    });
    if (hit) return proposeCategoryCoverImage(userId, shop, String(hit.id), imageUrl);
  }
  if (!canManageCatalog(shop)) return { text: denied('cambiar fotos', shop) };
  if (!imageUrl.startsWith('http')) {
    return { text: `Primero elige o toma la foto 🖼️` };
  }
  const cfg = getBusinessAssistantRuntimeConfig();
  const sb = getServiceSupabaseClient();
  const { data: products } = await sb
    .from('productos')
    .select('id,nombre,precio,disponible,imagen_url')
    .eq('comercio_id', shop.comercioId)
    .limit(Math.max(cfg.maxProductsSample, 300));
  const byId = productId ? (products || []).find((p) => String(p.id) === productId) : undefined;
  const match = byId
    ? ({ status: 'exact', product: byId } as const)
    : resolveProductMatch(products || [], productHint);
  const sampleOf = (rows: Array<Record<string, unknown>>) =>
    rows.slice(0, 5).map((p) => ({
      id: String(p.id),
      nombre: String(p.nombre || ''),
      precio: Number(p.precio) || 0,
      disponible: p.disponible !== false,
    }));
  if (match.status === 'ambiguous') {
    return {
      text: `Me llegó la foto 📷 Varios productos podrían ser:\n${match.candidates
        .map((p) => `• ${p.nombre}`)
        .join('\n')}\n\n¿Para cuál es?`,
      productsSample: sampleOf(match.candidates as unknown as Array<Record<string, unknown>>),
      pendingImageUrl: imageUrl,
    };
  }
  if (match.status !== 'exact') {
    return {
      text: `Me llegó la foto 📷 ¿Para qué producto es? Escríbeme el nombre o elige uno.`,
      productsSample: sampleOf((products || []) as unknown as Array<Record<string, unknown>>),
      pendingImageUrl: imageUrl,
    };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'set_product_image',
    {
      productId: String(match.product.id),
      productName: String(match.product.nombre),
      imageUrl,
      previousUrl: match.product.imagen_url ? String(match.product.imagen_url) : null,
    },
    `Cambiar foto de ${match.product.nombre}`,
  );
  return {
    text: `¿Usamos esta foto para *${match.product.nombre}*? 🖼️\n\nConfirma para reemplazarla.`,
    proposal,
  };
}

/**
 * "Activa las ventas sugeridas": the model says which category is which kind of extra; the code
 * only keeps known ids and kinds. Nothing is written until the owner confirms.
 */
export async function proposeUpsellSetup(
  userId: string,
  shop: BusinessShop,
  enabled: boolean,
): Promise<BusinessToolResult> {
  if (!canManageMarketing(shop)) return { text: denied('configurar ventas sugeridas', shop) };
  const sb = getServiceSupabaseClient();
  const { data: row } = await sb.from('comercios').select('upsell_config').eq('id', shop.comercioId).maybeSingle();
  const existing = row?.upsell_config ?? null;

  if (!enabled) {
    const config = buildPreCheckoutConfig(existing, new Map(), false);
    const proposal = makeProposal(userId, shop, 'set_pre_checkout_upsell', { config }, 'Desactivar ventas sugeridas');
    return {
      text: `¿Desactivamos las *ventas sugeridas* en *${shop.nombre}*? 🛍️\n\nTus clientes irán directo del carrito al pago.`,
      proposal,
    };
  }

  const { data: cats } = await sb
    .from('categorias')
    .select('id,nombre,rol')
    .eq('comercio_id', shop.comercioId)
    .order('orden', { ascending: true })
    .limit(40);
  const list = cats || [];
  if (!list.length) return { text: `Primero necesito tu menú 📋 Arma las categorías y platos, y luego activamos las ventas sugeridas.` };
  const { data: prods } = await sb
    .from('productos')
    .select('nombre,categoria_id')
    .eq('comercio_id', shop.comercioId)
    .limit(300);
  const dishesOf = new Map<string, string[]>();
  for (const p of prods || []) {
    const key = String(p.categoria_id ?? '');
    dishesOf.set(key, [...(dishesOf.get(key) || []), String(p.nombre ?? '')]);
  }
  const upsellCats = list.map((c) => ({
    id: String(c.id),
    nombre: String(c.nombre ?? ''),
    rol: c.rol,
    dishes: dishesOf.get(String(c.id)) || [],
  }));
  const kinds = await classifyUpsellCategories(upsellCats);
  if (!kinds.size) {
    return {
      text: `Casi todo en tu menú son platos principales 🍽️ y no veo qué sugerir como extra.\n\nDime qué categoría quieres ofrecer al final del pedido (por ejemplo “sugiere Bebidas”) y lo activamos.`,
    };
  }
  const config = buildPreCheckoutConfig(existing, kinds, true);
  const nameOf = new Map(upsellCats.map((c) => [c.id, c.nombre]));
  const lines = config.categorias
    .filter((c) => nameOf.has(c.id))
    .map((c) => `• *${nameOf.get(c.id)}* (${UPSELL_KIND_LABEL[c.tipo].toLowerCase()})`);
  const proposal = makeProposal(
    userId,
    shop,
    'set_pre_checkout_upsell',
    { config },
    `Activar ventas sugeridas: ${lines.length} categoría(s)`,
  );
  return {
    text: `¿Activamos las *ventas sugeridas* en *${shop.nombre}*? 🛍️\n\nAntes de pagar, tus clientes verán sugerencias de:\n${lines.join('\n')}\n\nConfirma y queda lista.`,
    proposal,
  };
}

/** The picture was uploaded for the business itself (its logo), not for a dish. */
export async function proposeBusinessLogo(
  userId: string,
  shop: BusinessShop,
  imageUrl: string,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('cambiar el logo', shop) };
  if (!imageUrl.startsWith('http')) return { text: `Primero elige o toma la imagen del logo 🖼️` };
  const proposal = makeProposal(
    userId,
    shop,
    'update_business_profile',
    { logoUrl: imageUrl },
    `Cambiar el logo de ${shop.nombre}`,
  );
  return {
    text: `¿Usamos esta imagen como logo de *${shop.nombre}*? 🖼️\n\nConfirma para guardarla.`,
    proposal,
  };
}

export async function proposeUpdateProfile(
  userId: string,
  shop: BusinessShop,
  patch: { nombre?: string; descripcionVisual?: string; whatsapp?: string },
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('editar el perfil', shop) };
  if (!patch.nombre && !patch.descripcionVisual && !patch.whatsapp) {
    return { text: `¿Qué cambiamos del perfil? Nombre, descripción o WhatsApp.` };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'update_business_profile',
    patch,
    `Actualizar perfil`,
  );
  const bits = [
    patch.nombre ? `nombre → *${patch.nombre}*` : null,
    patch.descripcionVisual ? `descripción actualizada` : null,
    patch.whatsapp ? `WhatsApp → *${patch.whatsapp}*` : null,
  ].filter(Boolean);
  return {
    text: `¿Guardamos estos cambios en *${shop.nombre}*?\n\n${bits.join('\n')}`,
    proposal,
  };
}

export async function proposeCashSale(
  userId: string,
  shop: BusinessShop,
  opts: { amount?: number; productHint?: string; raw?: string },
): Promise<BusinessToolResult> {
  if (!canManageOrders(shop)) return { text: denied('registrar ventas de caja', shop) };
  const qa = qaIsolationDeniedText(shop);
  if (qa) return { text: qa };

  let amount = opts.amount;
  if (amount == null && opts.raw) amount = extractFxValue(opts.raw) ?? undefined;
  if (amount == null || !Number.isFinite(amount) || amount <= 0) {
    return {
      text: `¿Cuánto fue la venta de caja? 💵\n\nEjemplo: “registra venta de 20$” o “cobré 15 por una hawaiana”.`,
    };
  }

  let productId: string | null = null;
  let productName: string | null = null;
  const hint = opts.productHint || opts.raw || '';
  const t = foldText(hint);
  if (/\b(por|una|un)\b/.test(t) && productNameWords(hint).length > 0) {
    const products = await loadProductsForMatch(shop.comercioId);
    const match = resolveProductMatch(products, hint);
    if (match.status === 'exact') {
      productId = String(match.product.id);
      productName = String(match.product.nombre || '');
    }
  }

  const proposal = makeProposal(
    userId,
    shop,
    'create_cash_sale',
    {
      amount: Math.round(amount * 100) / 100,
      productId,
      productName,
    },
    `Venta de caja ${amount}`,
  );
  const detail = productName ? ` por *${productName}*` : '';
  return {
    text: [
      `¿Registro una venta de caja por *${amount}*${detail}? 📒`,
      '',
      'Se creará un pedido *entregado* en el sistema. Nada se guarda hasta que confirmes.',
    ].join('\n'),
    proposal,
  };
}

async function loadProductsForMatch(comercioId: string): Promise<ProductRow[]> {
  const sb = getServiceSupabaseClient();
  const { data } = await sb
    .from('productos')
    .select('id,nombre,descripcion,precio,disponible')
    .eq('comercio_id', comercioId)
    .limit(200);
  return (data || []) as ProductRow[];
}

function formatCaracasShort(iso: unknown): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('es-VE', {
      timeZone: 'America/Caracas',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(String(iso)));
  } catch {
    return String(iso).slice(0, 16).replace('T', ' ');
  }
}

export async function readAiCredits(shop: BusinessShop): Promise<BusinessToolResult> {
  try {
    const sb = getServiceSupabaseClient();
    await sb.rpc('ensure_ai_credits_wallet', {
      p_commerce_id: shop.comercioId,
      p_initial_credits: 30,
    });
    const { data, error } = await sb
      .from('ai_credits_wallet')
      .select('credits_balance,credits_used,updated_at')
      .eq('commerce_id', shop.comercioId)
      .maybeSingle();
    if (error) {
      return {
        text: `No pude leer tus créditos de IA ahora 😅\n\nIntenta de nuevo o revisa *Créditos IA* en el panel.`,
      };
    }
    const balance = data?.credits_balance != null ? Number(data.credits_balance) : NaN;
    const used = data?.credits_used != null ? Number(data.credits_used) : NaN;
    const balLabel = Number.isFinite(balance) ? Math.floor(balance) : '—';
    const usedLabel = Number.isFinite(used) ? Math.floor(used) : '—';
    const cfg = getBusinessAssistantRuntimeConfig();

    let history: AiCreditsCard['history'] = [];
    try {
      const { data: tx } = await sb
        .from('ai_credits_transactions')
        .select('amount,type,reason,metadata,created_at')
        .eq('commerce_id', shop.comercioId)
        .order('created_at', { ascending: false })
        .limit(10);
      history = ((tx || []) as Array<Record<string, unknown>>).map((row) => {
        const label = describeAiCreditMovement({
          type: row.type as string | null,
          reason: row.reason as string | null,
          metadata: row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : null,
        });
        const amt = Number(row.amount);
        const abs = Number.isFinite(amt) ? Math.abs(Math.trunc(amt)) : null;
        return {
          title: label.title,
          detail: label.detail && label.detail !== row.reason ? label.detail : null,
          amount: abs == null ? null : label.isCredit ? abs : -abs,
          isCredit: label.isCredit,
          whenLabel: formatCaracasShort(row.created_at),
        };
      });
    } catch {
      history = [];
    }
    const recentLines = history.slice(0, 5).map(
      (h) => `• ${h.amount == null ? '—' : `${h.amount > 0 ? '+' : ''}${h.amount}`} · ${h.title}`,
    );
    const card: AiCreditsCard = {
      type: 'ai_credits',
      shopName: shop.nombre,
      balance: Number.isFinite(balance) ? Math.floor(balance) : null,
      used: Number.isFinite(used) ? Math.floor(used) : null,
      lowBalance: Number.isFinite(balance) && balance < 5,
      history,
      panelUrl: cfg.panelUrl,
    };

    return {
      card,
      text: [
        `🤖 *Créditos IA · ${shop.nombre}*`,
        '',
        `• Saldo: *${balLabel}*`,
        `• Usados (histórico): *${usedLabel}*`,
        recentLines.length ? '' : null,
        recentLines.length ? '*Últimos movimientos:*' : null,
        ...recentLines,
        '',
        `⚠️ *No puedo vender ni recargar créditos desde el chat.*`,
        `En la app tampoco hay botón de compra activo todavía (paquetes *próximamente*; cuando exista, será con el mismo Pago Móvil del plan).`,
        `Consulta saldo e historial en *Créditos IA*: ${cfg.panelUrl}`,
      ]
        .filter((x) => x != null)
        .join('\n'),
    };
  } catch {
    return { text: `No pude leer créditos de IA ahora. Revisa el panel en *Créditos IA*.` };
  }
}

async function loadKioskConfig(shop: BusinessShop): Promise<Record<KioskKey, boolean>> {
  const sb = getServiceSupabaseClient();
  const { data, error } = await sb
    .from('comercios')
    .select('branding_ia')
    .eq('id', shop.comercioId)
    .maybeSingle();
  if (error) throw error;
  const { parseKioskHomeConfig } = await import('../../../_lib/kiosk-home-config');
  const branding = data?.branding_ia ?? null;
  const configRecord =
    branding && typeof branding === 'object'
      ? ((branding as Record<string, unknown>).config_negocio as Record<string, unknown> | undefined)
      : undefined;
  return parseKioskHomeConfig(configRecord?.inicio_menu ?? configRecord);
}

function buildKioskCard(shop: BusinessShop, values: Record<KioskKey, boolean>, proposed?: boolean): KioskCard {
  return {
    type: 'kiosk',
    shopName: shop.nombre,
    logoUrl: shop.logoUrl || null,
    canEdit: canManageSettings(shop),
    values,
    publicUrl: shop.slug ? `https://elmenuxfa.com/v/${encodeURIComponent(shop.slug)}` : null,
    ...(proposed ? { proposed: true } : {}),
  };
}

/** Kiosk card submit: diff against what is saved, keep a way into the menu, then propose. */
export async function submitKioskForm(
  userId: string,
  shop: BusinessShop,
  raw: Record<string, unknown>,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('configurar inicio del menú / kiosk', shop) };
  const current = await loadKioskConfig(shop);
  const input = (raw.values && typeof raw.values === 'object' ? raw.values : {}) as Record<string, unknown>;
  const next = { ...current };
  for (const k of KIOSK_KEYS) if (typeof input[k] === 'boolean') next[k] = input[k] as boolean;
  if (!KIOSK_ENTRY_KEYS.some((k) => next[k])) {
    return {
      text: 'Deja al menos un botón para entrar al menú (Ver menú, Comer aquí, Para llevar, Delivery o Catálogo) — si no, el cliente no puede pedir. No preparé ningún cambio.',
      card: buildKioskCard(shop, current),
    };
  }
  const patch: KioskHomePatch = {};
  for (const k of KIOSK_KEYS) if (next[k] !== current[k]) patch[k] = next[k];
  if (!Object.keys(patch).length) {
    return { text: 'El inicio del menú ya está así — no hay cambios que guardar.', card: buildKioskCard(shop, current) };
  }
  const result = await proposeKioskHome(userId, shop, patch);
  return { ...result, card: buildKioskCard(shop, next, true) };
}

export async function readKioskSettings(shop: BusinessShop): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  try {
    const kiosk = await loadKioskConfig(shop);
    const on = (v: boolean) => (v ? '✅' : '—');
    const card = buildKioskCard(shop, kiosk);
    return {
      text: [
        `🖥️ *Pantalla de inicio (kiosk) · ${shop.nombre}*`,
        '',
        `${on(kiosk.comerAqui)} Comer aquí · ${on(kiosk.paraLlevar)} Para llevar · ${on(kiosk.delivery)} Delivery`,
        `${on(kiosk.verMenu)} Ver menú · ${on(kiosk.catalogo)} Catálogo`,
        `${on(kiosk.calificacion)} Calificación · ${on(kiosk.ubicacion)} Ubicación · ${on(kiosk.redes)} Redes · ${on(kiosk.verMetodosPago)} Métodos de pago`,
        '',
        card.canEdit
          ? 'Actívalos o desactívalos en la tarjeta de abajo; verás la vista previa antes de confirmar.'
          : 'Con tu rol puedes verlo; cambiarlo lo hace el dueño o un administrador.',
      ].join('\n'),
      card,
    };
  } catch {
    return {
      text: `La configuración del kiosk está en el panel 📱\n\n${cfg.panelUrl} → ajustes de inicio del menú público.`,
    };
  }
}

const DEVICE_LABEL: Record<string, string> = {
  android: 'Android',
  ios: 'iPhone / iPad',
  web: 'Navegador',
  macos: 'Mac',
  windows: 'Windows',
  linux: 'Linux',
};

export async function readNotificationStatus(shop: BusinessShop, userId?: string): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  let devices: NotificationsCard['devices'] = [];
  let devicesKnown = false;
  if (userId) {
    try {
      const sb = getServiceSupabaseClient();
      const { data, error } = await sb
        .from('user_tokens')
        .select('device_type,updated_at')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(10);
      if (!error) {
        devicesKnown = true;
        devices = ((data || []) as Array<Record<string, unknown>>).map((d) => ({
          label: DEVICE_LABEL[String(d.device_type || '').toLowerCase()] || 'Dispositivo',
          updatedLabel: formatCaracasShort(d.updated_at),
        }));
      }
    } catch {
      devicesKnown = false;
    }
  }
  let panelHost = 'app.elmenuxfa.com';
  try {
    panelHost = new URL(cfg.panelUrl).host || panelHost;
  } catch {
    // keep default
  }
  const card: NotificationsCard = { type: 'notifications', shopName: shop.nombre, devices, devicesKnown, panelUrl: cfg.panelUrl, panelHost };
  return {
    card,
    text: [
      `🔔 *Notificaciones · ${shop.nombre}*`,
      '',
      devicesKnown
        ? devices.length
          ? `Avisos de *pedidos nuevos* activos en *${devices.length}* dispositivo(s) tuyo(s).`
          : 'Todavía *ningún dispositivo tuyo* tiene avisos de pedidos nuevos.'
        : 'No pude confirmar en qué dispositivos tienes avisos.',
      `Se activan entrando al panel (${panelHost}) y aceptando el permiso del navegador o de la app.`,
      'Las notificaciones vía WhatsApp se configuran en la supervisión de chats, no desde este asistente.',
    ].join('\n'),
  };
}

export async function readMenuPdfHint(shop: BusinessShop): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  if (!shop.slug) {
    return {
      text: [
        `📄 Aún no hay slug público para generar el PDF.`,
        `Cuando el menú esté publicado, pide de nuevo *PDF del menú*.`,
        `Panel: ${cfg.panelUrl}`,
      ].join('\n'),
    };
  }
  try {
    const sb = getServiceSupabaseClient();
    const [{ data: comercio }, { data: categorias }, { data: productos }] =
      await Promise.all([
        sb
          .from('comercios')
          .select('logo_url,moneda')
          .eq('id', shop.comercioId)
          .maybeSingle(),
        sb
          .from('categorias')
          .select('id,nombre,orden')
          .eq('comercio_id', shop.comercioId)
          .order('orden', { ascending: true }),
        sb
          .from('productos')
          .select('id,nombre,precio,disponible,categoria_id,opciones_menu')
          .eq('comercio_id', shop.comercioId)
          .order('nombre', { ascending: true })
          .limit(250),
      ]);

    const { getProductMinimumPrice } = await import('../../../_lib/menu-product-options');
    const {
      ensureMenuPrintKitPdfUrl,
      ensureMenuCartaPdfUrl,
    } = await import('./menu-assets');
    const currency = String(comercio?.moneda || 'USD').toUpperCase();
    const catName = new Map(
      (categorias || []).map((c) => [c.id as string, String(c.nombre || 'Otros')]),
    );
    const lines = (productos || []).map((p) => {
      const min = getProductMinimumPrice(p as never);
      const priceLabel =
        Number.isFinite(min) && min > 0
          ? `${currency} ${Math.round(min * 100) / 100}`
          : 'Consultar';
      return {
        name: String(p.nombre || 'Producto'),
        priceLabel,
        available: p.disponible !== false,
        category: catName.get(String(p.categoria_id || '')) || 'Otros',
      };
    });

    const rejectHint = (r: PromiseSettledResult<unknown>): string | null => {
      if (r.status !== 'rejected') return null;
      const msg = r.reason instanceof Error ? r.reason.message : String(r.reason);
      console.error('[asistente-negocio] menu_pdf_failed', msg.slice(0, 220));
      const staged = msg.match(/^menu_pdf_([a-z0-9_]+):(.*)$/i);
      if (staged) {
        const cause = staged[2].replace(/\s+/g, ' ').trim().slice(0, 72);
        return cause ? `${staged[1]}:${cause}` : staged[1];
      }
      return msg.slice(0, 80);
    };

    const [kitRes, cartaRes] = await Promise.allSettled([
      ensureMenuPrintKitPdfUrl({
        comercioId: shop.comercioId,
        slug: shop.slug,
        businessName: shop.nombre,
        logoUrl: (comercio?.logo_url as string | null) || null,
      }),
      ensureMenuCartaPdfUrl({
        comercioId: shop.comercioId,
        slug: shop.slug,
        businessName: shop.nombre,
        currency,
        products: lines,
      }),
    ]);
    const kit = kitRes.status === 'fulfilled' ? kitRes.value : null;
    const carta = cartaRes.status === 'fulfilled' ? cartaRes.value : null;
    const kitHint = rejectHint(kitRes);
    const cartaHint = rejectHint(cartaRes);
    const plainUrl = (kit || carta)?.plainUrl || publicMenuPlainUrl(shop.slug);
    const qrUrl = (kit || carta)?.menuUrl || publicMenuQrUrl(shop.slug);

    if (!kit && !carta) {
      console.error('[asistente-negocio] menu_pdf_error', 'menu_pdf_all_failed', {
        kit: kitHint,
        carta: cartaHint,
      });
      return {
        text: [
          `No pude generar los PDF ahora 😅`,
          `Falló la *carta*${cartaHint ? ` (${cartaHint})` : ''} y el *kit QR*${kitHint ? ` (${kitHint})` : ''}.`,
          `Usa *Reintentar PDFs* en la tarjeta de abajo. Si sigue fallando, es temporal del servidor (no de tu menú).`,
          `Panel: ${cfg.panelUrl}`,
          plainUrl ? `Menú: ${plainUrl}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        card: buildShareCard(shop, {
          plainUrl,
          qrUrl,
          qrImageUrl: null,
          carta: { url: null, errorHint: cartaHint },
          kit: { url: null, errorHint: kitHint },
          productCount: lines.length,
        }),
      };
    }

    const primary = carta
      ? { url: carta.pdfUrl, name: `carta-${shop.slug}.pdf`, label: `Carta PDF · ${shop.nombre}` }
      : { url: kit!.pdfUrl, name: `qr-${shop.slug}.pdf`, label: `Kit QR PDF · ${shop.nombre}` };

    return {
      card: buildShareCard(shop, {
        plainUrl,
        qrUrl,
        qrImageUrl: kit?.imageUrl ?? null,
        carta: { url: carta?.pdfUrl ?? null, errorHint: carta ? null : cartaHint },
        kit: { url: kit?.pdfUrl ?? null, errorHint: kit ? null : kitHint },
        productCount: lines.length,
      }),
      text: [
        `📄 *PDFs del menú · ${shop.nombre}*`,
        '',
        carta
          ? `1) *Carta* (categorías + precios): ${carta.pdfUrl}`
          : `1) *Carta*: no se pudo generar${cartaHint ? ` (${cartaHint})` : ''} — reintenta en un momento.`,
        kit
          ? `2) *Kit QR* (póster A4 para imprimir): ${kit.pdfUrl}`
          : `2) *Kit QR*: no se pudo generar${kitHint ? ` (${kitHint})` : ''}.`,
        '',
        `Menú online: ${plainUrl}`,
        `QR de mesa: ${qrUrl}`,
        '',
        `Productos listados: *${lines.length}* (máx. 250).`,
        `Abajo: *descarga ${carta ? 'la carta' : 'el kit QR'} en PDF*${kit ? ' + vista previa del QR' : ''}.`,
        'Para solo el PNG del QR: pide *enlace del menú* o *descargar QR*.',
      ].join('\n'),
      imageUrl: kit?.imageUrl,
      fileAttachment: { ...primary, mime: 'application/pdf' },
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[asistente-negocio] menu_pdf_error', msg.slice(0, 160));
    const plainUrl = shop.slug ? publicMenuPlainUrl(shop.slug) : '';
    const qrUrl = shop.slug ? publicMenuQrUrl(shop.slug) : plainUrl;
    const hint = msg.match(/^menu_pdf_([a-z0-9_]+)/i)?.[1] || msg.slice(0, 40);
    return {
      text: [
        `No pude generar los PDF ahora 😅`,
        `Detalle: ${hint}`,
        `Usa *Reintentar PDFs* en la tarjeta de abajo, o en la app: *Compartir / QR*.`,
        `Panel: ${cfg.panelUrl}`,
        plainUrl ? `Menú: ${plainUrl}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      ...(shop.slug
        ? {
            card: buildShareCard(shop, {
              plainUrl,
              qrUrl,
              qrImageUrl: null,
              carta: { url: null, errorHint: hint },
              kit: { url: null, errorHint: hint },
            }),
          }
        : {}),
    };
  }
}

export type KioskHomePatch = Partial<{
  verMenu: boolean;
  comerAqui: boolean;
  paraLlevar: boolean;
  delivery: boolean;
  catalogo: boolean;
  calificacion: boolean;
  ubicacion: boolean;
  redes: boolean;
  verMetodosPago: boolean;
}>;

export async function proposeKioskHome(
  userId: string,
  shop: BusinessShop,
  patch: KioskHomePatch,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) {
    return { text: denied('configurar inicio del menú / kiosk', shop) };
  }
  const keys = Object.keys(patch).filter(
    (k) => (patch as Record<string, unknown>)[k] !== undefined,
  );
  if (!keys.length) {
    return {
      text: `Dime qué botón del kiosk quieres cambiar (ej. *activa delivery en el inicio*, *quita comer aquí*).`,
    };
  }
  const labels: Record<string, string> = {
    verMenu: 'Ver menú',
    comerAqui: 'Comer aquí',
    paraLlevar: 'Para llevar',
    delivery: 'Delivery',
    catalogo: 'Catálogo',
    calificacion: 'Calificación',
    ubicacion: 'Ubicación',
    redes: 'Redes',
    verMetodosPago: 'Métodos de pago',
  };
  const lines = keys.map((k) => {
    const on = (patch as Record<string, boolean | undefined>)[k] === true;
    return `• ${labels[k] || k}: ${on ? '✅ activar' : '— desactivar'}`;
  });
  const proposal = makeProposal(
    userId,
    shop,
    'set_kiosk_home',
    patch as Record<string, unknown>,
    'Actualizar pantalla de inicio (kiosk)',
  );
  return {
    text: [
      `¿Aplicamos estos botones de *inicio / kiosk* en *${shop.nombre}*?`,
      '',
      ...lines,
      '',
      'Confirma para guardar (mismo sitio que Configuración → Inicio del menú).',
    ].join('\n'),
    proposal,
  };
}

export type { CanonicalOrderStatus };
