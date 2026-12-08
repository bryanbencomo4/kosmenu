'use client';

import { CalendarPlus, LayoutGrid, Plus, Settings2, Sparkles } from 'lucide-react';
import type { MouseEvent } from 'react';

import { spaDisplayServiceName } from '../../../../api/chat/_lib/spa-service-extras';
import { ChatHorizontalScroller } from './ChatHorizontalScroller';
import { ChatThumbImage } from './ChatThumbImage';
import { findProductImageEl, flyToCart } from './chat-fly-to-cart';
import type { ChatProductCardData } from './chat-types';
import { hasSpaServicePhoto } from './chat-spa-media';

type ChatProductCarouselProps = {
  products: ChatProductCardData[];
  onConfigure?: (productId: string) => void;
  onAddSimple?: (productId: string) => void;
  /** Spa: start appointment request flow for this service. */
  onRequestAppointment?: (productId: string, serviceName: string) => void;
  /** Spa: open service details sheet. */
  onOpenServiceDetails?: (card: ChatProductCardData) => void;
  /** Needed for next-slot hint on Spa cards. */
  comercioId?: string | null;
  onOpenImage?: (src: string, alt: string) => void;
  onSeeAll?: () => void;
  seeAllLabel?: string;
  /** Spa/services copy + compact thumbs when there is no real service photo. */
  servicesMode?: boolean;
};

const btnPrimary =
  'inline-flex w-full items-center justify-center gap-1 rounded-lg bg-[var(--chat-send)] px-2 py-1.5 text-[12px] font-semibold text-[var(--chat-send-fg)] active:opacity-90';
const btnSecondary =
  'inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[var(--chat-card-border)] bg-[var(--chat-card)] px-2 py-1.5 text-[12px] font-semibold text-[var(--chat-text)] active:opacity-90';

export function ChatProductCarouselCard({
  card,
  onConfigure,
  onAddSimple,
  onRequestAppointment,
  onOpenServiceDetails,
  comercioId = null,
  onOpenImage,
  priority = false,
  servicesMode = false,
}: {
  card: ChatProductCardData;
  onConfigure?: (productId: string) => void;
  onAddSimple?: (productId: string) => void;
  onRequestAppointment?: (productId: string, serviceName: string) => void;
  onOpenServiceDetails?: (card: ChatProductCardData) => void;
  comercioId?: string | null;
  onOpenImage?: (src: string, alt: string) => void;
  priority?: boolean;
  servicesMode?: boolean;
}) {
  const canRequestAppointment =
    servicesMode &&
    card.available &&
    typeof onRequestAppointment === 'function';
  const canOpenDetails =
    servicesMode && typeof onOpenServiceDetails === 'function';
  const canConfigure =
    !servicesMode &&
    card.available &&
    card.requires_configuration &&
    typeof onConfigure === 'function';
  const canAdd =
    !servicesMode &&
    card.available &&
    !card.requires_configuration &&
    typeof onAddSimple === 'function';
  const price =
    card.price_label ||
    (card.price_unit != null ? `${card.price_unit} ${card.currency}` : 'Ver precio');
  const hasServicePhoto = hasSpaServicePhoto(card.image_url);
  // Spa: never reserve a tall empty photo slot for logo-as-product or missing art.
  const compactSpa = servicesMode && !hasServicePhoto;
  const spa = card.spa;
  const displayName = servicesMode
    ? spaDisplayServiceName(card.name, spa?.durationMinutes)
    : card.name;
  const handleAdd = (e: MouseEvent<HTMLButtonElement>) => {
    void flyToCart({
      source: findProductImageEl(e.currentTarget),
      imageUrl: hasServicePhoto ? card.image_url : null,
    });
    onAddSimple?.(card.product_id);
  };

  return (
    <article
      data-chat-product-card={card.product_id}
      data-chat-product-compact={compactSpa ? '1' : '0'}
      className={`flex shrink-0 snap-start flex-col overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-sm ${
        servicesMode ? 'w-[220px]' : 'w-[168px]'
      } ${card.available ? '' : 'opacity-70'}`}
    >
      {compactSpa ? (
        <div
          className="flex items-center gap-2 border-b border-[var(--chat-card-border)] px-2.5 py-2"
          data-chat-product-image="1"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(160deg,#1f3a2e,#2f6f53)] text-[#e8f5ec] ring-1 ring-[#c9e6d4]/35">
            <Sparkles className="h-4 w-4" strokeWidth={1.8} aria-hidden />
          </span>
          {!card.available ? (
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-200">
              No disponible
            </span>
          ) : (
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
              Servicio
            </span>
          )}
        </div>
      ) : (
        <button
          type="button"
          className={`relative w-full shrink-0 bg-[var(--chat-input)] ${
            servicesMode ? 'h-[88px]' : 'h-[110px]'
          }`}
          disabled={!card.image_url || !onOpenImage}
          onClick={() => {
            if (card.image_url) onOpenImage?.(card.image_url, card.name);
          }}
          aria-label={card.image_url ? `Ver foto de ${displayName}` : undefined}
          data-chat-product-image="1"
        >
          <ChatThumbImage
            src={card.image_url}
            sourceUrl={card.image_source_url || card.image_url}
            priority={priority}
            fallbackLetter={displayName}
            showLetterFallback={!servicesMode}
          />
          {!card.available ? (
            <span className="absolute left-1.5 top-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">
              No disponible
            </span>
          ) : null}
        </button>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 p-2.5">
        <h3
          className={`font-semibold leading-snug text-[var(--chat-text)] ${
            servicesMode
              ? 'line-clamp-3 text-[13.5px]'
              : 'line-clamp-2 text-[13px]'
          }`}
          title={card.name}
        >
          {displayName}
        </h3>
        {servicesMode && spa?.durationMinutes != null ? (
          <p
            className="text-[11px] font-semibold tabular-nums text-[var(--chat-text-muted)]"
            data-chat-spa-duration="1"
          >
            {spa.durationMinutes} min
          </p>
        ) : null}
        {!servicesMode && card.description ? (
          <p
            className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.05rem] text-[var(--chat-text-muted)]"
            title={card.description}
          >
            {card.description}
          </p>
        ) : null}
        <p className="mt-1 text-[13px] font-semibold tabular-nums text-[var(--chat-text)]">
          {price}
        </p>
        <div className="mt-auto space-y-1.5 pt-1.5">
          {canRequestAppointment ? (
            <>
              <button
                type="button"
                data-chat-request-appointment={card.product_id}
                onClick={() => onRequestAppointment?.(card.product_id, card.name)}
                className={btnPrimary}
              >
                <CalendarPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden />
                <span>Solicitar cita</span>
              </button>
              {canOpenDetails ? (
                <button
                  type="button"
                  data-chat-spa-details-open={card.product_id}
                  onClick={() => onOpenServiceDetails?.(card)}
                  className={btnSecondary}
                >
                  <span>Ver detalles</span>
                </button>
              ) : null}
            </>
          ) : canConfigure ? (
            <button
              type="button"
              data-chat-configure={card.product_id}
              onClick={() => onConfigure?.(card.product_id)}
              className={btnPrimary}
            >
              <Settings2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden />
              <span>Opciones</span>
            </button>
          ) : canAdd ? (
            <button
              type="button"
              data-chat-add-simple={card.product_id}
              onClick={handleAdd}
              className={btnPrimary}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} aria-hidden />
              <span>Agregar</span>
            </button>
          ) : (
            <div className="h-[30px]" aria-hidden />
          )}
        </div>
      </div>
    </article>
  );
}

export function ChatProductCarousel({
  products,
  onConfigure,
  onAddSimple,
  onRequestAppointment,
  onOpenServiceDetails,
  comercioId = null,
  onOpenImage,
  onSeeAll,
  seeAllLabel,
  servicesMode = false,
}: ChatProductCarouselProps) {
  if (products.length === 0) return null;
  const canSeeAll = typeof onSeeAll === 'function';
  const resolvedSeeAll =
    seeAllLabel ||
    (servicesMode ? 'Ver todos los servicios' : 'Ver todos los productos');
  return (
    <div data-chat-product-carousel="1">
      <ChatHorizontalScroller
        ariaLabel={servicesMode ? 'Servicios' : 'Productos'}
        className="py-1"
      >
        {products.map((card, index) => (
          <ChatProductCarouselCard
            key={card.product_id}
            card={card}
            onConfigure={onConfigure}
            onAddSimple={onAddSimple}
            onRequestAppointment={onRequestAppointment}
            onOpenServiceDetails={onOpenServiceDetails}
            comercioId={comercioId}
            onOpenImage={onOpenImage}
            priority={index < 2}
            servicesMode={servicesMode}
          />
        ))}
      </ChatHorizontalScroller>
      {canSeeAll ? (
        <div className="flex justify-start px-3 pb-0.5 pt-1">
          <button
            type="button"
            data-chat-see-all="1"
            onClick={onSeeAll}
            className="inline-flex min-h-[34px] max-w-full items-center justify-center gap-1.5 rounded-full border border-[var(--chat-card-border)] bg-[var(--chat-card)] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--chat-text)] shadow-sm active:opacity-90"
          >
            <LayoutGrid className="h-3.5 w-3.5 shrink-0" strokeWidth={2.1} aria-hidden />
            {resolvedSeeAll}
          </button>
        </div>
      ) : null}
    </div>
  );
}
