/** Food business types offered in the chat; names match the app's sector list. */
export const BUSINESS_TYPES = [
  'Restaurante',
  'Comida rapida',
  'Cafe',
  'Pizzeria',
  'Panaderia',
  'Pollera',
  'Reposteria',
  'Heladeria',
  'Bar',
  'Otros',
] as const;

export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** Same rules as the app's `_normalizeSlug`: lowercase ascii words joined by single dashes. */
export function normalizeShopSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ñ/g, 'n')
    .replace(/&/g, ' y ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
}

/**
 * Accepts what people actually type ("0412-1234567", "4121234567", "+58 412 123 4567",
 * "+57 300…") and returns E.164, defaulting to Venezuela for local numbers.
 */
export function normalizeWhatsappE164(raw: string): string | null {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  let e164: string;
  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    e164 = digits.replace(/^00/, '');
  } else if (/^0\d{10}$/.test(digits)) {
    e164 = `58${digits.slice(1)}`;
  } else if (/^4\d{9}$/.test(digits) || /^2\d{9}$/.test(digits)) {
    e164 = `58${digits}`;
  } else {
    e164 = digits;
  }
  if (e164.length < 10 || e164.length > 15) return null;
  return `+${e164}`;
}

/**
 * The row the app's setup screen writes for a brand-new shop. The menu is not public until the
 * owner activates a plan (`en_linea: false`, never billing-exempt).
 */
export function buildNewShopRow(input: {
  ownerId: string;
  nombre: string;
  slug: string;
  categoria: BusinessType;
  whatsapp: string;
  direccion: string;
}): Record<string, unknown> {
  return {
    owner_id: input.ownerId,
    nombre: input.nombre.trim(),
    slug: input.slug,
    categoria: input.categoria,
    whatsapp: input.whatsapp,
    direccion: input.direccion.trim(),
    permite_delivery: false,
    recibe_pedidos_whatsapp: true,
    negocio_virtual: false,
    mostrar_en_directorio_publico: true,
    moneda: 'USD',
    metodo_pago_predeterminado: 'Efectivo',
    metodos_pago: ['Efectivo'],
    menu_layout: 'cards',
    menu_footer: 'Simple',
    onboarding_completed: true,
    billing_exempt: false,
    en_linea: false,
  };
}

/**
 * Friendly text for an AI menu failure. The edge function answers in English and can carry raw
 * database errors, so only the status (and the monthly-limit flag) is used — never its text.
 */
export function menuAiFailureText(status: number, data: Record<string, unknown> | null): string {
  const server = typeof data?.error === 'string' ? data.error.toLowerCase() : '';
  if (status === 401) return 'Tu sesión venció 🔐 Vuelve a entrar con tu cuenta y lo intentamos de nuevo.';
  if (status === 402) {
    return 'Se acabaron los créditos de IA de tu negocio 😅 Puedes agregar tus platos uno por uno aquí en el chat, sin costo.';
  }
  if (status === 429 && server.includes('monthly')) {
    return 'Tu negocio llegó al límite de IA de este mes. Puedes agregar tus platos uno por uno aquí en el chat.';
  }
  if (status === 429 || status === 502 || status === 503) {
    return 'La IA está muy ocupada en este momento 😅 Intenta de nuevo en unos segundos.';
  }
  // The edge function keeps working after we stop waiting: check before retrying, or dishes duplicate.
  if (status === 504) {
    return 'Tu carta es grande y la IA sigue trabajando en ella ⏳ En un minuto toca “Ver menú” para revisarla antes de intentarlo de nuevo.';
  }
  return 'No pude leer tu carta esta vez 😅 Prueba con otra foto (bien iluminada y de frente) o escribe tus platos con sus precios.';
}

/* ------------------------------------------------------------------------------------------- *
 * Several photos → one tidy menu.
 * The AI function reads ONE file per call and always inserts its own categories, so N photos
 * leave N copies of "Rolls". After each photo the chat tidies what that photo just created:
 * same-named categories are merged into the first one, repeated dishes are dropped, empty
 * categories are removed and the new ones are ordered after the existing ones.
 * ------------------------------------------------------------------------------------------- */

export type ConsolidateCategory = { id: string; nombre: string; orden: number | null; creado_por_ia: boolean | null };
export type ConsolidateProduct = {
  id: string;
  categoria_id: string | null;
  nombre: string;
  precio: number | null;
  creado_por_ia: boolean | null;
};

export type ConsolidationPlan = {
  /** Dishes to move into the category that already existed under the same name. */
  moves: Array<{ productIds: string[]; toCategoryId: string }>;
  deleteProductIds: string[];
  deleteCategoryIds: string[];
  /** New order for categories adopted into the batch. */
  orden: Array<{ categoryId: string; orden: number }>;
  /** Categories created by the batch so far (including this photo's). */
  batchIds: string[];
  batchCategoryCount: number;
  batchProductCount: number;
};

export function foldMenuName(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * @param knownIds category ids that existed BEFORE this photo was read (anything else AI-made is new)
 * @param batchIds categories already adopted from earlier photos of this same batch
 */
export function planMenuConsolidation(input: {
  categories: ConsolidateCategory[];
  products: ConsolidateProduct[];
  knownIds: string[];
  batchIds: string[];
}): ConsolidationPlan {
  const known = new Set(input.knownIds);
  const byId = new Map(input.categories.map((c) => [c.id, c]));
  const productsOf = (categoryId: string) => input.products.filter((p) => p.categoria_id === categoryId);

  const batch = new Map<string, ConsolidateCategory>(); // folded name → category
  const batchIds: string[] = [];
  for (const id of input.batchIds) {
    const c = byId.get(id);
    if (!c) continue;
    batchIds.push(id);
    const key = foldMenuName(c.nombre) || 'categoria';
    if (!batch.has(key)) batch.set(key, c);
  }

  const fresh = input.categories
    .filter((c) => !known.has(c.id) && c.creado_por_ia === true)
    .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0) || a.nombre.localeCompare(b.nombre));

  let maxOrden = input.categories
    .filter((c) => known.has(c.id) || batch.has(foldMenuName(c.nombre) || 'categoria'))
    .reduce((m, c) => Math.max(m, c.orden ?? 0), -1);

  const plan: ConsolidationPlan = {
    moves: [],
    deleteProductIds: [],
    deleteCategoryIds: [],
    orden: [],
    batchIds,
    batchCategoryCount: 0,
    batchProductCount: 0,
  };
  const touched = new Map<string, ConsolidateProduct[]>(); // category id → dishes after the plan

  for (const cat of fresh) {
    const own = productsOf(cat.id);
    if (own.length === 0) {
      plan.deleteCategoryIds.push(cat.id);
      continue;
    }
    const key = foldMenuName(cat.nombre) || 'categoria';
    const target = batch.get(key);
    if (target) {
      plan.moves.push({ productIds: own.map((p) => p.id), toCategoryId: target.id });
      plan.deleteCategoryIds.push(cat.id);
      touched.set(target.id, [...(touched.get(target.id) ?? productsOf(target.id)), ...own]);
    } else {
      batch.set(key, cat);
      plan.batchIds.push(cat.id);
      maxOrden += 1;
      plan.orden.push({ categoryId: cat.id, orden: maxOrden });
      touched.set(cat.id, own);
    }
  }

  // The same dish read from two photos (same name and price) is kept once.
  for (const [, dishes] of touched) {
    const seen = new Set<string>();
    for (const p of dishes) {
      const k = `${foldMenuName(p.nombre)}|${Number(p.precio ?? 0)}`;
      if (seen.has(k) && p.creado_por_ia === true) plan.deleteProductIds.push(p.id);
      else seen.add(k);
    }
  }

  const dropped = new Set(plan.deleteProductIds);
  const movedAway = new Set(plan.moves.flatMap((m) => m.productIds));
  for (const id of plan.batchIds) {
    const own = productsOf(id).filter((p) => !dropped.has(p.id) && !movedAway.has(p.id));
    const incoming = plan.moves
      .filter((m) => m.toCategoryId === id)
      .flatMap((m) => m.productIds)
      .filter((pid) => !dropped.has(pid));
    plan.batchCategoryCount += 1;
    plan.batchProductCount += own.length + incoming.length;
  }
  return plan;
}

export type MenuAiOutcome =
  | { ok: true; createdCategories: number; createdProducts: number; catalogName: string }
  | { ok: false; text: string };

/** Reads the `process-menu-gemini` answer the same way the app does. */
export function readMenuAiResponse(status: number, data: Record<string, unknown> | null, fallbackCatalog: string): MenuAiOutcome {
  if (status < 200 || status >= 300 || !data) return { ok: false, text: menuAiFailureText(status, data) };
  return {
    ok: true,
    createdCategories: Number(data.created_categories) || 0,
    createdProducts: Number(data.created_products) || 0,
    catalogName: String(data.catalog_name || fallbackCatalog),
  };
}
