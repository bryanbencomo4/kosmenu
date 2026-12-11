'use client';

import { FileText, Mic } from 'lucide-react';

import { ChatBubbleInteractionShell } from './ChatBubbleInteractionShell';
import { ChatMediaPendingOverlay } from './ChatMediaPendingOverlay';
import { ChatCartActionCard } from './ChatCartActionCard';
import { ChatCategoryCarousel } from './ChatCategoryCarousel';
import { ChatCloseSaleCard } from './ChatCloseSaleCard';
import { ChatAppointmentRequestCard } from './ChatAppointmentRequestCard';
import { ChatAppointmentSubmittedCard } from './ChatAppointmentSubmittedCard';
import { ChatAppointmentFieldCapture } from './ChatAppointmentFieldCapture';
import type { ChatAppointmentReceipt } from './chat-types';
import {
  ChatChoiceButtons,
  type ChatChoiceButton,
} from './ChatChoiceButtons';
import { ChatContactCard } from './ChatContactCard';
import { ChatHoursCard } from './ChatHoursCard';
import type { SpaAppointmentActionCard } from '../../../../api/chat/_lib/spa-appointments';
import { ChatPaymentMethodsCard } from './ChatPaymentMethodsCard';
import { ChatProductCard } from './ChatProductCard';
import { ChatProductCarousel } from './ChatProductCarousel';
import {
  CHAT_VOICE_TRANSCRIPT_CLASS,
  ChatVoiceNote,
  formatVoiceTranscriptQuote,
} from './ChatVoiceNote';
import {
  ChatBubbleMetaRow,
  ChatBubbleTail,
  ChatBubbleTextWithMeta,
  chatBubbleRadius,
  formatChatClock,
} from './chat-bubble-parts';
import { formatChatText } from './chat-format';
import { mapEmbedUrl } from './chat-location';
import type { ChatCartActionData, ChatMessage } from './chat-types';

function replyAuthorLabel(
  reply: NonNullable<ChatMessage['replyTo']>,
  fallbackRole: ChatMessage['role'],
) {
  if (reply.authorLabel?.trim()) return reply.authorLabel.trim();
  if (fallbackRole === 'user' || reply.role === 'user') return 'Tú';
  if (reply.role === 'system') return 'Sistema';
  return 'Asistente';
}

type ChatMessageBubbleProps = {
  message: ChatMessage;
  /**
   * Enables swipe-right / long-press / "Responder" button on this bubble.
   * Parent should set composer reply state (see `buildChatReplyRef`).
   */
  onReply?: (message: ChatMessage) => void;
  /** Long-press reaction picker (WhatsApp). Swipe still replies. */
  onReact?: (message: ChatMessage, emoji: string) => void;
  groupedWithPrev?: boolean;
  groupedWithNext?: boolean;
  /** Brief WhatsApp-like enter animation for newly arrived messages. */
  animateEnter?: boolean;
  confirmedProposalIds?: Set<string>;
  onConfirmCartAction?: (action: ChatCartActionData) => void;
  onDismissCartAction?: (action: ChatCartActionData) => void;
  /** Merchant panel: render cart proposals without client CTAs. */
  cartActionsReadOnly?: boolean;
  onConfigureProduct?: (productId: string) => void;
  onAddSimpleProduct?: (productId: string) => void;
  /** Spa: start appointment request for a service card. */
  onRequestAppointment?: (productId: string, serviceName: string) => void;
  /** Spa: open service details. */
  onOpenServiceDetails?: (card: import('./chat-types').ChatProductCardData) => void;
  comercioId?: string | null;
  cartActionBusy?: boolean;
  /** Tap a category in `message.catalogCategories`. */
  onSelectCategory?: (categoryId: string) => void;
  /** "Ver todos" on a product carousel; null = whole catalog. */
  onSeeAllCatalog?: (categoryId: string | null) => void;
  /** Spa template: "servicios" copy + blank thumbs. */
  servicesMode?: boolean;
  /** CTA under payment-methods card. */
  onOpenCheckout?: () => void;
  /** Close-sale: guest wants more complements. */
  onCloseSaleWantMore?: (messageId: string) => void;
  /** Close-sale: guest is ready to pay (skip menu upsell sheet). */
  onCloseSaleReadyToPay?: (messageId: string) => void;
  /** Full-screen image viewer (product / attachment / avatar). */
  onOpenImage?: (src: string, alt: string) => void;
  /** Cancel an in-flight media upload / voice transcription. */
  onCancelUpload?: (message: ChatMessage) => void;
  /** Avatar for incoming WhatsApp-like voice notes. */
  voiceAvatarUrl?: string | null;
  voiceAvatarLetter?: string;
  onSubmitAppointment?: (
    messageId: string,
    action: SpaAppointmentActionCard,
  ) => void;
  onCompleteAppointmentFields?: (payload: {
    messageId: string;
    draft: import('./ChatAppointmentFieldCapture').AppointmentFieldDraft;
    displayText: string;
  }) => void | boolean | Promise<void | boolean>;
  onPickChoice?: (choice: ChatChoiceButton) => void;
  appointmentSubmitBusyId?: string | null;
  spaWhatsappUrl?: string | null;
  spaWhatsappDigits?: string | null;
  onCancelAppointmentReceipt?: (
    appointmentId: string,
  ) => Promise<boolean> | boolean;
  onRescheduleAppointmentReceipt?: (receipt: ChatAppointmentReceipt) => void;
  onBrowseServicesFromAppointment?: () => void;
};

function ChatLocationCard({
  location,
}: {
  location: NonNullable<ChatMessage['location']>;
}) {
  const mapsHref =
    location.mapsUrl ||
    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${location.lat},${location.lng}`,
    )}`;
  const title =
    location.kind === 'business'
      ? '📍 Ubicación del local'
      : '📍 Ubicación para delivery';
  const subtitle =
    location.address ||
    location.label ||
    `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`;

  return (
    <div
      className="mb-1 w-full max-w-[16.5rem] overflow-hidden rounded-xl bg-[color-mix(in_srgb,var(--chat-text)_6%,transparent)]"
      data-chat-location="1"
      data-chat-location-kind={location.kind || 'customer'}
    >
      <div
        className="relative h-[120px] w-full overflow-hidden"
        data-chat-location-map="1"
      >
        <iframe
          title={title}
          src={mapEmbedUrl(location.lat, location.lng)}
          className="h-full w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
        />
      </div>
      <div className="px-2.5 py-2 text-[13px]">
        <p className="font-semibold leading-snug text-[var(--chat-text)]">
          {title}
        </p>
        <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-[var(--chat-text-muted)]">
          {subtitle}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
          <a
            className="text-[12px] font-semibold text-[var(--chat-send)] underline-offset-2 hover:underline"
            href={mapsHref}
            target="_blank"
            rel="noreferrer"
          >
            Abrir en Maps
          </a>
          {location.directionsUrl ? (
            <a
              className="text-[12px] font-semibold text-[var(--chat-send)] underline-offset-2 hover:underline"
              href={location.directionsUrl}
              target="_blank"
              rel="noreferrer"
            >
              Cómo llegar
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function ChatMessageBubble({
  message,
  groupedWithPrev = false,
  animateEnter = false,
  confirmedProposalIds,
  onConfirmCartAction,
  onDismissCartAction,
  cartActionsReadOnly = false,
  onConfigureProduct,
  onAddSimpleProduct,
  onRequestAppointment,
  onOpenServiceDetails,
  comercioId = null,
  cartActionBusy = false,
  onReply,
  onReact,
  onSelectCategory,
  onSeeAllCatalog,
  servicesMode = false,
  onOpenCheckout,
  onCloseSaleWantMore,
  onCloseSaleReadyToPay,
  onOpenImage,
  onCancelUpload,
  voiceAvatarUrl = null,
  voiceAvatarLetter = '?',
  onSubmitAppointment,
  onCompleteAppointmentFields,
  onPickChoice,
  appointmentSubmitBusyId = null,
  spaWhatsappUrl = null,
  spaWhatsappDigits = null,
  onCancelAppointmentReceipt,
  onRescheduleAppointmentReceipt,
  onBrowseServicesFromAppointment,
}: ChatMessageBubbleProps) {
  const isUser = message.role === 'user';
  const isSystem = message.role === 'system';
  const timeLabel = formatChatClock(message.createdAt);
  const replyEnabled = Boolean(onReply) && !isSystem;
  const reactEnabled = Boolean(onReact) && !isSystem;
  const paymentMethods = message.paymentMethods || [];
  const hoursSchedule = message.hoursSchedule || null;
  const contactCard = message.contactCard || null;
  const appointmentActions = message.appointmentActions || [];
  const appointmentFieldPrompts = message.appointmentFieldPrompts || [];
  const choiceButtons = message.choiceButtons || [];
  const appointmentSubmitted = new Set(message.appointmentSubmittedIds || []);
  const appointmentReceipt = message.appointmentReceipt || null;

  if (isSystem) {
    const cards = message.productCards || [];
    return (
      <div
        className="flex flex-col items-center gap-1.5 px-4 py-1.5"
        role="status"
        data-chat-role="system"
        data-chat-applied={cards.length ? '1' : '0'}
      >
        <p
          className="max-w-[min(100%,22rem)] rounded-lg px-3 py-1.5 text-center text-[12px] font-medium leading-snug text-[var(--chat-text-muted)] shadow-sm"
          style={{ backgroundColor: 'var(--chat-system)' }}
          data-chat-system-notice="1"
        >
          {message.text}
        </p>
        {cards.map((card) => (
          <div
            key={`${message.id}-${card.product_id}`}
            className="w-full max-w-[min(100%,20.5rem)]"
          >
            <ChatProductCard card={card} onOpenImage={onOpenImage} />
          </div>
        ))}
      </div>
    );
  }

  const actionProductIds = new Set(
    (message.cartActions || [])
      .filter((a) => a.type === 'propose_add')
      .map((a) => a.product_id),
  );
  // Soft ask (Sí/No): no product cards yet — text + buttons only.
  const deferProductCards = choiceButtons.length > 0;
  const standaloneCards = deferProductCards
    ? []
    : (message.productCards || []).filter(
        (c) => !actionProductIds.has(c.product_id),
      );
  const mediaAttachments = (message.attachments || []).filter(
    (a) => a.kind === 'image' || a.kind === 'file',
  );
  const catalogCategories = deferProductCards
    ? []
    : (message.catalogCategories ?? []);
  const catalogProducts = deferProductCards
    ? []
    : (message.catalogProducts ?? []);
  const closeSale = message.closeSale ?? null;
  const showCatalogProducts =
    catalogProducts.length > 0 &&
    (!closeSale || closeSale.status === 'answered_more');
  const hasCartActions = Boolean(message.cartActions?.length);
  const hasVoice = Boolean(message.voiceUrl || message.voiceTtsText);
  const hasLocation = Boolean(message.location);
  // While a voice note is still uploading, keep the bubble to audio+clock (no stub text).
  // Receipt card replaces the long ack bubble — avoid duplicating the ugly text.
  const hasText =
    Boolean(message.text.trim()) &&
    !message.voicePending &&
    !appointmentReceipt;
  const hasEmbeddedChoices =
    !isUser && choiceButtons.length > 0 && Boolean(onPickChoice);

  const radius = chatBubbleRadius(isUser, groupedWithPrev);
  const ticks = isUser ? message.deliveryStatus || 'sent' : null;

  return (
    <div
      className={`flex w-full flex-col ${groupedWithPrev ? 'mt-0.5' : 'mt-1.5'}${
        animateEnter
          ? ' motion-safe:animate-[chat-msg-in_280ms_ease-out]'
          : ''
      }`}
      data-chat-role={message.role}
      data-chat-enter={animateEnter ? '1' : undefined}
    >
      {hasText || hasVoice || hasLocation || mediaAttachments.length > 0 ? (
        <ChatBubbleInteractionShell
          isUser={isUser}
          className={[
            // WA mobile: hug content, cap ~75% of the row; overflow visible so the pico shows.
            // Interactive (Sí/No) messages need a bit more width for button labels.
            hasEmbeddedChoices
              ? 'w-full max-w-[min(85%,22rem)] overflow-hidden px-2.5 pb-0 pt-1.5 text-[14.5px] leading-[1.4] shadow-sm md:max-w-[min(65%,26rem)]'
              : 'w-fit max-w-[min(75%,19.5rem)] overflow-visible px-2.5 pb-1.5 pt-1.5 text-[14.5px] leading-[1.4] shadow-sm md:max-w-[min(60%,28rem)]',
            radius,
            isUser
              ? 'bg-[var(--chat-bubble-out)] text-[var(--chat-text)]'
              : 'bg-[var(--chat-bubble-in)] text-[var(--chat-text)]',
          ].join(' ')}
          onReply={replyEnabled ? () => onReply?.(message) : undefined}
          onReact={reactEnabled ? (emoji) => onReact?.(message, emoji) : undefined}
          reactions={message.reactions}
        >
          {groupedWithPrev ? null : <ChatBubbleTail isUser={isUser} />}
          {!isUser && message.senderLabel ? (
            <p
              className="mb-0.5 text-[12.5px] font-semibold leading-tight"
              style={{
                color:
                  message.senderLabel === 'Cliente'
                    ? 'var(--chat-link)'
                    : 'var(--chat-send)',
              }}
              data-chat-sender-label="1"
            >
              {message.senderLabel}
            </p>
          ) : null}
          {message.replyTo ? (
            <div
              className="mb-1 flex max-w-full items-stretch gap-2 overflow-hidden rounded-md border-l-[3px] border-[var(--chat-send)] bg-[color-mix(in_srgb,var(--chat-text)_7%,transparent)] py-1 pl-2 pr-1"
              data-chat-reply-quote="1"
              data-chat-reply-kind={message.replyTo.kind || 'text'}
            >
              <div className="min-w-0 flex-1 py-0.5">
                <p className="text-[11.5px] font-semibold leading-tight text-[var(--chat-send)]">
                  {replyAuthorLabel(message.replyTo, message.replyTo.role)}
                </p>
                <p className="mt-0.5 flex items-center gap-1 line-clamp-2 break-words text-[12.5px] leading-snug text-[var(--chat-text-muted)]">
                  {message.replyTo.kind === 'audio' ? (
                    <Mic className="h-3 w-3 shrink-0" aria-hidden />
                  ) : null}
                  {message.replyTo.kind === 'file' ? (
                    <FileText className="h-3 w-3 shrink-0" aria-hidden />
                  ) : null}
                  <span className="min-w-0 truncate">{message.replyTo.preview}</span>
                </p>
              </div>
              {message.replyTo.kind === 'image' && message.replyTo.thumbUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={message.replyTo.thumbUrl}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded object-cover"
                  data-chat-reply-thumb="1"
                />
              ) : null}
            </div>
          ) : null}
          {hasVoice ? (
            <div className={hasText ? 'mb-0.5' : undefined}>
              <ChatVoiceNote
                src={message.voiceUrl}
                ttsText={message.voiceTtsText}
                durationMs={message.voiceDurationMs}
                pending={message.voicePending}
                uploadProgress={message.uploadProgress}
                byteSize={
                  message.attachments?.find((a) => a.kind === 'audio')?.size || 0
                }
                onCancel={
                  message.voicePending && onCancelUpload
                    ? () => onCancelUpload(message)
                    : undefined
                }
                incoming={!isUser}
                avatarUrl={voiceAvatarUrl}
                avatarLetter={voiceAvatarLetter}
                servicesMode={servicesMode}
                time={timeLabel}
                ticks={ticks}
              />
            </div>
          ) : null}
          {mediaAttachments.map((att) =>
            att.kind === 'image' ? (
              att.url ? (
                <div
                  key={att.id}
                  className="relative mb-1 w-full overflow-hidden rounded-lg"
                  data-chat-media-image="1"
                >
                  <button
                    type="button"
                    className="block w-full text-left"
                    onClick={() => {
                      if (message.mediaPending) return;
                      onOpenImage?.(att.url, att.name);
                    }}
                    aria-label={`Ver ${att.name}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={att.url}
                      alt={att.name}
                      className={[
                        'max-h-48 w-full object-cover',
                        message.mediaPending ? 'brightness-[0.85]' : '',
                      ].join(' ')}
                    />
                  </button>
                  {message.mediaPending ? (
                    <ChatMediaPendingOverlay
                      progress={message.uploadProgress}
                      onCancel={
                        onCancelUpload ? () => onCancelUpload(message) : undefined
                      }
                    />
                  ) : null}
                </div>
              ) : (
                <div
                  key={att.id}
                  className="mb-1 flex items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--chat-text)_6%,transparent)] px-2.5 py-2 text-[13px] text-[var(--chat-text-muted)]"
                  data-chat-media-image-missing="1"
                >
                  📷 {att.name || 'Imagen'} (vista no disponible)
                </div>
              )
            ) : att.url ? (
              <div key={att.id} className="relative mb-1">
                <a
                  href={message.mediaPending ? undefined : att.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--chat-text)_6%,transparent)] px-2.5 py-2 text-[13px] underline-offset-2 hover:underline"
                  data-chat-media-file="1"
                  onClick={(e) => {
                    if (message.mediaPending) e.preventDefault();
                  }}
                >
                  📎 {att.name}
                </a>
                {message.mediaPending ? (
                  <ChatMediaPendingOverlay
                    progress={message.uploadProgress}
                    onCancel={
                      onCancelUpload ? () => onCancelUpload(message) : undefined
                    }
                  />
                ) : null}
              </div>
            ) : (
              <div
                key={att.id}
                className="mb-1 flex items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--chat-text)_6%,transparent)] px-2.5 py-2 text-[13px] text-[var(--chat-text-muted)]"
                data-chat-media-file="1"
              >
                📎 {att.name}
              </div>
            ),
          )}
          {hasLocation && message.location ? (
            <ChatLocationCard location={message.location} />
          ) : null}
          {hasText && hasVoice ? (
            <div className={CHAT_VOICE_TRANSCRIPT_CLASS} data-chat-voice-transcript="1">
              {formatChatText(formatVoiceTranscriptQuote(message.text))}
            </div>
          ) : hasText ? (
            <ChatBubbleTextWithMeta
              time={timeLabel}
              ticks={ticks}
              className={hasEmbeddedChoices ? 'pb-1' : undefined}
            >
              {formatChatText(message.text)}
            </ChatBubbleTextWithMeta>
          ) : hasVoice ? null : (
            <ChatBubbleMetaRow time={timeLabel} ticks={ticks} />
          )}
          {hasEmbeddedChoices ? (
            <ChatChoiceButtons
              choices={choiceButtons}
              embedded
              onPick={onPickChoice!}
            />
          ) : null}
        </ChatBubbleInteractionShell>
      ) : null}

      {message.sticker ? (
        <div
          className="mt-1 select-none text-[64px] leading-none"
          role="img"
          aria-label={message.sticker.label || 'Sticker'}
          data-chat-sticker={message.sticker.id}
        >
          {message.sticker.id || message.sticker.label}
        </div>
      ) : null}

      {catalogCategories.length > 0 ? (
        <div
          className="-mx-3 mt-1.5 w-[calc(100%+1.5rem)]"
          data-chat-catalog-categories="1"
        >
          <ChatCategoryCarousel
            categories={catalogCategories}
            onSelectCategory={(id) => onSelectCategory?.(id)}
            servicesMode={servicesMode}
            seeAllLabel={
              servicesMode ? 'Ver todas las categorías' : undefined
            }
          />
        </div>
      ) : null}

      {showCatalogProducts || standaloneCards.length > 0 ? (
        <div
          className="-mx-3 mt-1.5 w-[calc(100%+1.5rem)]"
          data-chat-catalog-products="1"
        >
          {showCatalogProducts ? (
            <ChatProductCarousel
              products={catalogProducts}
              onConfigure={onConfigureProduct}
              onAddSimple={onAddSimpleProduct}
              onRequestAppointment={onRequestAppointment}
              onOpenServiceDetails={onOpenServiceDetails}
              comercioId={comercioId}
              onOpenImage={onOpenImage}
              servicesMode={servicesMode}
              onSeeAll={
                onSeeAllCatalog
                  ? () => onSeeAllCatalog(message.catalogCategoryId ?? null)
                  : undefined
              }
            />
          ) : (
            <ChatProductCarousel
              products={standaloneCards}
              onConfigure={onConfigureProduct}
              onAddSimple={onAddSimpleProduct}
              onRequestAppointment={onRequestAppointment}
              onOpenServiceDetails={onOpenServiceDetails}
              comercioId={comercioId}
              onOpenImage={onOpenImage}
              servicesMode={servicesMode}
              onSeeAll={
                onSeeAllCatalog ? () => onSeeAllCatalog(null) : undefined
              }
            />
          )}
        </div>
      ) : null}

      {closeSale ? (
        <div
          className={`mt-1.5 flex w-full max-w-[min(92%,22.5rem)] flex-col ${isUser ? 'items-end' : 'items-start'}`}
          data-chat-close-sale-block="1"
        >
          <ChatCloseSaleCard
            prompt={closeSale}
            busy={cartActionBusy}
            onWantMore={() => onCloseSaleWantMore?.(message.id)}
            onReadyToPay={() => onCloseSaleReadyToPay?.(message.id)}
          />
        </div>
      ) : null}

      {paymentMethods.length > 0 ? (
        <div
          className={`mt-1.5 flex w-full max-w-[min(92%,22.5rem)] flex-col ${isUser ? 'items-end' : 'items-start'}`}
          data-chat-payment-block="1"
        >
          <ChatPaymentMethodsCard
            methods={paymentMethods}
            onOpenCheckout={onOpenCheckout}
          />
        </div>
      ) : null}

      {hoursSchedule ? (
        <div
          className={`mt-1.5 flex w-full max-w-[min(92%,22.5rem)] flex-col ${isUser ? 'items-end' : 'items-start'}`}
          data-chat-hours-block="1"
        >
          <ChatHoursCard hours={hoursSchedule} />
        </div>
      ) : null}

      {contactCard ? (
        <div
          className={`mt-1.5 flex w-full max-w-[min(92%,22.5rem)] flex-col ${isUser ? 'items-end' : 'items-start'}`}
          data-chat-contact-block="1"
        >
          <ChatContactCard contact={contactCard} />
        </div>
      ) : null}

      {appointmentActions.length > 0 ? (
        <div
          className={`mt-1.5 flex w-full max-w-[min(92%,22.5rem)] flex-col ${isUser ? 'items-end' : 'items-start'}`}
          data-chat-appointment-block="1"
        >
          {appointmentActions.map((action, idx) => {
            const key = `${action.draft.serviceName}|${action.draft.preferredStartAt}|${idx}`;
            return (
              <ChatAppointmentRequestCard
                key={`${message.id}-appt-${idx}`}
                action={action}
                submitting={appointmentSubmitBusyId === key}
                submitted={appointmentSubmitted.has(key)}
                onSubmit={
                  onSubmitAppointment
                    ? () => onSubmitAppointment(message.id, action)
                    : undefined
                }
              />
            );
          })}
        </div>
      ) : null}

      {appointmentReceipt ? (
        <div
          className={`mt-1.5 flex w-full max-w-[min(92%,22.5rem)] flex-col ${isUser ? 'items-end' : 'items-start'}`}
          data-chat-appointment-receipt-block="1"
        >
          <ChatAppointmentSubmittedCard
            receipt={appointmentReceipt}
            spaWhatsappUrl={spaWhatsappUrl}
            spaWhatsappDigits={spaWhatsappDigits}
            businessName={appointmentReceipt.businessName}
            onCancel={onCancelAppointmentReceipt}
            onReschedule={onRescheduleAppointmentReceipt}
            onBrowseServices={onBrowseServicesFromAppointment}
          />
        </div>
      ) : null}

      {appointmentFieldPrompts.length > 0 &&
      onCompleteAppointmentFields &&
      !(message.appointmentSubmittedIds || []).includes('fields') ? (
        <ChatAppointmentFieldCapture
          prompts={appointmentFieldPrompts}
          comercioId={comercioId}
          initialDraft={
            message.appointmentFieldSeed
              ? {
                  name: message.appointmentFieldSeed.name,
                  phone: message.appointmentFieldSeed.phone,
                  serviceName: message.appointmentFieldSeed.serviceName,
                  serviceProductId:
                    message.appointmentFieldSeed.serviceProductId,
                }
              : null
          }
          onComplete={(payload) =>
            onCompleteAppointmentFields({
              messageId: message.id,
              draft: payload.draft,
              displayText: payload.displayText,
            })
          }
        />
      ) : null}

      {hasCartActions ? (
        <div
          className={`mt-1.5 flex w-full max-w-[min(92%,22.5rem)] flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}
          data-chat-attachments="1"
        >
          {message.cartActions?.map((action, idx) => (
            <ChatCartActionCard
              key={`${message.id}-action-${action.proposal_id || idx}`}
              action={action}
              busy={cartActionBusy}
              confirmed={Boolean(
                action.proposal_id &&
                  confirmedProposalIds?.has(action.proposal_id),
              )}
              readOnly={cartActionsReadOnly}
              onConfirm={(a) => onConfirmCartAction?.(a)}
              onDismiss={onDismissCartAction}
              onConfigure={onConfigureProduct}
              onOpenImage={onOpenImage}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
