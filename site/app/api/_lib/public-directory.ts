import 'server-only';

import { publicSiteUrl } from '../../_lib/public-site-config';
import { isOwnerEmailVerified } from '../menu/_lib/load-public-menu';
import {
  buildOrderCountMap,
  compositeDiscoveryScore,
  pickFeaturedDirectoryBusinesses,
  rankDirectorySearchDetails,
  rankDirectorySearchResults,
} from './public-directory-featured';
import { resolveBusinessScheduleStatus } from './business-hours';
import {
  buildDirectoryCategoryStats,
  categoryChipMatches,
  dishMatchesDirectoryCategory,
  DIRECTORY_REGIONS,
  directoryEntryMatchesRegion,
  distanceKm,
  isUsableVenueCoord,
  toFiniteCoord,
} from './public-directory-geo';
import {
  formatVenezuelaOperatingStates,
  sanitizeVenezuelaStateSlugs,
} from '../../_lib/venezuela-states';
import { tokenizeSearchText } from '../../_lib/search-text';
import { loadPromoStatsWindow } from './directory-promo-events';
import { rankPromotedDelivery } from './directory-promo-rank';
import {
  pickCategoryMatchedDishes,
  pickRotatedShowcaseDishes,
} from './public-directory-showcase';
import { normalizeDirectoryQuery } from './public-directory-text';
import { deriveDirectoryPaymentFacets } from './public-directory-payment-facets';
import { getServiceSupabaseClient } from './supabase-server';

export type DirectoryRegionStat = {
  name: string;
  count: number;
};

export type PublicDirectoryBusiness = {
  id: string;
  slug: string;
  nombre: string;
  logoUrl: string | null;
  categoria: string | null;
  direccion: string | null;
  negocioVirtual: boolean;
  /** Canonical Venezuela state slugs (virtual / multi-state operators). */
  estadosOperacion: string[];
  /** Human-readable operating area for cards (virtual businesses). */
  zonaOperacion: string | null;
  menuUrl: string;
};

export type DirectoryShowcaseDish = {
  name: string;
  imageUrl: string;
  price: number;
  compareAtPrice: number | null;
  /** Menu category label when known (e.g. “Hamburguesas”). */
  categoryName?: string | null;
};

export type ClientDirectoryBusiness = PublicDirectoryBusiness & {
  coverUrl: string | null;
  lat: number | null;
  lng: number | null;
  ratingAverage: number;
  ratingCount: number;
  promovido: boolean;
  distanceKm: number | null;
  /** null = horario no configurado */
  isOpen: boolean | null;
  openLabel: string | null;
  /** Public dish names used for instant client + server search. */
  productNames: string[];
  /** Food teasers for discovery cards (image + price). */
  showcaseDishes: DirectoryShowcaseDish[];
  /** Checkout currencies (USD / VES / COP). */
  currencies: string[];
  /** Public payment channel chips (Efectivo, Zelle, …). */
  paymentChannels: string[];
  /** Accepts VES and uses BCV (not P2P) for VES. */
  acceptsVesBcv: boolean;
  matchedDish?: string | null;
  matchScore?: number;
};

type ClientDirectoryCached = Omit<ClientDirectoryBusiness, 'isOpen' | 'openLabel'> & {
  productNames: string[];
  horarios: unknown;
};

type RawComercioRow = {
  id?: string | null;
  slug?: string | null;
  nombre?: string | null;
  logo_url?: string | null;
  categoria?: string | null;
  direccion?: string | null;
  negocio_virtual?: boolean | null;
  estados_operacion?: string[] | null;
  owner_id?: string | null;
  updated_at?: string | null;
  latitud?: number | string | null;
  longitud?: number | string | null;
  branding_ia?: unknown;
  horarios?: unknown;
  mostrar_en_directorio_publico?: boolean | null;
  metodos_pago?: unknown;
  moneda?: string | null;
  exchange_rate_source?: string | null;
  exchange_rate_quote_currency?: string | null;
};

const DIRECTORY_SELECT =
  'id,slug,nombre,logo_url,categoria,direccion,negocio_virtual,estados_operacion,owner_id,updated_at,latitud,longitud,branding_ia,horarios,mostrar_en_directorio_publico,metodos_pago,moneda,exchange_rate_source,exchange_rate_quote_currency';

/** Demo / QA restaurants — never list in public discovery. */
const DIRECTORY_EXCLUDED_SLUGS = new Set([
  'qa-restaurant',
  'la-mordida-demo',
  'pizzas-y-pastas',
  'demo',
  'pizzas-el-trueno',
  'omg-burgers',
]);

function isExcludedDirectorySlug(slug: string) {
  return DIRECTORY_EXCLUDED_SLUGS.has(slug.trim().toLowerCase());
}

const FEATURED_ORDER_LOOKBACK_DAYS = 90;
const FEATURED_CANDIDATE_LIMIT = 120;
const CLIENT_DIRECTORY_LIMIT = 80;
const CLIENT_SEARCH_EXTRA_LIMIT = 64;
const CLIENT_SEARCH_PRODUCT_LIMIT = 280;
const FEATURED_CACHE_TTL_MS = 60_000;
const CLIENT_CACHE_TTL_MS = 45_000;
const VERIFY_BATCH_SIZE = 8;

type Cached<T> = { exp: number; value: T };
const featuredCache = new Map<number, Cached<PublicDirectoryBusiness[]>>();
let clientDirectoryCache: Cached<ClientDirectoryCached[]> | null = null;
const PRODUCT_NAMES_PER_BUSINESS = 48;
const SHOWCASE_DISHES_PER_BUSINESS = 4;
/** Candidates pulled per commerce before beverage filter + rotation. */
const SHOWCASE_DISHES_CANDIDATE_CAP = 20;
/** Wider pool when resolving dishes for a specific discovery category. */
const CATEGORY_DISHES_CANDIDATE_CAP = 48;
const CATEGORY_DISHES_PER_BUSINESS = 8;

function mergeProductNames(base: string[], extra: string[]) {
  // Query hits go first: on big menus they would otherwise fall past the per-business cap
  // and the restaurant would look like it does NOT sell what was searched.
  const out: string[] = [];
  for (const name of [...extra, ...base]) {
    if (!name || out.includes(name)) continue;
    if (out.length >= PRODUCT_NAMES_PER_BUSINESS) break;
    out.push(name);
  }
  return out;
}

function buildSearchIlikePatterns(rawQuery: string, normalizedQuery: string) {
  const patterns = new Set<string>();
  const add = (term: string) => {
    const safe = term.replace(/[%_,]/g, '').trim().slice(0, 40);
    if (safe.length >= 2) patterns.add(`%${safe}%`);
  };
  for (const term of [rawQuery, normalizedQuery]) add(term);
  // Token patterns catch dish hits when the full phrase isn't in a single field.
  for (const token of tokenizeSearchText(normalizedQuery)) {
    if (token.length >= 3) add(token);
  }
  // People type "tequenos" for "Tequeños": ILIKE is accent-sensitive for ñ, so also try the ñ spelling.
  for (const term of [...patterns]) {
    const base = term.replace(/%/g, '');
    if (!/n[aeiou]/.test(base) || base.includes('ñ')) continue;
    let made = 0;
    for (let i = 0; i < base.length - 1 && made < 4; i += 1) {
      if (base[i] === 'n' && /[aeiou]/.test(base[i + 1])) {
        add(`${base.slice(0, i)}ñ${base.slice(i + 1)}`);
        made += 1;
      }
    }
  }
  return [...patterns];
}

async function mapInBatches<T, R>(
  items: T[],
  size: number,
  mapper: (item: T) => Promise<R>,
) {
  const out: R[] = [];
  for (let index = 0; index < items.length; index += size) {
    const chunk = items.slice(index, index + size);
    out.push(...(await Promise.all(chunk.map(mapper))));
  }
  return out;
}

function readPromotedFlag(brandingIa: unknown): boolean {
  if (!brandingIa || typeof brandingIa !== 'object') return false;
  const config = (brandingIa as Record<string, unknown>).config_negocio;
  if (!config || typeof config !== 'object') return false;
  const map = config as Record<string, unknown>;
  return map.destacado_directorio === true || map.promovido === true;
}

function toDirectoryBusiness(row: RawComercioRow): PublicDirectoryBusiness | null {
  const id = (row.id ?? '').toString().trim();
  const slug = (row.slug ?? '').toString().trim();
  const nombre = (row.nombre ?? '').toString().trim();
  if (!id || !slug || !nombre) return null;
  if (isExcludedDirectorySlug(slug)) return null;

  const site = publicSiteUrl.replace(/\/$/, '');
  const estadosOperacion = sanitizeVenezuelaStateSlugs(row.estados_operacion);
  const negocioVirtual = row.negocio_virtual === true;
  const zonaOperacion =
    negocioVirtual && estadosOperacion.length > 0
      ? formatVenezuelaOperatingStates(estadosOperacion)
      : null;
  return {
    id,
    slug,
    nombre,
    logoUrl: (row.logo_url ?? '').toString().trim() || null,
    categoria: (row.categoria ?? '').toString().trim() || null,
    direccion: (row.direccion ?? '').toString().trim() || null,
    negocioVirtual,
    estadosOperacion,
    zonaOperacion,
    menuUrl: `${site}/v/${encodeURIComponent(slug)}`,
  };
}

async function filterVerifiedBusinesses(rows: RawComercioRow[]) {
  const supabase = getServiceSupabaseClient();
  const mapped = await mapInBatches(rows, VERIFY_BATCH_SIZE, async (row) => {
    const ownerId = (row.owner_id ?? '').toString().trim();
    if (ownerId) {
      try {
        const ok = await isOwnerEmailVerified(supabase, ownerId);
        if (!ok) return null;
      } catch {
        // Keep listing resilient if auth admin lookup is temporarily unavailable.
      }
    }
    return toDirectoryBusiness(row);
  });
  return mapped.filter((entry): entry is PublicDirectoryBusiness => entry != null);
}

async function loadRecentOrderCounts(comercioIds: string[]) {
  if (comercioIds.length === 0) {
    return new Map<string, number>();
  }

  const supabase = getServiceSupabaseClient();
  const since = new Date();
  since.setDate(since.getDate() - FEATURED_ORDER_LOOKBACK_DAYS);

  const { data, error } = await supabase
    .from('pedidos')
    .select('comercio_id')
    .gte('created_at', since.toISOString())
    .in('comercio_id', comercioIds);

  if (error) {
    throw new Error(error.message);
  }

  return buildOrderCountMap((data ?? []) as Array<{ comercio_id?: string | null }>);
}

type ShowcaseCategoryJoin = {
  nombre?: string | null;
  rol?: string | null;
} | null;

async function loadShowcaseDishes(comercioIds: string[]) {
  const dishes = new Map<string, DirectoryShowcaseDish[]>();
  if (comercioIds.length === 0) return dishes;

  const supabase = getServiceSupabaseClient();
  const candidates = new Map<
    string,
    Array<{
      name: string;
      imageUrl: string;
      price: number;
      compareAtPrice: number | null;
      categoryName: string | null;
      categoryRole: string | null;
    }>
  >();

  // Batch per commerce so each restaurant gets a fair candidate pool (not global orden).
  const BATCH = 16;
  for (let offset = 0; offset < comercioIds.length; offset += BATCH) {
    const chunk = comercioIds.slice(offset, offset + BATCH);
    let rows: Array<{
      comercio_id?: string | null;
      nombre?: string | null;
      imagen_url?: string | null;
      precio?: number | string | null;
      precio_comparacion?: number | string | null;
      disponible?: boolean | null;
      categorias?: ShowcaseCategoryJoin | ShowcaseCategoryJoin[];
    }> | null = null;

    const withCategory = await supabase
      .from('productos')
      .select(
        'comercio_id,nombre,imagen_url,precio,precio_comparacion,disponible,orden,categorias(nombre,rol)',
      )
      .in('comercio_id', chunk)
      .not('imagen_url', 'is', null)
      .order('orden', { ascending: true })
      .limit(SHOWCASE_DISHES_CANDIDATE_CAP * chunk.length);

    if (!withCategory.error && withCategory.data) {
      rows = withCategory.data as typeof rows;
    } else {
      const fallback = await supabase
        .from('productos')
        .select('comercio_id,nombre,imagen_url,precio,precio_comparacion,disponible,orden')
        .in('comercio_id', chunk)
        .not('imagen_url', 'is', null)
        .order('orden', { ascending: true })
        .limit(SHOWCASE_DISHES_CANDIDATE_CAP * chunk.length);
      if (fallback.error || !fallback.data) continue;
      rows = fallback.data as typeof rows;
    }

    for (const row of rows ?? []) {
      if (row.disponible === false) continue;
      const id = (row.comercio_id ?? '').toString().trim();
      const name = (row.nombre ?? '').toString().trim();
      const imageUrl = (row.imagen_url ?? '').toString().trim();
      const price = Number(row.precio);
      if (!id || !name || !imageUrl || !Number.isFinite(price) || price <= 0) continue;
      const list = candidates.get(id) ?? [];
      if (list.length >= SHOWCASE_DISHES_CANDIDATE_CAP) continue;
      const compareRaw = Number(row.precio_comparacion);
      const compareAtPrice =
        Number.isFinite(compareRaw) && compareRaw > price ? compareRaw : null;
      const categoryRaw = Array.isArray(row.categorias) ? row.categorias[0] : row.categorias;
      list.push({
        name,
        imageUrl,
        price,
        compareAtPrice,
        categoryName: (categoryRaw?.nombre ?? '').toString().trim() || null,
        categoryRole: (categoryRaw?.rol ?? '').toString().trim() || null,
      });
      candidates.set(id, list);
    }
  }

  for (const [id, list] of candidates) {
    dishes.set(id, pickRotatedShowcaseDishes(list, id, SHOWCASE_DISHES_PER_BUSINESS));
  }

  return dishes;
}

/**
 * For a discovery category chip, pull dishes that match by product name OR
 * menu category name (not the generic showcase rotation).
 */
async function loadCategoryMatchedDishes(
  comercioIds: string[],
  categoryId: string,
) {
  const dishes = new Map<string, DirectoryShowcaseDish[]>();
  if (comercioIds.length === 0 || !categoryId) return dishes;

  const supabase = getServiceSupabaseClient();
  const candidates = new Map<
    string,
    Array<{
      name: string;
      imageUrl: string;
      price: number;
      compareAtPrice: number | null;
      categoryName: string | null;
      categoryRole: string | null;
    }>
  >();

  const BATCH = 16;
  for (let offset = 0; offset < comercioIds.length; offset += BATCH) {
    const chunk = comercioIds.slice(offset, offset + BATCH);
    let rows: Array<{
      comercio_id?: string | null;
      nombre?: string | null;
      imagen_url?: string | null;
      precio?: number | string | null;
      precio_comparacion?: number | string | null;
      disponible?: boolean | null;
      categorias?: ShowcaseCategoryJoin | ShowcaseCategoryJoin[];
    }> | null = null;

    const withCategory = await supabase
      .from('productos')
      .select(
        'comercio_id,nombre,imagen_url,precio,precio_comparacion,disponible,orden,categorias(nombre,rol)',
      )
      .in('comercio_id', chunk)
      .not('imagen_url', 'is', null)
      .order('orden', { ascending: true })
      .limit(CATEGORY_DISHES_CANDIDATE_CAP * chunk.length);

    if (!withCategory.error && withCategory.data) {
      rows = withCategory.data as typeof rows;
    } else {
      const fallback = await supabase
        .from('productos')
        .select('comercio_id,nombre,imagen_url,precio,precio_comparacion,disponible,orden')
        .in('comercio_id', chunk)
        .not('imagen_url', 'is', null)
        .order('orden', { ascending: true })
        .limit(CATEGORY_DISHES_CANDIDATE_CAP * chunk.length);
      if (fallback.error || !fallback.data) continue;
      rows = fallback.data as typeof rows;
    }

    for (const row of rows ?? []) {
      if (row.disponible === false) continue;
      const id = (row.comercio_id ?? '').toString().trim();
      const name = (row.nombre ?? '').toString().trim();
      const imageUrl = (row.imagen_url ?? '').toString().trim();
      const price = Number(row.precio);
      if (!id || !name || !imageUrl || !Number.isFinite(price) || price <= 0) continue;
      const list = candidates.get(id) ?? [];
      if (list.length >= CATEGORY_DISHES_CANDIDATE_CAP) continue;
      const compareRaw = Number(row.precio_comparacion);
      const compareAtPrice =
        Number.isFinite(compareRaw) && compareRaw > price ? compareRaw : null;
      const categoryRaw = Array.isArray(row.categorias) ? row.categorias[0] : row.categorias;
      list.push({
        name,
        imageUrl,
        price,
        compareAtPrice,
        categoryName: (categoryRaw?.nombre ?? '').toString().trim() || null,
        categoryRole: (categoryRaw?.rol ?? '').toString().trim() || null,
      });
      candidates.set(id, list);
    }
  }

  for (const [id, list] of candidates) {
    dishes.set(
      id,
      pickCategoryMatchedDishes(
        list,
        id,
        categoryId,
        dishMatchesDirectoryCategory,
        CATEGORY_DISHES_PER_BUSINESS,
      ),
    );
  }

  return dishes;
}

async function loadProductNames(comercioIds: string[]) {
  const names = new Map<string, string[]>();
  if (comercioIds.length === 0) return names;

  const supabase = getServiceSupabaseClient();
  // Batch so each commerce gets a fair share of dish names for client search.
  const BATCH = 20;
  for (let offset = 0; offset < comercioIds.length; offset += BATCH) {
    const chunk = comercioIds.slice(offset, offset + BATCH);
    const { data, error } = await supabase
      .from('productos')
      .select('comercio_id,nombre,disponible,orden')
      .in('comercio_id', chunk)
      .order('orden', { ascending: true })
      .limit(PRODUCT_NAMES_PER_BUSINESS * chunk.length);

    if (error || !data) continue;

    for (const row of data as Array<{
      comercio_id?: string | null;
      nombre?: string | null;
      disponible?: boolean | null;
    }>) {
      if (row.disponible === false) continue;
      const id = (row.comercio_id ?? '').toString().trim();
      const nombre = (row.nombre ?? '').toString().trim();
      if (!id || !nombre) continue;
      const list = names.get(id) ?? [];
      if (list.length >= PRODUCT_NAMES_PER_BUSINESS) continue;
      list.push(nombre);
      names.set(id, list);
    }
  }

  return names;
}

async function loadPaymentMethodRows(comercioIds: string[]) {
  const byComercio = new Map<
    string,
    Array<{ nombre?: string | null; tipo?: string | null }>
  >();
  if (comercioIds.length === 0) return byComercio;

  const supabase = getServiceSupabaseClient();
  const BATCH = 40;
  for (let offset = 0; offset < comercioIds.length; offset += BATCH) {
    const chunk = comercioIds.slice(offset, offset + BATCH);
    const { data, error } = await supabase
      .from('metodos_pago')
      .select('comercio_id,nombre,tipo')
      .in('comercio_id', chunk)
      .limit(40 * chunk.length);
    if (error || !data) continue;
    for (const row of data as Array<{
      comercio_id?: string | null;
      nombre?: string | null;
      tipo?: string | null;
    }>) {
      const id = (row.comercio_id ?? '').toString().trim();
      if (!id) continue;
      const list = byComercio.get(id) ?? [];
      list.push({ nombre: row.nombre, tipo: row.tipo });
      byComercio.set(id, list);
    }
  }
  return byComercio;
}

function paymentFacetsForRow(
  row: RawComercioRow,
  paymentRows: Array<{ nombre?: string | null; tipo?: string | null }>,
) {
  return deriveDirectoryPaymentFacets({
    brandingIa: row.branding_ia,
    moneda: row.moneda,
    metodosPagoColumn: row.metodos_pago,
    metodosPagoRows: paymentRows,
    exchangeRateSource: row.exchange_rate_source,
  });
}

function scheduleFields(horarios: unknown): Pick<ClientDirectoryBusiness, 'isOpen' | 'openLabel'> {
  const status = resolveBusinessScheduleStatus(horarios);
  if (!status.configured) {
    return { isOpen: null, openLabel: null };
  }
  if (status.isOpen) {
    return {
      isOpen: true,
      openLabel:
        status.closesAtLabel === '24 horas'
          ? 'Abierto 24h'
          : status.closesAtLabel
            ? `Abierto · hasta ${status.closesAtLabel}`
            : 'Abierto',
    };
  }
  return {
    isOpen: false,
    openLabel: status.nextOpenLabel
      ? `Abre ${status.nextOpenLabel}`
      : null,
  };
}

/** Lower sorts first: open → unknown hours → closed. */
function openSortRank(horarios: unknown) {
  const status = resolveBusinessScheduleStatus(horarios);
  if (!status.configured) return 1;
  return status.isOpen ? 0 : 2;
}

function toPublicClientBusiness(entry: ClientDirectoryCached): ClientDirectoryBusiness {
  const { horarios, productNames, ...publicEntry } = entry;
  return {
    ...publicEntry,
    productNames: productNames.slice(0, PRODUCT_NAMES_PER_BUSINESS),
    ...scheduleFields(horarios),
  };
}

async function loadRatingMap(comercioIds: string[]) {
  const ratings = new Map<string, { average: number; count: number }>();
  if (comercioIds.length === 0) return ratings;

  const supabase = getServiceSupabaseClient();
  const { data, error } = await supabase
    .from('order_service_ratings')
    .select('comercio_id,rating')
    .eq('rater_side', 'customer')
    .in('comercio_id', comercioIds);

  if (error || !data) return ratings;

  const buckets = new Map<string, number[]>();
  for (const row of data as Array<{ comercio_id?: string | null; rating?: number | null }>) {
    const id = (row.comercio_id ?? '').toString().trim();
    const rating = Number(row.rating);
    if (!id || !Number.isFinite(rating)) continue;
    const list = buckets.get(id) ?? [];
    list.push(rating);
    buckets.set(id, list);
  }

  for (const [id, list] of buckets) {
    const sum = list.reduce((acc, value) => acc + value, 0);
    ratings.set(id, {
      average: Math.round((sum / list.length) * 10) / 10,
      count: list.length,
    });
  }
  return ratings;
}

async function loadFeaturedDirectoryBusinesses(limit: number) {
  const cached = featuredCache.get(limit);
  if (cached && cached.exp > Date.now()) {
    return cached.value;
  }

  const supabase = getServiceSupabaseClient();

  const { data, error } = await supabase
    .from('comercios')
    .select(DIRECTORY_SELECT)
    .eq('en_linea', true)
    .eq('mostrar_en_directorio_publico', true)
    .order('updated_at', { ascending: false })
    .limit(FEATURED_CANDIDATE_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  const verified = await filterVerifiedBusinesses((data ?? []) as RawComercioRow[]);
  const orderCounts = await loadRecentOrderCounts(verified.map((entry) => entry.id));
  const featured = pickFeaturedDirectoryBusinesses(
    verified,
    orderCounts,
    limit,
  ) as PublicDirectoryBusiness[];
  featuredCache.set(limit, { exp: Date.now() + FEATURED_CACHE_TTL_MS, value: featured });
  return featured;
}

async function loadClientDirectoryBase(): Promise<ClientDirectoryCached[]> {
  if (clientDirectoryCache && clientDirectoryCache.exp > Date.now()) {
    return clientDirectoryCache.value;
  }

  const supabase = getServiceSupabaseClient();
  const { data, error } = await supabase
    .from('comercios')
    .select(DIRECTORY_SELECT)
    .eq('en_linea', true)
    .eq('mostrar_en_directorio_publico', true)
    .order('updated_at', { ascending: false })
    .limit(CLIENT_DIRECTORY_LIMIT);

  if (error) {
    throw new Error(error.message);
  }

  const rows = (data ?? []) as RawComercioRow[];
  const verifiedBasics = await filterVerifiedBusinesses(rows);
  const byId = new Map(verifiedBasics.map((entry) => [entry.id, entry]));
  const allowedRows = rows.filter((row) => byId.has((row.id ?? '').toString().trim()));
  const ids = allowedRows.map((row) => (row.id ?? '').toString().trim()).filter(Boolean);

  const [showcaseDishes, ratings, productNames, paymentRowsById] = await Promise.all([
    loadShowcaseDishes(ids),
    loadRatingMap(ids),
    loadProductNames(ids),
    loadPaymentMethodRows(ids),
  ]);

  const enriched: ClientDirectoryCached[] = allowedRows
    .map((row) => {
      const base = toDirectoryBusiness(row);
      if (!base) return null;
      const rating = ratings.get(base.id) ?? { average: 0, count: 0 };
      const dishes = showcaseDishes.get(base.id) ?? [];
      const facets = paymentFacetsForRow(row, paymentRowsById.get(base.id) ?? []);
      const lat = toFiniteCoord(row.latitud);
      const lng = toFiniteCoord(row.longitud);
      const hasValidCoords =
        lat != null &&
        lng != null &&
        !(Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01);
      return {
        ...base,
        coverUrl: dishes[0]?.imageUrl ?? base.logoUrl,
        lat: hasValidCoords ? lat : null,
        lng: hasValidCoords ? lng : null,
        ratingAverage: rating.average,
        ratingCount: rating.count,
        promovido: readPromotedFlag(row.branding_ia),
        distanceKm: null,
        horarios: row.horarios ?? null,
        productNames: productNames.get(base.id) ?? [],
        showcaseDishes: dishes,
        currencies: facets.currencies,
        paymentChannels: facets.paymentChannels,
        acceptsVesBcv: facets.acceptsVesBcv,
      };
    })
    .filter((entry): entry is ClientDirectoryCached => entry != null);

  clientDirectoryCache = { exp: Date.now() + CLIENT_CACHE_TTL_MS, value: enriched };
  return enriched;
}

async function enrichClientDirectoryRows(rows: RawComercioRow[]): Promise<ClientDirectoryCached[]> {
  if (rows.length === 0) return [];
  const verifiedBasics = await filterVerifiedBusinesses(rows);
  const byId = new Map(verifiedBasics.map((entry) => [entry.id, entry]));
  const allowedRows = rows.filter((row) => byId.has((row.id ?? '').toString().trim()));
  const ids = allowedRows.map((row) => (row.id ?? '').toString().trim()).filter(Boolean);
  const [showcaseDishes, ratings, productNames, paymentRowsById] = await Promise.all([
    loadShowcaseDishes(ids),
    loadRatingMap(ids),
    loadProductNames(ids),
    loadPaymentMethodRows(ids),
  ]);

  return allowedRows
    .map((row) => {
      const base = toDirectoryBusiness(row);
      if (!base) return null;
      const rating = ratings.get(base.id) ?? { average: 0, count: 0 };
      const dishes = showcaseDishes.get(base.id) ?? [];
      const facets = paymentFacetsForRow(row, paymentRowsById.get(base.id) ?? []);
      const lat = toFiniteCoord(row.latitud);
      const lng = toFiniteCoord(row.longitud);
      const hasValidCoords =
        lat != null &&
        lng != null &&
        !(Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01);
      return {
        ...base,
        coverUrl: dishes[0]?.imageUrl ?? base.logoUrl,
        lat: hasValidCoords ? lat : null,
        lng: hasValidCoords ? lng : null,
        ratingAverage: rating.average,
        ratingCount: rating.count,
        promovido: readPromotedFlag(row.branding_ia),
        distanceKm: null,
        horarios: row.horarios ?? null,
        productNames: productNames.get(base.id) ?? [],
        showcaseDishes: dishes,
        currencies: facets.currencies,
        paymentChannels: facets.paymentChannels,
        acceptsVesBcv: facets.acceptsVesBcv,
      };
    })
    .filter((entry): entry is ClientDirectoryCached => entry != null);
}

/** Extra hits from full DB (name + dish) so search is not limited to the carousel pool. */
async function loadClientDirectorySearchExtras(
  rawQuery: string,
  normalizedQuery: string,
  knownIds: Set<string>,
): Promise<{
  newEntries: ClientDirectoryCached[];
  productNamesById: Map<string, string[]>;
}> {
  if (normalizedQuery.length < 2) {
    return { newEntries: [], productNamesById: new Map() };
  }

  const supabase = getServiceSupabaseClient();
  const patterns = buildSearchIlikePatterns(rawQuery, normalizedQuery);
  if (patterns.length === 0) {
    return { newEntries: [], productNamesById: new Map() };
  }

  const businessOr = patterns
    .flatMap((pattern) => [
      `nombre.ilike."${pattern}"`,
      `slug.ilike."${pattern}"`,
      `categoria.ilike."${pattern}"`,
      `direccion.ilike."${pattern}"`,
    ])
    .join(',');
  const productOr = patterns.map((pattern) => `nombre.ilike."${pattern}"`).join(',');

  const [byBusiness, byProduct] = await Promise.all([
    supabase
      .from('comercios')
      .select(DIRECTORY_SELECT)
      .eq('en_linea', true)
      .eq('mostrar_en_directorio_publico', true)
      .or(businessOr)
      .order('updated_at', { ascending: false })
      .limit(CLIENT_SEARCH_EXTRA_LIMIT),
    supabase
      .from('productos')
      .select('comercio_id,nombre,disponible')
      .or(productOr)
      .limit(CLIENT_SEARCH_PRODUCT_LIMIT),
  ]);

  const productRows = (byProduct.data ?? []) as Array<{
    comercio_id?: string | null;
    nombre?: string | null;
    disponible?: boolean | null;
  }>;
  const productNamesById = new Map<string, string[]>();
  for (const row of productRows) {
    if (row.disponible === false) continue;
    const id = (row.comercio_id ?? '').toString().trim();
    const nombre = (row.nombre ?? '').toString().trim();
    if (!id || !nombre) continue;
    const list = productNamesById.get(id) ?? [];
    if (list.length >= PRODUCT_NAMES_PER_BUSINESS || list.includes(nombre)) continue;
    list.push(nombre);
    productNamesById.set(id, list);
  }

  const businessRows = ((byBusiness.data ?? []) as RawComercioRow[]).filter((row) => {
    const id = (row.id ?? '').toString().trim();
    return Boolean(id) && !knownIds.has(id);
  });

  const missingProductIds = [...productNamesById.keys()].filter(
    (id) =>
      !knownIds.has(id) &&
      !businessRows.some((row) => (row.id ?? '').toString().trim() === id),
  );

  let productBusinessRows: RawComercioRow[] = [];
  if (missingProductIds.length > 0) {
    const { data } = await supabase
      .from('comercios')
      .select(DIRECTORY_SELECT)
      .eq('en_linea', true)
      .eq('mostrar_en_directorio_publico', true)
      .in('id', missingProductIds.slice(0, CLIENT_SEARCH_EXTRA_LIMIT));
    productBusinessRows = (data ?? []) as RawComercioRow[];
  }

  const mergedRows = [...businessRows, ...productBusinessRows];
  const unique = new Map<string, RawComercioRow>();
  for (const row of mergedRows) {
    const id = (row.id ?? '').toString().trim();
    if (!id || unique.has(id) || knownIds.has(id)) continue;
    unique.set(id, row);
  }

  const enriched = await enrichClientDirectoryRows(
    [...unique.values()].slice(0, CLIENT_SEARCH_EXTRA_LIMIT),
  );
  const newEntries = enriched.map((entry) => {
    const fromProducts = productNamesById.get(entry.id);
    if (!fromProducts || fromProducts.length === 0) return entry;
    return { ...entry, productNames: mergeProductNames(entry.productNames, fromProducts) };
  });

  return { newEntries, productNamesById };
}

function withDistances(
  entries: ClientDirectoryCached[],
  origin: { lat: number; lng: number } | null,
): ClientDirectoryCached[] {
  const originOk = origin != null && isUsableVenueCoord(origin.lat, origin.lng);
  return entries.map((entry) => {
    if (originOk && entry.lat != null && entry.lng != null && isUsableVenueCoord(entry.lat, entry.lng)) {
      return {
        ...entry,
        distanceKm: Math.round(distanceKm(origin.lat, origin.lng, entry.lat, entry.lng) * 10) / 10,
      };
    }
    return { ...entry, distanceKm: null };
  });
}

function sortClientDirectory(
  entries: ClientDirectoryCached[],
  origin: { lat: number; lng: number } | null,
) {
  const withDistance = withDistances(entries, origin);

  return withDistance.sort((left, right) => {
    const openDiff = openSortRank(left.horarios) - openSortRank(right.horarios);
    if (openDiff !== 0) return openDiff;
    if (left.promovido !== right.promovido) return left.promovido ? -1 : 1;
    if (origin) {
      const leftDist = left.distanceKm ?? Number.POSITIVE_INFINITY;
      const rightDist = right.distanceKm ?? Number.POSITIVE_INFINITY;
      if (leftDist !== rightDist) return leftDist - rightDist;
    }
    if (right.ratingAverage !== left.ratingAverage) {
      return right.ratingAverage - left.ratingAverage;
    }
    if (right.ratingCount !== left.ratingCount) {
      return right.ratingCount - left.ratingCount;
    }
    const byName = left.nombre.localeCompare(right.nombre, 'es');
    if (byName !== 0) return byName;
    // Stable pagination: same filters/order never reshuffle across offset pages.
    return left.id.localeCompare(right.id);
  });
}

function sortByDiscoveryRelevance(
  entries: ClientDirectoryCached[],
  normalizedQuery: string,
  origin: { lat: number; lng: number } | null,
) {
  const withDistance = withDistances(entries, origin);
  const details = rankDirectorySearchDetails(withDistance, normalizedQuery);
  const detailById = new Map(details.map((item) => [item.entry.id, item]));

  return withDistance
    .map((entry) => {
      const detail = detailById.get(entry.id);
      if (!detail) return null;
      const schedule = scheduleFields(entry.horarios);
      const rank = compositeDiscoveryScore({
        matchScore: detail.score,
        distanceKm: entry.distanceKm,
        ratingAverage: entry.ratingAverage,
        ratingCount: entry.ratingCount,
        promovido: entry.promovido,
        hasOrigin: origin != null,
        isOpen: schedule.isOpen,
      });
      return {
        ...entry,
        matchScore: detail.score,
        matchedDish: detail.matchedDish,
        _rank: rank,
        _openRank: openSortRank(entry.horarios),
      };
    })
    .filter(
      (
        entry,
      ): entry is ClientDirectoryCached & {
        matchScore: number;
        matchedDish: string | null;
        _rank: number;
        _openRank: number;
      } => entry != null,
    )
    .sort((left, right) => {
      if (left._openRank !== right._openRank) return left._openRank - right._openRank;
      if (right._rank !== left._rank) return right._rank - left._rank;
      const byName = left.nombre.localeCompare(right.nombre, 'es');
      if (byName !== 0) return byName;
      return left.id.localeCompare(right.id);
    })
    .map(({ _rank: _ignored, _openRank: _openIgnored, ...entry }) => entry);
}

function buildRegionStats(entries: ClientDirectoryCached[]): DirectoryRegionStat[] {
  const counts = new Map<string, number>(DIRECTORY_REGIONS.map((name) => [name, 0]));

  for (const entry of entries) {
    for (const name of DIRECTORY_REGIONS) {
      if (directoryEntryMatchesRegion(entry, name)) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
  }

  return DIRECTORY_REGIONS.map((name) => ({
    name,
    count: counts.get(name) ?? 0,
  })).filter((region) => region.count > 0);
}

export async function listClientDirectory(options: {
  query?: string;
  region?: string;
  category?: string;
  lat?: number;
  lng?: number;
  limit?: number;
  /** 0-based index into the filtered/sorted pool (not inventable client-side alone). */
  offset?: number;
}) {
  const limit = Math.min(Math.max(options.limit ?? 48, 1), 120);
  const offset = Math.min(
    Math.max(Number.isFinite(options.offset as number) ? Math.floor(options.offset as number) : 0, 0),
    10_000,
  );
  const normalizedQuery = normalizeDirectoryQuery(options.query ?? '');
  const region = normalizeDirectoryQuery(options.region ?? '');
  const category = (options.category ?? '').trim().toLowerCase();
  const origin =
    options.lat != null &&
    options.lng != null &&
    Number.isFinite(options.lat) &&
    Number.isFinite(options.lng)
      ? { lat: options.lat, lng: options.lng }
      : null;

  let entries = await loadClientDirectoryBase();
  // Region chips use the full directory pool (not the active search filters).
  const regions = buildRegionStats(entries);

  if (normalizedQuery) {
    const knownIds = new Set(entries.map((entry) => entry.id));
    const { newEntries, productNamesById } = await loadClientDirectorySearchExtras(
      options.query ?? '',
      normalizedQuery,
      knownIds,
    );
    // Merge dish hits into already-cached businesses (no re-enrich).
    if (productNamesById.size > 0) {
      entries = entries.map((entry) => {
        const extraNames = productNamesById.get(entry.id);
        if (!extraNames || extraNames.length === 0) return entry;
        return {
          ...entry,
          productNames: mergeProductNames(entry.productNames, extraNames),
        };
      });
    }
    if (newEntries.length > 0) {
      entries = [...entries, ...newEntries];
    }
  }

  if (region) {
    // `region` is already normalized; match against original labels via helper.
    const regionLabel =
      DIRECTORY_REGIONS.find(
        (name) => normalizeDirectoryQuery(name) === region,
      ) ??
      options.region ??
      region;
    entries = entries.filter((entry) =>
      directoryEntryMatchesRegion(entry, regionLabel),
    );
  }

  // Rank real cuisine supply before applying the active category filter.
  const categories = buildDirectoryCategoryStats(
    entries.map((entry) => ({
      id: entry.id,
      nombre: entry.nombre,
      slug: entry.slug,
      categoria: entry.categoria,
      productNames: entry.productNames,
      coverUrl: entry.coverUrl,
      logoUrl: entry.logoUrl,
      showcaseDishes: entry.showcaseDishes,
    })),
  );

  if (category && category !== 'mas') {
    entries = entries.filter(
      (entry) =>
        categoryChipMatches(entry.categoria, category) ||
        categoryChipMatches(entry.nombre, category) ||
        categoryChipMatches(entry.slug, category) ||
        entry.productNames.some((name) => categoryChipMatches(name, category)),
    );
  }

  const sorted = normalizedQuery
    ? sortByDiscoveryRelevance(entries, normalizedQuery, origin)
    : sortClientDirectory(entries, origin);

  const publicResults = sorted.map(toPublicClientBusiness);
  const promotedPool = publicResults.filter((entry) => entry.promovido);
  let promoted = promotedPool;
  if (promotedPool.length > 1) {
    try {
      const statsById = await loadPromoStatsWindow(
        promotedPool.map((entry) => entry.id),
        7,
      );
      const hourBucket = new Date().toISOString().slice(0, 13);
      promoted = rankPromotedDelivery(
        promotedPool.map((entry) => ({
          ...entry,
          isOpen: entry.isOpen,
        })),
        statsById,
        hourBucket,
      );
    } catch {
      // Keep filter order if stats/ranking unavailable.
      promoted = promotedPool;
    }
  }
  const topRated = [...publicResults]
    .filter((entry) => entry.ratingCount > 0)
    .sort((left, right) => {
      const leftOpen = left.isOpen === true ? 0 : left.isOpen == null ? 1 : 2;
      const rightOpen = right.isOpen === true ? 0 : right.isOpen == null ? 1 : 2;
      if (leftOpen !== rightOpen) return leftOpen - rightOpen;
      if (right.ratingAverage !== left.ratingAverage) {
        return right.ratingAverage - left.ratingAverage;
      }
      return right.ratingCount - left.ratingCount;
    })
    .slice(0, 12);

  const total = publicResults.length;
  let page = publicResults.slice(offset, offset + limit);

  // Category browse: replace generic showcase with dishes that match by
  // product name OR menu category (hamburguesa / burger / …).
  if (category && category !== 'mas' && page.length > 0) {
    try {
      const matched = await loadCategoryMatchedDishes(
        page.map((entry) => entry.id),
        category,
      );
      page = page.map((entry) => {
        const dishes = matched.get(entry.id);
        if (!dishes || dishes.length === 0) return entry;
        return {
          ...entry,
          showcaseDishes: dishes,
          coverUrl: dishes[0]?.imageUrl ?? entry.coverUrl,
        };
      });
    } catch {
      // Keep cached showcase if category dish lookup fails.
    }
  }

  return {
    results: page,
    promoted: promoted.slice(0, 12),
    topRated,
    total,
    regions,
    categories,
    offset,
    limit,
    hasMore: offset + page.length < total,
  };
}

export async function searchPublicDirectory(options: {
  query?: string;
  limit?: number;
}) {
  const limit = Math.min(Math.max(options.limit ?? 8, 1), 20);
  const normalizedQuery = normalizeDirectoryQuery(options.query ?? '');
  const supabase = getServiceSupabaseClient();

  if (normalizedQuery.length === 0) {
    return loadFeaturedDirectoryBusinesses(limit);
  }

  const safeTerm = normalizedQuery.replace(/[%_]/g, '');
  const pattern = `%${safeTerm}%`;

  const { data, error } = await supabase
    .from('comercios')
    .select(DIRECTORY_SELECT)
    .eq('en_linea', true)
    .eq('mostrar_en_directorio_publico', true)
    .or(
      `nombre.ilike."${pattern}",slug.ilike."${pattern}",categoria.ilike."${pattern}",direccion.ilike."${pattern}"`,
    )
    .order('updated_at', { ascending: false })
    .limit(limit * 4);

  if (error) {
    throw new Error(error.message);
  }

  const rows = (data ?? []) as RawComercioRow[];
  const verified = await filterVerifiedBusinesses(rows);
  const ranked = rankDirectorySearchResults(verified, normalizedQuery);

  return ranked.slice(0, limit);
}
