/**
 * Asistente Maestro — shared types (Package 1).
 * Identity provenance must never silently upgrade inferred → verified.
 */

export type WaMasterProvenance = 'verified_db' | 'confirmed_user' | 'inferred_ai' | 'unknown';

export type WaMasterRole =
  | 'unknown'
  | 'new_contact'
  | 'possible_consumer'
  | 'merchant_candidate'
  | 'merchant_member'
  | 'mixed';

export type WaMasterIntent =
  | 'greeting'
  | 'clarify_role'
  | 'consumer.search'
  | 'consumer.product'
  | 'consumer.hours'
  | 'consumer.delivery'
  | 'consumer.order_help'
  | 'consumer.complaint'
  | 'commercial.info'
  | 'commercial.pricing'
  | 'commercial.register'
  | 'commercial.resume_signup'
  | 'admin.view_menu'
  | 'admin.edit_product'
  | 'admin.edit_price'
  | 'admin.availability'
  | 'admin.hours'
  | 'admin.fx'
  | 'admin.delivery'
  | 'admin.settings'
  | 'admin.menu_links'
  | 'support.issue'
  | 'support.question'
  | 'support.human'
  | 'privacy.rectify'
  | 'privacy.delete'
  | 'multi'
  | 'unknown';

export type WaMasterSpecialist = 'consumer' | 'commercial' | 'admin' | 'support' | 'orchestrator';

export type WaMasterComercioRef = {
  comercioId: string;
  publicName: string;
  slug: string | null;
  matchField: 'whatsapp' | 'telefonos' | 'supervision_whatsapp' | 'owner_auth' | 'user_confirmed';
  provenance: WaMasterProvenance;
};

export type WaMasterIdentity = {
  fromDigits: string;
  role: WaMasterRole;
  comercios: WaMasterComercioRef[];
  possibleConsumer: boolean;
  consumerOrderSignal: boolean;
  provenanceNotes: string[];
};

/** L1 — recent turns */
export type WaMasterTurn = {
  role: 'user' | 'assistant' | 'system' | 'tool';
  text: string;
  atMs: number;
  intent?: WaMasterIntent;
  specialist?: WaMasterSpecialist;
};

export type WaMasterRestaurantRef = {
  id: string;
  slug: string;
  nombre: string;
  menuUrl: string;
  chatUrl?: string | null;
};

export type WaMasterSignupDraft = {
  businessName: string | null;
  city: string | null;
  category: string | null;
  stage: 'intro' | 'need' | 'pricing' | 'ready_register' | 'waiting_panel';
};

export type WaMasterAdminProposal = {
  comercioId: string;
  action: 'edit_price' | 'add_product' | 'set_availability' | 'set_fx' | 'set_hours' | 'set_delivery';
  label: string;
  currentValue: string | null;
  proposedValue: string;
  /** Only executable when auth.authorized + confirm. */
  requiresAuth: true;
};

/** L2 — compact rolling summary */
export type WaMasterSummary = {
  activeService: WaMasterSpecialist | null;
  selectedComercioId: string | null;
  goal: string | null;
  pendingQuestion: string | null;
  proposedAction: string | null;
  askedFields: string[];
  recentErrors: string[];
  humanIntervened: boolean;
  lastIntent: WaMasterIntent | null;
  updatedAtMs: number;
  /**
   * Last zone the user asserted in a message. Store only — never echo into
   * replies unless the current message also states the city.
   */
  zone: string | null;
  lastRestaurants: WaMasterRestaurantRef[];
  /** Restaurants shown earlier in this conversation (bounded): lets the person go back to one by name. */
  seenRestaurants?: WaMasterRestaurantRef[];
  signupDraft: WaMasterSignupDraft | null;
  pendingAdminProposal: WaMasterAdminProposal | null;
  /** Last issued handoff URL (avoid repeat spam). */
  lastHandoffUrl: string | null;
  lastHandoffAtMs: number | null;
  /**
   * Spa WA→web invite already sent for this comercioId in the session
   * (component `wa_web_invite`; fail-closed / once per shop).
   */
  spaWaWebInviteSentFor?: string | null;
  /** Smart menu navigation (numbered, contextual). */
  menuId: string | null;
  menuProfile: string | null;
  menuUpdatedAtMs: number;
  misunderstandCount: number;
  supportIssueText: string | null;
  /** Central brain: one open follow-up (zone / restaurant name / offered assistant link). */
  brainPending?: WaMasterBrainPending | null;
  /** Last point the person shared (WhatsApp location or a geocoded address). Ephemeral. */
  geo?: { lat: number; lng: number; label?: string | null; atMs: number; approx?: 'city' | 'place' } | null;
  /**
   * The restaurant the person is working with (picked from a list or named). It survives topic
   * changes so "¿cuáles son las más baratas?" is answered about THAT menu, not from scratch.
   */
  activeRestaurant?: WaMasterRestaurantRef | null;
  /** Products of the active menu we last showed (ids): lets "el total" / "la segunda" resolve. */
  lastMenuView?: WaMasterMenuView | null;
  /** The numbered options the last reply offered: a bare "2" is translated through them. */
  quickOptions?: { atMs: number; options: Array<{ label: string; say: string }> } | null;
  /** What they were looking for ("hamburguesas"): the default category once a restaurant is picked. */
  foodHint?: string | null;
  /** The place the person described in words ("Los Palos Grandes, Caracas"), to verify coverage. */
  placeText?: string | null;
  /**
   * The search the person is currently doing (what, where, preferences, restaurants ruled out).
   * A newer explicit request replaces it; "empecemos de nuevo" clears it (location is kept).
   */
  task?: WaMasterTask | null;
  /** When `activeRestaurant` was last chosen/confirmed: it expires instead of lingering forever. */
  activeAtMs?: number | null;
  /**
   * Router work items (edit context, drafts). Deliberately OUTSIDE `task` / `brainPending`: those are
   * consumer state that topic changes and "empecemos de nuevo" clear. Work items only end by an
   * explicit cancel, completion, or real expiry (`expiresAtMs`, enforced on every load and save).
   */
  workItems?: WaMasterWorkItem[];
};

export type WaMasterWorkItemKind = 'edit' | 'draft';
export type WaMasterWorkItemState = 'open' | 'parked' | 'awaiting_user' | 'ready';

/** What a merchant was in the middle of (edit one product / create one product) — survives topic changes. */
export type WaMasterWorkItem = {
  id: string;
  kind: WaMasterWorkItemKind;
  state: WaMasterWorkItemState;
  /** Business this item belongs to. Null only when the number has several businesses and none was chosen. */
  comercioId: string | null;
  /** Merchant domain ("price", "product", "availability", "photo", "category"…). */
  field: string;
  /** What the merchant called the product ("pizza margarita"). Never invented. */
  productHint: string | null;
  /** Values the merchant actually said (e.g. `{ precio: '8' }`). Missing ones are listed in `missing`, never filled in. */
  fields: Record<string, string>;
  missing: string[];
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
};

export type WaMasterTask = {
  food: { category: string | null; query: string | null; label: string | null } | null;
  /** City / region of the search ("Caracas"). */
  zone: string | null;
  /** They asked for low prices ("económicas", "baratas"): sort and compare by price. */
  cheap: boolean;
  /** They only want restaurants that deliver to where they are. */
  delivery?: boolean;
  /** Restaurants ruled out for THIS task (folded names). */
  excluded: string[];
  /** What the last turn did with this task (a search lists restaurants; a comparison opened menus). */
  op?: 'search' | 'compare' | 'menu' | null;
  /** Restaurants whose menus were opened for this task (ids), so a follow-up reuses THEM. */
  investigated?: string[];
  /** Products read in the last comparison (ids), in the menu currency of each restaurant. */
  consulted?: Array<{ slug: string; productId: string; nombre: string; price: number; currency: string }>;
  /** The last directory search: total matches, whether EVERY page was read, how many were listed. */
  lastSearch?: { total: number; complete: boolean; shown: number; atMs: number } | null;
  /** Restaurant ids already listed for THIS search, so "muéstrame otros" keeps paging forward. */
  shownIds?: string[];
  atMs: number;
};

export type WaMasterMenuView = {
  slug: string;
  category: string | null;
  /** Product ids in the order they were shown. */
  productIds: string[];
  /** Quantities chosen so far (default 1 per shown product). */
  qty?: Record<string, number>;
  /**
   * The product and option ids already chosen (size, flavor, extras, removals).
   * A later turn updates only the attribute the person changes.
   */
  offer?: {
    productId: string;
    tamanoId?: string;
    grupos?: Record<string, string[]>;
    ajusteIds?: string[];
    exclusionesIds?: string[];
  } | null;
  atMs: number;
};

export type WaMasterBrainPending = {
  /** `product_intent`: we asked a registered business owner whether a product they named is to CONSUME or to MANAGE (the product is in `query`). `delivery`: waiting for the person's location to quote `comercioId`'s delivery fee. `foreign_denied`: we refused a foreign shop; hold admin handoffs until they clearly ask about THEIR shop (G-07). */
  kind: 'zone' | 'name' | 'offer' | 'delivery' | 'product_intent' | 'foreign_denied';
  comercioId?: string | null;
  /** The person asked for places "near me": answer with a location or an address. */
  near?: boolean;
  topic: string;
  query?: string | null;
  category?: string | null;
  openOnly?: boolean;
  url?: string | null;
  panelHint?: string | null;
  atMs: number;
};

/** L3 — durable contact profile (no secrets) */
export type WaMasterProfile = {
  fromDigits: string;
  roles: WaMasterRole[];
  linkedComercioIds: string[];
  preferences: Record<string, string>;
  preferenceProvenance: Record<string, WaMasterProvenance>;
  lastIntent: WaMasterIntent | null;
  attentionState: 'ai' | 'human' | 'closed';
  lastActiveAtMs: number;
  retentionUntilMs: number | null;
};

export type WaMasterMemory = {
  turns: WaMasterTurn[];
  summary: WaMasterSummary;
  profile: WaMasterProfile;
};

export type WaMasterOrchestratorInput = {
  fromDigits: string;
  text: string;
  messageId: string;
  nowMs: number;
  identity: WaMasterIdentity;
  /** Accepts partial L2 summaries; orchestrator normalizes missing fields. */
  memory: Omit<WaMasterMemory, 'summary'> & {
    summary: Partial<WaMasterSummary> & Pick<WaMasterSummary, 'updatedAtMs'>;
  };
  /** When Gemini path is disabled or exhausted. */
  forceDeterministic?: boolean;
  /**
   * Intelligent router for this turn (only set when the router flag is on AND this number is in
   * the router allowlist). Absent → the previous behaviour, untouched.
   */
  router?: import('./router/scope').WaMasterRouterTurn;
};

export type WaMasterOrchestratorResult = {
  replies: string[];
  intents: WaMasterIntent[];
  specialist: WaMasterSpecialist;
  memory: WaMasterMemory;
  escalateHuman: boolean;
  toolsUsed: string[];
  mode: 'deterministic' | 'gemini' | 'fallback';
  dedupeKey: string;
  /** When set, entry may also send a voice note (text still sent). */
  voiceScript?: string | null;
};
