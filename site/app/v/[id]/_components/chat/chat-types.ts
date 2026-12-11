import type { CartLineSelection } from '../../../../_lib/menu-product-options';

export type ChatRole = 'assistant' | 'user' | 'system';

/** Optional Spa fields — only real catalog/opciones data, never invented. */
export type ChatSpaServiceMeta = {
  durationMinutes: number | null;
  benefit: string | null;
  includes: string[];
  preparation: string | null;
  policies: string | null;
  /** Show “desde” only when true (real variants / configuration). */
  priceFrom: boolean;
  /** Prefer benefit; else first description sentence for the card teaser. */
  teaserKind: 'benefit' | 'description' | null;
  teaserText: string | null;
};

export type ChatProductCardData = {
  product_id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  /** Raw Storage URL for the same cascade the menu uses. */
  image_source_url?: string | null;
  currency: string;
  price_base: number | null;
  price_unit: number | null;
  price_label: string | null;
  line_total?: number | null;
  line_total_label?: string | null;
  available: boolean;
  requires_configuration: boolean;
  option_hints: string[];
  selected_options?: string[];
  quantity?: number;
  spa?: ChatSpaServiceMeta | null;
};

type ProposalMeta = {
  proposal_id: string;
  catalog_fingerprint: string | null;
};

export type ChatCartActionData =
  | ({
      type: 'propose_add';
      requires_confirmation: true;
      cart_key: string;
      product_id: string;
      quantity: number;
      selection: CartLineSelection;
      unit_price: number;
      line_total: number;
      currency: string;
      label: string;
      product_card: ChatProductCardData;
    } & ProposalMeta)
  | ({
      type: 'propose_update_qty';
      requires_confirmation: true;
      cart_key: string;
      product_id: string;
      quantity: number;
      selection: CartLineSelection;
      unit_price: number;
      line_total: number;
      currency: string;
      label: string;
    } & ProposalMeta)
  | ({
      type: 'propose_remove';
      requires_confirmation: true;
      cart_key: string;
      product_id: string;
      label: string;
    } & ProposalMeta)
  | ({
      type: 'open_checkout';
      requires_confirmation: true;
      label: string;
    } & ProposalMeta);

/**
 * Honest outbound receipts (not fake WhatsApp “read by a person”):
 * - pending: uploading / still in flight (clock icon)
 * - sent: queued in UI, request accepted locally
 * - delivered: server/API accepted the turn
 * - read: assistant finished processing and replied (or failed after accept)
 */
export type ChatDeliveryStatus = 'pending' | 'sent' | 'delivered' | 'read';

export type ChatAttachment = {
  id: string;
  kind: 'image' | 'file' | 'audio';
  name: string;
  mime: string;
  size: number;
  /** Object URL for preview/playback in this session. */
  url: string;
  /** Optional server analysis / transcript text. */
  analysis?: string | null;
};

/**
 * Slim category shape for conversational catalog UI.
 * Defined here (re-exported from chat-catalog) to avoid import cycles.
 */
export type ChatCatalogCategory = {
  id: string;
  name: string;
  imageUrl: string | null;
  /** Raw Storage URL for cold→hot→original cascade (same as menu). */
  imageSourceUrl?: string | null;
  productCount: number;
  availableCount: number;
};

/** Media kind for WhatsApp-style reply quotes (icon / thumbnail). */
export type ChatReplyKind = 'text' | 'image' | 'audio' | 'file' | 'location';

/**
 * Lightweight pointer to the message being quoted/replied to.
 * `preview` is already clamped plain text (see `buildChatReplyRef`).
 */
export type ChatReplyRef = {
  messageId: string;
  role: ChatRole;
  preview: string;
  kind?: ChatReplyKind;
  /** Small image preview when quoting a photo (data URL or http). */
  thumbUrl?: string | null;
  /** Optional author label override (e.g. "Cliente" / business name). */
  authorLabel?: string | null;
};

/** One party's reaction on a message (WhatsApp: one emoji per party). */
export type ChatReaction = {
  emoji: string;
  party: 'consumer' | 'staff' | 'assistant';
  at: number;
};

/** Receipt shown after the client submits a pending Spa appointment request. */
export type ChatAppointmentReceipt = {
  appointmentId: string;
  status: string;
  serviceName: string;
  serviceProductId?: string | null;
  preferredStartAt: string;
  customerName: string;
  customerPhone?: string | null;
  businessName?: string | null;
};

export type ChatMessage = {
  id: string;
  role: ChatRole;
  text: string;
  createdAt: number;
  /**
   * Optional WA-group style name above incoming bubbles.
   * Used by the merchant supervision panel (Cliente / Asistente); consumer chat leaves unset.
   */
  senderLabel?: string;
  /** Quoted message this bubble replies to (rendered as a mini quote above the text). */
  replyTo?: ChatReplyRef | null;
  /** WhatsApp-style emoji reactions on this bubble. */
  reactions?: ChatReaction[];
  /** Marks demo / non-AI copy so UI can style it without pretending it is live AI. */
  demo?: boolean;
  /** First assistant bubble; refreshed when welcome copy/version changes. */
  isWelcome?: boolean;
  welcomeVersion?: number;
  /** Soft name/WhatsApp capture prompt (persist so remounts do not re-ask wrongly). */
  isIdentityAsk?: boolean;
  /** “¿Qué te provoca?” prompt — may carry category carousel. */
  isMenuPrompt?: boolean;
  /** User-message delivery ticks (grey / blue). */
  deliveryStatus?: ChatDeliveryStatus;
  /** Optional voice note attached to a user bubble. */
  voiceUrl?: string | null;
  /** Assistant TTS script when there is no recorded audio file. */
  voiceTtsText?: string | null;
  voiceDurationMs?: number;
  /**
   * True while the voice note is uploading / being transcribed.
   * UI keeps the waveform visible with a cancel+progress control (WhatsApp).
   */
  voicePending?: boolean;
  /** True while an image/file attachment is still uploading. */
  mediaPending?: boolean;
  /** 0..1 upload/transcribe progress for pending media. */
  uploadProgress?: number;
  attachments?: ChatAttachment[];
  /** Shared GPS pin (customer delivery or business location). */
  location?: {
    lat: number;
    lng: number;
    label?: string;
    /** business = local pin; customer = delivery share. */
    kind?: 'business' | 'customer';
    address?: string | null;
    mapsUrl?: string | null;
    directionsUrl?: string | null;
  } | null;
  productCards?: ChatProductCardData[];
  cartActions?: ChatCartActionData[];
  /** Category carousel rendered under the bubble. */
  catalogCategories?: ChatCatalogCategory[];
  /** Product carousel rendered under the bubble (compact vertical cards). */
  catalogProducts?: ChatProductCardData[];
  /** Category the catalogProducts belong to (null = all / mixed). */
  catalogCategoryId?: string | null;
  /** Payment methods card (cómo pago / métodos de pago). */
  paymentMethods?: import('./chat-payments').ChatPaymentMethod[];
  /** Weekly hours card (horario / ¿están abiertos?). */
  hoursSchedule?: import('./chat-hours').ChatHoursSnapshot | null;
  /** WhatsApp / human handoff card. */
  contactCard?: import('./chat-contact').ChatContactCardData | null;
  /** Spa appointment request draft(s) awaiting client submit. */
  appointmentActions?: import('../../../../api/chat/_lib/spa-appointments').SpaAppointmentActionCard[];
  /** Interactive field prompts (date/time/name/phone) under the bubble. */
  appointmentFieldPrompts?: import('../../../../api/chat/_lib/spa-appointments').SpaAppointmentFieldPrompt[];
  /**
   * Prefill for the field stepper (reschedule keeps name/phone/service).
   * Not sent to the model — client-only seed for ChatAppointmentFieldCapture.
   */
  appointmentFieldSeed?: {
    name?: string | null;
    phone?: string | null;
    serviceName?: string | null;
    serviceProductId?: string | null;
  } | null;
  /** WhatsApp Business–style reply buttons (Sí / No, etc.). */
  choiceButtons?: import('./ChatChoiceButtons').ChatChoiceButton[];
  /** Ids of appointment drafts already submitted from this bubble. */
  appointmentSubmittedIds?: string[];
  /** Post-submit receipt card (pending request confirmation UI). */
  appointmentReceipt?: ChatAppointmentReceipt | null;
  /** Sticker sent as a message (id + accessible label). */
  sticker?: { id: string; label: string } | null;
  /** Post-add close-sale CTAs (pay vs want more). */
  closeSale?: ChatCloseSalePrompt | null;
};

export type ChatSharedLocation = {
  lat: number;
  lng: number;
  accuracyM?: number | null;
  label?: string | null;
};

/** System notice after ProductOptionsSheet adds directly (no second confirm). */
export type ChatAppliedAddNotice = {
  label: string;
  productCard?: ChatProductCardData;
};

/**
 * Close-sale prompt after an add: pay now (skip menu upsell sheet) or see more.
 * Suggestions stay hidden until the guest picks “algo más”.
 */
export type ChatCloseSalePrompt = {
  id: string;
  status: 'pending' | 'answered_more' | 'answered_pay';
  pendingProducts: ChatProductCardData[];
};
