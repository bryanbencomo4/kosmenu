'use client';

import { ChevronRight, LayoutGrid, Sparkles, UtensilsCrossed } from 'lucide-react';

import { VARIANT_WIDTHS } from '../../../../_lib/optimize-storage-image';
import { ChatHorizontalScroller } from './ChatHorizontalScroller';
import { ChatThumbImage } from './ChatThumbImage';
import type { ChatCatalogCategory } from './chat-types';

type ChatCategoryCarouselProps = {
  categories: ChatCatalogCategory[];
  onSelectCategory: (categoryId: string) => void;
  /** Trueno-style “Ver todos” when more categories remain. */
  onSeeAll?: () => void;
  seeAllLabel?: string;
  /** Spa: soft sage accent on the shared soft category card. */
  servicesMode?: boolean;
};

function availableLabel(count: number, servicesMode: boolean) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const noun = servicesMode
    ? n === 1
      ? 'servicio'
      : 'servicios'
    : n === 1
      ? 'disponible'
      : 'disponibles';
  if (servicesMode) return `${n} ${noun}`;
  return `${n} ${noun}`;
}

/**
 * Soft WhatsApp-business category cards (same layout for Spa and restaurant).
 * Photo thumb when available; Spa sparkles / restaurant utensils as fallback.
 */
export function ChatCategoryCarousel({
  categories,
  onSelectCategory,
  onSeeAll,
  seeAllLabel = 'Ver todas las categorías',
  servicesMode = false,
}: ChatCategoryCarouselProps) {
  if (categories.length === 0) return null;
  const canSeeAll = typeof onSeeAll === 'function';
  const accentBorder = servicesMode
    ? 'border-[color-mix(in_srgb,#2f6f53_28%,var(--chat-card-border))]'
    : 'border-[var(--chat-card-border)]';
  const accentWash = servicesMode
    ? 'bg-[color-mix(in_srgb,#2f6f53_10%,var(--chat-card))]'
    : 'bg-[var(--chat-card)]';
  const midWash = servicesMode
    ? 'bg-[color-mix(in_srgb,#2f6f53_16%,transparent)]'
    : 'bg-[color-mix(in_srgb,var(--chat-text)_6%,transparent)]';
  const midChip = servicesMode
    ? 'bg-[color-mix(in_srgb,#2f6f53_28%,#111B21)] text-[#d7eee2]'
    : 'bg-[color-mix(in_srgb,var(--chat-text)_12%,var(--chat-input))] text-[var(--chat-text)]';
  const fallbackIconClass = servicesMode
    ? 'bg-[linear-gradient(160deg,#2a5a42,#3d8f6b)] text-[#e8f5ec]'
    : 'bg-[linear-gradient(160deg,#c2410c,#ea580c)] text-[#fff7ed]';

  return (
    <div data-chat-category-carousel="1">
      <ChatHorizontalScroller
        ariaLabel={servicesMode ? 'Categorías de servicios' : 'Categorías del menú'}
        className="py-1"
      >
        {categories.map((c, index) => {
          const hasImage = Boolean((c.imageUrl || c.imageSourceUrl || '').trim());
          const avail = availableLabel(c.availableCount, servicesMode);
          return (
            <div
              key={c.id}
              role="button"
              tabIndex={0}
              data-chat-category={c.id}
              data-chat-category-card="1"
              data-chat-category-spa={servicesMode ? '1' : '0'}
              onClick={(event) => {
                if (
                  (event.target as Element | null)?.closest?.(
                    '[data-chat-thumb-retry]',
                  )
                ) {
                  return;
                }
                onSelectCategory(c.id);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelectCategory(c.id);
                }
              }}
              aria-label={`${c.name}, ${avail}`}
              className={`relative flex w-[152px] shrink-0 cursor-pointer snap-start flex-col overflow-hidden rounded-2xl border ${accentBorder} ${accentWash} text-left shadow-sm transition active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--chat-send)]`}
            >
              <span className="flex items-center gap-2.5 px-3 pb-2.5 pt-3">
                {hasImage ? (
                  <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-[var(--chat-input)] ring-1 ring-black/5">
                    <ChatThumbImage
                      src={c.imageUrl}
                      sourceUrl={c.imageSourceUrl || c.imageUrl}
                      displayWidth={VARIANT_WIDTHS.thumb}
                      priority={index < 8}
                      fallbackLetter={c.name}
                      showLetterFallback={!servicesMode}
                      className="h-full w-full object-cover object-center"
                    />
                  </span>
                ) : (
                  <span
                    className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl shadow-inner ${fallbackIconClass}`}
                  >
                    {servicesMode ? (
                      <Sparkles className="h-5 w-5" strokeWidth={1.7} aria-hidden />
                    ) : (
                      <UtensilsCrossed className="h-5 w-5" strokeWidth={1.7} aria-hidden />
                    )}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
                    Categoría
                  </span>
                  <span className="mt-0.5 line-clamp-2 text-[13px] font-semibold leading-snug text-[var(--chat-text)]">
                    {c.name}
                  </span>
                </span>
              </span>
              {/* Soft mid band — fills the old badge hole without a second count. */}
              <span
                className={`mx-2 mb-2 flex min-h-[52px] flex-col justify-center gap-1.5 rounded-xl px-2.5 py-2 ${midWash}`}
                data-chat-category-mid="1"
              >
                <span
                  className={`inline-flex w-fit max-w-full items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${midChip}`}
                  data-chat-category-avail="1"
                >
                  {avail}
                </span>
                <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--chat-text-muted)]">
                  {servicesMode ? 'Ver servicios' : 'Ver categoría'}
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-80" strokeWidth={2.4} aria-hidden />
                </span>
              </span>
            </div>
          );
        })}
      </ChatHorizontalScroller>
      {canSeeAll ? (
        <div className="flex justify-start px-3 pb-0.5 pt-1">
          <button
            type="button"
            data-chat-see-all-categories="1"
            onClick={onSeeAll}
            className="inline-flex min-h-[34px] max-w-full items-center justify-center gap-1.5 rounded-full border border-[var(--chat-card-border)] bg-[var(--chat-card)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--chat-text)] shadow-sm active:opacity-90"
          >
            <LayoutGrid className="h-3.5 w-3.5 shrink-0" strokeWidth={2.1} aria-hidden />
            {seeAllLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
