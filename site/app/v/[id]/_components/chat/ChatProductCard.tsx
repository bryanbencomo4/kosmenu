'use client';

import { CalendarPlus, Plus, Settings2, Sparkles } from 'lucide-react';

import { spaDisplayServiceName } from '../../../../api/chat/_lib/spa-service-extras';
import { ChatThumbImage } from './ChatThumbImage';
import { findProductImageEl, flyToCart } from './chat-fly-to-cart';
import { hasSpaServicePhoto } from './chat-spa-media';
import type { ChatProductCardData } from './chat-types';

type ChatProductCardProps = {
  card: ChatProductCardData;
  onConfigure?: (productId: string) => void;
  onAddSimple?: (productId: string) => void;
  /** Spa: start appointment request flow for this service. */
  onRequestAppointment?: (productId: string, serviceName: string) => void;
  /** Tap product photo → full-screen viewer. */
  onOpenImage?: (src: string, alt: string) => void;
  /** Skip outer chrome when embedded in a proposal card. */
  bare?: boolean;
  /** Spa/services: blank thumb, no letter tile. */
  servicesMode?: boolean;
};

export function ChatProductCard({
  card,
  onConfigure,
  onAddSimple,
  onRequestAppointment,
  onOpenImage,
  bare = false,
  servicesMode = false,
}: ChatProductCardProps) {
  const showRequestAppointment =
    servicesMode &&
    card.available &&
    typeof onRequestAppointment === 'function';
  const showAdd =
    !servicesMode &&
    card.available &&
    !card.requires_configuration &&
    typeof onAddSimple === 'function';
  const showConfigure =
    !servicesMode &&
    card.available &&
    card.requires_configuration &&
    typeof onConfigure === 'function';

  const options =
    card.selected_options && card.selected_options.length > 0
      ? card.selected_options.join(' · ')
      : null;
  const hasServicePhoto = hasSpaServicePhoto(card.image_url);
  const compactSpa = servicesMode && !hasServicePhoto;
  const displayName = servicesMode
    ? spaDisplayServiceName(card.name, card.spa?.durationMinutes)
    : card.name;

  return (
    <article
      className={
        bare
          ? ''
          : 'overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-sm'
      }
      data-chat-product-card={card.product_id}
      data-chat-product-compact={compactSpa ? '1' : '0'}
    >
      <div className="flex gap-2.5 p-2">
        {compactSpa ? (
          <span
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[linear-gradient(160deg,#1f3a2e,#2f6f53)] text-[#d7e8dc]"
            data-chat-product-image="1"
            aria-hidden
          >
            <Sparkles className="h-4.5 w-4.5" strokeWidth={1.8} />
          </span>
        ) : (
          <button
            type="button"
            className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-[var(--chat-input)]"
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
              fallbackLetter={displayName}
              showLetterFallback={!servicesMode}
            />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h3
            className={`font-semibold leading-snug text-[var(--chat-text)] ${
              servicesMode ? 'line-clamp-3 text-[14px]' : 'line-clamp-2 text-[14px]'
            }`}
            title={card.name}
          >
            {displayName}
            {card.quantity && card.quantity > 1 ? (
              <span className="ml-1 text-[12px] font-medium text-[var(--chat-text-muted)]">
                ×{card.quantity}
              </span>
            ) : null}
          </h3>
          {options ? (
            <p
              className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-[var(--chat-text-muted)]"
              title={options}
            >
              {options}
            </p>
          ) : card.description ? (
            <p
              className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-[var(--chat-text-muted)]"
              title={card.description}
            >
              {card.description}
            </p>
          ) : null}
          <p className="mt-1 text-[13px] font-semibold tabular-nums text-[var(--chat-text)]">
            {card.price_label ||
              (card.price_unit != null
                ? `${card.price_unit} ${card.currency}`
                : 'Ver precio')}
            {card.quantity && card.quantity > 1 && card.line_total_label ? (
              <span className="ml-1.5 text-[11px] font-medium text-[var(--chat-text-muted)]">
                · {card.line_total_label}
              </span>
            ) : null}
          </p>
          {!card.available ? (
            <p className="mt-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-300">
              No disponible
            </p>
          ) : null}
        </div>
      </div>
      {(showRequestAppointment || showAdd || showConfigure) && (
        <div className="flex gap-2 border-t border-[var(--chat-card-border)] px-2 py-1.5">
          {showRequestAppointment ? (
            <button
              type="button"
              data-chat-request-appointment={card.product_id}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--chat-send)] px-2 py-1.5 text-[12px] font-semibold text-[var(--chat-send-fg)]"
              onClick={() => onRequestAppointment?.(card.product_id, card.name)}
            >
              <CalendarPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden />
              Solicitar cita
            </button>
          ) : null}
          {showConfigure ? (
            <button
              type="button"
              data-chat-configure={card.product_id}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--chat-send)] px-2 py-1.5 text-[12px] font-semibold text-[var(--chat-send-fg)]"
              onClick={() => onConfigure?.(card.product_id)}
            >
              <Settings2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden />
              Opciones
            </button>
          ) : null}
          {showAdd ? (
            <button
              type="button"
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--chat-send)] px-2 py-1.5 text-[12px] font-semibold text-[var(--chat-send-fg)]"
              data-chat-add-simple={card.product_id}
              onClick={(e) => {
                void flyToCart({
                  source: findProductImageEl(e.currentTarget),
                  imageUrl: card.image_url,
                });
                onAddSimple?.(card.product_id);
              }}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} aria-hidden />
              Agregar
            </button>
          ) : null}
        </div>
      )}
    </article>
  );
}
