import { assertQaCommerceWriteAllowed } from '../../_lib/qa-isolation';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import type { BusinessShop } from './auth';
import { appendBusinessAudit } from './audit';
import {
  getBusinessAssistantRuntimeConfig,
  type BusinessAllowedOp,
} from './config';
import {
  cancelConfirmToken,
  consumeConfirmNonce,
  issueConfirmToken,
  verifyConfirmToken,
  type ConfirmPayload,
} from './confirm';
import {
  formatFlutterScheduleForChat,
  parseBusinessHoursText,
  scheduleFromCardInput,
  scheduleFromStored,
  summarizeSchedule,
  SCHEDULE_DAY_KEYS,
  SCHEDULE_DAY_LABELS,
  type FlutterBusinessSchedule,
} from './hours-parse';
import { publicMenuPlainUrl } from './menu-asset-urls';
import type { BusinessMenuView } from './menu-view';
import { buildMenuView } from './menu-view';
import {
  buildCustomersView,
  buildMetricsView,
  buildOrdersView,
  formatHoursForChat,
  type BusinessAnalyticsView,
  type BusinessCustomersView,
  type BusinessMetricsView,
  type BusinessOrdersView,
} from './orders-view';
import { readBusinessAnalytics, type AnalyticsReadOpts } from './analytics';
import { applyExtendedOp } from './apply-extended';
import {
  BUSINESS_LOGO_TARGET,
  categoryCoverTargetId,
  extractCategoryCoverHint,
  wantsBusinessLogo,
  wantsCategoryCover,
  type ListMenuFilter,
} from './intents';
import { canManageCatalog, canManageOrders, canManageSettings, denied } from './permissions';
import { buildOrderDetailCard, orderCode } from './order-detail';
import {
  getProductMinimumPrice,
  parseProductMenuOptions,
  resolveCartLineUnitPrice,
  type CartLineSelection,
} from '../../../_lib/menu-product-options';
import {
  NO_PRODUCTS_TEXT,
  productNameWords,
  resolveProductMatch,
  whichProductText,
  type ProductRow,
} from './product-match';
import {
  convertWithShopFx,
  currencyLabel,
  describeFx,
  formatMoneyAmount,
  normalizeCurrency,
  rateCurrencies,
} from './fx';
import { loadShopFx } from './fx-load';
import type { BusinessPaymentsView } from './payments-view';
import type { BusinessCard, HoursCard } from './cards';
import { buildProductSheetCard } from './product-sheet-card';
import { buildShareCard } from './share-card';

export type { BusinessPaymentsView } from './payments-view';
export type { BusinessMenuView, BusinessMenuCategory, BusinessMenuProduct } from './menu-view';
export type {
  BusinessAnalyticsView,
  BusinessCustomersView,
  BusinessMetricsView,
  BusinessOrderRow,
  BusinessOrdersView,
} from './orders-view';

export type BusinessProposalCard = {
  action: BusinessAllowedOp;
  confirmToken: string;
  expiresAt: number;
  summary: string;
  details: Record<string, unknown>;
  panelUrl: string;
  /** Second write from the same message, offered as a chip once this one is resolved. */
  followUpText?: string;
};

export type BusinessToolResult = {
  text: string;
  proposal?: BusinessProposalCard;
  productsSample?: Array<{
    id: string;
    nombre: string;
    precio: unknown;
    disponible: boolean | null;
  }>;
  /** Rich menu for in-chat carousels (categories + products). */
  menuView?: BusinessMenuView;
  /** In-chat secure account card (email / password). */
  showAccountCard?: 'password' | 'email' | 'menu';
  /** Registration card for another business under this same account (a second menu). */
  showNewBusiness?: boolean;
  /** Plan payment card (activate or renew the plan without leaving the chat). */
  showPlanPayment?: {
    comercioId: string;
    nombre: string;
    slug: string | null;
    purpose?: 'activate' | 'renew';
  };
  /** Structured orders list (replaces ugly bullet dumps). */
  ordersView?: BusinessOrdersView;
  /** Today's KPI snapshot card. */
  metricsView?: BusinessMetricsView;
  /** Period analytics (aggregates only — no PII). */
  analyticsView?: BusinessAnalyticsView;
  /** Optional QR preview for menu link. */
  imageUrl?: string;
  /** Customer names from recent / today orders. */
  customersView?: BusinessCustomersView;
  /** Payment methods grouped by currency. */
  paymentsView?: BusinessPaymentsView;
  /** Structured card (product form, hours, delivery, …) rendered by `type` on the client. */
  card?: BusinessCard;
  auditId?: string;
  /** Product whose photo the merchant is about to send (drives the in-chat photo picker). */
  awaitPhoto?: { productId: string; productName: string; imageUrl?: string | null };
  /** Uploaded photo waiting for the merchant to say which product it belongs to. */
  pendingImageUrl?: string;
  /** Downloadable file (e.g. finance PDF). */
  fileAttachment?: { url: string; name: string; mime: string; label?: string };
};

function pickProduct(
  products: ProductRow[],
  hint?: string,
): { product: ProductRow | null; ambiguous: ProductRow[] } {
  const result = resolveProductMatch(products, hint);
  if (result.status === 'exact') return { product: result.product, ambiguous: [] };
  if (result.status === 'ambiguous') return { product: null, ambiguous: result.candidates };
  return { product: null, ambiguous: [] };
}

function ambiguousProductText(shopName: string, candidates: ProductRow[]): string {
  const list = candidates
    .slice(0, 6)
    .map((p) => `• ${String(p.nombre || '')}`)
    .join('\n');
  return `Encontré varios parecidos en *${shopName}* 👀\n\n${list}\n\nDime cuál de esos es (basta con una parte del nombre) o tócalo abajo.`;
}

async function loadProducts(comercioId: string, limit: number) {
  const sb = getServiceSupabaseClient();
  const { data, error } = await sb
    .from('productos')
    .select('id,nombre,descripcion,precio,disponible,categoria_id,imagen_url,opciones_menu')
    .eq('comercio_id', comercioId)
    .order('nombre', { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return data || [];
}

async function loadCategories(comercioId: string) {
  const sb = getServiceSupabaseClient();
  const { data, error } = await sb
    .from('categorias')
    .select('id,nombre,imagen_url,orden')
    .eq('comercio_id', comercioId)
    .order('orden', { ascending: true })
    .limit(80);
  if (error) {
    // orden may be missing on older schemas — retry without it.
    const retry = await sb
      .from('categorias')
      .select('id,nombre,imagen_url')
      .eq('comercio_id', comercioId)
      .order('nombre', { ascending: true })
      .limit(80);
    if (retry.error) throw new Error(retry.error.message);
    return retry.data || [];
  }
  return data || [];
}

function makeProposal(
  userId: string,
  shop: BusinessShop,
  op: BusinessAllowedOp,
  data: Record<string, unknown>,
  summary: string,
): BusinessProposalCard {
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

function mapProductsSample(
  products: ProductRow[],
  limit = 8,
) {
  return products.slice(0, limit).map((p) => ({
    id: String(p.id),
    nombre: String(p.nombre || ''),
    precio: p.precio,
    disponible: typeof p.disponible === 'boolean' ? p.disponible : null,
  }));
}

function priceOf(p: ProductRow): number {
  const n = Number(p.precio);
  return Number.isFinite(n) ? n : 0;
}

function applyMenuFilter(
  products: ProductRow[],
  categories: Array<{ id: unknown; nombre: unknown }>,
  filter?: ListMenuFilter,
): ProductRow[] {
  if (!filter) return products;
  let rows = [...products];

  if (filter.categoryHint) {
    const stem = filter.categoryHint.toLowerCase();
    const catIds = new Set(
      categories
        .filter((c) => String(c.nombre || '').toLowerCase().includes(stem))
        .map((c) => String(c.id)),
    );
  const stemInName = (p: ProductRow) =>
      String(p.nombre || '')
        .toLowerCase()
        .includes(stem);
    rows = rows.filter(
      (p) =>
        (p.categoria_id && catIds.has(String(p.categoria_id))) ||
        stemInName(p) ||
        (!catIds.size && stemInName(p)),
    );
  }

  if (filter.searchHint) {
    const { product, ambiguous, none } = (() => {
      const r = resolveProductMatch(rows, filter.searchHint);
      if (r.status === 'exact') return { product: r.product, ambiguous: [] as ProductRow[], none: false };
      if (r.status === 'ambiguous') return { product: null, ambiguous: r.candidates, none: false };
      return { product: null, ambiguous: [] as ProductRow[], none: true };
    })();
    if (product) rows = [product];
    else if (ambiguous.length) rows = ambiguous;
    else if (none) {
      const needle = filter.searchHint.toLowerCase();
      rows = rows.filter((p) => String(p.nombre || '').toLowerCase().includes(needle));
    }
  }

  if (filter.noImage) {
    rows = rows.filter((p) => !p.imagen_url);
  }

  if (filter.agotadosOnly) {
    rows = rows.filter((p) => p.disponible === false);
  }

  if (filter.sortPrice === 'desc') {
    rows = [...rows].sort((a, b) => priceOf(b) - priceOf(a));
  } else if (filter.sortPrice === 'asc') {
    rows = [...rows].sort((a, b) => priceOf(a) - priceOf(b));
  }

  return rows;
}

export async function listMenu(
  shop: BusinessShop,
  opts?: { filter?: ListMenuFilter },
): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  const [products, categories] = await Promise.all([
    loadProducts(shop.comercioId, Math.max(cfg.maxProductsSample, 120)),
    loadCategories(shop.comercioId),
  ]);
  const filtered = applyMenuFilter(products, categories, opts?.filter);
  const menuView = buildMenuView(shop, categories, filtered);
  const status =
    shop.enLinea === true ? '🟢' : shop.enLinea === false ? '🔴' : '⚪️';
  const n = menuView.products.length;
  const cats = menuView.categories.length;

  if (opts?.filter?.countOnly && opts.filter.categoryHint) {
    const label = opts.filter.categoryHint;
    return {
      text:
        n === 0
          ? `No veo productos tipo *${label}* en *${shop.nombre}* ahora mismo.`
          : `Tienes *${n}* producto${n === 1 ? '' : 's'} que encajan con *${label}* en *${shop.nombre}* 📦`,
      productsSample: mapProductsSample(filtered, 12),
      menuView: n > 0 ? menuView : undefined,
    };
  }

  if (opts?.filter?.noImage) {
    return {
      text:
        n === 0
          ? `¡Bien! Todos tus productos tienen foto en *${shop.nombre}* 🖼️`
          : `*${n}* producto${n === 1 ? '' : 's'} sin foto en *${shop.nombre}* 🖼️\n\nTócalo abajo para subir imagen.`,
      productsSample: mapProductsSample(filtered, 16),
      menuView,
    };
  }

  if (opts?.filter?.agotadosOnly) {
    return {
      text:
        n === 0
          ? `Ahora mismo *ningún* producto está marcado como agotado/oculto en *${shop.nombre}* ✅\n\n(El chat no lleva “poco stock” numérico: solo disponible / agotado.)`
          : `*${n}* producto${n === 1 ? '' : 's'} agotado${n === 1 ? '' : 's'} u oculto${n === 1 ? '' : 's'} en *${shop.nombre}* 🔴`,
      productsSample: mapProductsSample(filtered, 16),
      menuView: n > 0 ? menuView : undefined,
    };
  }

  if (opts?.filter?.sortPrice) {
    const top = filtered.slice(0, 12);
    return {
      text:
        n === 0
          ? `No hay productos para ordenar por precio.`
          : `Productos ${opts.filter.sortPrice === 'desc' ? 'más caros' : 'más baratos'} primero — *${shop.nombre}* 💵`,
      productsSample: mapProductsSample(top, 12),
      menuView: buildMenuView(shop, categories, top),
    };
  }

  if (opts?.filter?.searchHint || opts?.filter?.categoryHint) {
    return {
      text:
        n === 0
          ? `No encontré resultados para ese filtro en *${shop.nombre}*.`
          : `Encontré *${n}* resultado${n === 1 ? '' : 's'} en *${shop.nombre}* 👇`,
      productsSample: mapProductsSample(filtered, 16),
      menuView,
    };
  }

  return {
    text:
      n === 0
        ? `Todavía no veo productos en *${shop.nombre}* 🙈\n\n¿Agregamos el primero?`
        : `Aquí está el menú de *${shop.nombre}* ${status}\n\n${cats} categorí${cats === 1 ? 'a' : 'as'} · ${n} producto${n === 1 ? '' : 's'}.\nDesliza cada fila o toca *Ver* — y toca un plato para gestionarlo 👇`,
    productsSample: mapProductsSample(products),
    menuView,
  };
}

export async function showProductSheet(
  shop: BusinessShop,
  productHint?: string,
): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  const [products, categories] = await Promise.all([
    loadProducts(shop.comercioId, Math.max(cfg.maxProductsSample, 300)),
    loadCategories(shop.comercioId),
  ]);
  if (!products.length) return { text: NO_PRODUCTS_TEXT };

  const named = productNameWords(productHint).length > 0;
  const { product: match, ambiguous } = named
    ? pickProduct(products, productHint)
    : { product: null, ambiguous: [] as ProductRow[] };

  if (ambiguous.length) {
    return {
      text: ambiguousProductText(shop.nombre, ambiguous),
      productsSample: mapProductsSample(ambiguous),
      menuView: buildMenuView(shop, categories, ambiguous, {
        promptPrefix: 'Ficha de ',
        label: 'Toca el producto para ver su ficha',
      }),
    };
  }
  if (!match) {
    return {
      text: whichProductText(
        '¿De cuál producto quieres ver la ficha? 📋\n\nTócalo abajo o escríbeme el nombre.',
        productHint,
      ),
      productsSample: mapProductsSample(products),
      menuView: buildMenuView(shop, categories, products, {
        promptPrefix: 'Ficha de ',
        label: 'Toca el producto para ver su ficha',
      }),
    };
  }

  const catName =
    categories.find((c) => String(c.id) === String(match.categoria_id))?.nombre ?? '—';
  const catRow = categories.find((c) => String(c.id) === String(match.categoria_id)) ?? null;
  const disponible =
    match.disponible === false ? 'Agotado / oculto' : match.disponible === true ? 'Disponible' : '—';
  const foto = match.imagen_url ? 'Sí' : 'No';
  const desc =
    match.descripcion != null && String(match.descripcion).trim()
      ? String(match.descripcion).trim()
      : '_Sin descripción cargada._';
  const mon = shop.moneda ? ` ${shop.moneda}` : '';
  const hintFold = String(productHint || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const wantsGrande = /\bgrande\b/.test(hintFold);
  const wantsNormal = /\bnormal\b/.test(hintFold) || /\bpersonal\b/.test(hintFold);
  const options = parseProductMenuOptions((match as { opciones_menu?: unknown }).opciones_menu);
  const sizeLines: string[] = [];
  let priceLine = `• Precio base: *${match.precio ?? '—'}*${mon}`;
  if (options?.grupos?.length || options?.tamanos?.length) {
    const sizeGroup =
      options.grupos?.find((g) => /tamano|tamaño|size/i.test(g.nombre || '')) || null;
    const choices =
      sizeGroup?.opciones?.map((o) => ({ id: o.id, nombre: o.nombre, precio: o.precio })) ||
      options.tamanos?.map((t) => ({ id: t.id, nombre: t.label || t.id, precio: t.precio })) ||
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
              opciones_menu: (catRow as { opciones_menu?: unknown }).opciones_menu,
            }
          : null,
        selection,
      );
      sizeLines.push(`• ${c.nombre}: *${unit}*${mon}`);
    }
    if (sizeLines.length) {
      const pick = wantsGrande
        ? sizeLines.find((l) => /grande/i.test(l))
        : wantsNormal
          ? sizeLines.find((l) => /normal|personal/i.test(l))
          : null;
      priceLine = pick
        ? `• Precio (${wantsGrande ? 'Grande' : 'Normal'}): *${pick.replace(/^•\s*[^:]+:\s*/, '')}*`
        : `• Precios por tamaño:\n${sizeLines.join('\n')}`;
    }
  }

  const sheet = buildProductSheetCard({
    shopName: shop.nombre,
    currency: shop.moneda || 'USD',
    product: match,
    category: catRow,
    productHint,
  });

  return {
    text: [
      `📋 *Ficha — ${match.nombre}*`,
      '',
      priceLine,
      `• Descripción: ${desc}`,
      `• Categoría: *${catName}*`,
      `• Disponibilidad: ${disponible}`,
      `• Foto: ${foto}`,
      '',
      'Abajo tienes la ficha. ¿Quieres cambiar algo? Dímelo y te preparo la confirmación.',
    ].join('\n'),
    productsSample: mapProductsSample([match], 1),
    card: sheet,
  };
}

/** Solo categorías (H2 lectura). */
export async function listCategories(shop: BusinessShop): Promise<BusinessToolResult> {
  const categories = await loadCategories(shop.comercioId);
  if (!categories.length) {
    return {
      text: `Todavía no hay categorías en *${shop.nombre}*. ¿Creamos una?`,
    };
  }
  const lines = categories.map((c) => `• ${c.nombre}`).join('\n');
  return {
    text: `Categorías de *${shop.nombre}*:\n${lines}`,
  };
}

/** Guide photo change in-chat (confirm path lands later; pick product first). */
/** Photo picker for the business logo (same card as a dish photo, different target). */
export async function guideBusinessLogo(shop: BusinessShop): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('cambiar el logo', shop) };
  const { data } = await getServiceSupabaseClient()
    .from('comercios')
    .select('logo_url')
    .eq('id', shop.comercioId)
    .maybeSingle();
  const current = data?.logo_url ? String(data.logo_url) : null;
  return {
    text: `Vamos con el *logo* de ${shop.nombre} 🖼️\n\nElige la imagen en la tarjeta de abajo (galería o cámara) y te la dejo lista para confirmar.`,
    awaitPhoto: { productId: BUSINESS_LOGO_TARGET, productName: `Logo de ${shop.nombre}`, imageUrl: current },
  };
}

/**
 * Category cover (categorias.imagen_url). Same picker card as product/logo; target id is prefixed.
 */
export async function guideChangeCategoryCover(
  shop: BusinessShop,
  hintText?: string,
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('cambiar portadas de categoría', shop) };
  const categories = await loadCategories(shop.comercioId);
  if (!categories.length) {
    return { text: `Todavía no hay categorías en *${shop.nombre}*. Crea una y luego le ponemos portada.` };
  }
  const hint = extractCategoryCoverHint(hintText || '');
  const folded = hint.toLowerCase();
  const hits = folded
    ? categories.filter((c) => {
        const n = String(c.nombre || '').toLowerCase();
        return n === folded || n.includes(folded) || folded.includes(n);
      })
    : [];
  if (hits.length > 1) {
    return {
      text: `Varias categorías parecidas:\n${hits
        .map((c) => `• ${c.nombre}`)
        .join('\n')}\n\n¿De cuál quieres la *portada*?`,
    };
  }
  const hit = hits[0];
  if (!hit) {
    const lines = categories.map((c) => `• ${c.nombre}`).join('\n');
    return {
      text: `¿Portada de qué categoría? 📂\n\n${lines}\n\nDime el nombre (ej. “portada de Bebidas”).`,
    };
  }
  const current = hit.imagen_url ? String(hit.imagen_url) : null;
  return {
    text: `Portada de *${hit.nombre}* 🖼️\n\nElige la imagen en la tarjeta de abajo (galería o cámara) y te la dejo lista para confirmar.`,
    awaitPhoto: {
      productId: categoryCoverTargetId(String(hit.id)),
      productName: `Portada · ${hit.nombre}`,
      imageUrl: current,
    },
  };
}

export async function guideChangeImage(
  shop: BusinessShop,
  productHint?: string,
): Promise<BusinessToolResult> {
  if (productHint && wantsBusinessLogo(productHint)) return guideBusinessLogo(shop);
  if (productHint && wantsCategoryCover(productHint)) {
    return guideChangeCategoryCover(shop, productHint);
  }
  const cfg = getBusinessAssistantRuntimeConfig();
  const products = await loadProducts(shop.comercioId, Math.max(cfg.maxProductsSample, 300));
  if (!products.length) return { text: NO_PRODUCTS_TEXT };
  const { product: match, ambiguous } = productNameWords(productHint).length
    ? pickProduct(products, productHint)
    : { product: null, ambiguous: [] as ProductRow[] };
  if (ambiguous.length) {
    const categories = await loadCategories(shop.comercioId);
    return {
      text: ambiguousProductText(shop.nombre, ambiguous),
      productsSample: mapProductsSample(ambiguous),
      menuView: buildMenuView(shop, categories, ambiguous, {
        promptPrefix: 'Cambiar foto de ',
        label: 'Toca el producto para cambiar su foto',
      }),
    };
  }
  if (!match) {
    const categories = await loadCategories(shop.comercioId);
    return {
      text: whichProductText(
        `¿De cuál producto es la foto? 🖼️\n\nTócalo en tu menú aquí abajo o escríbeme el nombre.`,
        productHint,
      ),
      productsSample: mapProductsSample(products),
      menuView: buildMenuView(shop, categories, products, {
        promptPrefix: 'Cambiar foto de ',
        label: 'Toca el producto para cambiar su foto',
      }),
    };
  }
  return {
    text: `Listo, vamos con *${match.nombre}* 🖼️\n\nElige la foto en la tarjeta de abajo (galería o cámara) y te la dejo lista para confirmar.`,
    productsSample: mapProductsSample([match], 1),
    awaitPhoto: {
      productId: String(match.id),
      productName: String(match.nombre || ''),
      imageUrl: match.imagen_url ? String(match.imagen_url) : null,
    },
  };
}

/** “¿Cuánto sale la Campesina en pesos?” — product price converted with the shop's own rate (read-only). */
export async function readProductPriceInCurrency(
  shop: BusinessShop,
  opts: { productHint: string; to?: string },
): Promise<BusinessToolResult> {
  const products = await loadProducts(shop.comercioId, 300);
  if (!products.length) return { text: NO_PRODUCTS_TEXT };
  const { product, ambiguous } = pickProduct(products, opts.productHint);
  if (ambiguous.length) {
    return {
      text: ambiguousProductText(shop.nombre, ambiguous),
      productsSample: mapProductsSample(ambiguous),
    };
  }
  if (!product) {
    return { text: whichProductText('¿De cuál producto quieres el precio convertido? 💱', opts.productHint) };
  }
  const fx = await loadShopFx(shop.comercioId);
  const primary = normalizeCurrency(fx?.primary || shop.moneda || 'USD') || 'USD';
  const price = getProductMinimumPrice(product as never);
  const hasSizes = Boolean(parseProductMenuOptions(product.opciones_menu)?.tamanos?.length) ||
    Boolean(
      parseProductMenuOptions(product.opciones_menu)?.grupos?.some((g) =>
        /tamano|tamaño|size/i.test(g.nombre || ''),
      ),
    );
  const desde = hasSizes ? 'desde ' : '';
  const name = String(product.nombre || 'Producto');
  if (!(price > 0)) return { text: `*${name}* no tiene precio cargado todavía.` };
  const base = `*${name}* está en *${desde}${formatMoneyAmount(price)} ${primary}*`;
  if (!fx) return { text: `${base} 💵\n\nNo pude leer tu tasa ahora para convertirlo. Intenta de nuevo en un momento 🙏` };
  const to = normalizeCurrency(opts.to) || rateCurrencies(fx)[0] || '';
  if (!to || to === primary) return { text: `${base} 💵` };
  const converted = convertWithShopFx(fx, price, primary, to);
  if (!converted.ok) {
    return {
      text: `${base} 💵\n\nNo tengo tasa cargada hacia *${currencyLabel(to)}* para convertirlo.\n\n${describeFx(fx)}`,
    };
  }
  return {
    text: [
      `💱 ${base} = *${desde}${formatMoneyAmount(converted.result)} ${to}*`,
      '',
      `Tasa usada: *${converted.rateLabel}*`,
      '(Solo lectura — no cambié precios ni tasas.)',
    ].join('\n'),
  };
}

export async function proposePrice(
  userId: string,
  shop: BusinessShop,
  opts: { productHint?: string; newPrice?: number },
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('cambiar precios', shop) };
  const cfg = getBusinessAssistantRuntimeConfig();
  const products = await loadProducts(shop.comercioId, Math.max(cfg.maxProductsSample, 300));
  if (!products.length) return { text: NO_PRODUCTS_TEXT };
  const named = productNameWords(opts.productHint).length > 0;
  const { product: match, ambiguous } = named
    ? pickProduct(products, opts.productHint)
    : { product: null, ambiguous: [] as ProductRow[] };
  const hintForConsult = opts.productHint || '';
  const looksConsult =
    opts.newPrice == null &&
    (/\b(solo consult|sin (cambiar|modificar|mostrarme el men[uú])|no (cambies|modifiques|actualices|realices cambios)|unicamente|únicamente|solo (el )?precio|dime (unicamente|únicamente|solo))\b/i.test(
      hintForConsult,
    ) ||
      /\bcuanto\b|\bcuánto\b|\bcuesta\b|\bvale\b|\bsale\b|\bprecio (de|del|de la)\b/i.test(hintForConsult) ||
      /\bgrande\b/i.test(hintForConsult) ||
      /\bnormal\b/i.test(hintForConsult));
  if (ambiguous.length) {
    const categories = await loadCategories(shop.comercioId);
    const consultAsk = looksConsult;
    if (ambiguous.length === 1 && consultAsk) {
      const only = ambiguous[0]!;
      const mon = shop.moneda ? ` ${shop.moneda}` : '';
      return {
        text: `Por ese apodo me sale *${only.nombre}* (${only.precio ?? '—'}${mon}). ¿Es ese, o me dices el nombre del plato?`,
        productsSample: mapProductsSample(ambiguous),
        menuView: buildMenuView(shop, categories, ambiguous, {
          promptPrefix: '¿Cuánto cuesta ',
          promptSuffix: '?',
          label: 'Toca el producto si es ese',
        }),
      };
    }
    return {
      text: consultAsk
        ? `Varios platos encajan con eso 👀\n\n${ambiguous
            .slice(0, 6)
            .map((p) => `• ${p.nombre}`)
            .join('\n')}\n\n¿Cuál es? Tócalo abajo o escribe el nombre.`
        : ambiguousProductText(shop.nombre, ambiguous),
      productsSample: mapProductsSample(ambiguous),
      menuView: buildMenuView(shop, categories, ambiguous, {
        promptPrefix: consultAsk ? '¿Cuánto cuesta ' : 'Cambiar precio de ',
        promptSuffix: consultAsk ? '?' : opts.newPrice != null ? ` a ${opts.newPrice}` : '',
        label: consultAsk
          ? 'Toca el producto para ver su precio'
          : 'Toca el producto para cambiar su precio',
      }),
    };
  }

  if (!match) {
    const example = String(products[0]?.nombre || 'Pizza margarita');
    const categories = await loadCategories(shop.comercioId);
    if (looksConsult) {
      return {
        text: whichProductText(
          `¿De cuál producto quieres saber el precio? 💵\n\nTócalo abajo o escribe el nombre (ej. “${example}”).`,
          opts.productHint,
        ),
        productsSample: mapProductsSample(products),
        menuView: buildMenuView(shop, categories, products, {
          promptPrefix: '¿Cuánto cuesta ',
          promptSuffix: '?',
          label: 'Toca el producto para ver su precio',
        }),
      };
    }
    return {
      text: whichProductText(
        `¿De cuál producto quieres cambiar el precio? 💵\n\nTócalo en tu menú aquí abajo o escríbeme el nombre (por ejemplo: “${example} a 12”).`,
        opts.productHint,
      ),
      productsSample: mapProductsSample(products),
      menuView: buildMenuView(shop, categories, products, {
        promptPrefix: 'Cambiar precio de ',
        promptSuffix: opts.newPrice != null ? ` a ${opts.newPrice}` : '',
        label: 'Toca el producto para cambiar su precio',
      }),
    };
  }
  if (opts.newPrice == null) {
    const hint = opts.productHint || '';
    const consultOnly = looksConsult;
    const mon = shop.moneda ? ` ${shop.moneda}` : '';
    const hintFold = hint
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const wantsGrande = /\bgrande\b/.test(hintFold);
    const wantsNormal = /\bnormal\b/.test(hintFold) || /\bpersonal\b/.test(hintFold);
    const categories = await loadCategories(shop.comercioId);
    const catRow = categories.find((c) => String(c.id) === String(match.categoria_id)) ?? null;
    const options = parseProductMenuOptions(match.opciones_menu);
    let shown = `${match.precio ?? '—'}${mon}`;
    const sizeGroup =
      options?.grupos?.find((g) => /tamano|tamaño|size/i.test(g.nombre || '')) || null;
    const choices =
      sizeGroup?.opciones?.map((o) => ({ id: o.id, nombre: o.nombre || '', precio: o.precio })) ||
      options?.tamanos?.map((t) => ({
        id: t.id,
        nombre: t.label || t.id,
        precio: t.precio,
      })) ||
      [];
    if (choices.length && (wantsGrande || wantsNormal)) {
      const want = wantsGrande ? /grande/i : /normal|personal/i;
      const choice = choices.find((c) => want.test(c.nombre));
      if (choice) {
        const selection: CartLineSelection = sizeGroup
          ? { grupos: { [sizeGroup.id]: [choice.id] }, exclusionesIds: [] }
          : { tamanoId: choice.id, exclusionesIds: [] };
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
                opciones_menu: (catRow as { opciones_menu?: unknown }).opciones_menu,
              }
            : null,
          selection,
        );
        shown = `${unit}${mon}`;
        const sizeLabel = wantsGrande ? 'Grande' : 'Normal';
        const priceLine = `*${match.nombre}* (${sizeLabel}) está en *${shown}* 💵`;
        if (consultOnly) {
          return {
            text: `${priceLine}\n\nAbajo: ficha del producto.`,
            productsSample: mapProductsSample([match], 1),
            card: buildProductSheetCard({
              shopName: shop.nombre,
              currency: shop.moneda || 'USD',
              product: match,
              category: catRow,
              productHint: hint,
            }),
          };
        }
        return {
          text: `${priceLine}\n\n¿A cuánto lo dejamos? (ej. “a 12”)`,
          productsSample: mapProductsSample([match], 1),
        };
      }
    }
    const priceLine = `*${match.nombre}* está en *${shown}* 💵`;
    // Consult-only: short line + product sheet card (no write prompt).
    if (consultOnly) {
      return {
        text: `${priceLine}\n\nAbajo: ficha del producto.`,
        productsSample: mapProductsSample([match], 1),
        card: buildProductSheetCard({
          shopName: shop.nombre,
          currency: shop.moneda || 'USD',
          product: match,
          category: catRow,
          productHint: hint,
        }),
      };
    }
    return {
      text: `${priceLine}\n\n¿A cuánto lo dejamos? (ej. “a 12”)`,
      productsSample: mapProductsSample([match], 1),
    };
  }
  if (!Number.isFinite(opts.newPrice) || opts.newPrice <= 0) {
    return {
      text: [
        `No puedo poner *${match.nombre}* a *${opts.newPrice}* ${shop.moneda || 'USD'}.`,
        'El precio tiene que ser *mayor que 0* — no preparé ningún cambio.',
        '',
        '¿A cuánto lo dejamos? (ej. “a 12”)',
      ].join('\n'),
    };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'set_price',
    {
      productId: String(match.id),
      productName: String(match.nombre || ''),
      currentPrice: match.precio,
      newPrice: opts.newPrice,
    },
    `Cambiar precio de ${match.nombre} de ${match.precio ?? '—'} a ${opts.newPrice}${
      shop.moneda ? ` ${shop.moneda}` : ''
    }`,
  );
  return {
    text: `¿Lo dejamos así? 🤞\n\n*${match.nombre}*: ${match.precio ?? '—'} → *${opts.newPrice}*${
      shop.moneda ? ` ${shop.moneda}` : ''
    }\n\nToca *Confirmar* y listo ✅`,
    proposal,
  };
}

export async function proposeAvailability(
  userId: string,
  shop: BusinessShop,
  opts: { productHint?: string; available?: boolean },
): Promise<BusinessToolResult> {
  if (!canManageCatalog(shop)) return { text: denied('cambiar disponibilidad', shop) };
  const cfg = getBusinessAssistantRuntimeConfig();
  const products = await loadProducts(shop.comercioId, Math.max(cfg.maxProductsSample, 300));
  if (!products.length) return { text: NO_PRODUCTS_TEXT };
  const named = productNameWords(opts.productHint).length > 0;
  const { product: match, ambiguous } = named
    ? pickProduct(products, opts.productHint)
    : { product: null, ambiguous: [] as ProductRow[] };
  if (ambiguous.length) {
    const categories = await loadCategories(shop.comercioId);
    return {
      text: ambiguousProductText(shop.nombre, ambiguous),
      productsSample: mapProductsSample(ambiguous),
      menuView: buildMenuView(shop, categories, ambiguous, {
        promptPrefix: opts.available === false ? 'Agotar ' : 'Disponible ',
        label: opts.available === false ? 'Toca el producto para marcarlo agotado' : 'Toca el producto para marcarlo disponible',
      }),
    };
  }
  if (!match) {
    const categories = await loadCategories(shop.comercioId);
    return {
      text: whichProductText(
        opts.available === false
          ? '¿De cuál producto? Lo marcamos como agotado ⏸️\n\nTócalo en tu menú aquí abajo o escríbeme el nombre.'
          : '¿De cuál producto? Lo dejamos disponible ✅\n\nTócalo en tu menú aquí abajo o escríbeme el nombre.',
        opts.productHint,
      ),
      productsSample: mapProductsSample(products),
      menuView: buildMenuView(shop, categories, products, {
        promptPrefix: opts.available === false ? 'Agotar ' : 'Disponible ',
        label: opts.available === false ? 'Toca el producto para marcarlo agotado' : 'Toca el producto para marcarlo disponible',
      }),
    };
  }
  const available = opts.available !== false;
  const proposal = makeProposal(
    userId,
    shop,
    'set_availability',
    {
      productId: String(match.id),
      productName: String(match.nombre || ''),
      available,
    },
    `Marcar ${match.nombre} como ${available ? 'disponible' : 'agotado'}`,
  );
  return {
    text: available
      ? `¿Activamos *${match.nombre}* otra vez? ✅\n\nConfirma y queda disponible.`
      : `¿Marcamos *${match.nombre}* como agotado? ⏸️\n\nConfirma y lo ocultamos del menú.`,
    proposal,
  };
}

export function buildHoursCard(
  shop: BusinessShop,
  proposedSchedule?: FlutterBusinessSchedule,
): HoursCard {
  const stored = scheduleFromStored(shop.horarios);
  const schedule = proposedSchedule ?? stored;
  const legacy =
    !stored && typeof shop.horarios === 'string' && shop.horarios.trim()
      ? shop.horarios.trim().slice(0, 200)
      : undefined;
  return {
    type: 'hours',
    shopName: shop.nombre,
    enLinea: typeof shop.enLinea === 'boolean' ? shop.enLinea : null,
    canEdit: canManageSettings(shop),
    hasSchedule: Boolean(schedule),
    ...(legacy ? { legacyText: legacy } : {}),
    days: SCHEDULE_DAY_KEYS.map((key) => {
      const d = schedule?.days[key];
      return {
        key,
        label: SCHEDULE_DAY_LABELS[key],
        open: Boolean(d?.open && d.ranges.length),
        ranges: d?.ranges ?? [],
      };
    }),
    publicUrl: shop.slug ? publicMenuPlainUrl(shop.slug) : null,
    ...(proposedSchedule ? { proposed: true } : {}),
  };
}

export async function readHours(shop: BusinessShop): Promise<BusinessToolResult> {
  const raw = formatHoursForChat(shop.horarios);
  const card = buildHoursCard(shop);
  return {
    text: `🕒 Horario de *${shop.nombre}*:\n${raw}\n\n${
      card.canEdit
        ? 'Puedes editarlo en la tarjeta de abajo o decirme el horario nuevo, por ejemplo “Lun-Vie 10:00-22:00”.'
        : 'Con tu rol puedes verlo, pero cambiarlo lo hace el dueño o un administrador.'
    }`,
    card,
  };
}

/** Structured submit from the hours card: validate every day, then propose `set_hours` (never writes). */
export async function submitHoursForm(
  userId: string,
  shop: BusinessShop,
  raw: Record<string, unknown>,
): Promise<BusinessToolResult> {
  if (typeof raw.enLinea === 'boolean') return proposeEnLinea(userId, shop, raw.enLinea);
  if (!canManageSettings(shop)) return { text: denied('cambiar el horario', shop) };
  const parsed = scheduleFromCardInput(raw.days);
  if (parsed.ok === false) {
    return {
      text: `Revisa el horario antes de guardarlo 🕒\n\n${parsed.errors.map((e) => `• ${e}`).join('\n')}\n\nNo preparé ningún cambio.`,
      card: buildHoursCard(shop),
    };
  }
  const summary = summarizeSchedule(parsed.schedule);
  const stored = scheduleFromStored(shop.horarios);
  if (stored && summarizeSchedule(stored) === summary) {
    return {
      text: `El horario de *${shop.nombre}* ya está así — no hay cambios que guardar.`,
      card: buildHoursCard(shop),
    };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'set_hours',
    { hoursText: summary, summary, schedule: parsed.schedule, previous: shop.horarios },
    `Actualizar horario: ${summary}`,
  );
  return {
    text: `¿Queda así el horario de *${shop.nombre}*? 🕒\n\n*Resumen:* ${summary}\n\n${formatFlutterScheduleForChat(
      parsed.schedule,
    )}\n\nConfirma y lo guardo ✅`,
    proposal,
    card: buildHoursCard(shop, parsed.schedule),
  };
}

/** "¿Se puede cambiar el horario?" — a request to change it, but without the new hours yet. */
function asksToChangeWithoutHours(text: string): boolean {
  const t = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (/\d/.test(t)) return false;
  return !/\b(24 ?horas|todo el dia|cerrado|cerramos|no abrimos|no abro|mediodia|medianoche)\b/.test(t);
}

export async function proposeHours(
  userId: string,
  shop: BusinessShop,
  hoursText: string,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('cambiar el horario', shop) };
  if (asksToChangeWithoutHours(hoursText)) {
    return {
      text: `¡Claro que sí! 🕒 Ahora mismo *${shop.nombre}* tiene:\n${formatHoursForChat(
        shop.horarios,
      )}\n\n¿Cuál es el horario nuevo? Edítalo día por día en la tarjeta de abajo, o escríbelo así:\n• *Lun-Vie 10:00-22:00*\n• *Todos los días 11:00-23:00*\n• *Lun-Sáb 9:00-21:00, domingo cerrado*`,
      card: buildHoursCard(shop),
    };
  }
  const parsed = parseBusinessHoursText(hoursText);
  if (parsed.ok === false) {
    return {
      text: `No pude armar un horario válido 😅\n\n${parsed.error}\n\nEjemplo: *Lun-Vie 11:00-21:00* o *todos los días 10:00-22:00*. También puedes editarlo en la tarjeta de abajo.`,
      card: buildHoursCard(shop),
    };
  }
  const summaryBlock = formatFlutterScheduleForChat(parsed.schedule);
  const proposal = makeProposal(
    userId,
    shop,
    'set_hours',
    {
      hoursText,
      summary: parsed.summary,
      schedule: parsed.schedule,
      previous: shop.horarios,
    },
    `Actualizar horario: ${parsed.summary}`,
  );
  return {
    text: `¿Queda así el horario de *${shop.nombre}*? 🕒\n\n*Resumen:* ${parsed.summary}\n\n${summaryBlock}\n\nConfirma y lo guardo ✅`,
    proposal,
    card: buildHoursCard(shop, parsed.schedule),
  };
}

export async function proposeEnLinea(
  userId: string,
  shop: BusinessShop,
  enLinea?: boolean,
): Promise<BusinessToolResult> {
  if (!canManageSettings(shop)) return { text: denied('abrir o cerrar el local', shop) };
  if (typeof enLinea !== 'boolean') {
    return {
      text: `*${shop.nombre}* está ${
        shop.enLinea === true ? '🟢 abierto' : shop.enLinea === false ? '🔴 cerrado' : '⚪️ sin estado claro'
      }.\n\n¿Lo abrimos o lo cerramos?`,
      card: buildHoursCard(shop),
    };
  }
  const proposal = makeProposal(
    userId,
    shop,
    'set_en_linea',
    { enLinea },
    enLinea ? `Poner ${shop.nombre} en línea` : `Poner ${shop.nombre} fuera de línea`,
  );
  return {
    text: enLinea
      ? `¿Abrimos *${shop.nombre}*? 🟢\n\nConfirma y queda en línea.`
      : `¿Cerramos *${shop.nombre}* por ahora? 🔴\n\nConfirma y queda fuera de línea.`,
    proposal,
  };
}

export type ShopHomeMetrics = {
  ordersToday: number;
  salesToday: number;
  customersToday: number;
};

type SalesWindowTotals = { orders: number; sales: number };

async function loadShopSalesWindow(
  shop: BusinessShop,
  startInclusive: Date,
  endExclusive: Date,
): Promise<SalesWindowTotals | null> {
  try {
    const sb = getServiceSupabaseClient();
    const { data, error } = await sb
      .from('pedidos')
      .select('id,estado,total,archived_at')
      .eq('comercio_id', shop.comercioId)
      .gte('created_at', startInclusive.toISOString())
      .lt('created_at', endExclusive.toISOString())
      .is('archived_at', null)
      .limit(2000);
    if (error) return null;
    const rows = (data || []).filter((o) => String(o.estado || '').toLowerCase() !== 'cancelado');
    let sales = 0;
    for (const o of rows) {
      const total = Number(o.total);
      if (Number.isFinite(total)) sales += total;
    }
    return { orders: rows.length, sales };
  } catch {
    return null;
  }
}

/** Caracas business-day KPIs — same window as the merchant home dashboard. */
export async function loadShopHomeMetrics(
  shop: BusinessShop,
): Promise<ShopHomeMetrics | null> {
  try {
    const { adminTodayBusinessWindow } = await import(
      '../../../admin/_lib/admin-business-day'
    );
    const { startInclusive, endExclusive } = adminTodayBusinessWindow();
    const sb = getServiceSupabaseClient();
    const { data, error } = await sb
      .from('pedidos')
      .select('id,estado,total,nombre_cliente,archived_at')
      .eq('comercio_id', shop.comercioId)
      .gte('created_at', startInclusive.toISOString())
      .lt('created_at', endExclusive.toISOString())
      .is('archived_at', null)
      .limit(500);
    if (error) return null;
    const rows = (data || []).filter(
      (o) => String(o.estado || '').toLowerCase() !== 'cancelado',
    );
    const customers = new Set<string>();
    let sales = 0;
    for (const o of rows) {
      const total = Number(o.total);
      if (Number.isFinite(total)) sales += total;
      const name = String(o.nombre_cliente || '').trim().toLowerCase();
      if (name) customers.add(name);
    }
    return {
      ordersToday: rows.length,
      salesToday: sales,
      customersToday: customers.size,
    };
  } catch {
    return null;
  }
}

async function countPendingOrders(shop: BusinessShop): Promise<number | null> {
  try {
    const sb = getServiceSupabaseClient();
    const { count, error } = await sb
      .from('pedidos')
      .select('id', { count: 'exact', head: true })
      .eq('comercio_id', shop.comercioId)
      .eq('estado', 'pendiente')
      .is('archived_at', null);
    if (error) return null;
    return count ?? 0;
  } catch {
    return null;
  }
}

async function listAgotados(shop: BusinessShop, limit = 8): Promise<string[]> {
  try {
    const rows = await loadProducts(shop.comercioId, 200);
    return rows
      .filter((p) => p.disponible === false)
      .map((p) => String(p.nombre || '').trim())
      .filter(Boolean)
      .slice(0, limit);
  } catch {
    return [];
  }
}

export async function recentOrders(
  shop: BusinessShop,
  opts?: { filter?: 'all' | 'pending' | 'today' },
): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  const filter = opts?.filter || 'all';
  const sb = getServiceSupabaseClient();
  let query = sb
    .from('pedidos')
    .select('id,estado,total,created_at,nombre_cliente,telefono_cliente')
    .eq('comercio_id', shop.comercioId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(filter === 'pending' ? Math.max(cfg.maxRecentOrders, 20) : cfg.maxRecentOrders);

  if (filter === 'pending') {
    query = query.eq('estado', 'pendiente');
  }
  if (filter === 'today') {
    try {
      const { adminTodayBusinessWindow } = await import(
        '../../../admin/_lib/admin-business-day'
      );
      const { startInclusive, endExclusive } = adminTodayBusinessWindow();
      query = query
        .gte('created_at', startInclusive.toISOString())
        .lt('created_at', endExclusive.toISOString());
    } catch {
      /* keep unfiltered if window fails */
    }
  }

  const { data, error } = await query;
  if (error) {
    return {
      text: `No pude traer los pedidos ahora 😅\n\nIntenta de nuevo en un momentito.`,
    };
  }
  const rows = (data || []) as Array<Record<string, unknown>>;
  const ordersView = buildOrdersView({
    shopName: shop.nombre,
    currency: shop.moneda,
    filter,
    rows,
  });
  const n = ordersView.orders.length;
  const text =
    n === 0
      ? filter === 'pending'
        ? `No hay pedidos *pendientes* ahora en *${shop.nombre}* ✅`
        : filter === 'today'
          ? `Hoy aún no hay pedidos en *${shop.nombre}* 📊`
          : `Todavía no veo pedidos en *${shop.nombre}* 🧾`
      : `Aquí tienes ${n} pedido${n === 1 ? '' : 's'} 👇`;

  return { text, ordersView };
}

/** Multi-block panorama from real pedidos/productos data — no invented numbers. */
async function readBusinessPanorama(
  shop: BusinessShop,
  focus: BusinessMetricsView['focus'],
): Promise<BusinessToolResult> {
  const metrics = await loadShopHomeMetrics(shop);
  if (!metrics) {
    return {
      text: `No pude cargar el panorama ahora 😅\n\nIntenta de nuevo en un momentito.`,
    };
  }
  const pending = await countPendingOrders(shop);
  const agotados = await listAgotados(shop);
  const lines: string[] = [`📊 *Panorama · ${shop.nombre}*`, ''];

  if (focus === 'top_sellers') {
    lines.push(
      'Aún no tengo el desglose por producto de lo más vendido en el chat 🧾',
      '(necesitaría las líneas de cada pedido).',
      '',
    );
  } else if (focus === 'compare') {
    const { adminTodayBusinessWindow, adminBusinessDayEndExclusive } = await import(
      '../../../admin/_lib/admin-business-day'
    );
    const { startInclusive, endExclusive } = adminTodayBusinessWindow();
    const yesterdayStart = new Date(startInclusive.getTime() - 24 * 60 * 60 * 1000);
    const yesterdayEnd = adminBusinessDayEndExclusive(yesterdayStart);
    const y = await loadShopSalesWindow(shop, yesterdayStart, yesterdayEnd);
    const t = await loadShopSalesWindow(shop, startInclusive, endExclusive);
    if (y && t) {
      lines.push(
        `Hoy: *${formatMoneyShort(t.sales, shop.moneda)}* (${t.orders} pedidos)`,
        `Ayer: *${formatMoneyShort(y.sales, shop.moneda)}* (${y.orders} pedidos)`,
        '',
      );
    } else {
      lines.push('No pude comparar con ayer ahora mismo.', '');
    }
  } else if (focus === 'week' || focus === 'month') {
    const { adminTodayBusinessWindow, adminCaracasParts, adminCaracasWallToDate } =
      await import('../../../admin/_lib/admin-business-day');
    const { endExclusive } = adminTodayBusinessWindow();
    const now = new Date();
    const wall = adminCaracasParts(now);
    let start: Date;
    if (focus === 'week') {
      start = new Date(endExclusive.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else {
      start = adminCaracasWallToDate(wall.year, wall.month, 1, 0);
    }
    const agg = await loadShopSalesWindow(shop, start, endExclusive);
    if (agg) {
      const label = focus === 'week' ? 'Esta semana (7 días)' : 'Este mes';
      lines.push(`${label}: *${formatMoneyShort(agg.sales, shop.moneda)}* (${agg.orders} pedidos)`, '');
    }
  }

  lines.push(
    `*Hoy:* ${metrics.ordersToday} pedido${metrics.ordersToday === 1 ? '' : 's'} · ${formatMoneyShort(metrics.salesToday, shop.moneda)} en ventas · ${metrics.customersToday} cliente${metrics.customersToday === 1 ? '' : 's'}`,
  );
  if (pending != null) {
    lines.push(`*Pendientes:* ${pending}`);
  }
  {
    const fx = await loadShopFx(shop.comercioId);
    const hasRate =
      fx &&
      Object.entries(fx.rates).some(
        ([code, rate]) => code !== fx.primary && rate != null && rate > 0,
      );
    if (fx && hasRate) {
      lines.push('*Tasas:*', describeFx(fx).replace(/\*/g, ''));
    } else {
      lines.push('*Tasa:* sin cargar — dime p. ej. “bolívares a 1.200” si quieres configurarla.');
    }
  }
  if (agotados.length) {
    lines.push(`*Agotados:* ${agotados.slice(0, 6).join(', ')}${agotados.length > 6 ? '…' : ''}`);
  }
  if (shop.slug) {
    lines.push('', `🔗 Menú: https://elmenuxfa.com/v/${encodeURIComponent(shop.slug)}`);
  }

  const metricsView = buildMetricsView({
    shopName: shop.nombre,
    currency: shop.moneda,
    ...metrics,
    focus: focus === 'panorama' ? 'panorama' : focus,
  });
  return { text: lines.join('\n'), metricsView };
}

/** Mid-chat KPI answer — same numbers as the home greeting. */
export async function readHomeMetrics(
  shop: BusinessShop,
  focus: BusinessMetricsView['focus'] = 'all',
  opts?: { periodDays?: number; wantPdf?: boolean },
): Promise<BusinessToolResult> {
  if (focus === 'analytics' || focus === 'period_compare' || focus === 'peak_hours') {
    const analyticsOpts: AnalyticsReadOpts = {
      periodDays: opts?.periodDays,
      comparePrevious: focus !== 'peak_hours',
      subFocus:
        focus === 'peak_hours' ? 'peak_hours' : focus === 'period_compare' ? 'compare' : 'full',
      wantPdf: opts?.wantPdf,
    };
    const r = await readBusinessAnalytics(shop, analyticsOpts);
    return {
      text: r.text,
      analyticsView: r.analyticsView,
      fileAttachment: r.fileAttachment,
    };
  }
  if (focus === 'top_sellers') {
    const r = await readBusinessAnalytics(shop, {
      periodDays: opts?.periodDays ?? 7,
      comparePrevious: false,
      subFocus: 'top_sellers',
      wantPdf: opts?.wantPdf,
    });
    return {
      text: r.text,
      analyticsView: r.analyticsView,
      fileAttachment: r.fileAttachment,
    };
  }
  // “reporte” on panorama → full analytics PDF for the asked period
  if (opts?.wantPdf) {
    const r = await readBusinessAnalytics(shop, {
      periodDays: opts.periodDays ?? 7,
      comparePrevious: true,
      subFocus: 'full',
      wantPdf: true,
    });
    return {
      text: r.text,
      analyticsView: r.analyticsView,
      fileAttachment: r.fileAttachment,
    };
  }
  if (
    focus === 'panorama' ||
    focus === 'week' ||
    focus === 'month' ||
    focus === 'compare'
  ) {
    return readBusinessPanorama(shop, focus);
  }
  const metrics = await loadShopHomeMetrics(shop);
  if (!metrics) {
    return {
      text: `No pude cargar el resumen de hoy 😅\n\nIntenta de nuevo en un momentito.`,
    };
  }
  const metricsView = buildMetricsView({
    shopName: shop.nombre,
    currency: shop.moneda,
    ...metrics,
    focus,
  });
  let text: string;
  if (focus === 'customers') {
    text =
      metrics.customersToday === 0
        ? `Hoy todavía no registré clientes con nombre en *${shop.nombre}* 👥`
        : `Hoy llevas *${metrics.customersToday}* cliente${metrics.customersToday === 1 ? '' : 's'} 👥`;
  } else if (focus === 'sales') {
    text =
      metrics.ordersToday === 0
        ? `Hoy aún no hay ventas en *${shop.nombre}* 💵`
        : `Hoy vas por *${formatMoneyShort(metrics.salesToday, shop.moneda)}* en ventas 💵`;
  } else if (focus === 'orders') {
    text =
      metrics.ordersToday === 0
        ? `Hoy aún no hay pedidos en *${shop.nombre}* 🧾`
        : `Hoy llevas *${metrics.ordersToday}* pedido${metrics.ordersToday === 1 ? '' : 's'} 🧾`;
  } else {
    text =
      metrics.ordersToday === 0
        ? `Resumen de hoy en *${shop.nombre}*: todavía sin movimiento 📊`
        : `Resumen de hoy en *${shop.nombre}* 📊`;
  }
  return { text, metricsView };
}

function formatMoneyShort(amount: number, moneda: string | null): string {
  const rounded = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return moneda ? `${rounded} ${moneda}` : rounded;
}

/** Unique customer names from recent pedidos (today first, else last N). */
export async function listCustomers(shop: BusinessShop): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  const sb = getServiceSupabaseClient();
  let scopeLabel = 'pedidos recientes';
  let rows: Array<{ nombre_cliente?: unknown; total?: unknown }> = [];

  try {
    const { adminTodayBusinessWindow } = await import(
      '../../../admin/_lib/admin-business-day'
    );
    const { startInclusive, endExclusive } = adminTodayBusinessWindow();
    const today = await sb
      .from('pedidos')
      .select('nombre_cliente,total,estado,created_at')
      .eq('comercio_id', shop.comercioId)
      .gte('created_at', startInclusive.toISOString())
      .lt('created_at', endExclusive.toISOString())
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .limit(200);
    if (!today.error && (today.data || []).length > 0) {
      rows = (today.data || []).filter(
        (o) => String(o.estado || '').toLowerCase() !== 'cancelado',
      );
      scopeLabel = 'hoy';
    }
  } catch {
    /* fall through */
  }

  if (rows.length === 0) {
    const recent = await sb
      .from('pedidos')
      .select('nombre_cliente,total,estado,created_at')
      .eq('comercio_id', shop.comercioId)
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .limit(Math.max(cfg.maxRecentOrders * 3, 40));
    if (recent.error) {
      return { text: `No pude leer los clientes ahora 😅\n\nIntenta de nuevo.` };
    }
    rows = (recent.data || []).filter(
      (o) => String(o.estado || '').toLowerCase() !== 'cancelado',
    );
    scopeLabel = 'pedidos recientes';
  }

  const customersView = buildCustomersView({
    shopName: shop.nombre,
    scopeLabel,
    rows,
  });
  const n = customersView.customers.length;
  return {
    text:
      n === 0
        ? `No veo nombres de clientes guardados todavía en *${shop.nombre}* 👥`
        : `Estos son los clientes (${scopeLabel}) 👇`,
    customersView,
  };
}

export async function readOrderDetail(
  shop: BusinessShop,
  hint: string,
): Promise<BusinessToolResult> {
  const sb = getServiceSupabaseClient();
  const needle = hint.replace(/detalle\s+pedido/i, '').trim();
  const compact = needle.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const { data, error } = await sb
    .from('pedidos')
    .select(
      'id,estado,total,created_at,nombre_cliente,telefono_cliente,detalles,costo_delivery',
    )
    .eq('comercio_id', shop.comercioId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(40);
  if (error) {
    return { text: `No pude abrir ese pedido 😅\n\nIntenta de nuevo.` };
  }
  const rows = (data || []) as Array<Record<string, unknown>>;
  const match =
    (compact.length >= 3 &&
      rows.find((o) => orderCode(o).replace(/[^a-zA-Z0-9]/g, '').toLowerCase() === compact)) ||
    rows.find((o) => String(o.id) === needle) ||
    (compact.length >= 4 &&
      rows.find((o) =>
        String(o.id).replace(/-/g, '').toLowerCase().startsWith(compact.slice(0, 8)),
      )) ||
    rows.find((o) => {
      const name = String(o.nombre_cliente || '').toLowerCase();
      return name && compact && name.includes(needle.toLowerCase());
    });
  if (!match) {
    return {
      text: `No encontré ese pedido 🙈\n\nToca uno en la lista o escribe *pedidos*.`,
    };
  }
  const card = buildOrderDetailCard(match, { canManage: canManageOrders(shop) });
  const m = (n: number | null) => (n == null ? '—' : `${n} ${card.currency}`);
  return {
    text: [
      `Pedido *${card.code}* de *${card.customerName}*`,
      `• Estado: *${card.statusLabel}*`,
      `• Artículos: ${card.items.length ? card.items.map((i) => `${i.quantity}× ${i.name}`).join(', ') : '—'}`,
      `• Total: *${m(card.total)}*`,
      `• Entrega: ${card.delivery.mode === 'delivery' ? `delivery${card.delivery.address ? ` a ${card.delivery.address}` : ''}` : 'retiro en el local'}`,
      card.payment.method ? `• Pago: ${card.payment.method}${card.payment.reference ? ` (ref. ${card.payment.reference})` : ''}` : null,
      `• Cuando: ${card.whenLabel}`,
    ]
      .filter(Boolean)
      .join('\n'),
    card,
  };
}

export function cancelConfirm(params: {
  userId: string;
  shops: BusinessShop[];
  token: string;
}): { ok: true } | { ok: false; error: string } {
  return cancelConfirmToken(
    params.token,
    params.shops.map((shop) => ({
      userId: params.userId,
      comercioId: shop.comercioId,
    })),
  );
}

export async function applyConfirm(params: {
  userId: string;
  shops: BusinessShop[];
  token: string;
}): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  let payload: ConfirmPayload | null = null;
  let nonce = '';
  let expiresAt = 0;
  let matchedShop: BusinessShop | null = null;
  let hardFail: string | null = null;

  for (const shop of params.shops) {
    const v = verifyConfirmToken(params.token, {
      userId: params.userId,
      comercioId: shop.comercioId,
    });
    if (v.ok === true) {
      payload = v.payload;
      nonce = v.nonce;
      expiresAt = v.expiresAt;
      matchedShop = shop;
      break;
    }
    if (
      v.error === 'replay' ||
      v.error === 'expired' ||
      v.error === 'invalid_signature'
    ) {
      hardFail = v.error;
    }
  }
  if (!payload || !matchedShop) {
    return {
      text: hardFail
        ? `No pude aplicar el cambio (${hardFail}). Genera una propuesta nueva.`
        : 'La confirmación no es válida para tu sesión o negocio. Pide el cambio otra vez.',
    };
  }

  try {
    assertQaCommerceWriteAllowed(matchedShop.comercioId);
  } catch (e) {
    return {
      text:
        e instanceof Error
          ? `No puedo aplicar cambios en este comercio bajo aislamiento QA (${e.message}).`
          : 'No puedo aplicar cambios en este comercio bajo aislamiento QA.',
    };
  }

  const catalogOps = new Set(['set_price', 'set_availability', 'set_product_image', 'clear_product_image']);
  const settingsOps = new Set(['set_hours', 'set_en_linea', 'set_tasa', 'update_business_profile']);
  if (catalogOps.has(payload.op) && !canManageCatalog(matchedShop)) {
    consumeConfirmNonce(nonce, expiresAt);
    return { text: denied('aplicar este cambio de catálogo', matchedShop) };
  }
  if (settingsOps.has(payload.op) && !canManageSettings(matchedShop)) {
    consumeConfirmNonce(nonce, expiresAt);
    return { text: denied('aplicar este cambio de configuración', matchedShop) };
  }

  const sb = getServiceSupabaseClient();
  try {
    if (payload.op === 'set_price') {
      const productId = String(payload.data.productId || '');
      const newPrice = Number(payload.data.newPrice);
      if (!productId || !Number.isFinite(newPrice) || newPrice <= 0) {
        throw new Error('invalid_price_payload');
      }
      const { error, data } = await sb
        .from('productos')
        .update({ precio: newPrice })
        .eq('id', productId)
        .eq('comercio_id', matchedShop.comercioId)
        .select('id,nombre,precio')
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error('product_not_found');
      consumeConfirmNonce(nonce, expiresAt);
      const auditId = appendBusinessAudit(cfg.auditDir, {
        userId: params.userId,
        comercioId: matchedShop.comercioId,
        op: payload.op,
        data: payload.data,
        ok: true,
      });
      return {
        text: `¡Hecho! ✅ *${data.nombre}* quedó en *${data.precio}*${
          matchedShop.moneda ? ` ${matchedShop.moneda}` : ''
        }`,
        auditId,
      };
    }

    if (payload.op === 'set_availability') {
      const productId = String(payload.data.productId || '');
      const available = payload.data.available === true;
      const { error, data } = await sb
        .from('productos')
        .update({ disponible: available })
        .eq('id', productId)
        .eq('comercio_id', matchedShop.comercioId)
        .select('id,nombre,disponible')
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error('product_not_found');
      consumeConfirmNonce(nonce, expiresAt);
      const auditId = appendBusinessAudit(cfg.auditDir, {
        userId: params.userId,
        comercioId: matchedShop.comercioId,
        op: payload.op,
        data: payload.data,
        ok: true,
      });
      return {
        text: data.disponible
          ? `¡Listo! ✅ *${data.nombre}* otra vez disponible.`
          : `Listo ⏸️ *${data.nombre}* marcado como agotado.`,
        auditId,
      };
    }

    if (payload.op === 'set_en_linea') {
      const enLinea = payload.data.enLinea === true;
      const { error, data } = await sb
        .from('comercios')
        .update({ en_linea: enLinea })
        .eq('id', matchedShop.comercioId)
        .select('id,nombre,en_linea')
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error('comercio_not_found');
      consumeConfirmNonce(nonce, expiresAt);
      const auditId = appendBusinessAudit(cfg.auditDir, {
        userId: params.userId,
        comercioId: matchedShop.comercioId,
        op: payload.op,
        data: payload.data,
        ok: true,
      });
      return {
        text: data.en_linea
          ? `¡Abierto! 🟢 *${data.nombre}* ya está en línea.`
          : `Cerrado por ahora 🔴 *${data.nombre}* fuera de línea.`,
        auditId,
      };
    }

    if (payload.op === 'set_hours') {
      const hoursText = String(payload.data.hoursText || '').trim();
      let schedule = payload.data.schedule as FlutterBusinessSchedule | undefined;
      if (!schedule || typeof schedule !== 'object' || !schedule.days) {
        const parsed = parseBusinessHoursText(hoursText);
        if (parsed.ok === false) throw new Error('invalid_hours');
        schedule = parsed.schedule;
      }
      const horarios: FlutterBusinessSchedule = {
        ...schedule,
        timezone: schedule.timezone || 'America/Caracas',
        updatedVia: 'business_assistant',
        updatedAt: new Date().toISOString(),
        sourceText: hoursText.slice(0, 200) || schedule.sourceText,
      };
      const { error, data } = await sb
        .from('comercios')
        .update({ horarios })
        .eq('id', matchedShop.comercioId)
        .select('id,nombre')
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error('comercio_not_found');
      consumeConfirmNonce(nonce, expiresAt);
      const auditId = appendBusinessAudit(cfg.auditDir, {
        userId: params.userId,
        comercioId: matchedShop.comercioId,
        op: payload.op,
        data: payload.data,
        ok: true,
      });
      const summary =
        typeof payload.data.summary === 'string' && payload.data.summary
          ? payload.data.summary
          : formatFlutterScheduleForChat(horarios).split('\n')[0] || 'horario';
      return {
        text: `¡Guardado! 🕒 Horario de *${data.nombre}* actualizado (${summary}).`,
        auditId,
      };
    }

    const extended = await applyExtendedOp({
      sb,
      shop: matchedShop,
      op: payload.op,
      data: payload.data,
      userId: params.userId,
    });
    if (extended) {
      consumeConfirmNonce(nonce, expiresAt);
      const auditId = appendBusinessAudit(cfg.auditDir, {
        userId: params.userId,
        comercioId: matchedShop.comercioId,
        op: payload.op,
        data: { ...payload.data, ...(extended.data || {}) },
        ok: true,
      });
      return { text: `${extended.text}`, auditId };
    }

    throw new Error('unsupported_op');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'apply_failed';
    appendBusinessAudit(cfg.auditDir, {
      userId: params.userId,
      comercioId: matchedShop.comercioId,
      op: payload.op,
      data: payload.data,
      ok: false,
      error: message,
    });
    return {
      text: `Uy, no pude aplicar eso 😅 (${message})\n\nIntenta de nuevo aquí mismo.`,
    };
  }
}

/** Public menu link + first-party QR PNG (Storage), Flutter-parity `?src=qr`. */
export async function buildShareMenuResult(
  shop: BusinessShop,
): Promise<BusinessToolResult> {
  const cfg = getBusinessAssistantRuntimeConfig();
  if (!shop.slug) {
    return {
      text: `Aún no veo un *slug* público cargado para *${shop.nombre}* 🙈\n\nCuando esté listo te paso el enlace aquí mismo.`,
    };
  }
  try {
    const { ensureMenuQrPublicUrl } = await import('./menu-assets');
    const assets = await ensureMenuQrPublicUrl(shop.comercioId, shop.slug);
    return {
      card: buildShareCard(shop, { plainUrl: assets.plainUrl, qrUrl: assets.menuUrl, qrImageUrl: assets.imageUrl }),
      text: [
        `Aquí tienes el enlace público de *${shop.nombre}* 🔗`,
        '',
        assets.plainUrl,
        '',
        `QR de mesa (tracking \`?src=qr\`):`,
        assets.menuUrl,
        '',
        'Abajo: *PNG del QR listo para descargar* (tócalo).',
        `PDF de la carta / póster: pide *PDF del menú*.`,
        `Panel Compartir / QR: ${cfg.panelUrl}`,
        '',
        'No incluye tokens ni datos privados.',
      ].join('\n'),
      imageUrl: assets.imageUrl,
      fileAttachment: {
        url: assets.imageUrl,
        name: `qr-${shop.slug}.png`,
        mime: 'image/png',
        label: `Descargar QR · ${shop.nombre}`,
      },
    };
  } catch {
    const plain = `https://elmenuxfa.com/v/${encodeURIComponent(shop.slug)}`;
    const qrUrl = `${plain}?src=qr`;
    return {
      card: buildShareCard(shop, { plainUrl: plain, qrUrl, qrImageUrl: null }),
      text: [
        `Aquí tienes el enlace público de *${shop.nombre}* 🔗`,
        '',
        plain,
        '',
        `QR: ${qrUrl}`,
        '',
        `No pude subir el PNG ahora; puedes abrir *Compartir / QR* en la app: ${cfg.panelUrl}`,
      ].join('\n'),
    };
  }
}
