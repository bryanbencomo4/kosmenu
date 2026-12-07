/**
 * Structured in-chat cards for the business assistant (types only — shared with the client).
 * One `card` per assistant turn; the client renders it by `type`.
 */

export type ProductFormValues = {
  nombre: string;
  precio: number | null;
  categoriaId: string | null;
  descripcion: string;
  precioComparacion: number | null;
};

export type ProductFormCard = {
  type: 'product_form';
  mode: 'create' | 'edit';
  productId?: string;
  currency: string;
  categories: Array<{ id: string; nombre: string }>;
  /** Values the pending proposal would save (or current values when nothing is proposed yet). */
  values: ProductFormValues;
};

/** Read-only product glance for exact price / ficha consults (no writes). */
export type ProductSheetCard = {
  type: 'product_sheet';
  shopName: string;
  productName: string;
  currency: string;
  basePrice: number | null;
  sizes: Array<{ label: string; price: number }>;
  /** Size the user asked about, if any (Grande / Normal). */
  highlightedSize: string | null;
  available: boolean | null;
  description: string | null;
  categoryName: string | null;
  imageUrl: string | null;
};

export type HoursCardDay = {
  key: string;
  label: string;
  open: boolean;
  ranges: Array<{ start: string; end: string }>;
};

export type HoursCard = {
  type: 'hours';
  shopName: string;
  enLinea: boolean | null;
  canEdit: boolean;
  /** False when the stored hours are missing or free text (then `legacyText` explains it). */
  hasSchedule: boolean;
  legacyText?: string;
  days: HoursCardDay[];
  publicUrl: string | null;
  /** The days shown are a pending proposal, not what is saved yet. */
  proposed?: boolean;
};

export type DeliveryPricing = 'fixed' | 'distance' | 'zones' | 'area_zones' | 'free';

export type DeliveryFormValues = {
  enabled: boolean;
  pricingType: DeliveryPricing;
  fixedPrice: number;
  distance: { basePrice: number; includedKm: number; extraPricePerKm: number };
  /** Distance intervals in km, each with its own price. */
  zones: Array<{ name: string; minDistance: number; maxDistance: number; price: number }>;
  minOrder: number;
  freeDelivery: { enabled: boolean; minimumOrder: number };
};

export type DeliveryCard = {
  type: 'delivery';
  shopName: string;
  canEdit: boolean;
  currency: string;
  values: DeliveryFormValues;
  /** Map polygons are drawn in the panel; the chat card only lists them. */
  areaZones: Array<{ name: string; price: number }>;
  estimatedTimes: { preparationMinutes: number; deliveryMinutes: number };
  proposed?: boolean;
};

export type OrderStatusKey = 'pendiente' | 'confirmado' | 'en_camino' | 'entregado' | 'cancelado';

export type OrderDetailCard = {
  type: 'order_detail';
  /** Used only to address the status action; the UI shows `code`. */
  orderId: string;
  code: string;
  status: OrderStatusKey;
  statusLabel: string;
  whenLabel: string;
  customerName: string;
  customerPhone: string | null;
  currency: string;
  items: Array<{ name: string; quantity: number; unitPrice: number | null; lineTotal: number | null; notes: string | null }>;
  subtotal: number | null;
  deliveryCost: number | null;
  deliveryFeePending: boolean;
  total: number;
  payment: { method: string | null; reference: string | null; proofUrl: string | null; cashPaidWith: number | null };
  delivery: { mode: 'delivery' | 'pickup'; address: string | null; reference: string | null; instructions: string | null };
  notes: string | null;
  /** Managed by hand over WhatsApp: the platform does not drive its status. */
  whatsappManual: boolean;
  canManage: boolean;
  nextStatuses: Array<{ status: OrderStatusKey; label: string }>;
};

export type PromoSurface = 'add_to_cart' | 'cart' | 'checkout';

export type PromosCard = {
  type: 'promos';
  shopName: string;
  categories: Array<{ id: string; nombre: string }>;
  /** Products available as suggested targets in the create form. */
  products: Array<{ id: string; nombre: string }>;
  rules: Array<{
    /** Used only to address actions; never shown. */
    id: string;
    name: string;
    enabled: boolean;
    surfaceLabel: string;
    triggerLabel: string;
    conditions: string[];
    targets: number;
    validityLabel: string;
  }>;
};

export const KIOSK_KEYS = [
  'verMenu',
  'comerAqui',
  'paraLlevar',
  'delivery',
  'catalogo',
  'calificacion',
  'ubicacion',
  'redes',
  'verMetodosPago',
] as const;
export type KioskKey = (typeof KIOSK_KEYS)[number];
/** Buttons that take the customer into the menu; at least one must stay on. */
export const KIOSK_ENTRY_KEYS: KioskKey[] = ['verMenu', 'comerAqui', 'paraLlevar', 'delivery', 'catalogo'];

export type KioskCard = {
  type: 'kiosk';
  shopName: string;
  logoUrl: string | null;
  canEdit: boolean;
  values: Record<KioskKey, boolean>;
  publicUrl: string | null;
  proposed?: boolean;
};

export const STAFF_ROLES = ['administrador', 'caja', 'cocina', 'marketing', 'mesero'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export type StaffCard = {
  type: 'staff';
  shopName: string;
  roles: Array<{ value: StaffRole; label: string }>;
  people: Array<{
    /** Opaque handle for the revoke action; never displayed. */
    ref: string;
    kind: 'owner' | 'member' | 'invite';
    name: string | null;
    email: string | null;
    roleLabel: string;
    statusLabel: string;
    isYou: boolean;
    canRevoke: boolean;
  }>;
};

export type ShareCard = {
  type: 'share';
  shopName: string;
  plainUrl: string;
  /** Same menu with `?src=qr` so table scans are tracked. */
  qrUrl: string;
  qrImageUrl: string | null;
  pdfs: Array<{
    kind: 'carta' | 'kit';
    label: string;
    description: string;
    /** `not_requested` → show a “Generar PDFs” button; `failed` → say so, never a dead link. */
    status: 'ready' | 'failed' | 'not_requested';
    url: string | null;
    fileName: string;
    /** Short staged reason for support (e.g. kit_render); never secrets. */
    errorHint?: string | null;
  }>;
  productCount: number | null;
};

export type AiCreditsCard = {
  type: 'ai_credits';
  shopName: string;
  balance: number | null;
  used: number | null;
  lowBalance: boolean;
  history: Array<{ title: string; detail: string | null; amount: number | null; isCredit: boolean; whenLabel: string }>;
  panelUrl: string;
};

export type NotificationsCard = {
  type: 'notifications';
  shopName: string;
  /** Devices of the signed-in user registered for new-order alerts (app push). */
  devices: Array<{ label: string; updatedLabel: string }>;
  /** False when the device list could not be read (then the card does not claim “none”). */
  devicesKnown: boolean;
  panelUrl: string;
  panelHost: string;
};

export type BusinessCard =
  | ProductFormCard
  | ProductSheetCard
  | HoursCard
  | DeliveryCard
  | OrderDetailCard
  | PromosCard
  | KioskCard
  | StaffCard
  | ShareCard
  | AiCreditsCard
  | NotificationsCard;

export const CARD_ACTION_TYPES = [
  'product_form',
  'hours',
  'delivery',
  'order_status',
  'promo',
  'kiosk',
  'staff',
] as const;

/** Structured submit from a card (never parsed from free text). */
export type BusinessCardAction = {
  type: (typeof CARD_ACTION_TYPES)[number];
  data: Record<string, unknown>;
};
