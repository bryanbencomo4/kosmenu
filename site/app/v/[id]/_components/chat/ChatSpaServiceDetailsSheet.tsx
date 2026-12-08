'use client';

import { useEffect, useId, useRef } from 'react';
import { CalendarPlus, Sparkles, X } from 'lucide-react';

import { spaDisplayServiceName } from '../../../../api/chat/_lib/spa-service-extras';
import { ChatSpaNextSlotHint } from './ChatSpaNextSlotHint';
import { ChatThumbImage } from './ChatThumbImage';
import { hasSpaServicePhoto } from './chat-spa-media';
import type { ChatProductCardData } from './chat-types';

type Props = {
  open: boolean;
  card: ChatProductCardData | null;
  comercioId: string | null | undefined;
  onClose: () => void;
  onRequestAppointment?: (productId: string, serviceName: string) => void;
};

export function ChatSpaServiceDetailsSheet({
  open,
  card,
  comercioId,
  onClose,
  onRequestAppointment,
}: Props) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);

  if (!open || !card) return null;

  const spa = card.spa;
  const displayName = spaDisplayServiceName(card.name, spa?.durationMinutes);
  const hasPhoto = hasSpaServicePhoto(card.image_url);
  const price =
    card.price_label ||
    (card.price_unit != null ? `${card.price_unit} ${card.currency}` : null);
  const canRequest =
    card.available && typeof onRequestAppointment === 'function';

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-chat-spa-details="1"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] text-[var(--chat-text)] shadow-2xl outline-none sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--chat-card-border)] px-4 py-3">
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-[#8fbfa3]">
              Detalle del servicio
            </p>
            <h2
              id={titleId}
              className="mt-0.5 text-[16px] font-semibold leading-snug tracking-tight"
              title={card.name}
            >
              {displayName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-[var(--chat-card-border)] bg-[var(--chat-input)]"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" strokeWidth={2.2} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {hasPhoto ? (
            <div className="mb-3 overflow-hidden rounded-xl bg-[var(--chat-input)]">
              <div className="relative aspect-[16/10] w-full">
                <ChatThumbImage
                  src={card.image_url}
                  sourceUrl={card.image_source_url || card.image_url}
                  fallbackLetter={card.name}
                  showLetterFallback={false}
                  className="h-full w-full object-cover"
                />
              </div>
            </div>
          ) : (
            <div className="mb-3 flex items-center gap-2.5 rounded-xl border border-[var(--chat-card-border)] bg-[linear-gradient(160deg,#1f3a2e,#2f6f53)] px-3 py-2.5 text-[#e8f5ec]">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-black/15 ring-1 ring-white/20">
                <Sparkles className="h-5 w-5" strokeWidth={1.8} />
              </span>
              <p className="text-[12.5px] leading-snug text-[#d7e8dc]">
                Ilustración Spa · sin foto de servicio publicada
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {spa?.durationMinutes != null ? (
              <span className="rounded-full bg-[var(--chat-input)] px-2.5 py-1 text-[11.5px] font-semibold tabular-nums">
                {spa.durationMinutes} min
              </span>
            ) : null}
            {price ? (
              <span className="rounded-full bg-[var(--chat-input)] px-2.5 py-1 text-[11.5px] font-semibold tabular-nums">
                {price}
              </span>
            ) : null}
            {!card.available ? (
              <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-[11.5px] font-semibold text-amber-700 dark:text-amber-200">
                No disponible
              </span>
            ) : null}
          </div>

          {card.description ? (
            <section className="mt-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
                Descripción
              </h3>
              <p className="mt-1 whitespace-pre-wrap text-[13.5px] leading-relaxed">
                {card.description}
              </p>
            </section>
          ) : null}

          {spa?.benefit ? (
            <section className="mt-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
                Beneficio
              </h3>
              <p className="mt-1 text-[13.5px] leading-relaxed">{spa.benefit}</p>
            </section>
          ) : null}

          {spa?.includes && spa.includes.length > 0 ? (
            <section className="mt-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
                Qué incluye
              </h3>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-[13.5px] leading-relaxed">
                {spa.includes.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ) : null}

          {spa?.preparation ? (
            <section className="mt-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
                Preparación
              </h3>
              <p className="mt-1 text-[13.5px] leading-relaxed">{spa.preparation}</p>
            </section>
          ) : null}

          {spa?.policies ? (
            <section className="mt-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
                Políticas del spa
              </h3>
              <p className="mt-1 text-[13.5px] leading-relaxed">{spa.policies}</p>
            </section>
          ) : null}

          <section className="mt-3 rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-input)]/60 px-3 py-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
              Disponibilidad
            </h3>
            <ChatSpaNextSlotHint
              comercioId={comercioId}
              productId={card.product_id}
            />
          </section>
        </div>

        <div className="shrink-0 border-t border-[var(--chat-card-border)] px-4 py-3">
          {canRequest ? (
            <button
              type="button"
              data-chat-request-appointment={card.product_id}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-[linear-gradient(180deg,#3f8f6b_0%,#2f6f53_100%)] px-3 py-2.5 text-sm font-semibold text-white shadow-sm"
              onClick={() => {
                onRequestAppointment?.(card.product_id, card.name);
                onClose();
              }}
            >
              <CalendarPlus className="h-4 w-4 shrink-0" strokeWidth={2.2} />
              Solicitar cita
            </button>
          ) : (
            <p className="text-center text-[12.5px] text-[var(--chat-text-muted)]">
              Este servicio no está disponible para solicitar ahora.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
