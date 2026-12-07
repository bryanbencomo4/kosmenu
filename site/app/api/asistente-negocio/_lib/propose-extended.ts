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
  rateCurrencies,
  rateSentence,
  resolveFxTarget,
} from './fx';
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

export async function listPromoRules(shop: BusinessShop): Promise<BusinessToolResult> {
  if (!canManageMarketing(shop)) return { text: denied('gestionar promociones', shop) };
  const sb = getServiceSupabaseClient();
  const { data } = await sb
    .from('upsell_rules')
    .select('id,name,enabled')
    .eq('comercio_id', shop.comercioId)
    .order('created_at', { ascending: false })
    .limit(30);
  const rows = data || [];
  if (!rows.length) {
    return {
      text: `Todavía no tienes promociones en *${shop.nombre}* 🏷️\n\nPuedo crear una (ej. «crea promo 2x1 en pizzas»), pausar o eliminar cuando tengas.`,
    };
  }
  const lines = rows.map(
    (r) => `• *${String(r.name || 'Promo')}* — ${r.enabled ? 'activa' : 'pausada'}`,
  );
  return {
    text: `Promos de *${shop.nombre}*:\n${lines.join(
      '\n',
    )}\n\n¿Qué hacemos? Crear una nueva, pausar o eliminar (dime el nombre).`,
  };
}

export async function proposeCreateProduct(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('crear productos', shop) };
  const sb = getServiceSupabaseClient();
  const precio = parsePriceFromText(userText);
  let nombre = extractQuotedOrName(userText);
  // "pizza margarita" style — keep food words if extract stripped too much
  if (nombre.length < 2) {
    const m = userText.match(
      /\b(?:pizza|hamburguesa|arepa|jugo|refresco|empanada|combo)\s+([a-záéíóúñ0-9 ]{2,40})/i,
    );
    if (m) nombre = `${m[0]}`.replace(/\s+/g, ' ').trim();
  }
  if (nombre.length < 2) {
    return {
      text: `¿Cómo se llama el producto y a cuánto? 🍽️\n\nEj: “Agrégame una pizza margarita a 8”.`,
    };
  }
  if (precio == null) {
    return {
      text: `*${nombre}* — ¿a qué precio lo dejamos? (ej. “a 8”)`,
    };
  }
  const { data: cats } = await sb
    .from('categorias')
    .select('id,nombre')
    .eq('comercio_id', shop.comercioId)
    .order('orden', { ascending: true })
    .limit(50);
  const catList = (cats || []) as Array<{ id: string; nombre: string }>;
  // Respect explicit "en <categoría>" when the merchant names an existing category.
  let chosenCat = catList[0] ?? null;
  const catMention = userText.match(
    /\ben\s+(?:la\s+categor[ií]a\s+)?([a-záéíóúñü0-9][a-záéíóúñü0-9 ]{1,40})\s*$/i,
  );
  if (catMention?.[1]) {
    const wanted = foldText(catMention[1].trim());
    const matched = catList.find(
      (c) => foldText(c.nombre) === wanted || foldText(c.nombre).includes(wanted),
    );
    if (matched) {
      chosenCat = matched;
      // Avoid leaving "en <categoría>" inside the product name.
      nombre = nombre
        .replace(new RegExp(`\\s+en\\s+(?:la\\s+categor[ií]a\\s+)?${catMention[1].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i'), '')
        .trim();
    }
  }
  const categoriaId = chosenCat?.id ? String(chosenCat.id) : null;
  const catName = chosenCat?.nombre ? String(chosenCat.nombre) : 'sin categoría';
  const proposal = makeProposal(
    userId,
    shop,
    'create_product',
    { nombre, precio, categoriaId },
    `Crear producto ${nombre} a ${precio}${shop.moneda ? ` ${shop.moneda}` : ''}`,
  );
  return {
    text: `¿Creamos este producto? 🍽️\n\n• *${nombre}*\n• Precio: *${precio}*${
      shop.moneda ? ` ${shop.moneda}` : ''
    }\n• Categoría: *${catName}*\n\nConfirma y lo guardo ✅`,
    proposal,
  };
}

export async function proposeDeleteProduct(
  userId: string,
  shop: BusinessShop,
  productHint: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('eliminar productos', shop) };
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
    .select('id,nombre,precio,disponible,descripcion,categoria_id')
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

  // Category lookup only when the owner asked to move the product.
  let targetCategory: { id: string; nombre: string } | null = null;
  let categories: Array<{ id: string; nombre: string }> = [];
  if (categoryWanted || p.categoria_id) {
    const { data: cats } = await sb
      .from('categorias')
      .select('id,nombre')
      .eq('comercio_id', shop.comercioId)
      .limit(60);
    categories = (cats || []).map((c) => ({ id: String(c.id), nombre: String(c.nombre) }));
  }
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

  if (lines.length === 0) {
    if (/\b(renombra|renombrar|cambia(r)? (el )?nombre)\b/i.test(userText)) {
      return { text: `*${p.nombre}* — ¿cómo quieres que se llame ahora?` };
    }
    return {
      text: `*${p.nombre}* — ¿qué le cambiamos? Puedo cambiar el nombre, la descripción, el precio, el precio tachado, la categoría o si está disponible.`,
    };
  }

  const plain = lines.map((l) => l.replace(/\*/g, ''));
  const proposal = makeProposal(
    userId,
    shop,
    'update_product',
    data,
    `Editar ${String(p.nombre)}: ${plain.join(' · ')}`,
  );
  const onlyRename = lines.length === 1 && data.nombre !== undefined;
  return {
    text: onlyRename
      ? `¿Renombramos *${p.nombre}* a *${newName}*? ✏️\n\nConfirma y lo actualizo.`
      : `¿Hacemos estos cambios en *${p.nombre}*? ✏️\n\n${lines.map((l) => `• ${l}`).join('\n')}\n\nConfirma y lo actualizo.`,
    proposal,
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

function friendlyPaymentDetails(raw: unknown): string {
  if (raw == null) return '';
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s || /token|password|secret|api[_-]?key/i.test(s)) return '';
    try {
      parsed = JSON.parse(s);
    } catch {
      // Plain note — keep short, never look like JSON / tipo codes.
      if (s.startsWith('{') || s.startsWith('[') || /__/.test(s)) return '';
      return s.length <= 80 ? ` — ${s}` : '';
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '';
  const obj = parsed as {
    name?: unknown;
    fields?: Array<{ label?: unknown; value?: unknown; type?: unknown }>;
  };
  const bits: string[] = [];
  if (typeof obj.name === 'string' && obj.name.trim()) bits.push(obj.name.trim());
  const fields = Array.isArray(obj.fields) ? obj.fields : [];
  for (const f of fields) {
    if (!f || typeof f !== 'object') continue;
    const label = typeof f.label === 'string' ? f.label.trim() : '';
    const value = typeof f.value === 'string' ? f.value.trim() : '';
    const type = typeof f.type === 'string' ? f.type.trim().toLowerCase() : '';
    if (/token|password|secret|otp|api/.test(`${label} ${type} ${value}`)) continue;
    if (label && value) bits.push(`${label}: ${value}`);
    else if (value) bits.push(value);
  }
  // Never dump raw object keys (formato raro / JSON en el chat).
  if (!bits.length) return '';
  const summary = bits.slice(0, 3).join(' · ');
  return summary.length <= 100 ? ` — ${summary}` : '';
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
  const lines = data.map((m) => {
    const tipo = String(m.tipo || '')
      .split('__')[0]
      .replace(/_/g, ' ')
      .trim();
    const det = friendlyPaymentDetails(m.detalles);
    return `• *${m.nombre}*${tipo ? ` (${tipo})` : ''}${det}`;
  });
  return { text: `Métodos de pago de *${shop.nombre}* 💳\n\n${lines.join('\n')}` };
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

export async function readDeliveryConfig(shop: BusinessShop): Promise<BusinessToolResult> {
  const sb = getServiceSupabaseClient();
  const { data } = await sb
    .from('comercios')
    .select('permite_delivery,branding_ia')
    .eq('id', shop.comercioId)
    .maybeSingle();
  const cfg =
    data?.branding_ia &&
    typeof data.branding_ia === 'object' &&
    (data.branding_ia as Record<string, unknown>).config_negocio &&
    typeof (data.branding_ia as Record<string, unknown>).config_negocio === 'object'
      ? (((data.branding_ia as Record<string, unknown>).config_negocio as Record<string, unknown>)
          .delivery_config as Record<string, unknown> | undefined)
      : undefined;
  const enabled = cfg?.enabled === true || data?.permite_delivery === true;
  const price = cfg?.fixed_price;
  const zones = Array.isArray(cfg?.zones) ? cfg!.zones.length : 0;
  const areas = Array.isArray(cfg?.area_zones) ? cfg!.area_zones.length : 0;
  return {
    text: [
      `Delivery en *${shop.nombre}* 🛵`,
      `• Estado: ${enabled ? '🟢 activo' : '🔴 inactivo'}`,
      price != null ? `• Tarifa fija: *${price}*` : null,
      cfg?.pricing_type ? `• Modo: *${cfg.pricing_type}*` : null,
      zones ? `• Intervalos: *${zones}*` : null,
      areas ? `• Polígonos: *${areas}*` : null,
    ]
      .filter(Boolean)
      .join('\n'),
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

export async function listStaff(shop: BusinessShop): Promise<BusinessToolResult> {
  if (!canManageStaff(shop)) return { text: denied('ver el equipo', shop) };
  const sb = getServiceSupabaseClient();
  const { data, error } = await sb.rpc('list_comercio_team', {
    p_comercio_id: shop.comercioId,
  });
  if (!error && Array.isArray(data) && data.length) {
    const lines = data.slice(0, 20).map((r: Record<string, unknown>) => {
      const email = String(r.email || r.member_email || r.invite_email || '').slice(0, 40);
      const role = String(r.role || r.member_role || '—');
      const status = String(r.status || r.invite_status || 'active');
      return `• ${email || 'miembro'} — *${role}* (${status})`;
    });
    return { text: `Equipo de *${shop.nombre}* 👥\n\n${lines.join('\n')}` };
  }

  // Fallback: members + pending invites (Preview may lack list_comercio_team RPC).
  const [{ data: members }, { data: invites }] = await Promise.all([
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
  const lines: string[] = [];
  for (const m of members || []) {
    lines.push(`• miembro — *${m.role}* (${String(m.id).slice(0, 8)}…)`);
  }
  for (const i of invites || []) {
    lines.push(`• ${i.email} — *${i.role}* (pending)`);
  }
  if (!lines.length) {
    return { text: `Equipo de *${shop.nombre}*: solo tú como propietario por ahora 👥` };
  }
  return { text: `Equipo de *${shop.nombre}* 👥\n\n${lines.join('\n')}` };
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
  if (/\bcocin/.test(t)) role = 'cocina';
  else if (/\bmarket/.test(t)) role = 'marketing';
  else if (/\bmesero|waiter/.test(t)) role = 'mesero';
  else if (/\badmin/.test(t)) role = 'administrador';
  else if (/\bcaja|cajer/.test(t)) role = 'caja';
  const proposal = makeProposal(
    userId,
    shop,
    'invite_staff',
    { email: email.toLowerCase(), role },
    `Invitar ${email} como ${role}`,
  );
  return {
    text: `¿Invitamos a *${email}* como *${role}*? 👥\n\nRecibirá acceso propio — no se comparte contraseña.`,
    proposal,
  };
}

export async function proposeRevokeStaff(
  userId: string,
  shop: BusinessShop,
  userText: string,
): Promise<BusinessToolResult> {
  if (!canManageStaff(shop)) return { text: denied('revocar accesos', shop) };
  const sb = getServiceSupabaseClient();
  const email = userText.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0]?.toLowerCase();
  const { data: invites } = await sb
    .from('comercio_member_invites')
    .select('id,email,role,status')
    .eq('comercio_id', shop.comercioId)
    .eq('status', 'pending')
    .limit(30);
  const hit = (invites || []).find((i) => {
    const e = String(i.email || '').toLowerCase();
    if (email && e === email) return true;
    if (email && e.includes(email.split('@')[0])) return true;
    const hint = extractQuotedOrName(userText).toLowerCase();
    return hint.length >= 3 && e.includes(hint);
  });
  if (!hit) {
    return {
      text: `No encontré una invitación pendiente para revocar 👥\n\nEscribe *equipo* para ver miembros e invitaciones.`,
    };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'revoke_staff',
    { inviteId: String(hit.id), email: String(hit.email) },
    `Revocar ${hit.email}`,
  );
  return {
    text: `¿Revocamos el acceso de *${hit.email}* (*${hit.role}*)? 👥`,
    proposal,
  };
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
    const balance = Number(data?.credits_balance);
    const used = Number(data?.credits_used);
    const balLabel = Number.isFinite(balance) ? Math.floor(balance) : '—';
    const usedLabel = Number.isFinite(used) ? Math.floor(used) : '—';
    const cfg = getBusinessAssistantRuntimeConfig();

    let recentLines: string[] = [];
    try {
      const { data: tx } = await sb
        .from('ai_credits_transactions')
        .select('amount,type,reason,created_at')
        .eq('commerce_id', shop.comercioId)
        .order('created_at', { ascending: false })
        .limit(5);
      recentLines = (tx || []).map((row) => {
        const amt = Number(row.amount);
        const signed = Number.isFinite(amt)
          ? `${amt > 0 ? '+' : ''}${Math.trunc(amt)}`
          : '—';
        const reason = String(row.reason || row.type || 'movimiento').slice(0, 40);
        return `• ${signed} · ${reason}`;
      });
    } catch {
      recentLines = [];
    }

    return {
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

export async function readKioskSettings(shop: BusinessShop): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  try {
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
    const kiosk = parseKioskHomeConfig(configRecord?.inicio_menu ?? configRecord);
    const on = (v: boolean) => (v ? '✅' : '—');
    return {
      text: [
        `🖥️ *Pantalla de inicio (kiosk) · ${shop.nombre}*`,
        '',
        `${on(kiosk.comerAqui)} Comer aquí · ${on(kiosk.paraLlevar)} Para llevar · ${on(kiosk.delivery)} Delivery`,
        `${on(kiosk.verMenu)} Ver menú · ${on(kiosk.catalogo)} Catálogo`,
        '',
        `Puedes cambiarlos aquí: *activa delivery en el kiosk*, *quita comer aquí del inicio*, etc.`,
        `También en la app: *Configuración → Inicio del menú* · ${cfg.panelUrl}`,
      ].join('\n'),
    };
  } catch {
    return {
      text: `La configuración del kiosk está en el panel 📱\n\n${cfg.panelUrl} → ajustes de inicio del menú público.`,
    };
  }
}

export async function readNotificationStatus(shop: BusinessShop): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  return {
    text: [
      `🔔 *Notificaciones · ${shop.nombre}*`,
      '',
      'Las alertas de *nuevos pedidos* en el navegador se activan desde el panel de la app (permiso del navegador).',
      'Las notificaciones vía WhatsApp (Wasender) se configuran en la supervisión de chats, no desde este asistente.',
      '',
      `Abre la app: ${cfg.panelUrl} y concede permiso cuando te lo pida al entrar al panel.`,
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

    const [kit, carta] = await Promise.all([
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

    return {
      text: [
        `📄 *PDFs del menú · ${shop.nombre}*`,
        '',
        `1) *Carta* (categorías + precios): ${carta.pdfUrl}`,
        `2) *Kit QR* (póster A4 para imprimir): ${kit.pdfUrl}`,
        '',
        `Menú online: ${kit.plainUrl}`,
        `QR de mesa: ${kit.menuUrl}`,
        '',
        `Productos listados: *${lines.length}* (máx. 250).`,
        'Abajo: *descarga la carta en PDF* + vista previa del QR.',
        'Para solo el PNG del QR: pide *enlace del menú* o *descargar QR*.',
      ].join('\n'),
      imageUrl: kit.imageUrl,
      // Primary download matches “PDF del menú” / carta; kit URL stays in the text.
      fileAttachment: {
        url: carta.pdfUrl,
        name: `carta-${shop.slug}.pdf`,
        mime: 'application/pdf',
        label: `Carta PDF · ${shop.nombre}`,
      },
    };
  } catch {
    return {
      text: [
        `No pude generar los PDF ahora 😅`,
        `En la app: *Compartir / QR* → imprime póster o revisa el menú.`,
        `Panel: ${cfg.panelUrl}`,
        shop.slug
          ? `Menú: https://elmenuxfa.com/v/${encodeURIComponent(shop.slug)}`
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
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
