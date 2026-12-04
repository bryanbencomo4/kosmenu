'use client';

import { LayoutGrid, SlidersHorizontal } from 'lucide-react';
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

export function BusinessMenuView({ menu, onAction }: BusinessMenuViewProps) {
  const [focusCategoryId, setFocusCategoryId] = useState<string | null>(null);
  const [managing, setManaging] = useState<BusinessManageProduct | null>(null);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  // Host for the manage sheet: the assistant root (carries the theme variables).
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const hostProbeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setPortalHost(
      (hostProbeRef.current?.closest('[data-business-assistant="1"]') as HTMLElement | null) ?? document.body,
    );
  }, []);

  const categories = menu.categories;

  const focusedProducts = useMemo(() => {
    if (!focusCategoryId) return null;
    return productsForCategory(menu, focusCategoryId);
  }, [focusCategoryId, menu]);

  const pickProduct = (p: BusinessMenuProduct) => {
    if (menu.pickAction) {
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
