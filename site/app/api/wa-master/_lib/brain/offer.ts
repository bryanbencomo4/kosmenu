/**
 * Resolves a spoken order against the real public menu.
 *
 * A flavor can live in the product name ("Queso y Bocadillo") while the size
 * lives in an option group ("Tamaños → Grande") or in legacy `tamanos`.
 * The price is always `resolveCartLineUnitPrice` for that exact selection.
 * Nothing is invented: unknown ingredients and forbidden combinations stay unresolved.
 */

import { foldSearchText } from '../../../../_lib/search-text';
import {
  parseProductMenuOptions,
  resolveCartLineUnitPrice,
  resolveOptionPrice,
  type CartLineSelection,
  type MenuOptionGroup,
  type ProductMenuOptions,
} from '../../../../_lib/menu-product-options';
import { extractCities } from './topics';
import { money, type MenuSnapshot } from './menu';
import type { QuickOption } from './quick';

export type OfferMemory = {
  productId: string;
  tamanoId?: string;
  grupos?: Record<string, string[]>;
  ajusteIds?: string[];
  exclusionesIds?: string[];
};

export type OfferPick = {
  groupId: string;
  groupName: string;
  optionId: string;
  optionName: string;
  role: 'size' | 'flavor' | 'modifier';
  /** Add-on charged for this pick at the current selection. */
  extra: number;
};

export type ConfiguredOffer = {
  kind: 'configured' | 'ask' | 'conflict' | 'absent' | 'none';
  productId: string | null;
  productName: string | null;
  categoryName: string | null;
  available: boolean;
  /** Checkout price of the exact selection. Null when a required choice is still open. */
  price: number | null;
  currency: string;
  tamanoId: string | null;
  tamanoLabel: string | null;
  sizeSource: 'grupo' | 'tamano' | null;
  picks: OfferPick[];
  ajusteIds: string[];
  ajusteLabels: string[];
  exclusionesIds: string[];
  exclusionLabels: string[];
  unknown: string[];
  missingRequired: Array<{ groupId: string; groupName: string }>;
  ambiguous: Array<{ id: string; nombre: string }>;
  selection: CartLineSelection;
  /** Size choices with the price each one would produce, when a product is known. */
  sizeQuotes: Array<{ id: string; label: string; price: number }>;
};

type RawProduct = {
  id?: string;
  nombre?: string | null;
  descripcion?: string | null;
  precio?: number | null;
  categoria_id?: string | null;
  disponible?: boolean | null;
  opciones_menu?: unknown;
};

type CatalogProduct = {
  raw: RawProduct;
  id: string;
  nombre: string;
  categoriaId: string | null;
  categoria: string;
  options: ProductMenuOptions | null;
};

const STOP = new Set([
  'quiero', 'quisiera', 'necesito', 'dame', 'deme', 'ponme', 'pideme', 'busca', 'busco',
  'una', 'uno', 'unas', 'unos', 'el', 'la', 'los', 'las', 'un', 'de', 'del', 'al', 'a', 'y', 'o', 'e',
  'en', 'con', 'por', 'para', 'que', 'como', 'si', 'no', 'me', 'te', 'se', 'lo', 'mi', 'tu', 'su',
  'pero', 'entonces', 'tambien', 'ahora', 'favor', 'porfa', 'gracias', 'hola', 'buenas',
  'tienen', 'tiene', 'hay', 'viene', 'puedo', 'pedir', 'cuesta', 'cuestan', 'vale', 'valen', 'sale', 'salen',
  'cuanto', 'precio', 'precios', 'menu', 'carta', 'opcion', 'opciones', 'tamaños', 'tamanos', 'tamano',
  'sabor', 'sabores', 'pizza', 'pizzas', 'hamburguesa', 'hamburguesas', 'arepa', 'arepas',
  'esa', 'ese', 'eso', 'esta', 'este', 'mismo', 'misma', 'mejor', 'cambia', 'cambiala', 'cambiar',
  'agrega', 'agregale', 'agregar', 'anade', 'anadir', 'anadele', 'extra', 'doble', 'sin', 'mas',
  'cual', 'cuales', 'donde', 'cuando',
  // Conversation around the order: never an ingredient, a flavor or an option.
  'gustaria', 'gustar', 'gusta', 'gustan', 'antoja', 'antojo', 'quiere', 'quieres', 'queria', 'quisieras',
  'comprar', 'compro', 'conseguir', 'consigo', 'conseguirlo', 'comer', 'encuentro', 'encontrar', 'venden', 'vende',
  'hacen', 'hace', 'ofrecen', 'sirven', 'preparan', 'puede', 'pueden', 'podria', 'podrian', 'podrias',
  'algo', 'alguna', 'alguno', 'algun', 'cerca', 'aqui', 'ahi', 'alla', 'hoy', 'ahorita', 'rico', 'rica',
  'buen', 'bueno', 'buena', 'tipo', 'veces', 'vez', 'tal', 'eso', 'unos', 'unas',
]);

const SIZE_WORD = /^(grande|median[ao]|pequen[ao]|normal|familiar|personal|individual|broaster|jumbo)$/;
const SIZE_GROUP = /tamano|tamañ|size|porcion|presentacion/;
const MOD_GROUP = /extra|adicional|complemento|topping|agregado|acompa/;

function fold(text: string): string {
  return foldSearchText(text).replace(/\blos palos grandes\b/g, ' ');
}

function stem(word: string): string {
  const w = fold(word);
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s')) return w.slice(0, -1);
  return w;
}

function tokensOf(text: string): string[] {
  return fold(text)
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function stemsOf(text: string): string[] {
  return tokensOf(text).map(stem).filter((w) => w.length >= 3);
}

/** "caliente" and "calientes" are the same word ("es" is a plural only after a consonant). */
const looseKey = (word: string): string => stem(word).replace(/e$/, '');

function covers(label: string, token: string): boolean {
  const want = looseKey(token);
  if (want.length < 3) return false;
  return tokensOf(label).some((part) => part.length >= 3 && looseKey(part) === want);
}

function groupRole(group: MenuOptionGroup): 'size' | 'flavor' | 'modifier' {
  const name = fold(group.nombre);
  if (SIZE_GROUP.test(name)) return 'size';
  if (MOD_GROUP.test(name)) return 'modifier';
  return 'flavor';
}

function catalogOf(snap: MenuSnapshot): CatalogProduct[] {
  const cats = new Map(
    ((snap.raw.categorias as Array<{ id?: string; nombre?: string }> | undefined) ?? []).map((c) => [
      String(c.id ?? ''),
      String(c.nombre ?? ''),
    ]),
  );
  const rows = (snap.raw.productos as RawProduct[] | undefined) ?? [];
  return rows
    .filter((p) => p && p.disponible !== false && String(p.id ?? '').trim())
    .map((raw) => {
      const categoriaId = String(raw.categoria_id ?? '') || null;
      return {
        raw,
        id: String(raw.id),
        nombre: String(raw.nombre ?? ''),
        categoriaId,
        categoria: (categoriaId && cats.get(categoriaId)) || '',
        options: parseProductMenuOptions(raw.opciones_menu),
      };
    });
}

function cityTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const city of extractCities(fold(text))) {
    for (const part of tokensOf(city)) out.add(stem(part));
  }
  out.add('san');
  return out;
}

/** Words that name a flavor, size or extra, ignoring the dish category and the city. */
export function attributeWords(text: string): string[] {
  const skip = cityTokens(text);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokensOf(text)) {
    const s = stem(token);
    if (s.length < 3 || STOP.has(token) || STOP.has(s) || skip.has(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

/**
 * A directory search should open menus when the person named a size, an extra,
 * or a flavor ("pizza de bocadillo"). A place or a restaurant name is not a flavor.
 */
export function wantsConfiguredOffer(text: string): boolean {
  const t = fold(text);
  if (/\b(mas grande|grande|median[ao]s?|pequen[ao]s?|normal|familiar|personal|individual|broaster|jumbo)\b/.test(t)) return true;
  if (/\b(extra|adicionales?|agrega\w*|anade\w*|anadir)\b/.test(t)) return true;
  if (/\bsin\s+[a-zñ]{3,}/.test(t) && /\b(pizzas?|hamburgues\w*|arepas?|de)\b/.test(t)) return true;
  if (/\b(pizzas?|hamburgues\w*|arepas?)\b/.test(t) && /\bde\s+(?!pizza\b|pizzas\b|hamburguesa\b|hamburguesas\b|arepa\b|arepas\b|nuev[oa]s?\b|otr[oa]s?\b)[a-zñ]{4,}/.test(t)) return true;
  return false;
}

export function looksLikeConfiguredOffer(text: string, hasPrior: boolean): boolean {
  if (wantsConfiguredOffer(text)) return true;
  if (!hasPrior) return false;
  return /\b(pero|cambia\w*|mejor|otra|mismo|misma|agrega\w*|quita\w*|sin|sabor|tamano)\b/.test(fold(text));
}

function empty(currency: string, kind: ConfiguredOffer['kind'] = 'none'): ConfiguredOffer {
  return {
    kind,
    productId: null,
    productName: null,
    categoryName: null,
    available: false,
    price: null,
    currency,
    tamanoId: null,
    tamanoLabel: null,
    sizeSource: null,
    picks: [],
    ajusteIds: [],
    ajusteLabels: [],
    exclusionesIds: [],
    exclusionLabels: [],
    unknown: [],
    missingRequired: [],
    ambiguous: [],
    selection: {},
    sizeQuotes: [],
  };
}

function selectionFrom(memory: OfferMemory | null | undefined): CartLineSelection {
  if (!memory) return {};
  return {
    ...(memory.tamanoId ? { tamanoId: memory.tamanoId } : {}),
    ...(memory.grupos ? { grupos: { ...memory.grupos } } : {}),
    ...(memory.ajusteIds?.length ? { ajusteIds: [...memory.ajusteIds] } : {}),
    ...(memory.exclusionesIds?.length ? { exclusionesIds: [...memory.exclusionesIds] } : {}),
  };
}

function remembered(productId: string, selection: CartLineSelection): OfferMemory {
  return {
    productId,
    ...(selection.tamanoId ? { tamanoId: selection.tamanoId } : {}),
    ...(selection.grupos && Object.keys(selection.grupos).length ? { grupos: selection.grupos } : {}),
    ...(selection.ajusteIds?.length ? { ajusteIds: selection.ajusteIds } : {}),
    ...(selection.exclusionesIds?.length ? { exclusionesIds: selection.exclusionesIds } : {}),
  };
}

export function offerMemoryOf(offer: ConfiguredOffer): OfferMemory | null {
  if (!offer.productId) return null;
  if (offer.kind === 'absent' || offer.kind === 'none') return null;
  return remembered(offer.productId, offer.selection);
}

function sizeOptions(product: CatalogProduct): Array<{ id: string; label: string; source: 'grupo' | 'tamano'; groupId?: string }> {
  const out: Array<{ id: string; label: string; source: 'grupo' | 'tamano'; groupId?: string }> = [];
  for (const group of product.options?.grupos ?? []) {
    if (groupRole(group) !== 'size') continue;
    for (const option of group.opciones) out.push({ id: option.id, label: option.nombre, source: 'grupo', groupId: group.id });
  }
  for (const size of product.options?.tamanos ?? []) out.push({ id: size.id, label: size.label, source: 'tamano' });
  return out;
}

function quoteSizes(snap: MenuSnapshot, product: CatalogProduct, selection: CartLineSelection): ConfiguredOffer['sizeQuotes'] {
  const category = categoryRow(snap, product.categoriaId);
  return sizeOptions(product).map((size) => {
    const next = applySize(product, selection, size);
    return { id: size.id, label: size.label, price: resolveCartLineUnitPrice(product.raw, category, next) };
  });
}

function sizePrice(snap: MenuSnapshot, product: CatalogProduct, size: { id: string; source: 'grupo' | 'tamano'; groupId?: string }): number {
  return resolveCartLineUnitPrice(product.raw, categoryRow(snap, product.categoriaId), applySize(product, {}, size));
}

function carrySize(product: CatalogProduct, prior: OfferMemory, all: CatalogProduct[]): CartLineSelection {
  const previous = all.find((entry) => entry.id === prior.productId);
  const prevSizes = previous ? sizeOptions(previous) : [];
  const prevSelected = prevSizes.find(
    (size) =>
      (size.source === 'tamano' && size.id === prior.tamanoId) ||
      Boolean(size.groupId && (prior.grupos?.[size.groupId] ?? []).includes(size.id)),
  );
  if (!prevSelected) return {};
  const same = sizeOptions(product).find((size) => stem(size.label) === stem(prevSelected.label));
  return same ? applySize(product, {}, same) : {};
}

function categoryRow(snap: MenuSnapshot, categoriaId: string | null) {
  if (!categoriaId) return null;
  const rows = (snap.raw.categorias as Array<{ id?: string; opciones_menu?: unknown }> | undefined) ?? [];
  return rows.find((c) => String(c.id ?? '') === categoriaId) ?? null;
}

function applySize(
  product: CatalogProduct,
  selection: CartLineSelection,
  size: { id: string; source: 'grupo' | 'tamano'; groupId?: string },
): CartLineSelection {
  const next: CartLineSelection = {
    ...selection,
    grupos: { ...(selection.grupos ?? {}) },
  };
  if (size.source === 'tamano') {
    next.tamanoId = size.id;
    return next;
  }
  if (size.groupId) next.grupos = { ...next.grupos, [size.groupId]: [size.id] };
  return next;
}

function productScore(product: CatalogProduct, words: string[]): number {
  let score = 0;
  for (const word of words) {
    if (covers(product.nombre, word) || covers(product.raw.descripcion || '', word)) {
      score += covers(product.nombre, word) ? 10 : 4;
      continue;
    }
    // "perro caliente": the kind of dish is often the category ("Perros calientes → Clásico").
    if (product.categoria && covers(product.categoria, word)) {
      score += 6;
      continue;
    }
    for (const group of product.options?.grupos ?? []) {
      if (groupRole(group) === 'size') continue;
      if (group.opciones.some((option) => covers(option.nombre, word))) {
        score += 8;
        break;
      }
    }
  }
  return score;
}

function wordsInProduct(product: CatalogProduct, words: string[]): string[] {
  return words.filter((word) => {
    if (covers(product.nombre, word) || covers(product.raw.descripcion || '', word)) return true;
    if (product.categoria && covers(product.categoria, word)) return true;
    for (const group of product.options?.grupos ?? []) {
      if (groupRole(group) === 'size') continue;
      if (group.opciones.some((option) => covers(option.nombre, word))) return true;
    }
    return false;
  });
}

function removalHits(text: string): string[] {
  const t = fold(text);
  const out: string[] = [];
  for (const match of t.matchAll(/\bsin\s+([a-zñ0-9 ]{3,40}?)(?=\s+y\s+sin\b|\s+pero\b|\s+con\b|\s+por\b|[?.,]|$)/g)) {
    for (const token of tokensOf(match[1])) {
      const s = stem(token);
      if (s.length >= 3 && !STOP.has(s)) out.push(s);
    }
  }
  return out;
}

function pickProduct(
  pool: CatalogProduct[],
  words: string[],
  prior: OfferMemory | null,
): { product: CatalogProduct | null; ambiguous: CatalogProduct[]; absent: boolean } {
  if (!words.length) {
    const kept = prior ? pool.find((p) => p.id === prior.productId) ?? null : null;
    return { product: kept, ambiguous: [], absent: false };
  }
  const ranked = pool
    .map((product) => ({ product, score: productScore(product, words) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.product.nombre.localeCompare(b.product.nombre, 'es'));
  if (!ranked.length) {
    const kept = prior ? pool.find((p) => p.id === prior.productId) ?? null : null;
    return { product: kept, ambiguous: [], absent: !kept };
  }
  const top = ranked[0]!.score;
  const tied = ranked.filter((row) => row.score === top).map((row) => row.product);
  if (tied.length > 1) {
    const named = tied.filter((product) => words.some((word) => covers(product.nombre, word)));
    if (named.length === 1) return { product: named[0]!, ambiguous: [], absent: false };
    return { product: null, ambiguous: tied, absent: false };
  }
  return { product: tied[0]!, ambiguous: [], absent: false };
}

function addGroupPick(selection: CartLineSelection, group: MenuOptionGroup, optionId: string) {
  const current = [...(selection.grupos?.[group.id] ?? [])];
  if (group.tipo === 'unica' || group.max <= 1) {
    selection.grupos = { ...(selection.grupos ?? {}), [group.id]: [optionId] };
    return;
  }
  if (!current.includes(optionId) && current.length < group.max) current.push(optionId);
  selection.grupos = { ...(selection.grupos ?? {}), [group.id]: current };
}

function buildPicks(product: CatalogProduct, selection: CartLineSelection): OfferPick[] {
  const picks: OfferPick[] = [];
  for (const group of product.options?.grupos ?? []) {
    const ids = selection.grupos?.[group.id] ?? [];
    for (const id of ids) {
      const option = group.opciones.find((entry) => entry.id === id);
      if (!option) continue;
      picks.push({
        groupId: group.id,
        groupName: group.nombre,
        optionId: option.id,
        optionName: option.nombre,
        role: groupRole(group),
        extra: resolveOptionPrice(option, selection),
      });
    }
  }
  return picks;
}

export function resolveConfiguredOffer(
  snap: MenuSnapshot,
  text: string,
  prior: OfferMemory | null = null,
): ConfiguredOffer {
  const currency = snap.currency;
  // The restaurant's own name ("el de TORO BRAVO") is where we are, never a flavor or an option.
  const shopName = fold(snap.nombre).trim();
  const at = shopName.length >= 3 ? fold(text).indexOf(shopName) : -1;
  if (at >= 0 && fold(text).length === text.length) {
    text = `${text.slice(0, at)} ${text.slice(at + shopName.length)}`;
  }
  const t = fold(text);
  const removals = removalHits(text);
  const sizeQuestion = /\b(que|cuales|cual)\s+tamanos\b|\btamanos tienen\b|\bque medidas\b/.test(t);
  const largest = /\b(mas grande|la mayor|cual es la mas grande)\b/.test(t);
  const words = attributeWords(text).filter((word) => !removals.includes(word));
  const sizeWords = words.filter((word) => SIZE_WORD.test(word));
  const flavorWords = words.filter((word) => !SIZE_WORD.test(word));
  const switching = /\b(cambia\w*|mejor la|la de|en vez)\b/.test(t);
  const flavorPhrase = /\bde\s+(?!la\b|el\b|los\b|las\b|esas?\b|esos?\b|un\b|una\b|pizza\b|pizzas\b|hamburguesa\b|hamburguesas\b|arepa\b|arepas\b|nuev[oa]s?\b|otr[oa]s?\b)[a-zñ]{4,}/.test(t);
  const orderish =
    sizeWords.length > 0 ||
    removals.length > 0 ||
    sizeQuestion ||
    largest ||
    switching ||
    flavorPhrase ||
    /\b(extra|agrega\w*|anade\w*|anadir)\b/.test(t);
  if (!orderish) return empty(currency, 'none');

  const all = catalogOf(snap);
  const categoryTokens = tokensOf(text).map(stem);
  const categoryIds = new Set(
    snap.categories
      .filter((category) => stemsOf(category.nombre).some((part) => categoryTokens.includes(part)))
      .map((category) => category.id),
  );
  const pool = categoryIds.size ? all.filter((product) => product.categoriaId && categoryIds.has(product.categoriaId)) : all;
  const scoped = pool.length ? pool : all;
  let effectivePrior = prior;
  if (!flavorWords.length && !prior && (sizeWords.length || sizeQuestion || largest)) {
    const withSize = sizeWords.length
      ? scoped.filter((product) => sizeOptions(product).some((size) => sizeWords.some((word) => covers(size.label, word))))
      : scoped.filter((product) => sizeOptions(product).length > 0);
    if (withSize.length > 1) {
      const offer = empty(currency, 'ask');
      offer.ambiguous = withSize.slice(0, 6).map((product) => ({ id: product.id, nombre: product.nombre }));
      offer.tamanoLabel = sizeWords[0] ?? null;
      return offer;
    }
    if (withSize.length === 1) effectivePrior = { productId: withSize[0]!.id };
  }
  const chosen = pickProduct(scoped, flavorWords, effectivePrior);
  if (chosen.ambiguous.length) {
    const offer = empty(currency, 'ask');
    offer.ambiguous = chosen.ambiguous.slice(0, 6).map((product) => ({ id: product.id, nombre: product.nombre }));
    return offer;
  }
  if (!chosen.product) return empty(currency, flavorWords.length ? 'absent' : 'none');
  const product = chosen.product;
  if (flavorWords.length && !prior) {
    // One shared word is not a match: "perro caliente" must not land on "Toddy caliente".
    // With two or more words, the product (name, description, options or its category) has to
    // cover MORE than half of them.
    const covered = wordsInProduct(product, flavorWords).length;
    if (flavorWords.length >= 2 ? covered * 2 <= flavorWords.length : covered === 0) {
      return empty(currency, 'absent');
    }
  }

  let selection = product.id === prior?.productId ? selectionFrom(prior) : prior ? carrySize(product, prior, all) : {};

  const unknown: string[] = [];
  const conflicts: string[] = [];
  // Show the word the person typed ("pequeño"), not its folded stem ("pequeno").
  const typed = new Map<string, string>();
  for (const raw of text.split(/[^\p{L}\p{N}]+/u).filter(Boolean)) typed.set(stem(raw), raw.toLowerCase());
  const spoken = (words: string[]): string[] => words.map((w) => typed.get(w) ?? w);
  const sizes = sizeOptions(product);
  const wantedSizes = largest
    ? [sizes.slice().sort((a, b) => sizePrice(snap, product, b) - sizePrice(snap, product, a))[0]].filter((size): size is NonNullable<typeof size> => Boolean(size))
    : sizes.filter((size) => sizeWords.some((word) => covers(size.label, word)));
  if (wantedSizes.length > 1 && new Set(wantedSizes.map((size) => size.groupId ?? size.source)).size <= wantedSizes.length) {
    const unica = wantedSizes.filter((size) => {
      const group = product.options?.grupos?.find((entry) => entry.id === size.groupId);
      return size.source === 'tamano' || !group || group.tipo === 'unica' || group.max <= 1;
    });
    if (unica.length > 1) conflicts.push(unica.map((size) => size.label).join(' y '));
  }
  const sizePick = conflicts.length ? null : wantedSizes[0] ?? null;
  if (sizePick) selection = applySize(product, selection, sizePick);

  const used = new Set<string>([
    ...flavorWords.filter(
      (word) => covers(product.nombre, word) || covers(product.raw.descripcion || '', word) || Boolean(product.categoria && covers(product.categoria, word)),
    ),
  ]);
  for (const word of flavorWords) {
    if (used.has(word)) continue;
    let placed = false;
    if (/\b(extra|agrega\w*|anade\w*|anadir)\b/.test(t)) {
      for (const group of product.options?.grupos ?? []) {
        if (groupRole(group) !== 'modifier') continue;
        const hit = group.opciones.find((option) => covers(option.nombre, word));
        if (!hit) continue;
        addGroupPick(selection, group, hit.id);
        used.add(word);
        placed = true;
        break;
      }
      if (placed) continue;
    }
    for (const group of product.options?.grupos ?? []) {
      if (groupRole(group) === 'size') continue;
      const hits = group.opciones.filter((option) => covers(option.nombre, word));
      if (hits.length !== 1) continue;
      const already = selection.grupos?.[group.id] ?? [];
      if ((group.tipo === 'unica' || group.max <= 1) && already.length && !already.includes(hits[0]!.id)) {
        conflicts.push(`${group.nombre}: ${already.length ? group.opciones.find((option) => option.id === already[0])?.nombre : ''} y ${hits[0]!.nombre}`.trim());
        placed = true;
        break;
      }
      if (already.length >= group.max && !already.includes(hits[0]!.id)) {
        conflicts.push(group.nombre);
        placed = true;
        break;
      }
      addGroupPick(selection, group, hits[0]!.id);
      used.add(word);
      placed = true;
      break;
    }
    if (placed) continue;
    const ajuste = (product.options?.ajustes ?? []).find((entry) => covers(entry.label, word));
    if (ajuste) {
      const ids = new Set(selection.ajusteIds ?? []);
      ids.add(ajuste.id);
      selection.ajusteIds = [...ids];
      used.add(word);
      continue;
    }
    if (/\b(extra|agrega|anade|anadir)\b/.test(t)) {
      for (const group of product.options?.grupos ?? []) {
        if (groupRole(group) !== 'modifier') continue;
        const hit = group.opciones.find((option) => covers(option.nombre, word) || covers(option.nombre, 'extra'));
        if (!hit) continue;
        addGroupPick(selection, group, hit.id);
        used.add(word);
        placed = true;
        break;
      }
    }
    if (!placed && !used.has(word)) unknown.push(word);
  }
  if (/\b(extra|agrega\w*|anade\w*|anadir)\b/.test(t)) {
    for (const group of product.options?.grupos ?? []) {
      if (groupRole(group) !== 'modifier') continue;
      const hit = group.opciones.find((option) => /extra|anadir|agreg/.test(fold(option.nombre))) ?? group.opciones[0];
      if (hit) addGroupPick(selection, group, hit.id);
    }
    for (const ajuste of product.options?.ajustes ?? []) {
      if (!/extra|anadir|agreg/.test(fold(ajuste.label))) continue;
      const ids = new Set(selection.ajusteIds ?? []);
      ids.add(ajuste.id);
      selection.ajusteIds = [...ids];
    }
  }

  const exclusionLabels: string[] = [];
  const exclusiones = new Set(selection.exclusionesIds ?? []);
  for (const word of removals) {
    const ingredient = product.options?.personalizacion?.exclusiones?.ingredientes.find((entry) => covers(entry.nombre, word));
    if (!ingredient) {
      unknown.push(word);
      continue;
    }
    exclusiones.add(ingredient.id);
    exclusionLabels.push(ingredient.nombre);
  }
  if (exclusiones.size) selection.exclusionesIds = [...exclusiones];

  if (conflicts.length) {
    const offer = empty(currency, 'conflict');
    offer.productId = product.id;
    offer.productName = product.nombre;
    offer.categoryName = product.categoria || null;
    offer.available = true;
    offer.unknown = spoken(unknown);
    offer.ambiguous = [];
    offer.sizeQuotes = quoteSizes(snap, product, selectionFrom(null));
    return offer;
  }

  const missingRequired = (product.options?.grupos ?? [])
    .filter((group) => group.min > 0 && (selection.grupos?.[group.id]?.length ?? 0) < group.min)
    .map((group) => ({ groupId: group.id, groupName: group.nombre }));
  if ((product.options?.tamanos?.length ?? 0) > 0 && !selection.tamanoId) {
    missingRequired.push({ groupId: 'tamanos', groupName: 'Tamaños' });
  }
  const picks = buildPicks(product, selection);
  const size = sizeOptions(product).find((entry) => entry.source === 'tamano'
    ? entry.id === selection.tamanoId
    : (selection.grupos?.[entry.groupId ?? ''] ?? []).includes(entry.id)) ?? null;
  const category = categoryRow(snap, product.categoriaId);
  const quotes = quoteSizes(snap, product, selection);
  const complete = missingRequired.length === 0 && !sizeQuestion;
  const price = complete ? resolveCartLineUnitPrice(product.raw, category, selection) : null;
  const kind: ConfiguredOffer['kind'] = missingRequired.length || sizeQuestion || (!size && sizes.length > 0 && (sizeWords.length === 0 && !largest) && flavorWords.length > 0)
    ? 'ask'
    : 'configured';
  return {
    kind: sizeQuestion ? 'ask' : kind,
    productId: product.id,
    productName: product.nombre,
    categoryName: product.categoria || null,
    available: true,
    price: sizeQuestion ? null : price,
    currency,
    tamanoId: size?.source === 'tamano' ? size.id : selection.tamanoId ?? null,
    tamanoLabel: size?.label ?? null,
    sizeSource: size?.source ?? null,
    picks,
    ajusteIds: selection.ajusteIds ?? [],
    ajusteLabels: (product.options?.ajustes ?? []).filter((entry) => (selection.ajusteIds ?? []).includes(entry.id)).map((entry) => entry.label),
    exclusionesIds: selection.exclusionesIds ?? [],
    exclusionLabels,
    unknown: spoken(unknown),
    missingRequired,
    ambiguous: [],
    selection,
    sizeQuotes: quotes,
  };
}

/** Short, readable lines for a priced (or still open) selection. Nothing is invented. */
export function offerLines(snap: MenuSnapshot, offer: ConfiguredOffer): string[] {
  if (offer.kind === 'none') return [];
  if (offer.kind === 'absent') {
    return [`No veo esa combinación en el menú de *${snap.nombre}* 😕`];
  }
  if (offer.ambiguous.length) {
    return [`En *${snap.nombre}* veo varias opciones. ¿Cuál quieres?`];
  }
  if (offer.kind === 'conflict') {
    return [`🍽️ *${offer.productName}* no permite esa combinación. Elige una sola opción por grupo.`];
  }
  const lines: string[] = [];
  const open = offer.kind === 'ask' || offer.price == null;
  if (open) {
    const missing = offer.missingRequired.map((group) => group.groupName.toLowerCase());
    lines.push(
      `🍽️ *${offer.productName}* está en *${snap.nombre}*.`,
      offer.sizeQuotes.length ? `¿Qué ${missing.length ? missing.join(' y ') : 'tamaño'} prefieres?` : '¿Cuál prefieres?',
    );
  } else {
    const bits = [
      offer.tamanoLabel ? `*${offer.tamanoLabel}*` : null,
      ...offer.picks.filter((pick) => pick.role !== 'size').map((pick) => `${pick.role === 'modifier' ? 'extra' : pick.groupName} *${pick.optionName}*${pick.extra > 0 ? ` (+${money(snap, pick.extra)})` : ''}`),
      ...offer.ajusteLabels.map((label) => `*${label}*`),
      ...offer.exclusionLabels.map((label) => `sin *${label}*`),
    ].filter(Boolean);
    lines.push(
      `🍽️ *${offer.productName}*${bits.length ? ` · ${bits.join(' · ')}` : ''}`,
      `💰 *${money(snap, offer.price!)}* en *${snap.nombre}* ✅ disponible`,
    );
    const otherSizes = offer.sizeQuotes.filter((size) => size.label !== offer.tamanoLabel);
    if (otherSizes.length) {
      lines.push(`_También: ${otherSizes.map((size) => `${size.label} ${money(snap, size.price)}`).join(' · ')}_`);
    }
  }
  if (offer.unknown.length) {
    lines.push(`Ojo: no veo ${offer.unknown.map((word) => `*${word}*`).join(', ')} en este producto, así que no lo agrego.`);
  }
  return lines;
}

/** The numbered answers that fit this offer. Each `say` is a sentence the brain already understands. */
export function offerQuick(snap: MenuSnapshot, offer: ConfiguredOffer): QuickOption[] {
  if (offer.kind === 'none') return [];
  if (offer.ambiguous.length) {
    return offer.ambiguous.slice(0, 6).map((product) => ({ label: product.nombre, say: product.nombre }));
  }
  if (offer.kind === 'absent') return [{ label: 'Ver otros restaurantes 🔄', say: 'muéstrame otros' }];
  const open = offer.kind === 'ask' || offer.kind === 'conflict' || offer.price == null;
  if (open && offer.sizeQuotes.length) {
    return offer.sizeQuotes.slice(0, 6).map((size) => ({ label: `${size.label} · ${money(snap, size.price)}`, say: size.label }));
  }
  if (open) return [];
  return [
    { label: 'Hacer mi pedido 🛍️', say: 'quiero pedir' },
    { label: 'Ver otros restaurantes 🔄', say: 'muéstrame otros' },
  ];
}
