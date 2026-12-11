'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from 'react';

import type { CartLineSelection } from '../../../../_lib/menu-product-options';
import {
  buildChatbotDemoReply,
  buildChatbotWelcomeMessage,
  CHATBOT_WELCOME_VERSION,
  refreshWelcomeInHistory,
} from '../../../../_lib/chatbot-preview';
import {
  clearChatHistory,
  ensureChatSessionId,
  loadChatHistory,
  clearSupervisionFeedToken,
  loadSupervisionAfterSeq,
  loadSupervisionFeedToken,
  rotateChatSessionId,
  saveChatHistory,
  saveChatSessionId,
  saveSupervisionAfterSeq,
  saveSupervisionFeedToken,
} from '../../../../_lib/chatbot-session';
import { commerceChatChannelName } from '../../../../_lib/chat-supervision-realtime';
import { getAnonRealtimeSupabase } from '../../../../_lib/supabase-browser';
import {
  ChatComposer,
  type ChatFilePayload,
  type ChatVoicePayload,
} from './ChatComposer';
import { ChatBusinessProfileSheet } from './ChatBusinessProfileSheet';
import { ChatCatalogSheet } from './ChatCatalogSheet';
import { ChatSpaServiceDetailsSheet } from './ChatSpaServiceDetailsSheet';
import { buildDeliveryLocationReply } from './chat-delivery-quote';
import { ChatHeader } from './ChatHeader';
import { chatRichFieldsFromPayload } from '../../../../panel/_lib/panel-chat-messages';
import {
  blobToDataUrl,
  fileToPersistedDataUrl,
} from './chat-media-persist';
import { chatMessageToSupervisionPayload } from './chat-supervision-payload';
import { syncLocalSupervisionTurn } from './chat-supervision-sync';
import {
  buildConsumerLabel,
  buildSoftIdentityAskText,
  buildSoftPhoneReminderText,
  matchGreetingOnly,
  needsIdentityCapture,
  parseIdentityReply,
  readChatConsumerIdentity,
  shouldRemindPhone,
  writeChatConsumerIdentity,
} from './chat-consumer-identity';
import {
  buildHumanHelpVoiceScript,
  buildIdentityAskText,
  buildIdentityDeclinedAck,
  buildIdentityThanks,
  buildOnboardingHello,
  buildSpaHelpVoiceScript,
  buildReturnGreeting,
  buildServicesMenuPrompt,
  buildWhatDoYouFeelLike,
  consumeChatAfterOrder,
  estimateTtsDurationMs,
  markChatAfterOrder,
  ORDER_COMPLETED_NOTICE,
  readChatLastActive,
  RETURN_GREETING_IDLE_MS,
  writeChatLastActive,
} from './chat-onboarding';
import { conversationContinues } from '../../../../_lib/conversation-continuity';
import {
  buildCommerceHandoffGreeting,
  loadCommerceHandoffContext,
  peekOrConsumeHandoff,
  readHandoffCodeFromLocation,
  saveCommerceHandoffContext,
  scrubHandoffCodeFromUrl,
  type ConversationContext,
} from '../../../../_lib/conversation-handoff-client';
import {
  ChatMediaLightbox,
  type ChatMediaLightboxState,
} from './ChatMediaLightbox';
import { ChatMessageList } from './ChatMessageList';
import {
  ChatPhoneActionSheet,
  type ChatPhoneAction,
} from './ChatPhoneActionSheet';
import {
  ChatSuggestedReplies,
  type ChatSuggestedChip,
} from './ChatSuggestedReplies';
import {
  buildContextualQuickReplies,
  isQuickReplyActionable,
  type ChatContextualChip,
} from './chat-quick-replies';
import type { DeliveryQuote } from '../../../../_lib/delivery-config';
import { findProductImageEl, flyToCart } from './chat-fly-to-cart';
import {
  buildDeliveryCoverageReplyText,
  buildDeliveryEtaReplyText,
  buildFulfillmentReplyText,
  buildPlatformPitchText,
  buildRestaurantContactCard,
  matchContactIntent,
  matchDeliveryCoverageIntent,
  matchDeliveryEtaIntent,
  matchFulfillmentIntent,
  matchPlatformIntent,
  replyContainsWhatsAppLink,
  stripWhatsAppLinksFromText,
  textAsksFulfillmentNouns,
  type ChatContactCardData,
  type ChatFulfillmentOptions,
} from './chat-contact';
import {
  matchHoursIntent,
  type ChatHoursSnapshot,
} from './chat-hours';
import {
  matchLocationIntent,
  reverseGeocodeLabel,
  type ChatBusinessLocation,
} from './chat-location';
import {
  buildCancelPolicyReplyText,
  buildComprobanteReplyText,
  buildPaymentFaqReplyText,
  detectPaymentFaqFocus,
  matchCancelPolicyIntent,
  matchPaymentIntent,
  type ChatPaymentMethod,
} from './chat-payments';
import {
  humanLocalReplyMs,
  humanReadBeatMs,
  humanTypingMinMs,
  sleep,
} from './chat-timing';
import {
  buildAppointmentFieldPrompt,
  caracasDateTimeLocalToUtcIso,
  formatSpaDateTime,
  resolveSpaServiceTiming,
  stripInternalAssistantNotes,
} from '../../../../api/chat/_lib/spa-appointments';
import type { AppointmentFieldDraft } from './ChatAppointmentFieldCapture';
import {
  CHAT_CATALOG_PAGE_SIZE,
  matchCatalogIntent,
  productsInCategory,
  suggestComplementProducts,
  toChatProductCard,
  type ChatCatalogSnapshot,
} from './chat-catalog';
import {
  buildChatReplyRef,
  prefixTextWithReplyContext,
} from './chat-gestures';
import {
  chatThemeVars,
  loadStoredChatTheme,
  resolvePreferredChatTheme,
  saveChatTheme,
  type ChatThemeMode,
} from './chat-theme';
import {
  isChatSoundsEnabled,
  playChatSound,
  prefetchChatSounds,
  setChatSoundsEnabled,
  unlockChatSounds,
} from './chat-sound-manager';
import type {
  ChatAppliedAddNotice,
  ChatAttachment,
  ChatCartActionData,
  ChatCatalogCategory,
  ChatCloseSalePrompt,
  ChatDeliveryStatus,
  ChatMessage,
  ChatProductCardData,
  ChatReplyRef,
  ChatSharedLocation,
} from './chat-types';
import { isUnusableTranscript } from './chat-voice-transcript';

/** User declined extras / the recommendation ("no gracias", "ahora no", "no quiero"). */
const DECLINE_RE = /\b(no[, ]?gracias|ahora no|no quiero)\b/i;
/** Typed “ready to pay” from the close-sale moment. */
const READY_TO_PAY_RE =
  /\b(estoy\s+list[oa]\s+para\s+pagar|list[oa]\s+para\s+pagar|quiero\s+pagar|pasar\s+a\s+pagar|ir\s+a\s+pagar)\b/i;
/** Max close-sale / complement prompts per conversation. */
const MAX_COMPLEMENT_ROUNDS = 2;

export type ChatCartSnapshotLine = {
  productId: string;
  quantity: number;
  selection: CartLineSelection;
};

export type ChatAssistantViewProps = {
  comercioId: string;
  businessName: string;
  logoUrl: string | null;
  initialLetter: string;
  /** Slim catalog snapshot powering category/product carousels and the sheet. */
  catalog?: ChatCatalogSnapshot | null;
  /** Slim payment methods for "cómo pago" answers. */
  paymentMethods?: ChatPaymentMethod[];
  /** Business GPS pin for "dónde están / cómo llego". */
  businessLocation?: ChatBusinessLocation | null;
  /** Weekly hours for "horario / ¿están abiertos?". */
  businessHours?: ChatHoursSnapshot | null;
  /** Delivery / pickup / dine-in flags for fulfillment answers. */
  fulfillmentOptions?: ChatFulfillmentOptions | null;
  /**
   * Checkout FX label for Pago Móvil FAQ (e.g. "1 USD = $3.200 COP").
   * Referential only — never invent when null.
   */
  exchangeRateLabel?: string | null;
  /** Display phone for WhatsApp contact card. */
  whatsappDisplay?: string | null;
  cartCount: number;
  cartTotalLabel: string;
  /** Authoritative shared cart (same as PublicMenuPage). */
  cartSnapshot?: ChatCartSnapshotLine[];
  chatRuntimeEnabled?: boolean;
  probeServerAuth?: boolean;
  whatsappUrl?: string | null;
  onOpenMenu: () => void;
  onOpenCart: () => void;
  onOpenCheckout?: () => void;
  /**
   * User authorized GPS share → seed delivery checkout (mode + point).
   * Parent should set delivery mode/point and open checkout when ready.
   */
  onShareLocationForDelivery?: (location: ChatSharedLocation) => void;
  /** Quote delivery for a shared GPS pin (client-side zones/fees). */
  onQuoteDeliveryAt?: (location: ChatSharedLocation) => {
    supportsDelivery: boolean;
    pickupAvailable?: boolean;
    quote: DeliveryQuote | null;
    feeLabel: string | null;
    currency?: string | null;
  };
  onApplyCartAction?: (
    action: ChatCartActionData,
  ) => boolean | 'stale' | void;
  onConfigureProduct?: (productId: string) => void;
  onAddSimpleProduct?: (productId: string) => void;
  /**
   * Gemini / server proposal that still needs explicit Confirm.
   * Not used for ProductOptionsSheet "Agregar al pedido" (direct add).
   */
  incomingProposal?: ChatCartActionData | null;
  onIncomingProposalConsumed?: () => void;
  /** Sheet already added to cart — show notice, no second confirm. */
  incomingAppliedNotice?: ChatAppliedAddNotice | null;
  onIncomingAppliedNoticeConsumed?: () => void;
  /** Parent signals a finished order so the chat can mark the thread. */
  orderCompletedSignal?: { orderId: string; at: number } | null;
  onOrderCompletedSignalConsumed?: () => void;
  /**
   * Optional Spa/services surface from public menu / GET /api/chat.
   * Restaurant / missing → classic welcome and onboarding unchanged.
   */
  assistantSurface?: {
    template?: string | null;
    welcomeMessage?: string | null;
    components?: string[] | null;
    bookingsAvailable?: boolean;
  } | null;
};

function createMessage(
  role: ChatMessage['role'],
  text: string,
  options?: {
    demo?: boolean;
    isWelcome?: boolean;
    productCards?: ChatProductCardData[];
    cartActions?: ChatCartActionData[];
    deliveryStatus?: ChatDeliveryStatus;
    voiceUrl?: string | null;
    voiceTtsText?: string | null;
    voiceDurationMs?: number;
    voicePending?: boolean;
    mediaPending?: boolean;
    uploadProgress?: number;
    attachments?: ChatAttachment[];
    location?: ChatMessage['location'];
    replyTo?: ChatReplyRef | null;
    catalogCategories?: ChatCatalogCategory[];
    catalogProducts?: ChatProductCardData[];
    catalogCategoryId?: string | null;
    paymentMethods?: ChatPaymentMethod[];
    hoursSchedule?: ChatHoursSnapshot | null;
    contactCard?: ChatContactCardData | null;
    sticker?: ChatMessage['sticker'];
    closeSale?: ChatCloseSalePrompt | null;
    appointmentActions?: ChatMessage['appointmentActions'];
    appointmentFieldPrompts?: ChatMessage['appointmentFieldPrompts'];
    appointmentFieldSeed?: ChatMessage['appointmentFieldSeed'];
    choiceButtons?: ChatMessage['choiceButtons'];
    appointmentSubmittedIds?: ChatMessage['appointmentSubmittedIds'];
    appointmentReceipt?: ChatMessage['appointmentReceipt'];
    senderLabel?: string;
    id?: string;
    isIdentityAsk?: boolean;
    isMenuPrompt?: boolean;
  },
): ChatMessage {
  return {
    id:
      options?.id ||
      `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role,
    text,
    createdAt: Date.now(),
    demo: options?.demo,
    isWelcome: options?.isWelcome,
    isIdentityAsk: options?.isIdentityAsk,
    isMenuPrompt: options?.isMenuPrompt,
    senderLabel: options?.senderLabel,
    welcomeVersion: options?.isWelcome ? CHATBOT_WELCOME_VERSION : undefined,
    productCards: options?.productCards,
    cartActions: options?.cartActions,
    deliveryStatus:
      options?.deliveryStatus ?? (role === 'user' ? 'sent' : undefined),
    voiceUrl: options?.voiceUrl,
    voiceTtsText: options?.voiceTtsText,
    voiceDurationMs: options?.voiceDurationMs,
    voicePending: options?.voicePending,
    mediaPending: options?.mediaPending,
    uploadProgress: options?.uploadProgress,
    attachments: options?.attachments,
    location: options?.location,
    replyTo: options?.replyTo ?? undefined,
    catalogCategories: options?.catalogCategories,
    catalogProducts: options?.catalogProducts,
    catalogCategoryId: options?.catalogCategoryId ?? undefined,
    paymentMethods: options?.paymentMethods,
    hoursSchedule: options?.hoursSchedule ?? undefined,
    contactCard: options?.contactCard ?? undefined,
    sticker: options?.sticker ?? undefined,
    closeSale: options?.closeSale ?? undefined,
    appointmentActions: options?.appointmentActions,
    appointmentFieldPrompts: options?.appointmentFieldPrompts,
    appointmentFieldSeed: options?.appointmentFieldSeed ?? undefined,
    choiceButtons: options?.choiceButtons,
    appointmentSubmittedIds: options?.appointmentSubmittedIds,
    appointmentReceipt: options?.appointmentReceipt ?? undefined,
  };
}

/** Infer WA-style Sí/No when Spa recommends a service and asks to book. */
function inferSpaAppointmentChoiceButtons(input: {
  text: string;
  productCards?: ChatMessage['productCards'];
  appointmentFieldPrompts?: ChatMessage['appointmentFieldPrompts'];
  choiceButtons?: ChatMessage['choiceButtons'];
}): ChatMessage['choiceButtons'] | undefined {
  if (input.choiceButtons?.length) return input.choiceButtons;
  if (input.appointmentFieldPrompts?.length) return undefined;
  const t = (input.text || '').toLowerCase();
  // Only for a soft yes/no ask — not when already collecting date/time/name.
  if (
    /(qu[eé]\s+d[ií]a|qu[eé]\s+hora|ind[ií]came|elige\s+la\s+fecha|tu\s+nombre|tel[eé]fono)/i.test(
      t,
    )
  ) {
    return undefined;
  }
  if (
    !/\?\s*$/.test((input.text || '').trim()) &&
    !/gustar[ií]a\s+solicitar|quieres\s+(una\s+)?cita|deseas\s+solicitar|te\s+late\s+agendar/i.test(
      t,
    )
  ) {
    return undefined;
  }
  if (!/(cita|agendar|reserv|solicitud)/i.test(t)) return undefined;
  const svc =
    input.productCards?.[0]?.name ||
    (t.match(
      /masaje\s+[a-záéíóúñ0-9][a-záéíóúñ0-9\s-]{2,40}/i,
    )?.[0] ||
      'este servicio');
  return [
    {
      id: 'spa-yes',
      label: 'Sí, solicitar cita',
      text: `Sí, quiero solicitar una cita para ${svc}`,
    },
    {
      id: 'spa-no',
      label: 'Ahora no',
      text: 'Ahora no, gracias',
    },
  ];
}

/** Close-sale CTAs after suggestions (or alone when there are no complements). */
function buildCloseSaleCtaMessage(
  pendingProducts: ChatProductCardData[],
  opts?: { hasSuggestions?: boolean },
): ChatMessage {
  const text = opts?.hasSuggestions
    ? '¿Te gustaría agregar alguno de estos productos a tu pedido, o vamos a pagar?'
    : '¿Seguimos pidiendo o pasamos a pagar?';
  return createMessage('assistant', text, {
    closeSale: {
      id: `close_${Date.now().toString(36)}`,
      status: 'pending',
      pendingProducts,
    },
  });
}

type PendingChatConfiguration = {
  product_id: string;
  product_name?: string;
  combine_with_product_id: string;
  combine_with_product_name?: string;
  quantity: number;
  option_labels: string[];
  exclude_ingredients: string[];
  size_choices?: string[];
};

/** Drop older unanswered pay prompts so only the latest CTAs stay active. */
function clearPendingCloseSales(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((m) =>
    m.closeSale?.status === 'pending' ? { ...m, closeSale: undefined } : m,
  );
}

function welcomeCategories(
  catalog: ChatCatalogSnapshot | null | undefined,
): ChatCatalogCategory[] | undefined {
  return catalog && catalog.categories.length > 0
    ? catalog.categories
    : undefined;
}

function sameCategoryIds(
  a: ChatCatalogCategory[] | undefined,
  b: ChatCatalogCategory[] | undefined,
) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((c, i) => c.id === b[i].id && c.name === b[i].name);
}

/** Only the latest outbound user bubble — never fake-advance older ticks. */
function markLatestUserMessage(
  messages: ChatMessage[],
  status: ChatDeliveryStatus,
): ChatMessage[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      const next = messages.slice();
      next[i] = { ...next[i], deliveryStatus: status };
      return next;
    }
  }
  return messages;
}

const FALLBACK =
  'En este momento no puedo responderte. Puedes consultar nuestro menú o hablar directamente con el restaurante.';

const TIMEOUT_FALLBACK =
  'Tardé demasiado en responder. Reenvía tu pregunta o elige un servicio del catálogo; si necesitas a una persona, pide el WhatsApp del spa.';

const VOICE_NOT_UNDERSTOOD =
  'No pude entender la nota de voz. ¿Puedes escribirlo o intentar de nuevo?';

/** Maps media-route failures to a clear, user-facing note. */
function describeVoiceMediaFailure(
  status: number,
  data: {
    ok?: boolean;
    mode?: string;
    note?: string | null;
    error?: string;
    message?: string;
  } | null,
): string | null {
  if (data?.error === 'production_blocked') {
    return 'La transcripción de voz no está habilitada en este entorno (media bloqueado en producción).';
  }
  if (data?.error === 'commerce_not_allowlisted') {
    return 'La transcripción de voz no está habilitada para este comercio.';
  }
  if (data?.error === 'gemini_unconfigured') {
    return 'La transcripción de voz no está configurada (falta la clave del modelo).';
  }
  if (data?.error === 'audio_too_large') {
    return 'La nota de voz es demasiado larga. Intenta con una más corta.';
  }
  if (data?.error === 'unsupported_audio') {
    return 'El formato de la nota de voz no es compatible.';
  }
  if (data?.note) return data.note;
  if (data?.mode === 'blocked') return 'La transcripción de voz está bloqueada ahora mismo.';
  if (data?.ok === false || status >= 400) {
    return data?.message?.trim() || 'No se pudo transcribir la nota de voz. Inténtalo de nuevo.';
  }
  return null;
}

function voiceFileName(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('mp4') || m.includes('aac') || m.includes('m4a')) return 'voice.m4a';
  if (m.includes('ogg')) return 'voice.ogg';
  if (m.includes('wav')) return 'voice.wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'voice.mp3';
  return 'voice.webm';
}

export function ChatAssistantView({
  comercioId,
  businessName,
  logoUrl,
  initialLetter,
  catalog = null,
  paymentMethods = [],
  businessLocation = null,
  businessHours = null,
  fulfillmentOptions = null,
  exchangeRateLabel = null,
  whatsappDisplay = null,
  cartCount,
  cartTotalLabel,
  cartSnapshot = [],
  chatRuntimeEnabled = false,
  probeServerAuth = false,
  whatsappUrl = null,
  onOpenMenu,
  onOpenCart,
  onOpenCheckout,
  onShareLocationForDelivery,
  onQuoteDeliveryAt,
  onApplyCartAction,
  onConfigureProduct,
  onAddSimpleProduct,
  incomingProposal = null,
  onIncomingProposalConsumed,
  incomingAppliedNotice = null,
  onIncomingAppliedNoticeConsumed,
  orderCompletedSignal = null,
  onOrderCompletedSignalConsumed,
  assistantSurface = null,
}: ChatAssistantViewProps) {
  const [serverAuthorized, setServerAuthorized] = useState(chatRuntimeEnabled);
  const [authReason, setAuthReason] = useState<string | null>(null);
  const [surface, setSurface] = useState(assistantSurface);
  const live = serverAuthorized;

  useEffect(() => {
    setSurface(assistantSurface);
  }, [assistantSurface]);
  const [theme, setTheme] = useState<ChatThemeMode>('light');
  const [confirmedProposalIds, setConfirmedProposalIds] = useState(
    () => new Set<string>(),
  );

  useEffect(() => {
    setTheme(resolvePreferredChatTheme(loadStoredChatTheme()));
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ChatThemeMode = prev === 'dark' ? 'light' : 'dark';
      saveChatTheme(next);
      return next;
    });
  }, []);

  const themeStyle = useMemo(() => chatThemeVars(theme), [theme]);

  const guestIdentity = useMemo(
    () => readChatConsumerIdentity(comercioId),
    [comercioId],
  );
  const isServicesTemplate =
    (surface?.template || '').trim().toLowerCase() === 'spa';
  const spaComponents = surface?.components || [];
  const spaCatalogEnabled =
    !isServicesTemplate || spaComponents.includes('catalog');
  const spaAppointmentEnabled =
    isServicesTemplate && spaComponents.includes('appointment_request');
  /** Spa: no cart / checkout / delivery UI or deterministic order flows. */
  const commerceOrderingEnabled = !isServicesTemplate;
  const effectiveCatalog = spaCatalogEnabled ? catalog : null;
  const effectiveFulfillmentOptions = commerceOrderingEnabled
    ? fulfillmentOptions
    : null;
  const effectiveOnOpenCheckout = commerceOrderingEnabled
    ? onOpenCheckout
    : undefined;
  const welcome = useMemo(() => {
    if (isServicesTemplate) {
      const custom = (surface?.welcomeMessage || '').trim();
      if (custom) return custom;
      const name = businessName.trim() || 'nuestro spa';
      return `¡Hola! Bienvenido a *${name}* ✨\n¿Qué masaje, facial o ritual te gustaría conocer? Puedo ayudarte a *solicitar una cita*.`;
    }
    return buildChatbotWelcomeMessage(businessName, {
      runtimeEnabled: live,
      guestName: guestIdentity?.name || null,
    });
  }, [
    isServicesTemplate,
    surface?.welcomeMessage,
    businessName,
    live,
    guestIdentity?.name,
  ]);

  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const stored = loadChatHistory(comercioId);
    if (stored && stored.length > 0) {
      return refreshWelcomeInHistory(stored, welcome, {
        runtimeEnabled: live,
      }) as ChatMessage[];
    }
    // Fresh thread — onboarding sequence fills messages with typing.
    return [];
  });
  const onboardingRanRef = useRef(false);
  const menuPromptSentRef = useRef(false);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [replyTo, setReplyTo] = useState<ChatReplyRef | null>(null);
  const [phoneAction, setPhoneAction] = useState<ChatPhoneAction | null>(null);
  const [mediaLightbox, setMediaLightbox] =
    useState<ChatMediaLightboxState>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [catalogSheetOpen, setCatalogSheetOpen] = useState(false);
  const [spaDetailsCard, setSpaDetailsCard] =
    useState<ChatProductCardData | null>(null);
  const [catalogSheetCategoryId, setCatalogSheetCategoryId] = useState<
    string | null
  >(null);
  // Latest reply target for async send paths (voice/file await network first).
  const replyToRef = useRef<ChatReplyRef | null>(null);
  replyToRef.current = replyTo;
  const [declinedComplements, setDeclinedComplements] = useState(false);
  const [complementsShownCount, setComplementsShownCount] = useState(0);
  /** Pending combinación / attribute ask — completed without re-search. */
  const [pendingConfiguration, setPendingConfiguration] =
    useState<PendingChatConfiguration | null>(null);
  const pendingConfigurationRef = useRef<PendingChatConfiguration | null>(null);
  pendingConfigurationRef.current = pendingConfiguration;
  /** Merchant is actively handling — skip expecting Gemini replies; speeds feed. */
  const [humanSupervisionActive, setHumanSupervisionActive] = useState(false);
  /** Staff is typing (from presence / feed). */
  const [peerTyping, setPeerTyping] = useState(false);
  const [staffLastReadSeq, setStaffLastReadSeq] = useState(0);
  const typingIdleRef = useRef<number | null>(null);
  const lastTypingSentRef = useRef(0);
  /** Merchant archived the thread — lock composer like WhatsApp until reopen. */
  const [supervisionClosed, setSupervisionClosed] = useState(false);
  /** Watch feed after server created a supervised conversation (idle takeover). */
  const [supervisionWatchActive, setSupervisionWatchActive] = useState(false);
  const supervisionAfterSeqRef = useRef(loadSupervisionAfterSeq(comercioId));
  const supervisionSeenIdsRef = useRef<Set<string>>(new Set());
  const supervisionFeedTokenRef = useRef<string | null>(
    loadSupervisionFeedToken(comercioId),
  );
  const supervisionConversationIdRef = useRef<string | null>(null);
  const supervisionFeedTickRef = useRef<(() => void) | null>(null);
  const welcomeSyncedRef = useRef(false);
  /** Soft identity ask was shown; next user reply may carry name/phone. */
  const identityAwaitingRef = useRef(false);
  const identitySyncedLabelRef = useRef<string | null>(null);
  /** Coalesce close-sale when several proposals confirm in a short burst. */
  const closeSaleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeSaleBatchRef = useRef<{
    productIds: string[];
    labels: string[];
  }>({ productIds: [], labels: [] });
  const [draft, setDraft] = useState('');

  const [appointmentSeedHint, setAppointmentSeedHint] = useState(false);
  // Spa public menu → "Solicitar cita" prefill (sessionStorage seed).
  useEffect(() => {
    if (!isServicesTemplate || !comercioId) return;
    try {
      const key = `elmenuxfa:chat-appt-seed:${comercioId}`;
      const seed = window.sessionStorage.getItem(key);
      if (!seed) return;
      window.sessionStorage.removeItem(key);
      setDraft((prev) => prev || seed);
      setAppointmentSeedHint(true);
    } catch {
      /* ignore */
    }
  }, [isServicesTemplate, comercioId]);
  const [isTyping, setIsTyping] = useState(false);
  /** Draft queued with Enter/Send while the assistant was still typing. */
  const [pendingSendText, setPendingSendText] = useState<string | null>(null);
  const pendingSendRef = useRef<string | null>(null);
  /** Mic recording in progress (hides suggested replies). */
  const [recording, setRecording] = useState(false);
  const [composerFocusTick, setComposerFocusTick] = useState(0);
  const [errorText, setErrorText] = useState<string | null>(null);
  /** AbortControllers for in-flight voice/image uploads keyed by message id. */
  const uploadAbortRef = useRef(new Map<string, AbortController>());
  const uploadProgressTimersRef = useRef(new Map<string, number>());

  const clearUploadProgressTimer = useCallback((messageId: string) => {
    const t = uploadProgressTimersRef.current.get(messageId);
    if (t) window.clearTimeout(t);
    uploadProgressTimersRef.current.delete(messageId);
  }, []);

  const startUploadProgress = useCallback(
    (messageId: string) => {
      clearUploadProgressTimer(messageId);
      let p = 0.14;
      const tick = () => {
        p = Math.min(0.9, p + 0.035 + Math.random() * 0.045);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, uploadProgress: p } : m,
          ),
        );
        if (p < 0.9) {
          uploadProgressTimersRef.current.set(
            messageId,
            window.setTimeout(tick, 160 + Math.floor(Math.random() * 80)),
          );
        }
      };
      uploadProgressTimersRef.current.set(
        messageId,
        window.setTimeout(tick, 90),
      );
    },
    [clearUploadProgressTimer],
  );

  const cancelUpload = useCallback(
    (message: ChatMessage) => {
      const ac = uploadAbortRef.current.get(message.id);
      ac?.abort();
      uploadAbortRef.current.delete(message.id);
      clearUploadProgressTimer(message.id);
      setMessages((prev) => prev.filter((m) => m.id !== message.id));
      setIsTyping(false);
      setErrorText(null);
    },
    [clearUploadProgressTimer],
  );
  const [cartBusy, setCartBusy] = useState(false);
  const [appointmentSubmitBusyId, setAppointmentSubmitBusyId] = useState<
    string | null
  >(null);
  const [soundsEnabled, setSoundsEnabled] = useState(true);
  const playedReceiveIdsRef = useRef<Set<string>>(new Set());
  /** One receive cue per completed assistant turn (tools may take many rounds). */
  const receiveTurnLockRef = useRef(false);
  /** Active quick-reply context id — stale chips are ignored on pick. */
  const quickReplyContextIdRef = useRef<string | null>(null);
  const regionId = useId();
  const frameRef = useRef<HTMLElement | null>(null);
  // Stable first paint — avoid an empty style flash before visualViewport sync.
  const [frameStyle, setFrameStyle] = useState<CSSProperties>({
    position: 'fixed',
    inset: 0,
    width: '100%',
    height: '100dvh',
    maxHeight: '100dvh',
  });

  useEffect(() => {
    setSoundsEnabled(isChatSoundsEnabled());
  }, []);

  // Mobile keyboard: pin the shell to the *visual* viewport box.
  // Android Chrome often raises visualViewport.offsetTop when focusing an
  // in-bubble input. If we keep top:0 + height:vv.height, the composer sits
  // mid-layout and a white gap appears between composer and keyboard (exactly
  // the screenshot bug). Matching left/top/width/height to the visual viewport
  // fills the visible area; body lock keeps the document from panning.
  useEffect(() => {
    let embedded = false;
    try {
      embedded = window.self !== window.top;
    } catch {
      embedded = true;
    }

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyPosition = body.style.position;
    const prevBodyWidth = body.style.width;
    const prevBodyTop = body.style.top;
    const prevBodyLeft = body.style.left;
    const prevBodyRight = body.style.right;
    const prevBodyOverscroll = body.style.overscrollBehavior;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevHtmlBg = html.style.backgroundColor;
    const prevBodyBg = body.style.backgroundColor;
    const scrollY = window.scrollY || window.pageYOffset || 0;

    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';
    body.style.position = 'fixed';
    body.style.width = '100%';
    body.style.left = '0';
    body.style.right = '0';
    body.style.top = `-${scrollY}px`;
    // Avoid a white flash if the browser briefly shows document behind the shell.
    const chatBg =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--chat-bg')
        .trim() || '#efeae2';
    html.style.backgroundColor = chatBg;
    body.style.backgroundColor = chatBg;

    const pinDocumentScroll = () => {
      if (window.scrollY !== 0 || window.pageXOffset !== 0) {
        window.scrollTo(0, 0);
      }
      if (html.scrollTop !== 0) html.scrollTop = 0;
      if (body.scrollTop !== 0) body.scrollTop = 0;
    };

    const isInsideChatScroller = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      return Boolean(
        target.closest(
          '[data-chat-message-scroll], [data-chat-composer], [data-chat-catalog-sheet]',
        ),
      );
    };

    const blockPageTouchMove = (e: TouchEvent) => {
      if (isInsideChatScroller(e.target)) return;
      e.preventDefault();
    };

    const sync = () => {
      if (embedded) {
        setFrameStyle({
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100%',
          maxHeight: '100%',
        });
        return;
      }
      const vv = window.visualViewport;
      if (!vv) {
        setFrameStyle({
          position: 'fixed',
          inset: 0,
          width: '100%',
          height: '100dvh',
          maxHeight: '100dvh',
        });
        return;
      }
      pinDocumentScroll();
      const w = Math.max(1, Math.round(vv.width));
      const h = Math.max(1, Math.round(vv.height));
      const left = Math.round(vv.offsetLeft);
      const top = Math.round(vv.offsetTop);
      setFrameStyle({
        position: 'fixed',
        left: `${left}px`,
        top: `${top}px`,
        width: `${w}px`,
        height: `${h}px`,
        maxHeight: `${h}px`,
      });
    };
    sync();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    window.addEventListener('scroll', pinDocumentScroll, { passive: true });
    // Re-sync after focus: Android finishes keyboard + offsetTop after focusin.
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      if (
        t.tagName !== 'INPUT' &&
        t.tagName !== 'TEXTAREA' &&
        t.tagName !== 'SELECT' &&
        !t.isContentEditable
      ) {
        return;
      }
      if (!frameRef.current?.contains(t)) return;
      pinDocumentScroll();
      sync();
      window.setTimeout(() => {
        pinDocumentScroll();
        sync();
      }, 50);
      window.setTimeout(() => {
        pinDocumentScroll();
        sync();
      }, 300);
    };
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('touchmove', blockPageTouchMove, {
      passive: false,
    });
    return () => {
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
      window.removeEventListener('scroll', pinDocumentScroll);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('touchmove', blockPageTouchMove);
      html.style.overflow = prevHtmlOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      html.style.backgroundColor = prevHtmlBg;
      body.style.overflow = prevBodyOverflow;
      body.style.overscrollBehavior = prevBodyOverscroll;
      body.style.position = prevBodyPosition;
      body.style.width = prevBodyWidth;
      body.style.top = prevBodyTop;
      body.style.left = prevBodyLeft;
      body.style.right = prevBodyRight;
      body.style.backgroundColor = prevBodyBg;
      window.scrollTo(0, scrollY);
    };
  }, []);

  // Mark history as already "heard" so remount / menu↔chat never replays cues.
  useEffect(() => {
    for (const m of messages) {
      if (m.role === 'assistant') playedReceiveIdsRef.current.add(m.id);
    }
    // Intentionally once on mount for this conversation instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const playAssistantReceivedOnce = useCallback((msg: ChatMessage) => {
    if (msg.role !== 'assistant' || msg.isWelcome) return;
    if (playedReceiveIdsRef.current.has(msg.id)) return;
    if (receiveTurnLockRef.current) {
      playedReceiveIdsRef.current.add(msg.id);
      return;
    }
    playedReceiveIdsRef.current.add(msg.id);
    receiveTurnLockRef.current = true;
    playChatSound('messageReceived');
    // Unlock on next macrotask so a single turn cannot double-fire if two
    // assistant bubbles are appended in the same completion path.
    window.setTimeout(() => {
      receiveTurnLockRef.current = false;
    }, 0);
  }, []);

  useEffect(() => {
    if (!probeServerAuth || !comercioId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(
          `/api/chat/${encodeURIComponent(comercioId)}`,
          { method: 'GET' },
        );
        const data = (await res.json().catch(() => null)) as {
          authorized?: boolean;
          reason?: string | null;
          assistantSurface?: ChatAssistantViewProps['assistantSurface'];
        } | null;
        if (cancelled) return;
        setServerAuthorized(Boolean(data?.authorized));
        setAuthReason(data?.reason ?? null);
        if (data?.assistantSurface) {
          setSurface(data.assistantSurface);
        }
      } catch {
        if (!cancelled) {
          setServerAuthorized(false);
          setAuthReason('status_unreachable');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [probeServerAuth, comercioId]);

  // Local/E2E only: allow dual-browser tests to enable the staff feed watcher
  // without depending on a fragile composer type()+Enter against React state.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const e2e = (process.env.NEXT_PUBLIC_CHAT_SUPERVISION_E2E_BEARER || '').trim();
    if (!e2e) return;
    const w = window as Window & {
      __elmenuxfaSupervisionE2E?: {
        forceWatch: () => void;
        setSession: (sessionId: string) => void;
        ingestStaff: (
          rows: Array<{ id: string; seq?: number; role: string; body: string }>,
        ) => number;
      };
    };
    w.__elmenuxfaSupervisionE2E = {
      forceWatch: () => {
        // Feed effect requires live=true; probe may still be pending in tests.
        setServerAuthorized(true);
        setSupervisionWatchActive(true);
        setHumanSupervisionActive(true);
      },
      setSession: (sessionId: string) => {
        if (!sessionId.trim()) return;
        saveChatSessionId(comercioId, sessionId.trim());
      },
      /** Merge staff/system feed rows into the transcript (sync via messagesRef). */
      ingestStaff: (
        rows: Array<{ id: string; seq?: number; role: string; body: string }>,
      ) => {
        // Clear seen set so a prior feed tick that recorded IDs without a
        // durable UI commit cannot block E2E ingest.
        supervisionSeenIdsRef.current = new Set();
        const prev = messagesRef.current;
        const existingBodies = new Set(
          prev.map((m) => String(m.text || '').trim()),
        );
        const next = [...prev];
        let merged = 0;
        for (const m of rows) {
          if (m.role !== 'staff' && m.role !== 'system') continue;
          const body = String(m.body || '').trim();
          if (!body || existingBodies.has(body)) continue;
          if (supervisionSeenIdsRef.current.has(m.id)) continue;
          supervisionSeenIdsRef.current.add(m.id);
          existingBodies.add(body);
          next.push(
            createMessage(m.role === 'system' ? 'system' : 'assistant', body, {
              senderLabel: m.role === 'staff' ? 'Restaurante' : undefined,
            }),
          );
          merged += 1;
          supervisionAfterSeqRef.current = Math.max(
            supervisionAfterSeqRef.current,
            Number(m.seq || 0),
          );
        }
        messagesRef.current = next;
        setMessages(next);
        (
          window as Window & {
            __elmenuxfaSupervisionE2ELastMerge?: number;
          }
        ).__elmenuxfaSupervisionE2ELastMerge = next.length;
        return merged;
      },
    };
    return () => {
      delete w.__elmenuxfaSupervisionE2E;
    };
  }, [comercioId]);

  useEffect(() => {
    saveChatHistory(comercioId, messages);
  }, [comercioId, messages]);

  useEffect(() => {
    setMessages(
      (prev) =>
        refreshWelcomeInHistory(prev, welcome, {
          runtimeEnabled: live,
        }) as ChatMessage[],
    );
  }, [welcome, live]);

  // Categories attach to the “¿qué te provoca?” prompt — not the first hello.
  useEffect(() => {
    const categories = welcomeCategories(effectiveCatalog);
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.isMenuPrompt);
      if (idx < 0) return prev;
      if (sameCategoryIds(prev[idx].catalogCategories, categories)) return prev;
      const next = prev.slice();
      next[idx] = { ...next[idx], catalogCategories: categories };
      return next;
    });
  }, [effectiveCatalog]);

  // Rebuild category product carousels after reload (history used to drop them).
  useEffect(() => {
    if (!effectiveCatalog) return;
    setMessages((prev) => {
      let changed = false;
      const next = prev.map((m) => {
        let categoryId = m.catalogCategoryId || null;
        if (!categoryId) {
          const match =
            /^(?:Estas son las opciones de|Te muestro)\s+(.+?)[:.]?\s*$/i.exec(
              (m.text || '').trim(),
            );
          if (match) {
            const wanted = match[1].trim().toLowerCase();
            const hit = effectiveCatalog.categories.find(
              (c) => c.name.trim().toLowerCase() === wanted,
            );
            categoryId = hit?.id || null;
          }
        }
        if (!categoryId) return m;
        const cards = productsInCategory(effectiveCatalog, categoryId)
          .slice(0, CHAT_CATALOG_PAGE_SIZE)
          .map(toChatProductCard);
        const sameLen = (m.catalogProducts || []).length === cards.length;
        const sameIds =
          sameLen &&
          cards.every(
            (card, i) => m.catalogProducts?.[i]?.product_id === card.product_id,
          );
        if (m.catalogCategoryId === categoryId && sameIds) return m;
        changed = true;
        return {
          ...m,
          catalogCategoryId: categoryId,
          catalogProducts: cards,
        };
      });
      return changed ? next : prev;
    });
  }, [effectiveCatalog]);

  useEffect(() => {
    writeChatLastActive(comercioId);
  }, [comercioId, messages.length]);

  // Resume feed watch after reload when a feed token was already issued.
  useEffect(() => {
    if (!live) return;
    const token =
      supervisionFeedTokenRef.current || loadSupervisionFeedToken(comercioId);
    if (!token) return;
    supervisionFeedTokenRef.current = token;
    supervisionAfterSeqRef.current = Math.max(
      supervisionAfterSeqRef.current,
      loadSupervisionAfterSeq(comercioId),
    );
    setSupervisionWatchActive(true);
  }, [live, comercioId]);

  // Staff/system via session-scoped REST after a conversation exists.
  // Faster cadence only while a human is (or may be) attending — target ~1–2s
  // delivery under controlled network; idle AI watch stays sparse (not 1–5s spam).
  useEffect(() => {
    if (!supervisionWatchActive || !live) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const sid = ensureChatSessionId(comercioId);
        const token = supervisionFeedTokenRef.current;
        const qs = new URLSearchParams({
          afterSeq: String(supervisionAfterSeqRef.current),
        });
        // Prefer HMAC feed token in header; sessionId query is legacy fallback.
        if (!token) qs.set('sessionId', sid);
        const res = await fetch(
          `/api/chat/${encodeURIComponent(comercioId)}/supervision-feed?${qs}`,
          {
            cache: 'no-store',
            headers: token
              ? { 'X-Chat-Supervision-Feed-Token': token }
              : undefined,
          },
        );
        if (res.status === 401) {
          // Expired/invalid HMAC — remint without putting sessionId on GET.
          supervisionFeedTokenRef.current = null;
          clearSupervisionFeedToken(comercioId);
          try {
            const remint = await fetch(
              `/api/chat/${encodeURIComponent(comercioId)}/supervision-feed`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId: sid }),
                cache: 'no-store',
              },
            );
            const reminted = (await remint.json().catch(() => null)) as {
              feedToken?: string | null;
            } | null;
            if (reminted?.feedToken) {
              supervisionFeedTokenRef.current = reminted.feedToken;
              saveSupervisionFeedToken(comercioId, reminted.feedToken);
            }
          } catch {
            /* ignore */
          }
          return;
        }
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as {
          conversation?: { status?: string } | null;
          messages?: Array<{
            id: string;
            seq: number;
            role: string;
            body: string;
            payload?: Record<string, unknown> | null;
          }>;
          peerTyping?: boolean;
          staffLastReadSeq?: number;
        } | null;
        if (cancelled || !data) return;
        if (typeof data.peerTyping === 'boolean') {
          setPeerTyping(data.peerTyping);
        }
        if (
          typeof data.staffLastReadSeq === 'number' &&
          Number.isFinite(data.staffLastReadSeq)
        ) {
          setStaffLastReadSeq(data.staffLastReadSeq);
        }
        const status = data.conversation?.status;
        if (status === 'human_handling' || status === 'needs_attention') {
          setHumanSupervisionActive(true);
          setSupervisionClosed(false);
        } else if (status === 'closed') {
          setHumanSupervisionActive(false);
          setSupervisionClosed(true);
        } else if (status === 'ai_handling') {
          setHumanSupervisionActive(false);
          setSupervisionClosed(false);
        }
        const incoming = (data.messages || []).filter(
          (m) => m.role === 'staff' || m.role === 'system',
        );
        if (!incoming.length) return;
        setMessages((prev) => {
          const next = [...prev];
          for (const m of incoming) {
            if ((m.seq || 0) <= supervisionAfterSeqRef.current) continue;
            if (supervisionSeenIdsRef.current.has(m.id)) continue;
            supervisionSeenIdsRef.current.add(m.id);
            const rich = chatRichFieldsFromPayload(m.payload);
            next.push(
              createMessage(
                m.role === 'system' ? 'system' : 'assistant',
                m.body,
                {
                  id: m.id,
                  senderLabel:
                    m.role === 'staff' ? 'Restaurante' : undefined,
                  ...rich,
                },
              ),
            );
            supervisionAfterSeqRef.current = Math.max(
              supervisionAfterSeqRef.current,
              m.seq || 0,
            );
            saveSupervisionAfterSeq(comercioId, supervisionAfterSeqRef.current);
          }
          return next;
        });
      } catch {
        /* ignore */
      }
    };
    supervisionFeedTickRef.current = () => {
      void tick();
    };
    void tick();
    const onVis = () => {
      if (document.visibilityState === 'visible') void tick();
    };
    document.addEventListener('visibilitychange', onVis);
    const intervalMs = humanSupervisionActive ? 1500 : 8000;
    const id = window.setInterval(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      supervisionFeedTickRef.current = null;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [supervisionWatchActive, live, comercioId, humanSupervisionActive]);

  // Realtime broadcast hint → authorized REST feed (bodies never on the wire).
  useEffect(() => {
    if (!supervisionWatchActive || !live) return;
    const conversationId = supervisionConversationIdRef.current;
    if (!conversationId) return;
    const sb = getAnonRealtimeSupabase();
    if (!sb) return;
    const channel = sb
      .channel(commerceChatChannelName(comercioId))
      .on('broadcast', { event: 'chat' }, (msg) => {
        const payload = (msg?.payload || {}) as {
          conversationId?: string;
          type?: string;
          party?: string;
          typing?: boolean;
          staffLastReadSeq?: number;
          messageId?: string;
          clientMessageId?: string;
          reactions?: Array<{ emoji: string; party: string; at: number }>;
        };
        if (
          payload.conversationId &&
          payload.conversationId !== conversationId
        ) {
          return;
        }
        if (payload.type === 'presence') {
          if (payload.party === 'staff' && typeof payload.typing === 'boolean') {
            setPeerTyping(payload.typing);
          }
          if (
            typeof payload.staffLastReadSeq === 'number' &&
            Number.isFinite(payload.staffLastReadSeq)
          ) {
            setStaffLastReadSeq(payload.staffLastReadSeq);
          }
        }
        if (
          payload.type === 'reaction' &&
          payload.messageId &&
          Array.isArray(payload.reactions)
        ) {
          const mid = payload.messageId;
          const clientMid = payload.clientMessageId || null;
          const reactions = payload.reactions as ChatMessage['reactions'];
          setMessages((prev) =>
            prev.map((m) =>
              m.id === mid || (clientMid && m.id === clientMid)
                ? { ...m, reactions }
                : m,
            ),
          );
        }
        supervisionFeedTickRef.current?.();
      })
      .subscribe();
    return () => {
      void sb.removeChannel(channel);
    };
  }, [supervisionWatchActive, live, comercioId]);

  const resetConversation = useCallback(() => {
    clearChatHistory(comercioId);
    rotateChatSessionId(comercioId);
    setHumanSupervisionActive(false);
    setSupervisionClosed(false);
    setSupervisionWatchActive(false);
    supervisionAfterSeqRef.current = 0;
    supervisionSeenIdsRef.current = new Set();
    supervisionFeedTokenRef.current = null;
    supervisionConversationIdRef.current = null;
    welcomeSyncedRef.current = false;
    clearSupervisionFeedToken(comercioId);
    setMessages([
      createMessage('assistant', welcome, {
        demo: !live,
        isWelcome: true,
        catalogCategories: welcomeCategories(effectiveCatalog),
      }),
    ]);
    setConfirmedProposalIds(new Set());
    setErrorText(null);
    setDraft('');
    setReplyTo(null);
    setCatalogSheetOpen(false);
    setCatalogSheetCategoryId(null);
    setDeclinedComplements(false);
    setComplementsShownCount(0);
  }, [comercioId, welcome, live, effectiveCatalog]);

  const openCatalogSheet = useCallback((categoryId?: string | null) => {
    setCatalogSheetCategoryId(categoryId ?? null);
    setCatalogSheetOpen(true);
  }, []);

  const sendConsumerPresence = useCallback(
    async (input: { typing?: boolean; readUpToSeq?: number }) => {
      const token = supervisionFeedTokenRef.current;
      if (!token || !live) return;
      try {
        await fetch(
          `/api/chat/${encodeURIComponent(comercioId)}/presence`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Chat-Supervision-Feed-Token': token,
            },
            body: JSON.stringify(input),
            cache: 'no-store',
          },
        );
      } catch {
        /* presence best-effort */
      }
    },
    [comercioId, live],
  );

  const onConsumerTypingActivity = useCallback(() => {
    if (!humanSupervisionActive) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current > 1600) {
      lastTypingSentRef.current = now;
      void sendConsumerPresence({ typing: true });
    }
    if (typingIdleRef.current) window.clearTimeout(typingIdleRef.current);
    typingIdleRef.current = window.setTimeout(() => {
      void sendConsumerPresence({ typing: false });
    }, 2800);
  }, [humanSupervisionActive, sendConsumerPresence]);

  const reactToMessage = useCallback(
    async (message: ChatMessage, emoji: string) => {
      const party = 'consumer' as const;
      const prevSnapshot = message.reactions || [];
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== message.id) return m;
          const prevReactions = m.reactions || [];
          const without = prevReactions.filter((r) => r.party !== party);
          const existing = prevReactions.find(
            (r) => r.party === party && r.emoji === emoji,
          );
          const next = existing
            ? without
            : [...without, { emoji, party, at: Date.now() }];
          return { ...m, reactions: next };
        }),
      );
      const token = supervisionFeedTokenRef.current;
      if (!token || !live) return;
      try {
        const res = await fetch(
          `/api/chat/${encodeURIComponent(comercioId)}/react`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Chat-Supervision-Feed-Token': token,
            },
            body: JSON.stringify({ messageId: message.id, emoji }),
            cache: 'no-store',
          },
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          reactions?: ChatMessage['reactions'];
        } | null;
        if (!res.ok || !data?.ok) {
          // Roll back optimistic toggle when the server rejected the react.
          setMessages((prev) =>
            prev.map((m) =>
              m.id === message.id ? { ...m, reactions: prevSnapshot } : m,
            ),
          );
          return;
        }
        if (Array.isArray(data.reactions)) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === message.id
                ? { ...m, reactions: data.reactions }
                : m,
            ),
          );
        }
      } catch {
        /* keep optimistic local state if the network blips */
      }
    },
    [comercioId, live],
  );

  // Blue ticks when staff has read up to a seq (human mode).
  useEffect(() => {
    if (!humanSupervisionActive || staffLastReadSeq <= 0) return;
    setMessages((prev) =>
      prev.map((m) => {
        if (m.role !== 'user') return m;
        // Local ids have no seq — treat delivered/sent as read once staff is caught up.
        if (m.deliveryStatus === 'read') return m;
        if (m.deliveryStatus === 'delivered' || m.deliveryStatus === 'sent') {
          return { ...m, deliveryStatus: 'read' as const };
        }
        return m;
      }),
    );
  }, [staffLastReadSeq, humanSupervisionActive]);

  const currentConsumerLabel = useCallback((): string | null => {
    return buildConsumerLabel(readChatConsumerIdentity(comercioId) || {});
  }, [comercioId]);

  const syncConsumerLabelToServer = useCallback(
    (label: string | null) => {
      const trimmed = (label || '').trim();
      if (!trimmed || identitySyncedLabelRef.current === trimmed) return;
      identitySyncedLabelRef.current = trimmed;
      void (async () => {
        try {
          const sessionId = ensureChatSessionId(comercioId);
          const token = supervisionFeedTokenRef.current;
          await fetch(
            `/api/chat/${encodeURIComponent(comercioId)}/presence`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token
                  ? { 'X-Chat-Supervision-Feed-Token': token }
                  : {}),
              },
              body: JSON.stringify({
                sessionId,
                consumerLabel: trimmed,
              }),
              cache: 'no-store',
            },
          );
        } catch {
          /* optional */
        }
      })();
    },
    [comercioId],
  );

  const appendAssistantLocal = useCallback(
    (msg: ChatMessage) => {
      setMessages((prev) => [...prev, msg]);
      playAssistantReceivedOnce(msg);
      void syncLocalSupervisionTurn({
        comercioId,
        businessName,
        refs: {
          feedTokenRef: supervisionFeedTokenRef,
          conversationIdRef: supervisionConversationIdRef,
        },
        assistant: msg,
        consumerLabel: currentConsumerLabel(),
        onWatch: () => setSupervisionWatchActive(true),
      });
    },
    [comercioId, businessName, currentConsumerLabel, playAssistantReceivedOnce],
  );

  /**
   * Inject soft identity ask into the thread when needed.
   * Anchored to message history (isIdentityAsk) — never mark asked without a bubble.
   */
  const ensureIdentityAskInThread = useCallback(
    (prev: ChatMessage[]): { next: ChatMessage[]; ask: ChatMessage | null } => {
      const identity = readChatConsumerIdentity(comercioId);
      if (!needsIdentityCapture(identity)) {
        return { next: prev, ask: null };
      }
      if (prev.some((m) => m.isIdentityAsk)) {
        identityAwaitingRef.current = true;
        return { next: prev, ask: null };
      }
      const ask = createMessage('assistant', buildIdentityAskText(), {
        isIdentityAsk: true,
      });
      identityAwaitingRef.current = true;
      writeChatConsumerIdentity(comercioId, {
        askedAt: new Date().toISOString(),
      });
      return { next: [...prev, ask], ask };
    },
    [comercioId],
  );

  const sendMenuPrompt = useCallback(
    async (guestName?: string | null) => {
      if (menuPromptSentRef.current) return;
      if (messagesRef.current.some((m) => m.isMenuPrompt)) {
        menuPromptSentRef.current = true;
        return;
      }
      menuPromptSentRef.current = true;
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const promptText = isServicesTemplate
        ? buildServicesMenuPrompt(guestName)
        : buildWhatDoYouFeelLike(guestName);
      const prompt = createMessage('assistant', promptText, {
        isMenuPrompt: true,
        catalogCategories: welcomeCategories(effectiveCatalog),
      });
      appendAssistantLocal(prompt);
      setIsTyping(false);
    },
    [appendAssistantLocal, effectiveCatalog, isServicesTemplate],
  );

  // Spa surface / welcome can resolve after first paint — reopen the onboarding gate.
  useEffect(() => {
    onboardingRanRef.current = false;
  }, [comercioId, isServicesTemplate, welcome]);

  /**
   * First open: typing + 2–3 brief natural bubbles (hello → identity → voice note).
   * Return visit after idle/order: typing + contextual greeting.
   * WA/inbox handoff: continue with transferred order context (no cold start).
   */
  useEffect(() => {
    if (onboardingRanRef.current) return;
    onboardingRanRef.current = true;
    let cancelled = false;
    let settled = false;

    const existing = readChatConsumerIdentity(comercioId);
    const knownLabel = buildConsumerLabel(existing || {});
    if (knownLabel) syncConsumerLabelToServer(knownLabel);

    const resolveHandoffContext = async (): Promise<ConversationContext | null> => {
      const stored = loadCommerceHandoffContext(comercioId);
      const code =
        typeof window !== 'undefined'
          ? readHandoffCodeFromLocation(window.location.search, window.location.hash)
          : null;
      if (!code) {
        // Direct public entry without code — never inherit another user's handoff.
        return null;
      }
      const peeked = await peekOrConsumeHandoff({
        code,
        destination: 'commerce_chatbot',
        action: 'peek',
      });
      scrubHandoffCodeFromUrl();
      if (!peeked.ok) return stored;
      const payload = peeked.payload;
      // Fail closed across shops.
      const boundId = payload.comercioId || payload.candidateComercioId;
      if (boundId && boundId !== comercioId) return null;
      const merged: ConversationContext = {
        ...payload,
        profile: 'commerce',
        comercioId,
        businessNameDraft: payload.businessNameDraft || businessName,
        source: payload.source || 'wa_restaurant_inbox',
      };
      saveCommerceHandoffContext(comercioId, merged);
      // Consume once we successfully bind context to this shop session.
      void peekOrConsumeHandoff({
        code,
        destination: 'commerce_chatbot',
        action: 'consume',
      });
      return merged;
    };

    const run = async () => {
      const handoffCtx = await resolveHandoffContext();
      if (cancelled) return;

      // Spa: stale restaurant / partial history without the Spa welcome → cold start.
      if (
        isServicesTemplate &&
        !handoffCtx &&
        messagesRef.current.length > 0 &&
        !messagesRef.current.some(
          (m) => m.isWelcome && (m.text || '').trim() === welcome.trim(),
        )
      ) {
        clearChatHistory(comercioId);
        rotateChatSessionId(comercioId);
        supervisionFeedTokenRef.current = null;
        supervisionAfterSeqRef.current = 0;
        supervisionConversationIdRef.current = null;
        supervisionSeenIdsRef.current = new Set();
        menuPromptSentRef.current = false;
        messagesRef.current = [];
        setMessages([]);
      }

      const hasHistory = messagesRef.current.length > 0;
      const afterOrder = consumeChatAfterOrder(comercioId);
      const lastActive = readChatLastActive(comercioId);
      const idleMs = lastActive ? Date.now() - lastActive : 0;
      const needsReturn =
        hasHistory &&
        (afterOrder || idleMs >= RETURN_GREETING_IDLE_MS);

      if (needsReturn && !handoffCtx) {
        setIsTyping(true);
        await sleep(humanLocalReplyMs());
        if (cancelled) return;
        const greet = createMessage(
          'assistant',
          buildReturnGreeting({
            businessName,
            guestName: existing?.name,
            idleMinutes: Math.round(idleMs / 60000),
            afterOrder,
          }),
        );
        appendAssistantLocal(greet);
        setIsTyping(false);
        writeChatLastActive(comercioId);
        settled = true;
        return;
      }

      if (hasHistory && !handoffCtx) {
        // Existing short session — don't re-run first-open sequence.
        if (messagesRef.current.some((m) => m.isMenuPrompt)) {
          menuPromptSentRef.current = true;
        }
        if (messagesRef.current.some((m) => m.isIdentityAsk)) {
          identityAwaitingRef.current = needsIdentityCapture(existing);
        }
        settled = true;
        return;
      }

      // —— Handoff. Same topic keeps the open chat; a different question starts a new one. ——
      if (handoffCtx && (handoffCtx.items?.length || handoffCtx.summary || handoffCtx.transcriptExcerpt || handoffCtx.conversationHint)) {
        const incoming = [
          handoffCtx.summary,
          handoffCtx.conversationHint,
          handoffCtx.transcriptExcerpt,
          handoffCtx.query,
          handoffCtx.pendingOperation,
          ...(handoffCtx.items || []).map((it) => it.name),
        ]
          .filter(Boolean)
          .join(' ');
        const history = messagesRef.current;
        const sameTopic =
          history.length === 0 ||
          conversationContinues({
            recentTexts: history.map((m) => m.text || ''),
            incoming,
          });
        if (!sameTopic) {
          clearChatHistory(comercioId);
          rotateChatSessionId(comercioId);
          supervisionFeedTokenRef.current = null;
          supervisionAfterSeqRef.current = 0;
          supervisionConversationIdRef.current = null;
          supervisionSeenIdsRef.current = new Set();
          messagesRef.current = [];
          setMessages([]);
        }
        setIsTyping(true);
        await sleep(humanTypingMinMs(40));
        if (cancelled) return;
        const greetText = buildCommerceHandoffGreeting({
          ...handoffCtx,
          businessNameDraft: handoffCtx.businessNameDraft || businessName,
        });
        const hello = createMessage('assistant', greetText, {
          demo: !live,
          isWelcome: true,
        });
        appendAssistantLocal(hello);
        setIsTyping(false);
        // Prefill composer with a natural follow-up if open question missing.
        if (handoffCtx.items?.length) {
          const summaryLine = handoffCtx.items
            .map((it) => `${it.qty && it.qty > 1 ? `${it.qty} ` : ''}${it.name}`)
            .join(', ');
          setDraft((prev) => prev || `Quiero ${summaryLine}`);
        }
        writeChatLastActive(comercioId);
        settled = true;
        return;
      }

      // —— First open ——
      // Spa: slightly longer beats so the first turn doesn't feel like a dump.
      const beat = (base: number, span: number) =>
        base + Math.floor(Math.random() * span);
      setIsTyping(true);
      await sleep(
        humanTypingMinMs(isServicesTemplate ? 52 : 36),
      );
      if (cancelled) return;
      const helloText = isServicesTemplate
        ? welcome
        : buildOnboardingHello(businessName, existing?.name);
      const hello = createMessage('assistant', helloText, {
        demo: !live,
        isWelcome: true,
      });
      appendAssistantLocal(hello);
      setIsTyping(false);

      await sleep(
        isServicesTemplate ? beat(900, 350) : beat(520, 240),
      );
      if (cancelled) return;

      // Identity (name / WhatsApp) is deferred until cart confirm / checkout — not on first open.

      setIsTyping(true);
      await sleep(humanTypingMinMs(isServicesTemplate ? 48 : 70));
      if (cancelled) return;
      const script = isServicesTemplate
        ? buildSpaHelpVoiceScript(businessName)
        : buildHumanHelpVoiceScript(businessName);
      const voice = createMessage('assistant', '', {
        voiceTtsText: script,
        voiceDurationMs: estimateTtsDurationMs(script),
      });
      appendAssistantLocal(voice);
      setIsTyping(false);

      // Restaurant: always offer the menu. Spa: only if catalog component is enabled.
      if (spaCatalogEnabled) {
        await sleep(
          isServicesTemplate ? beat(850, 320) : beat(420, 180),
        );
        if (cancelled) return;
        await sendMenuPrompt(existing?.name);
      }

      writeChatLastActive(comercioId);
      settled = true;
    };

    void run();
    return () => {
      cancelled = true;
      // Strict Mode runs effect → cleanup → effect. Allow the second pass
      // when the first async pass never settled (otherwise welcome never shows).
      if (!settled) onboardingRanRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount / spa surface
  }, [comercioId, isServicesTemplate, welcome]);

  // Order completed divider (from in-chat checkout).
  useEffect(() => {
    if (!orderCompletedSignal) return;
    markChatAfterOrder(comercioId);
    const notice = createMessage('system', ORDER_COMPLETED_NOTICE);
    setMessages((prev) => {
      if (
        prev.some(
          (m) =>
            m.role === 'system' &&
            m.text === ORDER_COMPLETED_NOTICE &&
            Date.now() - m.createdAt < 10_000,
        )
      ) {
        return prev;
      }
      return [...prev, notice];
    });
    onOrderCompletedSignalConsumed?.();
  }, [orderCompletedSignal, comercioId, onOrderCompletedSignalConsumed]);

  /** Mirror deterministic UI turns so the merchant panel sees the same cards. */
  const mirrorLocalTurn = useCallback(
    (opts: {
      consumerText?: string;
      consumerMessageId?: string;
      consumerPayload?: Record<string, unknown>;
      assistant: ChatMessage;
    }) => {
      void (async () => {
        await syncLocalSupervisionTurn({
          comercioId,
          businessName,
          refs: {
            feedTokenRef: supervisionFeedTokenRef,
            conversationIdRef: supervisionConversationIdRef,
          },
          consumerText: opts.consumerText,
          consumerMessageId: opts.consumerMessageId,
          consumerPayload: opts.consumerPayload,
          consumerLabel: currentConsumerLabel(),
          assistant: opts.assistant,
          onWatch: () => {
            setSupervisionWatchActive(true);
          },
        });
        // Once a conversation exists, also mirror the welcome + categories.
        if (welcomeSyncedRef.current) return;
        const welcomeMsg = messagesRef.current.find((m) => m.isWelcome);
        if (!welcomeMsg?.catalogCategories?.length) return;
        if (!supervisionConversationIdRef.current) return;
        welcomeSyncedRef.current = true;
        await syncLocalSupervisionTurn({
          comercioId,
          businessName,
          refs: {
            feedTokenRef: supervisionFeedTokenRef,
            conversationIdRef: supervisionConversationIdRef,
          },
          consumerLabel: currentConsumerLabel(),
          assistant: welcomeMsg,
        });
      })();
    },
    [comercioId, businessName, currentConsumerLabel],
  );

  /** Deterministic (no Gemini): show the category's products as a carousel. */
  const buildCategoryMessage = useCallback(
    (categoryId: string): ChatMessage | null => {
      if (!effectiveCatalog) return null;
      const category = effectiveCatalog.categories.find((c) => c.id === categoryId);
      if (!category) return null;
      const items = productsInCategory(effectiveCatalog, categoryId);
      // Cap DOM size; the full list stays reachable through the sheet.
      const cards = items
        .slice(0, CHAT_CATALOG_PAGE_SIZE)
        .map(toChatProductCard);
      return createMessage(
        'assistant',
        cards.length > 0
          ? isServicesTemplate
            ? `Te muestro ${category.name}:`
            : `¡Claro! 🍕 Estas son las opciones de ${category.name}.`
          : isServicesTemplate
            ? `Por ahora no tengo servicios en ${category.name}.`
            : `Por ahora no tengo productos en ${category.name}.`,
        { catalogProducts: cards, catalogCategoryId: categoryId },
      );
    },
    [effectiveCatalog, isServicesTemplate],
  );

  const onSelectCategory = useCallback(
    (categoryId: string) => {
      const msg = buildCategoryMessage(categoryId);
      // Local catalog carousel — do not drop the tap while Gemini is typing.
      if (!msg) return;
      const categoryName =
        effectiveCatalog?.categories.find((c) => c.id === categoryId)?.name ||
        'categoría';
      setIsTyping(true);
      void (async () => {
        await sleep(humanLocalReplyMs());
        setMessages((prev) => [...prev, msg]);
        playAssistantReceivedOnce(msg);
        mirrorLocalTurn({
          consumerText: categoryName,
          consumerMessageId: `cat_${categoryId}_${msg.id}`,
          assistant: msg,
        });
        setIsTyping(false);
      })();
    },
    [
      buildCategoryMessage,
      playAssistantReceivedOnce,
      effectiveCatalog,
      mirrorLocalTurn,
    ],
  );

  /**
   * Deterministic answer for "ver menú / categorías / bebidas…" (no Gemini).
   * Still shows a short "escribiendo…" beat so it doesn't feel instant/robotic.
   * Returns true when the turn was fully handled locally.
   */
  const answerCatalogIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      const intent = matchCatalogIntent(text, effectiveCatalog);
      if (!intent || !effectiveCatalog) return false;
      const reply =
        intent.kind === 'category'
          ? buildCategoryMessage(intent.categoryId)
          : createMessage('assistant', 'Estas son nuestras categorías:', {
              catalogCategories: effectiveCatalog.categories,
            });
      if (!reply) return false;
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [
      effectiveCatalog,
      buildCategoryMessage,
      playAssistantReceivedOnce,
      mirrorLocalTurn,
    ],
  );

  /** Deterministic "dónde están / cómo llego" → WhatsApp-like location pin. */
  const answerLocationIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchLocationIntent(text)) return false;
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      if (!businessLocation) {
        const empty = createMessage(
          'assistant',
          'Todavía no tengo el pin GPS del local publicado. Puedes preguntar por WhatsApp o buscar el nombre del restaurante en Maps.',
        );
        setMessages((prev) => [...markLatestUserMessage(prev, 'read'), empty]);
        playAssistantReceivedOnce(empty);
        mirrorLocalTurn({
          consumerText: text,
          consumerMessageId,
          assistant: empty,
        });
        setIsTyping(false);
        return true;
      }
      const reply = createMessage(
        'assistant',
        businessLocation.address
          ? `Aquí tienes nuestra ubicación:\n${businessLocation.address}`
          : 'Aquí tienes nuestra ubicación:',
        {
          location: {
            lat: businessLocation.lat,
            lng: businessLocation.lng,
            label: businessLocation.label,
            kind: 'business',
            address: businessLocation.address,
            mapsUrl: businessLocation.mapsUrl,
            directionsUrl: businessLocation.directionsUrl,
          },
        },
      );
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [businessLocation, playAssistantReceivedOnce, mirrorLocalTurn],
  );

  /** Deterministic "cómo pago / métodos de pago" → payment methods card. */
  const answerPaymentIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchPaymentIntent(text)) return false;
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const focus = detectPaymentFaqFocus(text);
      if (focus.askComprobante && !focus.askCash && !focus.askPagoMovil) {
        const reply = createMessage(
          'assistant',
          buildComprobanteReplyText(Boolean(whatsappUrl)),
          paymentMethods.length
            ? {
                paymentMethods,
                cartActions:
                  cartCount > 0
                    ? [
                        {
                          type: 'open_checkout',
                          requires_confirmation: true,
                          proposal_id: `checkout_pay_${Date.now().toString(36)}`,
                          catalog_fingerprint: null,
                          label: 'Ir a pagar',
                        },
                      ]
                    : undefined,
              }
            : whatsappUrl
              ? {
                  contactCard: buildRestaurantContactCard({
                    whatsappUrl,
                    phoneDisplay: whatsappDisplay,
                    businessName,
                    avatarUrl: logoUrl,
                  }),
                }
              : undefined,
        );
        setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
        playAssistantReceivedOnce(reply);
        mirrorLocalTurn({
          consumerText: text,
          consumerMessageId,
          assistant: reply,
        });
        setIsTyping(false);
        return true;
      }
      if (paymentMethods.length === 0) {
        const empty = createMessage(
          'assistant',
          'Por ahora no tengo métodos de pago publicados. Puedes continuar en el checkout o preguntar al restaurante.',
          cartCount > 0 && onOpenCheckout
            ? {
                cartActions: [
                  {
                    type: 'open_checkout',
                    requires_confirmation: true,
                    proposal_id: `checkout_pay_${Date.now().toString(36)}`,
                    catalog_fingerprint: null,
                    label: 'Ir a pagar',
                  },
                ],
              }
            : undefined,
        );
        setMessages((prev) => [...markLatestUserMessage(prev, 'read'), empty]);
        playAssistantReceivedOnce(empty);
        mirrorLocalTurn({
          consumerText: text,
          consumerMessageId,
          assistant: empty,
        });
        setIsTyping(false);
        return true;
      }
      const faq = buildPaymentFaqReplyText(paymentMethods, {
        askCash: focus.askCash,
        askPagoMovil: focus.askPagoMovil || (!focus.askCash && /pago movil|bolivar/i.test(text)),
        rateLabel: exchangeRateLabel,
      });
      const reply = createMessage('assistant', faq, {
        paymentMethods,
        cartActions:
          cartCount > 0
            ? [
                {
                  type: 'open_checkout',
                  requires_confirmation: true,
                  proposal_id: `checkout_pay_${Date.now().toString(36)}`,
                  catalog_fingerprint: null,
                  label: 'Ir a pagar',
                },
              ]
            : undefined,
      });
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [
      paymentMethods,
      cartCount,
      onOpenCheckout,
      whatsappUrl,
      whatsappDisplay,
      businessName,
      logoUrl,
      exchangeRateLabel,
      playAssistantReceivedOnce,
      mirrorLocalTurn,
    ],
  );

  /** Deterministic "horario / ¿están abiertos?". */
  const answerHoursIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchHoursIntent(text)) return false;
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      if (!businessHours) {
        const empty = createMessage(
          'assistant',
          'Todavía no tengo el horario publicado. Puedes confirmar por WhatsApp con el local.',
          whatsappUrl
            ? {
                contactCard: buildRestaurantContactCard({
                  whatsappUrl,
                  phoneDisplay: whatsappDisplay,
                  businessName,
                  avatarUrl: logoUrl,
                }),
              }
            : undefined,
        );
        setMessages((prev) => [...markLatestUserMessage(prev, 'read'), empty]);
        playAssistantReceivedOnce(empty);
        mirrorLocalTurn({
          consumerText: text,
          consumerMessageId,
          assistant: empty,
        });
        setIsTyping(false);
        return true;
      }
      const caption = businessHours.status.caption.replace(/^[🟢🔴]\s*/, '');
      const folded = text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const wantsEta = /\b(tarda|tardaria|demora|tiempo de (retiro|preparacion|espera)|retiro)\b/.test(
        folded,
      );
      const etaNote = wantsEta
        ? ' El tiempo exacto de preparación/retiro lo confirma el local al recibir el pedido.'
        : '';
      // Combined “¿abiertos y hacen delivery?” — hours card still answers, add fulfillment line.
      // Do not use matchFulfillmentIntent (it yields to hours on purpose).
      const alsoFulfillment =
        textAsksFulfillmentNouns(text) && fulfillmentOptions
          ? ` ${buildFulfillmentReplyText(fulfillmentOptions)}`
          : '';
      const reply = createMessage(
        'assistant',
        `${caption}${etaNote}${alsoFulfillment}`.trim(),
        {
          hoursSchedule: businessHours,
        },
      );
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [
      businessHours,
      fulfillmentOptions,
      whatsappUrl,
      whatsappDisplay,
      businessName,
      logoUrl,
      playAssistantReceivedOnce,
      mirrorLocalTurn,
    ],
  );

  /** Deterministic WhatsApp / "hablar con un humano". */
  const answerContactIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchContactIntent(text)) return false;
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const card = buildRestaurantContactCard({
        whatsappUrl,
        phoneDisplay: whatsappDisplay,
        businessName,
        avatarUrl: logoUrl,
      });
      if (!card) {
        const empty = createMessage(
          'assistant',
          'Por ahora no tengo el WhatsApp del local publicado. Puedes usar el menú tradicional o volver a preguntar más tarde.',
        );
        setMessages((prev) => [...markLatestUserMessage(prev, 'read'), empty]);
        playAssistantReceivedOnce(empty);
        mirrorLocalTurn({
          consumerText: text,
          consumerMessageId,
          assistant: empty,
        });
        setIsTyping(false);
        return true;
      }
      const reply = createMessage(
        'assistant',
        'Claro, aquí tienes el contacto del local para hablar con una persona:',
        { contactCard: card },
      );
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [
      whatsappUrl,
      whatsappDisplay,
      businessName,
      logoUrl,
      playAssistantReceivedOnce,
      mirrorLocalTurn,
    ],
  );

  /** Deterministic "elmenuxfa / cómo creo un menú". */
  const answerPlatformIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchPlatformIntent(text)) return false;
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const reply = createMessage('assistant', buildPlatformPitchText());
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [playAssistantReceivedOnce, mirrorLocalTurn],
  );

  /** Deterministic ETA — never affirm the customer's minute count. */
  const answerDeliveryEtaIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchDeliveryEtaIntent(text)) return false;
      if (!commerceOrderingEnabled) {
        setIsTyping(true);
        await sleep(humanLocalReplyMs());
        const reply = createMessage(
          'assistant',
          'Este negocio no gestiona delivery ni pedidos desde el chat. Si necesitas una cita u otro detalle, te indico el WhatsApp del local (las reservas en línea aún no están disponibles).',
          whatsappUrl
            ? {
                contactCard: buildRestaurantContactCard({
                  whatsappUrl,
                  phoneDisplay: whatsappDisplay,
                  businessName,
                  avatarUrl: logoUrl,
                }),
              }
            : undefined,
        );
        setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
        playAssistantReceivedOnce(reply);
        mirrorLocalTurn({
          consumerText: text,
          consumerMessageId,
          assistant: reply,
        });
        setIsTyping(false);
        return true;
      }
      const options = fulfillmentOptions ?? {
        delivery: false,
        pickup: true,
        dineIn: false,
      };
      const folded = text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      const mentionsPlace =
        /\b(a|hasta|en|para)\s+(?!(\d+|minutos?|el|la|los|las|hoy|tarde|noche|local|pedido|delivery|domicilio|envio)\b)([a-z]{3,})/i.test(
          folded,
        );
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const reply = createMessage(
        'assistant',
        buildDeliveryEtaReplyText({
          deliveryEnabled: options.delivery,
          estimatedDeliveryMinutes: options.estimatedDeliveryMinutes ?? null,
          estimatedPreparationMinutes: options.estimatedPreparationMinutes ?? null,
          mentionsPlace,
        }),
      );
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [fulfillmentOptions, playAssistantReceivedOnce, mirrorLocalTurn],
  );

  /** Deterministic delivery / pickup explanation. */
  const answerFulfillmentIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchFulfillmentIntent(text)) return false;
      if (!commerceOrderingEnabled) {
        setIsTyping(true);
        await sleep(humanLocalReplyMs());
        const reply = createMessage(
          'assistant',
          'Este chat no ofrece delivery ni pedidos en línea para este negocio. Puedo ayudarte con información, servicios u horarios según lo habilitado.',
        );
        setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
        playAssistantReceivedOnce(reply);
        mirrorLocalTurn({
          consumerText: text,
          consumerMessageId,
          assistant: reply,
        });
        setIsTyping(false);
        return true;
      }
      const options = fulfillmentOptions ?? {
        delivery: false,
        pickup: true,
        dineIn: false,
      };
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const reply = createMessage(
        'assistant',
        buildFulfillmentReplyText(options),
        options.delivery && onOpenCheckout && cartCount > 0
          ? {
              cartActions: [
                {
                  type: 'open_checkout',
                  requires_confirmation: true,
                  proposal_id: `checkout_ful_${Date.now().toString(36)}`,
                  catalog_fingerprint: null,
                  label: 'Pedir delivery',
                },
              ],
            }
          : undefined,
      );
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [
      fulfillmentOptions,
      onOpenCheckout,
      cartCount,
      playAssistantReceivedOnce,
      mirrorLocalTurn,
    ],
  );

  /** "¿Delivery a San Cristóbal?" — never affirm city coverage without a pin. */
  const answerDeliveryCoverageIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchDeliveryCoverageIntent(text)) return false;
      if (!commerceOrderingEnabled) {
        setIsTyping(true);
        await sleep(humanLocalReplyMs());
        const reply = createMessage(
          'assistant',
          'Este negocio no confirma cobertura de delivery desde el chat. Las reservas en línea aún no están disponibles; usa el WhatsApp del local si lo necesitas.',
          whatsappUrl
            ? {
                contactCard: buildRestaurantContactCard({
                  whatsappUrl,
                  phoneDisplay: whatsappDisplay,
                  businessName,
                  avatarUrl: logoUrl,
                }),
              }
            : undefined,
        );
        setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
        playAssistantReceivedOnce(reply);
        mirrorLocalTurn({
          consumerText: text,
          consumerMessageId,
          assistant: reply,
        });
        setIsTyping(false);
        return true;
      }
      const options = fulfillmentOptions ?? {
        delivery: false,
        pickup: true,
        dineIn: false,
      };
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const reply = createMessage(
        'assistant',
        buildDeliveryCoverageReplyText({
          deliveryEnabled: options.delivery,
          pickupAvailable: options.pickup,
          coverageMaxKm: options.coverageMaxKm ?? null,
          feeOverview: options.feeOverview,
          tariffCurrency: options.tariffCurrency ?? null,
          tariffEngineEnabled: options.tariffEngineEnabled,
          flatFeeLabel: options.flatFeeLabel ?? null,
        }),
        options.delivery && onOpenCheckout && cartCount > 0
          ? {
              cartActions: [
                {
                  type: 'open_checkout',
                  requires_confirmation: true,
                  proposal_id: `checkout_cov_${Date.now().toString(36)}`,
                  catalog_fingerprint: null,
                  label: 'Cotizar con mi dirección',
                },
              ],
            }
          : undefined,
      );
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [
      fulfillmentOptions,
      onOpenCheckout,
      cartCount,
      playAssistantReceivedOnce,
      mirrorLocalTurn,
    ],
  );

  /** Cancel/change order — do not invent kitchen cutoffs. */
  const answerCancelPolicyIntent = useCallback(
    async (text: string, consumerMessageId?: string): Promise<boolean> => {
      if (!matchCancelPolicyIntent(text)) return false;
      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const reply = createMessage(
        'assistant',
        buildCancelPolicyReplyText(Boolean(whatsappUrl)),
        whatsappUrl
          ? {
              contactCard: buildRestaurantContactCard({
                whatsappUrl,
                phoneDisplay: whatsappDisplay,
                businessName,
                avatarUrl: logoUrl,
              }),
            }
          : undefined,
      );
      setMessages((prev) => [...markLatestUserMessage(prev, 'read'), reply]);
      playAssistantReceivedOnce(reply);
      mirrorLocalTurn({
        consumerText: text,
        consumerMessageId,
        assistant: reply,
      });
      setIsTyping(false);
      return true;
    },
    [
      whatsappUrl,
      whatsappDisplay,
      businessName,
      logoUrl,
      playAssistantReceivedOnce,
      mirrorLocalTurn,
    ],
  );

  useEffect(() => {
    if (!incomingProposal) return;
    const msg = createMessage(
      'assistant',
      'Listo: revisa la propuesta y confirma para agregarla al carrito.',
      {
        cartActions: [incomingProposal],
        productCards:
          incomingProposal.type === 'propose_add'
            ? [incomingProposal.product_card]
            : [],
      },
    );
    setMessages((prev) => [...prev, msg]);
    playAssistantReceivedOnce(msg);
    onIncomingProposalConsumed?.();
  }, [incomingProposal, onIncomingProposalConsumed, playAssistantReceivedOnce]);

  /**
   * After a successful add:
   * 1) suggested complements (product carousel),
   * 2) ask whether to add any or pay,
   * 3) pay / keep-ordering CTAs.
   * Multiple confirms in a burst share ONE commercial sequence.
   */
  const offerCloseSaleAfterAdd = useCallback(
    (extraProductIds: string[] = [], label?: string | null) => {
      closeSaleBatchRef.current.productIds.push(...extraProductIds);
      if (label) closeSaleBatchRef.current.labels.push(label);
      if (closeSaleTimerRef.current) {
        clearTimeout(closeSaleTimerRef.current);
      }
      closeSaleTimerRef.current = setTimeout(() => {
        const batch = closeSaleBatchRef.current;
        closeSaleBatchRef.current = { productIds: [], labels: [] };
        closeSaleTimerRef.current = null;
        const allowComplements =
          !declinedComplements && complementsShownCount < MAX_COMPLEMENT_ROUNDS;
        const cartProductIds = Array.from(
          new Set([
            ...cartSnapshot.map((line) => line.productId),
            ...batch.productIds,
          ]),
        );
        const suggestions =
          allowComplements && catalog
            ? suggestComplementProducts(catalog, cartProductIds, {
                limit: 4,
              }).map(toChatProductCard)
            : [];
        const combinedLabel =
          batch.labels.length === 1
            ? batch.labels[0]
            : batch.labels.length > 1
              ? 'tus productos'
              : null;

        void (async () => {
          setMessages((prev) => clearPendingCloseSales(prev));

          if (suggestions.length > 0) {
            setIsTyping(true);
            await sleep(humanLocalReplyMs());
            const suggestMsg = createMessage(
              'assistant',
              combinedLabel
                ? `¡Listo! Ya agregué ${combinedLabel}. Mira estas sugerencias:`
                : '¡Listo! Ya está en tu pedido. Mira estas sugerencias:',
              { catalogProducts: suggestions },
            );
            setMessages((prev) => [...prev, suggestMsg]);
            playAssistantReceivedOnce(suggestMsg);
            setComplementsShownCount((n) => n + 1);
            setIsTyping(false);

            await sleep(480 + Math.floor(Math.random() * 220));
            setIsTyping(true);
            await sleep(humanLocalReplyMs());
            const closeMsg = buildCloseSaleCtaMessage(suggestions, {
              hasSuggestions: true,
            });
            setMessages((prev) => [
              ...clearPendingCloseSales(prev),
              closeMsg,
            ]);
            playAssistantReceivedOnce(closeMsg);
            setIsTyping(false);
            return;
          }

          setIsTyping(true);
          await sleep(humanLocalReplyMs());
          const closeMsg = buildCloseSaleCtaMessage([], {
            hasSuggestions: false,
          });
          // Personalize the bare pay prompt when we know what was added.
          if (combinedLabel) {
            closeMsg.text = `¡Listo! Ya agregué ${combinedLabel}. ¿Seguimos pidiendo o pasamos a pagar?`;
          }
          setMessages((prev) => [...clearPendingCloseSales(prev), closeMsg]);
          playAssistantReceivedOnce(closeMsg);
          setIsTyping(false);
        })();
      }, 280);
    },
    [
      catalog,
      cartSnapshot,
      declinedComplements,
      complementsShownCount,
      playAssistantReceivedOnce,
    ],
  );

  useEffect(() => {
    if (!incomingAppliedNotice) return;
    const notice = incomingAppliedNotice;
    setMessages((prev) => [
      ...prev,
      createMessage('system', `Agregado: ${notice.label}`, {
        productCards: notice.productCard ? [notice.productCard] : [],
      }),
    ]);
    // Only successful adds (with a product card) unlock the pay handoff.
    if (notice.productCard?.product_id) {
      offerCloseSaleAfterAdd([notice.productCard.product_id]);
    }
    onIncomingAppliedNoticeConsumed?.();
  }, [
    incomingAppliedNotice,
    onIncomingAppliedNoticeConsumed,
    offerCloseSaleAfterAdd,
  ]);

  const mapAppointmentSubmitError = useCallback((err: string) => {
    if (err === 'slot_unavailable') {
      return 'Ese horario ya está ocupado (otra solicitud o cita). Elige otra hora.';
    }
    if (err === 'outside_business_hours') {
      return 'Esa hora está fuera del horario de atención. Elige otro momento.';
    }
    if (err === 'preferred_in_past') {
      return 'Esa hora ya pasó. Elige un horario futuro.';
    }
    if (err === 'missing_fields') {
      return 'Faltan datos de la solicitud. Revisa fecha, hora, nombre y teléfono.';
    }
    return err || 'No se pudo enviar la solicitud.';
  }, []);

  const submitAppointmentRequest = useCallback(
    async (
      messageId: string,
      action: import('../../../../api/chat/_lib/spa-appointments').SpaAppointmentActionCard,
    ) => {
      if (!comercioId || !action?.draft) return;
      const key = `${action.draft.serviceName}|${action.draft.preferredStartAt}`;
      setAppointmentSubmitBusyId(`${key}|0`);
      try {
        const sessionId = ensureChatSessionId(comercioId);
        const res = await fetch(
          `/api/chat/${encodeURIComponent(comercioId)}/appointments`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...action.draft,
              sessionId,
            }),
          },
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          reply?: string;
          error?: string;
          businessName?: string | null;
          appointment?: {
            id?: string;
            status?: string;
            preferredStartAt?: string;
            serviceName?: string;
            serviceProductId?: string | null;
            customerName?: string;
            customerPhone?: string | null;
            businessName?: string | null;
          };
        } | null;
        if (!res.ok || !data?.ok) {
          setErrorText(mapAppointmentSubmitError(data?.error || ''));
          return;
        }
        const submittedKey = `${key}|0`;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  appointmentSubmittedIds: [
                    ...(m.appointmentSubmittedIds || []),
                    submittedKey,
                  ],
                }
              : m,
          ),
        );
        const appt = data.appointment;
        const ack = createMessage(
          'assistant',
          appt?.id
            ? ''
            : (data.reply || '').trim() ||
                'Solicitud enviada. Te mandamos un WhatsApp con los detalles para que los tengas a la mano.',
          appt?.id
            ? {
                appointmentReceipt: {
                  appointmentId: appt.id,
                  status: appt.status || 'pending',
                  serviceName: appt.serviceName || action.draft.serviceName,
                  serviceProductId:
                    appt.serviceProductId ||
                    action.draft.serviceProductId ||
                    null,
                  preferredStartAt:
                    appt.preferredStartAt || action.draft.preferredStartAt,
                  customerName: appt.customerName || action.draft.customerName,
                  customerPhone:
                    appt.customerPhone || action.draft.customerPhone || null,
                  businessName:
                    appt.businessName ||
                    data.businessName ||
                    businessName ||
                    null,
                },
              }
            : undefined,
        );
        setMessages((prev) => [...prev, ack]);
      } catch {
        setErrorText('No se pudo enviar la solicitud de cita.');
      } finally {
        setAppointmentSubmitBusyId(null);
      }
    },
    [businessName, comercioId, mapAppointmentSubmitError],
  );

  /**
   * Stepper “Listo” → create pending appointment via API.
   * Must NOT sendText to Gemini (that restarted the form without persisting).
   */
  const submitAppointmentFromFields = useCallback(
    async (payload: {
      messageId: string;
      draft: AppointmentFieldDraft;
      displayText: string;
    }): Promise<boolean> => {
      if (!comercioId) {
        setErrorText('No se pudo enviar la solicitud de cita.');
        return false;
      }
      const date = (payload.draft.date || '').trim();
      const time = (payload.draft.time || '').trim();
      const name = (payload.draft.name || '').trim();
      const phone = (payload.draft.phone || '').trim();
      const serviceName = (payload.draft.serviceName || '').trim();
      if (!date || !time || !name || phone.length < 7 || !serviceName) {
        setErrorText('Completa fecha, hora, nombre y un teléfono válido.');
        return false;
      }
      const preferredStartAt = caracasDateTimeLocalToUtcIso(`${date}T${time}`);
      if (!preferredStartAt) {
        setErrorText('La fecha u hora no son válidas. Elige otro horario.');
        return false;
      }

      const fromCatalog = effectiveCatalog?.products.find(
        (p) =>
          p.id === payload.draft.serviceProductId ||
          p.name.toLowerCase().includes(serviceName.toLowerCase()),
      );
      const timing = resolveSpaServiceTiming({
        serviceName,
        opcionesMenu: fromCatalog?.opcionesMenu,
      });
      const durationMinutes =
        timing.durationMinutes >= 15 ? timing.durationMinutes : undefined;

      setAppointmentSubmitBusyId(`fields|${payload.messageId}`);
      setErrorText(null);
      try {
        const sessionId = ensureChatSessionId(comercioId);
        const res = await fetch(
          `/api/chat/${encodeURIComponent(comercioId)}/appointments`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              serviceName,
              serviceProductId:
                payload.draft.serviceProductId || fromCatalog?.id || null,
              preferredStartAt,
              durationMinutes,
              customerName: name,
              customerPhone: phone,
              sessionId,
            }),
          },
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          reply?: string;
          error?: string;
          businessName?: string | null;
          appointment?: {
            id?: string;
            status?: string;
            preferredStartAt?: string;
            serviceName?: string;
            serviceProductId?: string | null;
            customerName?: string;
            customerPhone?: string | null;
            businessName?: string | null;
          };
        } | null;
        if (!res.ok || !data?.ok) {
          setErrorText(mapAppointmentSubmitError(data?.error || ''));
          return false;
        }

        // Hide stepper on this bubble; show local summary + receipt card.
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId
              ? {
                  ...m,
                  appointmentFieldPrompts: [],
                  appointmentSubmittedIds: [
                    ...(m.appointmentSubmittedIds || []),
                    'fields',
                  ],
                }
              : m,
          ),
        );
        const whenLabel = formatSpaDateTime(
          data.appointment?.preferredStartAt || preferredStartAt,
        );
        const userSummary = createMessage(
          'user',
          payload.displayText ||
            `Quiero solicitar una cita para ${serviceName}: ${whenLabel}, me llamo ${name}`,
          { deliveryStatus: 'read' },
        );
        const appt = data.appointment;
        const ack = createMessage(
          'assistant',
          appt?.id
            ? ''
            : (data.reply || '').trim() ||
                'Solicitud enviada. Te mandamos un WhatsApp con los detalles para que los tengas a la mano.',
          appt?.id
            ? {
                appointmentReceipt: {
                  appointmentId: appt.id,
                  status: appt.status || 'pending',
                  serviceName: appt.serviceName || serviceName,
                  serviceProductId:
                    appt.serviceProductId ||
                    payload.draft.serviceProductId ||
                    fromCatalog?.id ||
                    null,
                  preferredStartAt: appt.preferredStartAt || preferredStartAt,
                  customerName: appt.customerName || name,
                  customerPhone: appt.customerPhone || phone,
                  businessName:
                    appt.businessName ||
                    data.businessName ||
                    businessName ||
                    null,
                },
              }
            : undefined,
        );
        setMessages((prev) => [...prev, userSummary, ack]);
        playAssistantReceivedOnce(ack);
        return true;
      } catch {
        setErrorText('No se pudo enviar la solicitud de cita.');
        return false;
      } finally {
        setAppointmentSubmitBusyId(null);
      }
    },
    [
      businessName,
      comercioId,
      effectiveCatalog,
      mapAppointmentSubmitError,
      playAssistantReceivedOnce,
    ],
  );

  const spaWhatsappDigits = useMemo(() => {
    const fromUrl = String(whatsappUrl || '').replace(/\D/g, '');
    if (fromUrl.length >= 10) return fromUrl;
    return String(whatsappDisplay || '').replace(/\D/g, '') || null;
  }, [whatsappDisplay, whatsappUrl]);

  const cancelAppointmentReceipt = useCallback(
    async (appointmentId: string) => {
      if (!appointmentId) return false;
      try {
        // Prefer public UUID capability cancel — more reliable than session match.
        const res = await fetch(
          `/api/cita/${encodeURIComponent(appointmentId)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'cancel' }),
          },
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
        } | null;
        if (!res.ok || !data?.ok) return false;
        setMessages((prev) =>
          prev.map((m) =>
            m.appointmentReceipt?.appointmentId === appointmentId
              ? {
                  ...m,
                  appointmentReceipt: {
                    ...m.appointmentReceipt,
                    status: 'cancelled',
                  },
                  text: '',
                }
              : m,
          ),
        );
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  const rescheduleAppointmentReceipt = useCallback(
    (receipt: NonNullable<ChatMessage['appointmentReceipt']>) => {
      try {
        (document.activeElement as HTMLElement | null)?.blur?.();
      } catch {
        /* ignore */
      }
      const serviceName = (receipt.serviceName || '').trim() || 'tu servicio';
      const fromCatalog = effectiveCatalog?.products.find((p) => {
        const n = p.name.toLowerCase();
        const want = serviceName.toLowerCase();
        return (
          p.id === receipt.serviceProductId ||
          n === want ||
          n.includes(want) ||
          want.includes(n)
        );
      });
      const serviceProductId =
        receipt.serviceProductId || fromCatalog?.id || null;
      const promptOpts = { serviceName, serviceProductId };
      const prompt = createMessage(
        'assistant',
        `Elige un nuevo horario para ${serviceName}. Tu nombre y WhatsApp se mantienen.`,
        {
          appointmentFieldPrompts: [
            buildAppointmentFieldPrompt('date', promptOpts),
            buildAppointmentFieldPrompt('time', promptOpts),
          ],
          appointmentFieldSeed: {
            name: receipt.customerName || null,
            phone: receipt.customerPhone || null,
            serviceName,
            serviceProductId,
          },
        },
      );
      setMessages((prev) => [...prev, prompt]);
      playAssistantReceivedOnce(prompt);
    },
    [effectiveCatalog, playAssistantReceivedOnce],
  );

  const confirmCartAction = useCallback(
    (action: ChatCartActionData) => {
      if (!commerceOrderingEnabled) {
        setMessages((prev) => [
          ...prev,
          createMessage(
            'assistant',
            'En la plantilla Spa el chat no agrega al carrito ni abre checkout. Puedo ayudarte con información o servicios publicados.',
          ),
        ]);
        return;
      }
      if (action.proposal_id && confirmedProposalIds.has(action.proposal_id)) {
        return;
      }
      setCartBusy(true);
      try {
        if (action.type === 'open_checkout') {
          if (cartCount <= 0) {
            setMessages((prev) => [
              ...prev,
              createMessage(
                'assistant',
                'Tu carrito está vacío. Agrega algo del menú y después te abro el checkout.',
              ),
            ]);
            return;
          }
          if (action.proposal_id) {
            setConfirmedProposalIds((prev) => new Set(prev).add(action.proposal_id));
          }
          onOpenCheckout?.();
          let identityAsk: ReturnType<typeof createMessage> | null = null;
          setMessages((prev) => {
            const withAck = [
              ...prev,
              createMessage(
                'system',
                'Abriendo el checkout para revisar y pagar tu pedido.',
              ),
            ];
            const { next, ask } = ensureIdentityAskInThread(withAck);
            identityAsk = ask;
            return next;
          });
          if (identityAsk) playAssistantReceivedOnce(identityAsk);
          return;
        }
        const ok = onApplyCartAction?.(action);
        if (ok === 'stale') {
          setErrorText(
            'El catálogo cambió. Vuelve a elegir las opciones antes de confirmar.',
          );
          return;
        }
        if (ok === false) {
          setErrorText('No se pudo aplicar el cambio al carrito.');
          return;
        }
        if (action.proposal_id) {
          setConfirmedProposalIds((prev) => new Set(prev).add(action.proposal_id));
        }
        if (action.type === 'propose_add') {
          // Visual only: fly the proposal card's thumb to the cart (no-op if not found).
          try {
            const id = (action.proposal_id || '').replace(/["\\]/g, '');
            const cardEl = id
              ? document.querySelector(
                  `[data-chat-cart-action="propose_add"][data-proposal-id="${id}"]`,
                )
              : null;
            void flyToCart({
              source: findProductImageEl(cardEl),
              imageUrl: action.product_card.image_url,
            });
          } catch {
            /* animation is best-effort */
          }
        }
        let identityAskAfterAdd: ReturnType<typeof createMessage> | null = null;
        setMessages((prev) => {
          const withAck = [
            ...prev,
            createMessage('system', `Listo: ${action.label}`),
          ];
          if (action.type === 'propose_add') {
            const { next, ask } = ensureIdentityAskInThread(withAck);
            identityAskAfterAdd = ask;
            return next;
          }
          return withAck;
        });
        if (identityAskAfterAdd) playAssistantReceivedOnce(identityAskAfterAdd);

        if (action.type === 'propose_add') {
          setPendingConfiguration(null);
          offerCloseSaleAfterAdd([action.product_id], action.label);
        }
      } finally {
        setCartBusy(false);
      }
    },
    [
      onApplyCartAction,
      onOpenCheckout,
      cartCount,
      confirmedProposalIds,
      offerCloseSaleAfterAdd,
      ensureIdentityAskInThread,
      playAssistantReceivedOnce,
    ],
  );

  const handleCloseSaleWantMore = useCallback(
    (messageId: string) => {
      let products: ChatProductCardData[] = [];
      let applied = false;
      setMessages((prev) => {
        const target = prev.find((m) => m.id === messageId);
        if (!target?.closeSale || target.closeSale.status !== 'pending') {
          return prev;
        }
        applied = true;
        products = target.closeSale.pendingProducts ?? [];
        return prev.map((m) =>
          m.id !== messageId
            ? m
            : {
                ...m,
                closeSale: {
                  ...m.closeSale!,
                  status: 'answered_more',
                },
                catalogProducts:
                  products.length > 0 ? products : m.catalogProducts,
              },
        );
      });
      if (!applied) return;
      if (products.length === 0) {
        openCatalogSheet(null);
      }
    },
    [openCatalogSheet],
  );

  const handleCloseSaleReadyToPay = useCallback(
    (messageId: string) => {
      // Allow pending + answered_more (pay stays available after “algo más”).
      if (cartCount <= 0) {
        setMessages((prev) => [
          ...prev,
          createMessage(
            'assistant',
            'Tu carrito está vacío. Agrega algo del menú y después te abro el checkout.',
          ),
        ]);
        return;
      }
      let identityAsk: ReturnType<typeof createMessage> | null = null;
      setMessages((prev) => {
        const target = prev.find((m) => m.id === messageId);
        const status = target?.closeSale?.status;
        if (!target?.closeSale || (status !== 'pending' && status !== 'answered_more')) {
          return prev;
        }
        const withAck = [
          ...prev.map((m) =>
            m.id !== messageId
              ? m
              : {
                  ...m,
                  closeSale: {
                    ...m.closeSale!,
                    status: 'answered_pay' as const,
                  },
                },
          ),
          createMessage('user', 'Estoy listo para pagar', {
            deliveryStatus: 'read',
          }),
          createMessage(
            'assistant',
            'Perfecto. Te llevo a revisar y pagar tu pedido.',
          ),
        ];
        const { next, ask } = ensureIdentityAskInThread(withAck);
        identityAsk = ask;
        return next;
      });
      if (identityAsk) playAssistantReceivedOnce(identityAsk);
      setDeclinedComplements(true);
      onOpenCheckout?.();
    },
    [onOpenCheckout, cartCount, ensureIdentityAskInThread, playAssistantReceivedOnce],
  );

  const dismissCartAction = useCallback((action: ChatCartActionData) => {
    if (action.type === 'propose_add') setDeclinedComplements(true);
    setMessages((prev) =>
      prev.map((m) =>
        m.cartActions?.length
          ? {
              ...m,
              cartActions: m.cartActions.filter((a) => a !== action),
            }
          : m,
      ),
    );
  }, []);

  const runAssistantTurn = useCallback(
    async (userText: string, history: ChatMessage[]) => {
      // Typing indicator only while a reply is being generated.
      const turnStartedAt = Date.now();
      setIsTyping(true);

      if (!live) {
        // Demo path: "delivered" = local demo engine accepted the turn.
        setMessages((prev) => markLatestUserMessage(prev, 'delivered'));
        try {
          const reply = buildChatbotDemoReply(userText, businessName);
          await sleep(humanTypingMinMs(reply.length));
          const demoMsg = createMessage('assistant', reply, { demo: true });
          setMessages((prev) => [
            ...markLatestUserMessage(prev, 'read'),
            demoMsg,
          ]);
          playAssistantReceivedOnce(demoMsg);
        } catch {
          setErrorText(
            'No pudimos mostrar la respuesta de demostración. Inténtalo de nuevo.',
          );
        } finally {
          setIsTyping(false);
        }
        return;
      }

      try {
        // Brief "read" beat before the network call so replies never feel instant.
        await sleep(humanReadBeatMs());
        const sessionId = ensureChatSessionId(comercioId);
        const apiHistory = history
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .filter((m) => !m.demo)
          // Voice notes that could not be transcribed carry no content for the model.
          .filter(
            (m) =>
              !(
                m.role === 'user' &&
                m.attachments?.some((a) => a.kind === 'audio') &&
                !m.attachments.some((a) => a.kind === 'audio' && a.analysis)
              ),
          );
        // Build model text first so empty onboarding TTS bubbles (text:'')
        // can fall back to voiceTtsText, then drop anything still blank —
        // otherwise chatRequestSchema rejects the whole turn as invalid_body.
        const preparedHistory = apiHistory
          .map((m) => {
            const raw =
              String(m.text || '').trim() ||
              String(m.voiceTtsText || '').trim();
            return { message: m, raw };
          })
          .filter((row) => row.raw.length > 0);
        let lastUserIdx = -1;
        for (let i = preparedHistory.length - 1; i >= 0; i--) {
          if (preparedHistory[i].message.role === 'user') {
            lastUserIdx = i;
            break;
          }
        }
        const apiMessages = preparedHistory.map((row, i) => ({
          role: row.message.role as 'user' | 'assistant',
          // Cited reply context applies to the LAST user message only.
          text:
            i === lastUserIdx && row.message.replyTo
              ? prefixTextWithReplyContext(
                  row.raw,
                  row.message.replyTo,
                  history,
                )
              : row.raw,
        }));

        if (
          apiMessages.length === 0 ||
          apiMessages[apiMessages.length - 1]?.role !== 'user'
        ) {
          apiMessages.push({ role: 'user', text: userText });
        }

        const pendingNow = pendingConfigurationRef.current;
        const sizeOnly =
          /^(normal|grande|mediana|familiar)$/i.test(userText.trim()) &&
          Boolean(pendingNow);
        const lastUserForReply = [...history]
          .reverse()
          .find((m) => m.role === 'user');
        const turnAbort = new AbortController();
        const turnTimer = window.setTimeout(() => turnAbort.abort(), 45_000);
        let res: Response;
        try {
          res = await fetch(`/api/chat/${encodeURIComponent(comercioId)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: turnAbort.signal,
            body: JSON.stringify({
              messages: apiMessages.slice(-24),
              sessionId,
              cart_snapshot: cartSnapshot.slice(0, 40),
              // Clean body for merchant panel; model still gets prefixed text above.
              display_text: userText,
              ...(currentConsumerLabel()
                ? { consumer_label: currentConsumerLabel() }
                : {}),
              ...(lastUserForReply?.replyTo
                ? { reply_to: lastUserForReply.replyTo }
                : {}),
              // Always attach pending so the Gemini simulator can complete size
              // even when it short-circuits deterministic_action.
              ...(pendingNow
                ? {
                    ...(sizeOnly
                      ? { deterministic_action: 'complete_pending_config' }
                      : {}),
                    pending_configuration: {
                      product_id: pendingNow.product_id,
                      product_name: pendingNow.product_name,
                      combine_with_product_id: pendingNow.combine_with_product_id,
                      combine_with_product_name:
                        pendingNow.combine_with_product_name,
                      quantity: pendingNow.quantity,
                      option_labels: pendingNow.option_labels,
                      exclude_ingredients: pendingNow.exclude_ingredients,
                    },
                  }
                : {}),
            }),
          });
        } finally {
          window.clearTimeout(turnTimer);
        }

        // HTTP response received = server accepted the turn (delivered).
        setMessages((prev) => markLatestUserMessage(prev, 'delivered'));

        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          reply?: string;
          message?: string;
          sessionId?: string;
          error?: string;
          fallback?: { useTraditionalMenu?: boolean };
          cart_actions?: ChatCartActionData[];
          product_cards?: ChatProductCardData[];
          category_cards?: ChatCatalogCategory[];
          appointment_actions?: import('../../../../api/chat/_lib/spa-appointments').SpaAppointmentActionCard[];
          appointment_field_prompts?: import('../../../../api/chat/_lib/spa-appointments').SpaAppointmentFieldPrompt[];
          choice_buttons?: import('./ChatChoiceButtons').ChatChoiceButton[];
          pending_configuration?: PendingChatConfiguration | null;
          supervision?: {
            mode?: string;
            conversationId?: string | null;
            feedToken?: string | null;
          };
          model?: string;
        } | null;

        if (data?.sessionId) {
          saveChatSessionId(comercioId, data.sessionId);
        }
        if (data?.supervision?.feedToken) {
          supervisionFeedTokenRef.current = data.supervision.feedToken;
          saveSupervisionFeedToken(comercioId, data.supervision.feedToken);
        }
        if (data?.supervision?.conversationId) {
          supervisionConversationIdRef.current = data.supervision.conversationId;
          setSupervisionWatchActive(true);
          if (!welcomeSyncedRef.current) {
            const welcomeMsg = messagesRef.current.find((m) => m.isWelcome);
            if (welcomeMsg?.catalogCategories?.length) {
              welcomeSyncedRef.current = true;
              void syncLocalSupervisionTurn({
                comercioId,
                businessName,
                refs: {
                  feedTokenRef: supervisionFeedTokenRef,
                  conversationIdRef: supervisionConversationIdRef,
                },
                assistant: welcomeMsg,
              });
            }
          }
        }
        if (
          data?.supervision?.mode === 'human_handling' ||
          data?.model === 'human_handoff'
        ) {
          setHumanSupervisionActive(true);
          setSupervisionWatchActive(true);
        }

        const replyText =
          stripInternalAssistantNotes(
            (data?.reply || data?.message || '').trim() || FALLBACK,
          ) || FALLBACK;

        // Hold "escribiendo…" until a human-feel minimum, even if Gemini was fast.
        const holdMs = Math.max(
          0,
          humanTypingMinMs(replyText.length) - (Date.now() - turnStartedAt),
        );
        if (holdMs > 0) await sleep(holdMs);

        if (!res.ok || data?.ok === false) {
          if (
            data?.error === 'gemini_unconfigured' ||
            data?.error === 'chatbot_disabled' ||
            data?.error === 'production_blocked'
          ) {
            setServerAuthorized(false);
            setAuthReason(data.error);
          }
          setErrorText(replyText);
          // Still show assistant reply → processed (blue ticks = answered, not "human read").
          const errMsg = createMessage('assistant', replyText);
          setMessages((prev) => [
            ...markLatestUserMessage(prev, 'read'),
            errMsg,
          ]);
          playAssistantReceivedOnce(errMsg);
          return;
        }

        // Prefer server category carousel; if the model listed categories as
        // plain text after a categories intent, still attach the live catalog.
        const categoryCards =
          (data?.category_cards && data.category_cards.length > 0
            ? data.category_cards
            : null) ||
          (matchCatalogIntent(userText, effectiveCatalog)?.kind ===
            'categories' &&
          effectiveCatalog
            ? effectiveCatalog.categories
            : undefined);
        if (data?.pending_configuration) {
          setPendingConfiguration({
            product_id: data.pending_configuration.product_id,
            product_name: data.pending_configuration.product_name,
            combine_with_product_id:
              data.pending_configuration.combine_with_product_id,
            combine_with_product_name:
              data.pending_configuration.combine_with_product_name,
            quantity: data.pending_configuration.quantity || 1,
            option_labels: data.pending_configuration.option_labels || [],
            exclude_ingredients:
              data.pending_configuration.exclude_ingredients || [],
            size_choices: data.pending_configuration.size_choices,
          });
        } else if (
          data?.cart_actions?.some((a) => a.type === 'propose_add')
        ) {
          setPendingConfiguration(null);
        }

        // Attribute-only asks: do not re-attach a product browse carousel.
        const attributeOnly =
          Boolean(data?.pending_configuration) &&
          !(data?.cart_actions && data.cart_actions.length > 0);
        // If Gemini dumps a raw WA link, upgrade to the contact-card UI.
        const geminiContactCard =
          replyContainsWhatsAppLink(replyText)
            ? buildRestaurantContactCard({
                whatsappUrl,
                phoneDisplay: whatsappDisplay,
                businessName,
                avatarUrl: logoUrl,
              })
            : null;
        const displayReplyText = stripInternalAssistantNotes(
          geminiContactCard
            ? stripWhatsAppLinksFromText(replyText) ||
                'Claro, aquí tienes el contacto del local para hablar con una persona:'
            : replyText,
        );
        const appointmentFieldPrompts =
          data?.appointment_field_prompts || [];
        const rawProductCards = attributeOnly
          ? []
          : data?.product_cards || [];
        // Never mix stepper + Sí/No in the same bubble.
        const choiceButtons =
          appointmentFieldPrompts.length > 0
            ? undefined
            : data?.choice_buttons?.length
              ? data.choice_buttons
              : spaAppointmentEnabled
                ? inferSpaAppointmentChoiceButtons({
                    text: displayReplyText,
                    productCards: rawProductCards,
                    appointmentFieldPrompts,
                  })
                : undefined;
        // Soft ask: name the service in text + Sí/No in the bubble.
        // Do not attach the service card until they accept (avoids triple CTA).
        const softAsk = Boolean(choiceButtons?.length);
        const okMsg = createMessage('assistant', displayReplyText, {
          productCards: softAsk ? [] : rawProductCards,
          cartActions: data?.cart_actions || [],
          catalogCategories:
            attributeOnly || softAsk ? undefined : categoryCards,
          contactCard: geminiContactCard,
          appointmentActions: data?.appointment_actions || [],
          appointmentFieldPrompts,
          choiceButtons,
        });
        setMessages((prev) => [
          ...markLatestUserMessage(prev, 'read'),
          okMsg,
        ]);
        playAssistantReceivedOnce(okMsg);
      } catch (err) {
        // Network failure / 45s abort: leave ticks at "sent" (no fake delivered/read).
        const timedOut =
          (err instanceof DOMException && err.name === 'AbortError') ||
          (typeof err === 'object' &&
            err !== null &&
            'name' in err &&
            (err as { name?: string }).name === 'AbortError');
        const failText = timedOut ? TIMEOUT_FALLBACK : FALLBACK;
        setErrorText(failText);
        const failMsg = createMessage('assistant', failText);
        setMessages((prev) => [...prev, failMsg]);
        playAssistantReceivedOnce(failMsg);
      } finally {
        setIsTyping(false);
      }
    },
    [
      live,
      businessName,
      comercioId,
      cartSnapshot,
      effectiveCatalog,
      whatsappUrl,
      whatsappDisplay,
      logoUrl,
      currentConsumerLabel,
      playAssistantReceivedOnce,
      spaAppointmentEnabled,
    ],
  );

  /** Sends `rawText` as a user turn (typed draft or a tapped suggestion chip). */
  const sendText = useCallback(
    async (rawText: string) => {
      let text = rawText.replace(/\s+/g, ' ').trim();
      if (!text || isTyping) return;

      // Spa: bare “sí” after a recommended service → explicit cita intent for the model.
      if (spaAppointmentEnabled && !commerceOrderingEnabled) {
        const folded = text
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[!?.]+$/g, '')
          .trim();
        if (/^(si|dale|ok|okay|claro|vamos|perfecto)$/.test(folded)) {
          const lastAsst = [...messages]
            .reverse()
            .find((m) => m.role === 'assistant');
          const svc =
            lastAsst?.productCards?.[0]?.name ||
            lastAsst?.catalogProducts?.[0]?.name ||
            null;
          if (svc) {
            text = `Sí, quiero solicitar una cita para ${svc}`;
          }
        }
      }

      setErrorText(null);
      if (DECLINE_RE.test(text)) setDeclinedComplements(true);
      const reply = replyTo;
      setReplyTo(null);
      const userMsg = createMessage('user', text, {
        deliveryStatus: 'sent',
        replyTo: reply,
      });
      // Do not inject identity ask on every turn — only after cart confirm / checkout.
      const nextMessages = [...messages, userMsg];
      setMessages(nextMessages);

      // Verbal “dale / sí agrégala / confírmala” → apply latest pending propose_add (C41/C31).
      // Restaurant only — Spa must never short-circuit into cart copy.
      if (commerceOrderingEnabled) {
        const folded = text
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        const verbalConfirm =
          /^(dale|ok|okay|si|confirmar|confirma|confirmala|agregala|anadela|listo)[!?.]*$/.test(
            folded,
          ) ||
          /^(si|dale)\s+(agreg|confirm|anad|pon)/.test(folded);
        if (verbalConfirm) {
          const pending = [...messages]
            .reverse()
            .flatMap((m) => m.cartActions || [])
            .find(
              (a) =>
                a.type === 'propose_add' &&
                a.proposal_id &&
                !confirmedProposalIds.has(a.proposal_id),
            );
          if (pending) {
            setMessages((prev) => markLatestUserMessage(prev, 'read'));
            confirmCartAction(pending);
            return;
          }
          // No pending propose: only short-circuit empty-cart “agrega/dale”; bare
          // “confirmar” with items may still mean checkout via the normal turn.
          if (cartCount <= 0 && !/^confirm/.test(folded)) {
            setIsTyping(true);
            await sleep(humanLocalReplyMs());
            const tip = createMessage(
              'assistant',
              'No veo una propuesta pendiente. Elige el producto y toca *Confirmar* en la tarjetita para agregarlo al carrito.',
            );
            setMessages((prev) => [...markLatestUserMessage(prev, 'read'), tip]);
            playAssistantReceivedOnce(tip);
            setIsTyping(false);
            return;
          }
        }
      }

      // Soft identity capture (name / WhatsApp) — non-blocking if they also order.
      const priorIdentity = readChatConsumerIdentity(comercioId);
      const parsedId = parseIdentityReply(text);
      const capturing =
        needsIdentityCapture(priorIdentity) ||
        identityAwaitingRef.current ||
        nextMessages.some((m) => m.isIdentityAsk);
      if (capturing && needsIdentityCapture(priorIdentity)) {
        if (parsedId.declined) {
          identityAwaitingRef.current = false;
          writeChatConsumerIdentity(comercioId, {
            declinedAt: new Date().toISOString(),
          });
          setIsTyping(true);
          await sleep(humanLocalReplyMs());
          const ack = createMessage(
            'assistant',
            `${buildIdentityDeclinedAck()} ${buildWhatDoYouFeelLike()}`,
          );
          setMessages((prev) => [...markLatestUserMessage(prev, 'read'), ack]);
          playAssistantReceivedOnce(ack);
          mirrorLocalTurn({
            consumerText: text,
            consumerMessageId: userMsg.id,
            assistant: ack,
          });
          setIsTyping(false);
          // Don't block — show categories so they can keep ordering.
          void sendMenuPrompt();
          return;
        }
        if (parsedId.name || parsedId.whatsapp) {
          identityAwaitingRef.current = false;
          const saved = writeChatConsumerIdentity(comercioId, {
            name: parsedId.name || priorIdentity?.name || '',
            whatsapp: parsedId.whatsapp || priorIdentity?.whatsapp || '',
          });
          const label = buildConsumerLabel(saved);
          syncConsumerLabelToServer(label);
          const thanks = buildIdentityThanks(saved.name);
          const phoneNote =
            saved.name && !saved.whatsapp
              ? ` ${buildSoftPhoneReminderText(saved.name)}`
              : '';
          // Pure identity reply → ack and stop; otherwise keep helping with the ask.
          const foodish =
            /\b(pizza|menu|men[uú]|pedir|quiero|bebida|promo|combo|hawaiana|pepperoni)\b/i.test(
              text,
            );
          const looksPureIdentity =
            !foodish && text.split(/\s+/).length <= 10;
          if (looksPureIdentity) {
            setIsTyping(true);
            await sleep(humanLocalReplyMs());
            const ack = createMessage(
              'assistant',
              `${thanks}${phoneNote ? `\n\n${phoneNote.trim()}` : ''} ${buildWhatDoYouFeelLike(saved.name)}`,
            );
            if (phoneNote) {
              writeChatConsumerIdentity(comercioId, {
                phoneRemindedAt: new Date().toISOString(),
              });
            }
            setMessages((prev) => [...markLatestUserMessage(prev, 'read'), ack]);
            playAssistantReceivedOnce(ack);
            mirrorLocalTurn({
              consumerText: text,
              consumerMessageId: userMsg.id,
              assistant: ack,
            });
            setIsTyping(false);
            return;
          }
        } else if (matchGreetingOnly(text)) {
          // Identity is deferred until cart/checkout — greetings stay light.
          setIsTyping(true);
          await sleep(humanLocalReplyMs());
          const nudge = createMessage(
            'assistant',
            '¡Hola! ¿Qué te provoca del menú?',
          );
          setMessages((prev) => [...markLatestUserMessage(prev, 'read'), nudge]);
          playAssistantReceivedOnce(nudge);
          mirrorLocalTurn({
            consumerText: text,
            consumerMessageId: userMsg.id,
            assistant: nudge,
          });
          setIsTyping(false);
          return;
        }
      } else if (shouldRemindPhone(priorIdentity) && parsedId.whatsapp) {
        const saved = writeChatConsumerIdentity(comercioId, {
          whatsapp: parsedId.whatsapp,
        });
        syncConsumerLabelToServer(buildConsumerLabel(saved));
      }

      // Typed close-sale: go straight to checkout (no menu upsell sheet).
      if (READY_TO_PAY_RE.test(text) && onOpenCheckout) {
        if (cartCount <= 0) {
          const empty = createMessage(
            'assistant',
            'Tu carrito está vacío. Agrega algo del menú y después te abro el checkout.',
          );
          setMessages([...nextMessages, empty]);
          playAssistantReceivedOnce(empty);
          return;
        }
        setDeclinedComplements(true);
        const ack = createMessage(
          'assistant',
          'Perfecto. Te llevo a revisar y pagar tu pedido.',
        );
        let identityAsk: ReturnType<typeof createMessage> | null = null;
        const withAck = [
          ...nextMessages.map((m) =>
            m.closeSale?.status === 'pending' ||
            m.closeSale?.status === 'answered_more'
              ? {
                  ...m,
                  closeSale: {
                    ...m.closeSale,
                    status: 'answered_pay' as const,
                  },
                }
              : m,
          ),
          ack,
        ];
        const { next, ask } = ensureIdentityAskInThread(withAck);
        identityAsk = ask;
        setMessages(next);
        playAssistantReceivedOnce(ack);
        if (identityAsk) playAssistantReceivedOnce(identityAsk);
        onOpenCheckout();
        return;
      }

      // Local UX answers first (carousels / location / coverage / hours / …), then Gemini.
      // Coverage + fulfillment before hours so “¿puedo recoger?” / city delivery aren’t stolen.
      if (await answerCatalogIntent(text, userMsg.id)) return;
      if (await answerLocationIntent(text, userMsg.id)) return;
      if (await answerDeliveryCoverageIntent(text, userMsg.id)) return;
      if (await answerDeliveryEtaIntent(text, userMsg.id)) return;
      if (await answerFulfillmentIntent(text, userMsg.id)) return;
      if (await answerHoursIntent(text, userMsg.id)) return;
      if (await answerContactIntent(text, userMsg.id)) return;
      if (await answerPlatformIntent(text, userMsg.id)) return;
      if (await answerCancelPolicyIntent(text, userMsg.id)) return;
      if (await answerPaymentIntent(text, userMsg.id)) return;
      await runAssistantTurn(text, nextMessages);
    },
    [
      isTyping,
      messages,
      replyTo,
      cartCount,
      comercioId,
      businessName,
      onOpenCheckout,
      playAssistantReceivedOnce,
      mirrorLocalTurn,
      syncConsumerLabelToServer,
      runAssistantTurn,
      sendMenuPrompt,
      answerCatalogIntent,
      answerLocationIntent,
      answerHoursIntent,
      answerContactIntent,
      answerPlatformIntent,
      answerDeliveryCoverageIntent,
      answerDeliveryEtaIntent,
      answerFulfillmentIntent,
      answerCancelPolicyIntent,
      answerPaymentIntent,
      confirmCartAction,
      confirmedProposalIds,
      commerceOrderingEnabled,
      spaAppointmentEnabled,
    ],
  );

  const sendMessage = useCallback(async () => {
    const text = draft.replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (isTyping) {
      // Queue instead of silently dropping Enter while “escribiendo…”.
      pendingSendRef.current = text;
      setPendingSendText(text);
      setDraft('');
      setAppointmentSeedHint(false);
      return;
    }
    pendingSendRef.current = null;
    setPendingSendText(null);
    setDraft('');
    await sendText(text);
  }, [draft, isTyping, sendText]);

  // Flush queued composer text once the current turn finishes.
  useEffect(() => {
    if (isTyping) return;
    const queued = pendingSendRef.current;
    if (!queued) return;
    pendingSendRef.current = null;
    setPendingSendText(null);
    void sendText(queued);
  }, [isTyping, sendText]);

  /** Spa service card → existing conversational appointment request flow. */
  const requestAppointmentForService = useCallback(
    (productId: string, serviceName: string) => {
      if (!spaAppointmentEnabled || isTyping) return;
      const fromCatalog = effectiveCatalog?.products.find((p) => p.id === productId);
      const name = (fromCatalog?.name || serviceName || '').trim();
      if (!name) return;
      setCatalogSheetOpen(false);
      setAppointmentSeedHint(false);
      setDraft('');
      void sendText(`Quiero solicitar una cita para ${name}`);
    },
    [effectiveCatalog, isTyping, sendText, spaAppointmentEnabled],
  );

  const onPickSuggestion = useCallback(
    (chip: ChatSuggestedChip) => {
      const contextual = chip as ChatContextualChip;
      if (
        !isQuickReplyActionable(
          contextual,
          quickReplyContextIdRef.current,
        )
      ) {
        return;
      }
      // One-shot: clear context so a double-tap cannot re-fire stale chips.
      quickReplyContextIdRef.current = null;
      const action = chip.action;
      switch (action.type) {
        case 'category':
          onSelectCategory(action.categoryId);
          break;
        case 'catalog':
          if (effectiveCatalog) openCatalogSheet(action.categoryId);
          else if (!isServicesTemplate) onOpenMenu();
          break;
        case 'cart':
          if (commerceOrderingEnabled) onOpenCart();
          break;
        case 'checkout':
          if (commerceOrderingEnabled) effectiveOnOpenCheckout?.();
          break;
        case 'configure_product':
          onConfigureProduct?.(action.productId);
          break;
        case 'payments':
          void sendText('Cómo pago');
          break;
        case 'location':
          void sendText('Envíame la ubicación');
          break;
        case 'hours':
          void sendText('¿Cuál es el horario?');
          break;
        case 'contact':
          void sendText('Quiero el WhatsApp del local');
          break;
        case 'text':
          void sendText(action.text);
          break;
      }
    },
    [
      effectiveCatalog,
      isServicesTemplate,
      onSelectCategory,
      openCatalogSheet,
      onOpenMenu,
      onOpenCart,
      commerceOrderingEnabled,
      effectiveOnOpenCheckout,
      onConfigureProduct,
      sendText,
    ],
  );

  const sendVoice = useCallback(
    async (payload: ChatVoicePayload) => {
      if (isTyping) return;
      setErrorText(null);
      const secs = Math.max(1, Math.round(payload.durationMs / 1000));
      const placeholder = `🎤 Nota de voz (${secs}s)`;
      const audioMime = payload.blob.type || 'audio/webm';
      const browserTranscript = isUnusableTranscript(payload.transcript)
        ? ''
        : (payload.transcript ?? '').trim();

      // Show the voice bubble immediately (WhatsApp): waveform + cancel + clock.
      const reply = replyToRef.current;
      setReplyTo(null);
      const attachmentId = `audio-${Date.now()}`;
      const needsUpload = !humanSupervisionActive;
      const userMsg = createMessage('user', needsUpload ? '' : placeholder, {
        replyTo: reply,
        deliveryStatus: needsUpload ? 'pending' : 'sent',
        voiceUrl: payload.url,
        voiceDurationMs: payload.durationMs,
        voicePending: needsUpload,
        uploadProgress: needsUpload ? 0.12 : undefined,
        attachments: [
          {
            id: attachmentId,
            kind: 'audio',
            name: 'Nota de voz',
            mime: audioMime,
            size: payload.blob.size,
            url: payload.url,
            analysis: browserTranscript || null,
          },
        ],
      });
      setMessages((prev) => [...prev, userMsg]);

      // While staff is attending, sync the note immediately (no STT / bot lock).
      if (humanSupervisionActive) {
        let dataUrl = payload.url;
        try {
          dataUrl = await blobToDataUrl(payload.blob);
        } catch {
          /* keep blob url */
        }
        const synced: ChatMessage = {
          ...userMsg,
          text: placeholder,
          voiceUrl: dataUrl,
          voicePending: false,
          deliveryStatus: 'delivered',
          uploadProgress: undefined,
          attachments: userMsg.attachments?.map((a) =>
            a.id === attachmentId ? { ...a, url: dataUrl } : a,
          ),
        };
        setMessages((prev) =>
          prev.map((m) => (m.id === userMsg.id ? synced : m)),
        );
        void syncLocalSupervisionTurn({
          comercioId,
          businessName,
          refs: {
            feedTokenRef: supervisionFeedTokenRef,
            conversationIdRef: supervisionConversationIdRef,
          },
          consumerText: placeholder,
          consumerMessageId: userMsg.id,
          consumerPayload: chatMessageToSupervisionPayload(synced),
          onWatch: () => setSupervisionWatchActive(true),
        });
        return;
      }

      const abort = new AbortController();
      uploadAbortRef.current.set(userMsg.id, abort);
      startUploadProgress(userMsg.id);

      // Header shows "escribiendo…" and the composer locks while we transcribe.
      setIsTyping(true);

      let serverTranscript = '';
      let note: string | null = null;
      // Live: ALWAYS ask the server STT (browser STT is often short/empty).
      // Not live: only when the browser gave us nothing, to surface why it can't.
      if (live || !browserTranscript) {
        try {
          // Some browsers hand back an untyped Blob — media route needs audio/*.
          const file = payload.blob.type
            ? payload.blob
            : new Blob([payload.blob], { type: audioMime });
          const form = new FormData();
          form.set('kind', 'audio');
          form.set('durationSec', String(Math.min(60, secs)));
          form.set('file', file, voiceFileName(audioMime));
          const res = await fetch(
            `/api/chat/${encodeURIComponent(comercioId)}/media`,
            { method: 'POST', body: form, signal: abort.signal },
          );
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            mode?: string;
            transcript?: string | null;
            note?: string | null;
            error?: string;
            message?: string;
          } | null;
          const t = (data?.transcript ?? '').trim();
          if (res.ok && data?.ok !== false && !isUnusableTranscript(t)) {
            serverTranscript = t;
          } else {
            note = describeVoiceMediaFailure(res.status, data);
          }
        } catch (err) {
          if (abort.signal.aborted) {
            clearUploadProgressTimer(userMsg.id);
            uploadAbortRef.current.delete(userMsg.id);
            setIsTyping(false);
            return;
          }
          note = 'No se pudo contactar el servicio de transcripción de voz.';
        }
      }

      if (abort.signal.aborted) {
        clearUploadProgressTimer(userMsg.id);
        uploadAbortRef.current.delete(userMsg.id);
        setIsTyping(false);
        return;
      }

      clearUploadProgressTimer(userMsg.id);
      uploadAbortRef.current.delete(userMsg.id);

      // Prefer the server transcript when it is more complete; browser is the fallback.
      const transcript =
        serverTranscript.length > browserTranscript.length
          ? serverTranscript
          : browserTranscript || serverTranscript;

      if (isUnusableTranscript(transcript)) {
        // Nothing to send to the model: never run a turn on the placeholder.
        const failMsg = createMessage('assistant', VOICE_NOT_UNDERSTOOD);
        setMessages((prev) => [
          ...markLatestUserMessage(
            prev.map((m) =>
              m.id === userMsg.id
                ? {
                    ...m,
                    text: placeholder,
                    voicePending: false,
                    uploadProgress: undefined,
                    deliveryStatus: 'sent' as const,
                  }
                : m,
            ),
            'read',
          ),
          failMsg,
        ]);
        if (note) setErrorText(note);
        playAssistantReceivedOnce(failMsg);
        setIsTyping(false);
        return;
      }

      if (DECLINE_RE.test(transcript)) setDeclinedComplements(true);
      const finalUserMsg: ChatMessage = {
        ...userMsg,
        text: transcript,
        voicePending: false,
        uploadProgress: undefined,
        deliveryStatus: 'sent',
        attachments: userMsg.attachments?.map((a) =>
          a.id === attachmentId ? { ...a, analysis: transcript } : a,
        ),
      };
      setMessages((prev) =>
        prev.map((m) => (m.id === userMsg.id ? finalUserMsg : m)),
      );
      const nextMessages = [...messages, finalUserMsg];
      if (await answerCatalogIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerLocationIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerDeliveryCoverageIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerDeliveryEtaIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerFulfillmentIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerHoursIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerContactIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerPlatformIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerCancelPolicyIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      if (await answerPaymentIntent(transcript)) {
        setIsTyping(false);
        return;
      }
      // runAssistantTurn owns the typing indicator from here on.
      await runAssistantTurn(transcript, nextMessages);
    },
    [
      isTyping,
      humanSupervisionActive,
      messages,
      live,
      runAssistantTurn,
      comercioId,
      businessName,
      answerCatalogIntent,
      answerLocationIntent,
      answerHoursIntent,
      answerContactIntent,
      answerPlatformIntent,
      answerDeliveryCoverageIntent,
      answerDeliveryEtaIntent,
      answerFulfillmentIntent,
      answerCancelPolicyIntent,
      answerPaymentIntent,
      playAssistantReceivedOnce,
      startUploadProgress,
      clearUploadProgressTimer,
    ],
  );

  const sendFile = useCallback(
    async (payload: ChatFilePayload) => {
      if (isTyping) return;
      setErrorText(null);

      const persistImage = async () => {
        let persistedUrl = payload.url;
        try {
          persistedUrl = await fileToPersistedDataUrl(payload.file);
          if (payload.url.startsWith('blob:')) {
            try {
              URL.revokeObjectURL(payload.url);
            } catch {
              /* ignore */
            }
          }
        } catch {
          persistedUrl = payload.url;
        }
        return persistedUrl;
      };

      // Images in chat are not payment proofs — steer the customer to checkout.
      if (payload.kind === 'image') {
        const label = `📷 ${payload.file.name || 'Imagen'}`;
        const attachmentId = `file-${Date.now()}`;
        const reply = replyToRef.current;
        setReplyTo(null);
        // Optimistic bubble with blob preview + cancel overlay (WhatsApp).
        const userMsg = createMessage('user', label, {
          replyTo: reply,
          deliveryStatus: 'pending',
          mediaPending: true,
          uploadProgress: 0.12,
          attachments: [
            {
              id: attachmentId,
              kind: 'image',
              name: payload.file.name || label,
              mime: payload.file.type || 'image/jpeg',
              size: payload.file.size,
              url: payload.url,
              analysis: null,
            },
          ],
        });
        setMessages((prev) => [...prev, userMsg]);
        const abort = new AbortController();
        uploadAbortRef.current.set(userMsg.id, abort);
        startUploadProgress(userMsg.id);

        let persistedUrl = payload.url;
        try {
          persistedUrl = await persistImage();
        } catch {
          persistedUrl = payload.url;
        }
        if (abort.signal.aborted) {
          clearUploadProgressTimer(userMsg.id);
          uploadAbortRef.current.delete(userMsg.id);
          return;
        }
        clearUploadProgressTimer(userMsg.id);
        uploadAbortRef.current.delete(userMsg.id);

        const ready: ChatMessage = {
          ...userMsg,
          mediaPending: false,
          uploadProgress: undefined,
          deliveryStatus: 'sent',
          attachments: [
            {
              id: attachmentId,
              kind: 'image',
              name: payload.file.name || label,
              mime: payload.file.type || 'image/jpeg',
              size: payload.file.size,
              url: persistedUrl,
              analysis: null,
            },
          ],
        };
        setMessages((prev) =>
          prev.map((m) => (m.id === userMsg.id ? ready : m)),
        );
        const withUser = [...messages, ready];
        saveChatHistory(comercioId, withUser);

        if (humanSupervisionActive) {
          void syncLocalSupervisionTurn({
            comercioId,
            businessName,
            refs: {
              feedTokenRef: supervisionFeedTokenRef,
              conversationIdRef: supervisionConversationIdRef,
            },
            consumerText: label,
            consumerMessageId: userMsg.id,
            consumerPayload: chatMessageToSupervisionPayload(ready),
            onWatch: () => setSupervisionWatchActive(true),
          });
          setMessages((prev) => markLatestUserMessage(prev, 'delivered'));
          return;
        }

        setIsTyping(true);
        await sleep(humanLocalReplyMs());
        if (abort.signal.aborted) {
          setIsTyping(false);
          return;
        }
        const notice = createMessage(
          'assistant',
          'Si es un *comprobante de pago*, adjúntalo en el *checkout* al confirmar el pedido (ahí queda registrado para el local). Desde el chat no procesamos comprobantes.',
          cartCount > 0 && onOpenCheckout
            ? {
                cartActions: [
                  {
                    type: 'open_checkout',
                    requires_confirmation: true,
                    proposal_id: `checkout_proof_${Date.now().toString(36)}`,
                    catalog_fingerprint: null,
                    label: 'Ir al checkout',
                  },
                ],
              }
            : undefined,
        );
        const next = [...markLatestUserMessage(withUser, 'read'), notice];
        setMessages(next);
        saveChatHistory(comercioId, next);
        playAssistantReceivedOnce(notice);
        setIsTyping(false);
        return;
      }

      const label = `📎 ${payload.file.name || 'Archivo'}`;
      let fileUrl = payload.url;
      try {
        fileUrl = await blobToDataUrl(payload.file);
      } catch {
        fileUrl = payload.url;
      }
      const attachment: ChatAttachment = {
        id: `file-${Date.now()}`,
        kind: 'file',
        name: payload.file.name || label,
        mime: payload.file.type || 'application/octet-stream',
        size: payload.file.size,
        url: fileUrl,
        analysis: null,
      };
      const reply = replyToRef.current;
      setReplyTo(null);
      const userMsg = createMessage('user', label, {
        replyTo: reply,
        deliveryStatus: 'sent',
        attachments: [attachment],
      });
      const withUser = [...messages, userMsg];
      setMessages(withUser);

      if (humanSupervisionActive) {
        void syncLocalSupervisionTurn({
          comercioId,
          businessName,
          refs: {
            feedTokenRef: supervisionFeedTokenRef,
            conversationIdRef: supervisionConversationIdRef,
          },
          consumerText: label,
          consumerMessageId: userMsg.id,
          consumerPayload: chatMessageToSupervisionPayload(userMsg),
          onWatch: () => setSupervisionWatchActive(true),
        });
        setMessages((prev) => markLatestUserMessage(prev, 'delivered'));
        return;
      }

      setIsTyping(true);
      await sleep(humanLocalReplyMs());
      const notice = createMessage(
        'assistant',
        'Recibí el archivo. Si es un *comprobante de pago*, súbelo en el *checkout* al pagar para que el restaurante lo vea con el pedido.',
        cartCount > 0 && onOpenCheckout
          ? {
              cartActions: [
                {
                  type: 'open_checkout',
                  requires_confirmation: true,
                  proposal_id: `checkout_file_${Date.now().toString(36)}`,
                  catalog_fingerprint: null,
                  label: 'Ir al checkout',
                },
              ],
            }
          : undefined,
      );
      const next = [...markLatestUserMessage(withUser, 'read'), notice];
      setMessages(next);
      playAssistantReceivedOnce(notice);
      setIsTyping(false);
    },
    [
      isTyping,
      humanSupervisionActive,
      messages,
      comercioId,
      businessName,
      cartCount,
      onOpenCheckout,
      playAssistantReceivedOnce,
      startUploadProgress,
      clearUploadProgressTimer,
    ],
  );

  /** Pull-to-refresh: re-attach welcome categories from the live catalog. */
  const refreshConversation = useCallback(() => {
    setErrorText(null);
    const categories = welcomeCategories(effectiveCatalog);
    setMessages((prev) => {
      const idx = prev.findIndex((m) => m.isWelcome);
      if (idx < 0) return prev;
      const next = prev.slice();
      next[idx] = { ...next[idx], catalogCategories: categories };
      return next;
    });
  }, [effectiveCatalog]);

  const spaHoursEnabled =
    !isServicesTemplate || spaComponents.includes('hours');
  const spaWhatsAppEnabled =
    !isServicesTemplate ||
    spaComponents.includes('whatsapp') ||
    spaComponents.includes('human_contact');
  const spaBusinessInfoEnabled =
    !isServicesTemplate || spaComponents.includes('business_info');

  const suggestedChips = useMemo(() => {
    const built = buildContextualQuickReplies({
      catalog: effectiveCatalog,
      cartCount: commerceOrderingEnabled ? cartCount : 0,
      messages,
      activeCategoryId:
        messages[messages.length - 1]?.catalogCategoryId ?? null,
      hasPaymentMethods:
        commerceOrderingEnabled && paymentMethods.length > 0,
      hasBusinessLocation:
        spaBusinessInfoEnabled && Boolean(businessLocation),
      hasBusinessHours: spaHoursEnabled && Boolean(businessHours),
      hasWhatsApp: spaWhatsAppEnabled && Boolean(whatsappUrl),
      suppressComplements: declinedComplements || !commerceOrderingEnabled,
      pendingSizeChoices: commerceOrderingEnabled
        ? pendingConfiguration?.size_choices ?? null
        : null,
      servicesMode: isServicesTemplate,
    });
    quickReplyContextIdRef.current = built.context?.id ?? null;
    return built.chips;
  }, [
    effectiveCatalog,
    cartCount,
    commerceOrderingEnabled,
    messages,
    paymentMethods.length,
    spaBusinessInfoEnabled,
    businessLocation,
    spaHoursEnabled,
    businessHours,
    spaWhatsAppEnabled,
    whatsappUrl,
    declinedComplements,
    pendingConfiguration,
    isServicesTemplate,
  ]);

  const shareLocation = useCallback(
    async (location: ChatSharedLocation) => {
      if (isTyping) return;
      if (!commerceOrderingEnabled) {
        setMessages((prev) => [
          ...prev,
          createMessage(
            'assistant',
            'Gracias por compartir tu ubicación. En este negocio el chat no cotiza delivery ni abre checkout; usa el WhatsApp del local si necesitas coordinar una visita (las citas en línea aún no están disponibles).',
          ),
        ]);
        return;
      }
      setErrorText(null);
      setIsTyping(true);
      const geocoded = await reverseGeocodeLabel(location.lat, location.lng);
      const label =
        geocoded ||
        location.label?.trim() ||
        `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`;
      const enriched: ChatSharedLocation = { ...location, label };
      const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${location.lat},${location.lng}`,
      )}`;
      const reply = replyToRef.current;
      setReplyTo(null);
      const userMsg = createMessage(
        'user',
        `Compartí mi ubicación para delivery: ${label}`,
        {
          replyTo: reply,
          deliveryStatus: 'sent',
          location: {
            lat: location.lat,
            lng: location.lng,
            label,
            address: geocoded,
            kind: 'customer',
            mapsUrl,
          },
        },
      );
      const withUser = [...messages, userMsg];
      setMessages(withUser);
      saveChatHistory(comercioId, withUser);

      const quoted = onQuoteDeliveryAt?.(enriched);
      const result = buildDeliveryLocationReply({
        supportsDelivery: quoted?.supportsDelivery ?? false,
        pickupAvailable: quoted?.pickupAvailable,
        quote: quoted?.quote ?? null,
        feeLabel: quoted?.feeLabel ?? null,
        currency: quoted?.currency ?? null,
      });

      // Seed pin for later checkout — never auto-open the sheet.
      if (
        result.kind === 'quoted' ||
        result.kind === 'free' ||
        result.kind === 'blocked'
      ) {
        onShareLocationForDelivery?.(enriched);
      }

      await sleep(humanLocalReplyMs());
      const assistantMsg = createMessage('assistant', result.message, {
        cartActions:
          result.openCheckout && onOpenCheckout && cartCount > 0
            ? [
                {
                  type: 'open_checkout',
                  requires_confirmation: true,
                  proposal_id: `checkout_del_${Date.now().toString(36)}`,
                  catalog_fingerprint: null,
                  label: 'Continuar al checkout',
                },
              ]
            : undefined,
      });
      const next = [...markLatestUserMessage(withUser, 'read'), assistantMsg];
      setMessages(next);
      saveChatHistory(comercioId, next);
      playAssistantReceivedOnce(assistantMsg);
      setIsTyping(false);
    },
    [
      isTyping,
      messages,
      onQuoteDeliveryAt,
      onShareLocationForDelivery,
      onOpenCheckout,
      cartCount,
      comercioId,
      playAssistantReceivedOnce,
    ],
  );

  const onPhoneLinkClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest('a[data-chat-link="phone"]');
      if (!link) return;
      event.preventDefault();
      event.stopPropagation();
      const raw =
        link.getAttribute('data-chat-phone-raw') ||
        link.textContent ||
        '';
      const display =
        link.getAttribute('data-chat-phone-display') || raw;
      if (!raw.trim()) return;
      setPhoneAction({ raw: raw.trim(), display: display.trim() || raw.trim() });
    },
    [],
  );

  const openImage = useCallback((src: string, alt: string) => {
    if (!src) return;
    setMediaLightbox({ src, alt });
  }, []);

  return (
    <section
      ref={frameRef}
      className="relative z-[55] flex w-full flex-col overflow-hidden"
      style={{
        ...frameStyle,
        ...themeStyle,
        backgroundColor: 'var(--chat-bg)',
        color: 'var(--chat-text)',
      }}
      aria-labelledby={regionId}
      data-chatbot-preview="1"
      data-chatbot-runtime={live ? '1' : '0'}
      data-chatbot-phase="3.3-ui"
      data-chatbot-typing={isTyping ? '1' : '0'}
      data-chat-theme={theme}
      data-cart-count={cartCount}
      data-chat-sounds={soundsEnabled ? '1' : '0'}
      onClick={onPhoneLinkClick}
      onPointerDownCapture={() => {
        unlockChatSounds();
        prefetchChatSounds();
      }}
    >
      {/* Centered column matches the public menu shell (max-w-5xl). */}
      <div
        className="flex h-full min-h-0 w-full flex-col overflow-hidden"
        data-chat-shell="1"
      >
      <h2 id={regionId} className="sr-only">
        Asistente virtual de {businessName}
      </h2>

      <ChatHeader
        businessName={businessName}
        logoUrl={logoUrl}
        initialLetter={initialLetter}
        cartCount={commerceOrderingEnabled ? cartCount : 0}
        cartTotalLabel={cartTotalLabel}
        theme={theme}
        onToggleTheme={toggleTheme}
        onBack={onOpenMenu}
        onOpenMenu={onOpenMenu}
        onOpenCart={onOpenCart}
        onNewConversation={resetConversation}
        onOpenCheckout={effectiveOnOpenCheckout}
        whatsappUrl={whatsappUrl}
        showCheckoutHint={
          commerceOrderingEnabled &&
          cartCount > 0 &&
          Boolean(effectiveOnOpenCheckout)
        }
        hideCommerceActions={!commerceOrderingEnabled}
        isTyping={isTyping || (humanSupervisionActive && peerTyping)}
        subtitle={
          humanSupervisionActive && !peerTyping && !isTyping
            ? 'en línea'
            : undefined
        }
        soundsEnabled={soundsEnabled}
        onToggleSounds={() => {
          const next = !soundsEnabled;
          setChatSoundsEnabled(next);
          setSoundsEnabled(next);
        }}
        onOpenAvatar={
          logoUrl ? () => openImage(logoUrl, businessName) : undefined
        }
        onOpenProfile={() => setProfileOpen(true)}
        servicesMode={isServicesTemplate}
      />

      {!live &&
      (authReason === 'gemini_unconfigured' ||
        authReason === 'chatbot_disabled' ||
        authReason === 'production_blocked' ||
        authReason === 'quota_backend_not_persistent') ? (
        <div
          className="shrink-0 border-b px-3 py-1.5 text-[12px] text-[var(--chat-text-muted)]"
          style={{
            backgroundColor: 'var(--chat-header)',
            borderColor: 'var(--chat-header-border)',
          }}
        >
          {isServicesTemplate
            ? 'El asistente no está disponible ahora. Explora los servicios o escribe al WhatsApp del local.'
            : 'El asistente no está disponible ahora. Usa el menú o habla con el restaurante.'}
        </div>
      ) : null}

      <ChatMessageList
        messages={messages}
        isTyping={isTyping || (humanSupervisionActive && peerTyping)}
        errorText={errorText}
        theme={theme}
        confirmedProposalIds={confirmedProposalIds}
        onConfirmCartAction={
          commerceOrderingEnabled ? confirmCartAction : undefined
        }
        onDismissCartAction={
          commerceOrderingEnabled ? dismissCartAction : undefined
        }
        onSubmitAppointment={
          isServicesTemplate ? submitAppointmentRequest : undefined
        }
        onCompleteAppointmentFields={
          spaAppointmentEnabled ? submitAppointmentFromFields : undefined
        }
        onPickChoice={
          spaAppointmentEnabled
            ? (choice) => {
                void sendText(choice.text);
              }
            : undefined
        }
        appointmentSubmitBusyId={appointmentSubmitBusyId}
        spaWhatsappUrl={whatsappUrl}
        spaWhatsappDigits={spaWhatsappDigits}
        onCancelAppointmentReceipt={
          spaAppointmentEnabled ? cancelAppointmentReceipt : undefined
        }
        onRescheduleAppointmentReceipt={
          spaAppointmentEnabled ? rescheduleAppointmentReceipt : undefined
        }
        onBrowseServicesFromAppointment={
          spaAppointmentEnabled
            ? () => {
                try {
                  (document.activeElement as HTMLElement | null)?.blur?.();
                } catch {
                  /* ignore */
                }
                openCatalogSheet(null);
              }
            : undefined
        }
        onConfigureProduct={
          commerceOrderingEnabled ? onConfigureProduct : undefined
        }
        onAddSimpleProduct={
          commerceOrderingEnabled ? onAddSimpleProduct : undefined
        }
        onRequestAppointment={
          spaAppointmentEnabled ? requestAppointmentForService : undefined
        }
        onOpenServiceDetails={
          spaAppointmentEnabled ? (card) => setSpaDetailsCard(card) : undefined
        }
        comercioId={comercioId}
        cartActionBusy={cartBusy}
        onReply={(m) =>
          setReplyTo(
            buildChatReplyRef(
              m,
              m.senderLabel === 'Restaurante'
                ? businessName
                : m.role === 'user'
                  ? 'Tú'
                  : m.senderLabel || businessName,
            ),
          )
        }
        onReact={(m, emoji) => void reactToMessage(m, emoji)}
        onSelectCategory={effectiveCatalog ? onSelectCategory : undefined}
        onSeeAllCatalog={effectiveCatalog ? openCatalogSheet : undefined}
        servicesMode={isServicesTemplate}
        onOpenCheckout={effectiveOnOpenCheckout}
        onCloseSaleWantMore={handleCloseSaleWantMore}
        onCloseSaleReadyToPay={handleCloseSaleReadyToPay}
        onOpenImage={openImage}
        onCancelUpload={cancelUpload}
        onRefresh={refreshConversation}
        voiceAvatarUrl={logoUrl}
        voiceAvatarLetter={initialLetter}
        composerFocusTick={composerFocusTick}
      />

      <ChatSuggestedReplies
        chips={suggestedChips}
        hidden={isTyping || recording || supervisionClosed}
        onPick={onPickSuggestion}
      />

      {humanSupervisionActive && !supervisionClosed ? (
        <div
          className="shrink-0 border-t px-3 py-1.5 text-[12px] text-[var(--chat-text-muted)]"
          style={{
            backgroundColor: 'var(--chat-header)',
            borderColor: 'var(--chat-header-border)',
          }}
        >
          {isServicesTemplate
            ? 'El local está atendiendo esta conversación.'
            : 'El restaurante está atendiendo esta conversación.'}
        </div>
      ) : null}

      {supervisionClosed ? (
        <div
          className="shrink-0 border-t px-4 py-3.5"
          style={{
            backgroundColor: 'var(--chat-composer)',
            borderColor: 'var(--chat-header-border)',
            paddingBottom: 'max(0.85rem, env(safe-area-inset-bottom))',
          }}
          role="status"
          data-chat-composer-locked="1"
        >
          <p className="mx-auto max-w-5xl text-center text-[13.5px] leading-snug text-[var(--chat-text-muted)]">
            No puedes enviar mensajes porque esta conversación está archivada.
          </p>
          <button
            type="button"
            className="mx-auto mt-2 block text-[13px] font-semibold text-[var(--chat-send)]"
            onClick={resetConversation}
            data-chat-new-conversation="1"
          >
            Nueva conversación
          </button>
        </div>
      ) : (
        <>
          {pendingSendText ? (
            <div
              className="shrink-0 border-t px-3 py-2 text-[12.5px] leading-snug text-[var(--chat-text)]"
              style={{
                backgroundColor:
                  'color-mix(in srgb, #c9a227 16%, var(--chat-composer))',
                borderColor: 'var(--chat-header-border)',
              }}
              role="status"
              data-chat-pending-send="1"
            >
              <p className="font-medium">Mensaje en espera</p>
              <p className="mt-0.5 line-clamp-2 text-[var(--chat-text-muted)]">
                Se enviará al terminar la respuesta: “{pendingSendText}”
              </p>
              <button
                type="button"
                className="mt-1 text-[12px] font-semibold text-[var(--chat-send)]"
                onClick={() => {
                  pendingSendRef.current = null;
                  setPendingSendText(null);
                }}
                data-chat-pending-send-cancel="1"
              >
                Cancelar
              </button>
            </div>
          ) : null}
          {appointmentSeedHint && draft.trim() ? (
            <div
              className="shrink-0 border-t px-3 py-2 text-[12.5px] leading-snug text-[var(--chat-text)]"
              style={{
                backgroundColor:
                  'color-mix(in srgb, #2f6f53 14%, var(--chat-composer))',
                borderColor: 'var(--chat-header-border)',
              }}
              role="status"
              data-chat-appt-seed-hint="1"
            >
              <p className="font-medium">
                Listo: revisa el mensaje y pulsa enviar para solicitar la cita.
              </p>
              <p className="mt-0.5 text-[var(--chat-text-muted)]">
                El spa la revisará; aún no queda confirmada.
              </p>
            </div>
          ) : null}
          <ChatComposer
            onRecordingChange={setRecording}
            value={draft}
            disabled={isTyping}
            replyTo={replyTo}
            onClearReply={() => setReplyTo(null)}
            replyAuthorFallback={businessName}
            onTypingActivity={
              humanSupervisionActive
                ? () => onConsumerTypingActivity()
                : undefined
            }
            onComposerFocus={() => setComposerFocusTick((t) => t + 1)}
            onChange={(next) => {
              setDraft(next);
              if (!next.trim()) setAppointmentSeedHint(false);
            }}
            onSend={() => {
              setAppointmentSeedHint(false);
              void sendMessage();
            }}
            onSendVoice={(payload) => {
              setAppointmentSeedHint(false);
              void sendVoice(payload);
            }}
            onSendFile={(payload) => {
              void sendFile(payload);
            }}
            onShareLocation={(location) => {
              void shareLocation(location);
            }}
            servicesMode={isServicesTemplate}
          />
        </>
      )}
      </div>

      {effectiveCatalog ? (
        <ChatCatalogSheet
          open={catalogSheetOpen}
          catalog={effectiveCatalog}
          initialCategoryId={catalogSheetCategoryId}
          servicesMode={isServicesTemplate}
          onClose={() => setCatalogSheetOpen(false)}
          onConfigureProduct={(productId) => {
            // Close first so ProductOptionsSheet (parent overlay) isn't hidden behind it.
            setCatalogSheetOpen(false);
            onConfigureProduct?.(productId);
          }}
          onAddSimpleProduct={
            commerceOrderingEnabled ? onAddSimpleProduct : undefined
          }
          onRequestAppointment={
            spaAppointmentEnabled
              ? (productId, serviceName) => {
                  setCatalogSheetOpen(false);
                  requestAppointmentForService(productId, serviceName);
                }
              : undefined
          }
          onOpenServiceDetails={
            spaAppointmentEnabled
              ? (card) => {
                  setCatalogSheetOpen(false);
                  setSpaDetailsCard(card);
                }
              : undefined
          }
        />
      ) : null}

      {spaAppointmentEnabled ? (
        <ChatSpaServiceDetailsSheet
          open={Boolean(spaDetailsCard)}
          card={spaDetailsCard}
          comercioId={comercioId}
          onClose={() => setSpaDetailsCard(null)}
          onRequestAppointment={requestAppointmentForService}
        />
      ) : null}

      <ChatPhoneActionSheet
        phone={phoneAction}
        onClose={() => setPhoneAction(null)}
      />

      <ChatBusinessProfileSheet
        open={profileOpen}
        profile={{
          name: businessName,
          logoUrl,
          initialLetter,
          address: businessLocation?.address ?? null,
          whatsappUrl,
          whatsappDisplay,
          location: businessLocation,
          hours: businessHours,
        }}
        onClose={() => setProfileOpen(false)}
        onOpenAvatar={(src, alt) => {
          setProfileOpen(false);
          openImage(src, alt);
        }}
      />

      <ChatMediaLightbox
        media={mediaLightbox}
        onClose={() => setMediaLightbox(null)}
      />
    </section>
  );
}
