'use client';

import { LayoutGrid, Search, SlidersHorizontal, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { ChatCategoryCarousel } from '../v/[id]/_components/chat/ChatCategoryCarousel';
import { ChatHorizontalScroller } from '../v/[id]/_components/chat/ChatHorizontalScroller';
import { ChatThumbImage } from '../v/[id]/_components/chat/ChatThumbImage';
import {
  BusinessProductManageCard,
  type BusinessManageProduct,
} from './BusinessProductManageCard';

export type BusinessMenuProduct = {
  id: string;
  name: string;
  description: string | null;
  price: number | null;
  currency: string;
  available: boolean;
  categoryId: string | null;
  imageUrl: string | null;
};

export type BusinessMenuCategory = {
  id: string;
  name: string;
  imageUrl: string | null;
  productCount: number;
  availableCount: number;
};

export type BusinessMenuViewData = {
  currency: string;
  categories: BusinessMenuCategory[];
  products: BusinessMenuProduct[];
  pickAction?: {
    promptPrefix: string;
    promptSuffix?: string;
    label?: string;
  };
};

const PAGE = 8;
/** Compact pick strip in the chat timeline (full list lives in the sheet). */
const PICK_COMPACT = 6;

function priceLabel(p: BusinessMenuProduct): string | null {
  if (p.price == null || !Number.isFinite(p.price)) return null;
  const code = (p.currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat('es-VE', {
      style: 'currency',
      currency: code === 'BS' ? 'VES' : code,
      maximumFractionDigits: 2,
    }).format(p.price);
  } catch {
    return `${p.price} ${code}`;
  }
}

function productsForCategory(
  menu: BusinessMenuViewData,
  categoryId: string,
): BusinessMenuProduct[] {
  return menu.products.filter((p) =>
    categoryId === '_none' ? !p.categoryId : p.categoryId === categoryId,
  );
}

/** Lazy-mount section when near viewport (keeps many categories cheap). */
function LazySection({
  children,
  minHeight = 168,
}: {
  children: ReactNode;
  minHeight?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setActive(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setActive(true);
          io.disconnect();
        }
      },
      { rootMargin: '240px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} style={{ minHeight: active ? undefined : minHeight }}>
      {active ? children : null}
    </div>
  );
}

function ProductRail({
  products,
  onPick,
  onSeeAll,
}: {
  products: BusinessMenuProduct[];
  onPick: (p: BusinessMenuProduct) => void;
  onSeeAll?: () => void;
}) {
  const [visible, setVisible] = useState(PAGE);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const slice = products.slice(0, visible);
  const hasMore = visible < products.length;

  const loadMore = useCallback(() => {
    setVisible((v) => Math.min(products.length, v + PAGE));
  }, [products.length]);

  useEffect(() => {
    setVisible(PAGE);
  }, [products]);

  useEffect(() => {
    if (!hasMore) return;
    const root = rootRef.current?.querySelector('[data-chat-h-scroll="1"]');
    const target = sentinelRef.current;
    if (!root || !target || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore();
      },
      { root, rootMargin: '0px 120px 0px 0px', threshold: 0.01 },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [hasMore, slice.length, loadMore]);

  if (products.length === 0) return null;

  return (
    <div ref={rootRef} data-business-product-rail="1">
      <ChatHorizontalScroller ariaLabel="Productos de la categoría" snap={false} className="py-1">
        {slice.map((p, index) => (
          <article
            key={p.id}
            onClick={() => onPick(p)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onPick(p);
              }
            }}
            className={`flex w-[168px] shrink-0 cursor-pointer snap-start flex-col overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] text-left shadow-sm transition active:scale-[0.98] active:opacity-90 ${
              p.available ? '' : 'opacity-75'
            }`}
            data-business-menu-product={p.id}
          >
            <div className="relative h-[118px] w-full shrink-0 overflow-hidden bg-[var(--chat-input)]">
              <ChatThumbImage
                src={p.imageUrl}
                sourceUrl={p.imageUrl}
                priority={index < 3}
                fallbackLetter={p.name}
                className="h-full w-full object-cover object-center"
              />
              {priceLabel(p) ? (
                <span className="absolute left-1.5 top-1.5 rounded-full bg-[var(--chat-send)] px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-[var(--chat-send-fg)] shadow-sm">
                  {priceLabel(p)}
                </span>
              ) : null}
              {!p.available ? (
                <span className="absolute right-1.5 top-1.5 rounded-full bg-black/75 px-2 py-0.5 text-[10px] font-semibold text-white">
                  Agotado
                </span>
              ) : null}
            </div>
            <div className="flex min-h-0 flex-1 flex-col p-2">
              <h3 className="line-clamp-2 min-h-[2.2rem] text-[13px] font-semibold leading-snug text-[var(--chat-text)]">
                {p.name}
              </h3>
              {p.description ? (
                <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--chat-text-muted)]">
                  {p.description}
                </p>
              ) : null}
              <div className="mt-auto pt-2">
                <span className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--chat-send)] px-2 py-1.5 text-[12px] font-semibold text-[var(--chat-send-fg)]">
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden />
                  <span>Gestionar</span>
                </span>
              </div>
            </div>
          </article>
        ))}
        {hasMore ? (
          <div
            ref={sentinelRef}
            className="flex w-10 shrink-0 items-center justify-center self-stretch text-[11px] text-[var(--chat-text-muted)]"
            aria-hidden
          >
            …
          </div>
        ) : null}
        {onSeeAll ? (
          <button
            type="button"
            onClick={onSeeAll}
            className="flex w-[112px] shrink-0 snap-start flex-col items-center justify-center gap-2 self-stretch rounded-xl border border-[var(--chat-card-border)] bg-[color-mix(in_srgb,var(--chat-send)_12%,var(--chat-card))] px-2 text-center shadow-sm transition active:scale-[0.98] active:opacity-90"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--chat-send)] text-[var(--chat-send-fg)] shadow-sm">
              <LayoutGrid className="h-5 w-5" strokeWidth={2.1} />
            </span>
            <span className="text-[12px] font-semibold text-[var(--chat-text)]">Ver todos</span>
          </button>
        ) : null}
      </ChatHorizontalScroller>
    </div>
  );
}

type BusinessMenuViewProps = {
  menu: BusinessMenuViewData;
  onAction: (text: string) => void;
};

function PickProductRow({
  product,
  onPick,
}: {
  product: BusinessMenuProduct;
  onPick: (p: BusinessMenuProduct) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onPick(product)}
      data-business-pick-product={product.id}
      className="flex w-full items-center gap-2.5 rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] px-2.5 py-2 text-left shadow-sm transition active:scale-[0.99] active:opacity-90"
    >
      <span className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-[var(--chat-input)]">
        <ChatThumbImage
          src={product.imageUrl}
          sourceUrl={product.imageUrl}
          fallbackLetter={product.name}
          className="h-full w-full object-cover object-center"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-semibold text-[var(--chat-text)]">
          {product.name}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[var(--chat-text-muted)]">
          {priceLabel(product) ? (
            <span className="font-medium text-[var(--chat-text)]">{priceLabel(product)}</span>
          ) : null}
          {!product.available ? <span>Agotado</span> : null}
        </span>
      </span>
    </button>
  );
}

function MenuPickPanel({
  menu,
  onPick,
  onClose,
}: {
  menu: BusinessMenuViewData;
  onPick: (p: BusinessMenuProduct) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return menu.products.filter((p) => {
      if (categoryId === '_none' && p.categoryId) return false;
      if (categoryId && categoryId !== '_none' && p.categoryId !== categoryId) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
      );
    });
  }, [categoryId, menu.products, query]);

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={menu.pickAction?.label || 'Elegir producto'}
      data-business-pick-sheet="1"
    >
      <button
        type="button"
        aria-label="Cerrar"
        className="absolute inset-0 bg-black/45"
        onClick={onClose}
      />
      <div className="relative z-10 flex max-h-[min(88dvh,40rem)] w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-[var(--chat-card-border)] bg-[var(--chat-composer)] shadow-xl sm:rounded-2xl pb-[env(safe-area-inset-bottom)] [animation:chat-sheet-in_180ms_ease-out]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--chat-card-border)] px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-[var(--chat-text)]">
              {menu.pickAction?.label || 'Elegir producto'}
            </p>
            <p className="text-[12px] text-[var(--chat-text-muted)]">
              {filtered.length} producto{filtered.length === 1 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--chat-text-muted)] transition hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" strokeWidth={2} aria-hidden />
          </button>
        </div>

        <div className="shrink-0 space-y-2 px-3 pb-2 pt-3">
          <div className="flex h-10 items-center gap-2 rounded-full bg-[var(--chat-input)] px-3">
            <Search className="h-4 w-4 shrink-0 text-[var(--chat-text-muted)]" strokeWidth={2} aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar producto"
              aria-label="Buscar producto"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--chat-text)] placeholder:text-[var(--chat-text-muted)] focus:outline-none"
              autoFocus
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Limpiar búsqueda"
                className="text-[var(--chat-text-muted)]"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </div>
          <ChatCategoryCarousel
            categories={[
              {
                id: '__all',
                name: 'Todos',
                imageUrl: null,
                productCount: menu.products.length,
                availableCount: menu.products.filter((p) => p.available).length,
              },
              ...menu.categories.map((c) => ({
                id: c.id,
                name: c.name,
                imageUrl: c.imageUrl,
                productCount: c.productCount,
                availableCount: c.availableCount,
              })),
            ]}
            onSelectCategory={(id) => setCategoryId(id === '__all' ? null : id)}
          />
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 pb-4">
          {filtered.length === 0 ? (
            <p className="px-1 py-8 text-center text-[13px] text-[var(--chat-text-muted)]">
              Sin resultados. Prueba otra palabra.
            </p>
          ) : (
            filtered.map((p) => <PickProductRow key={p.id} product={p} onPick={onPick} />)
          )}
        </div>
      </div>
    </div>
  );
}

export function BusinessMenuView({ menu, onAction }: BusinessMenuViewProps) {
  const [focusCategoryId, setFocusCategoryId] = useState<string | null>(null);
  const [managing, setManaging] = useState<BusinessManageProduct | null>(null);
  const [pickSheetOpen, setPickSheetOpen] = useState(false);
  const [pickQuery, setPickQuery] = useState('');
  const [pickCategoryId, setPickCategoryId] = useState<string | null>(null);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  // Host for sheets: the assistant root (carries the theme variables).
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const hostProbeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setPortalHost(
      (hostProbeRef.current?.closest('[data-business-assistant="1"]') as HTMLElement | null) ?? document.body,
    );
  }, []);

  const categories = menu.categories;
  const isPickMode = Boolean(menu.pickAction);

  const focusedProducts = useMemo(() => {
    if (!focusCategoryId) return null;
    return productsForCategory(menu, focusCategoryId);
  }, [focusCategoryId, menu]);

  const compactPickProducts = useMemo(() => {
    const q = pickQuery.trim().toLowerCase();
    return menu.products
      .filter((p) => {
        if (pickCategoryId === '_none' && p.categoryId) return false;
        if (pickCategoryId && pickCategoryId !== '_none' && p.categoryId !== pickCategoryId) {
          return false;
        }
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.description || '').toLowerCase().includes(q)
        );
      })
      .slice(0, PICK_COMPACT);
  }, [menu.products, pickCategoryId, pickQuery]);

  const pickProduct = (p: BusinessMenuProduct) => {
    if (menu.pickAction) {
      setPickSheetOpen(false);
      onAction(`${menu.pickAction.promptPrefix}${p.name}${menu.pickAction.promptSuffix || ''}`);
      return;
    }
    setManaging({
      id: p.id,
      name: p.name,
      priceLabel: priceLabel(p),
      available: p.available,
      imageUrl: p.imageUrl,
    });
  };

  const scrollToCategory = (id: string) => {
    setFocusCategoryId(null);
    requestAnimationFrame(() => {
      sectionRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  };

  if (categories.length === 0) {
    return (
      <div className="mt-1.5 max-w-[min(92%,22rem)] rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] p-3 text-[12px] text-[var(--chat-text-muted)]">
        Sin categorías todavía. Usa <strong>➕ Producto</strong> abajo.
      </div>
    );
  }

  if (isPickMode) {
    return (
      <div
        ref={hostProbeRef}
        className="mt-1.5 max-w-[min(96%,24rem)]"
        data-business-menu-view="1"
        data-business-menu-pick="1"
      >
        <div className="rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] p-2.5 shadow-sm">
          <p className="mb-2 px-0.5 text-[13px] font-semibold text-[var(--chat-text)]">
            {menu.pickAction?.label || 'Elige un producto'}
          </p>
          <div className="mb-2 flex h-9 items-center gap-2 rounded-full bg-[var(--chat-input)] px-2.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--chat-text-muted)]" strokeWidth={2} aria-hidden />
            <input
              type="search"
              value={pickQuery}
              onChange={(e) => setPickQuery(e.target.value)}
              placeholder="Buscar"
              aria-label="Buscar producto"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--chat-text)] placeholder:text-[var(--chat-text-muted)] focus:outline-none"
            />
          </div>
          <div className="-mx-0.5 mb-2">
            <ChatHorizontalScroller ariaLabel="Categorías" snap={false} trackClassName="!gap-1.5 !px-0.5 !pb-0 after:!w-2">
              <button
                type="button"
                onClick={() => setPickCategoryId(null)}
                className={`shrink-0 rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                  pickCategoryId == null
                    ? 'bg-[var(--chat-send)] text-[var(--chat-send-fg)]'
                    : 'border border-[var(--chat-card-border)] bg-[var(--chat-input)] text-[var(--chat-text)]'
                }`}
              >
                Todos
              </button>
              {categories.slice(0, 10).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setPickCategoryId(c.id)}
                  className={`shrink-0 rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                    pickCategoryId === c.id
                      ? 'bg-[var(--chat-send)] text-[var(--chat-send-fg)]'
                      : 'border border-[var(--chat-card-border)] bg-[var(--chat-input)] text-[var(--chat-text)]'
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </ChatHorizontalScroller>
          </div>
          <div className="space-y-1.5">
            {compactPickProducts.length === 0 ? (
              <p className="px-1 py-3 text-center text-[12px] text-[var(--chat-text-muted)]">
                Sin coincidencias. Prueba “Ver todos”.
              </p>
            ) : (
              compactPickProducts.map((p) => (
                <PickProductRow key={p.id} product={p} onPick={pickProduct} />
              ))
            )}
          </div>
          <button
            type="button"
            onClick={() => setPickSheetOpen(true)}
            className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--chat-card-border)] bg-[color-mix(in_srgb,var(--chat-send)_10%,var(--chat-card))] px-3 py-2 text-[13px] font-semibold text-[var(--chat-text)] transition active:scale-[0.99]"
            data-testid="business-menu-pick-see-all"
          >
            <LayoutGrid className="h-4 w-4" strokeWidth={2} aria-hidden />
            Ver todos
            {menu.products.length > PICK_COMPACT
              ? ` (${menu.products.length})`
              : ''}
          </button>
        </div>

        {pickSheetOpen && portalHost
          ? createPortal(
              <MenuPickPanel
                menu={menu}
                onClose={() => setPickSheetOpen(false)}
                onPick={pickProduct}
              />,
              portalHost,
            )
          : null}
      </div>
    );
  }

  return (
    <div
      ref={hostProbeRef}
      className="-mx-3 mt-1.5 w-[calc(100%+1.5rem)]"
      data-business-menu-view="1"
    >
      {/* Category jump rail — same component and aesthetics as the consumer chat */}
      <ChatCategoryCarousel
        categories={categories.map((c) => ({
          id: c.id,
          name: c.name,
          imageUrl: c.imageUrl,
          productCount: c.productCount,
          availableCount: c.availableCount,
        }))}
        onSelectCategory={scrollToCategory}
      />

      {focusCategoryId && focusedProducts ? (
        <div className="mt-2 rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] p-2 shadow-sm">
          <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
            <p className="text-[13px] font-semibold text-[var(--chat-text)]">
              {categories.find((c) => c.id === focusCategoryId)?.name || 'Categoría'}
            </p>
            <button
              type="button"
              className="text-[12px] font-medium text-[var(--chat-send)]"
              onClick={() => setFocusCategoryId(null)}
            >
              Ver todas
            </button>
          </div>
          <ProductRail products={focusedProducts} onPick={pickProduct} />
        </div>
      ) : (
        <div className="mt-1 space-y-3">
          {categories.map((c) => {
            const products = productsForCategory(menu, c.id);
            return (
              <LazySection key={c.id}>
                <section
                  ref={(el) => {
                    sectionRefs.current[c.id] = el;
                  }}
                  data-business-menu-category={c.id}
                >
                  <div className="mb-1 flex items-center justify-between gap-2 px-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-[var(--chat-text)]">
                        {c.name}
                      </p>
                      <p className="text-[11px] text-[var(--chat-text-muted)]">
                        {c.availableCount}/{c.productCount} disponibles
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFocusCategoryId(c.id)}
                      className="shrink-0 rounded-full border border-[var(--chat-card-border)] bg-[var(--chat-card)] px-3 py-1 text-[12px] font-semibold text-[var(--chat-text)]"
                    >
                      Ver
                    </button>
                  </div>
                  <ProductRail
                    products={products}
                    onPick={pickProduct}
                    onSeeAll={() => setFocusCategoryId(c.id)}
                  />
                </section>
              </LazySection>
            );
          })}
        </div>
      )}

      {managing && portalHost
        ? createPortal(
            // Rendered at the assistant root (not inside the chat bubble): bubbles have transforms /
            // overflow that would trap a `fixed` sheet and leave it under the composer.
            <div
              className="fixed inset-0 z-[95] flex items-end justify-center"
              role="dialog"
              aria-modal="true"
              aria-label={managing.name}
              data-business-manage-sheet="1"
            >
              <button
                type="button"
                aria-label="Cerrar"
                className="absolute inset-0 bg-black/45"
                onClick={() => setManaging(null)}
              />
              <div className="relative z-10 w-full max-w-md pb-[env(safe-area-inset-bottom)] [animation:chat-sheet-in_180ms_ease-out]">
                <BusinessProductManageCard
                  sheet
                  product={managing}
                  onClose={() => setManaging(null)}
                  onAction={(text) => {
                    setManaging(null);
                    onAction(text);
                  }}
                />
              </div>
            </div>,
            portalHost,
          )
        : null}
    </div>
  );
}
