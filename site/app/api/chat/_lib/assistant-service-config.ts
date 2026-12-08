/**
 * Per-commerce assistant service config (Spa / non-food demo).
 * Independent of comercios.categoria. NULL / restaurant = classic food path.
 */

export const ASSISTANT_OPERATION_TEMPLATES = ['restaurant', 'spa'] as const;
export type AssistantOperationTemplate =
  (typeof ASSISTANT_OPERATION_TEMPLATES)[number];

/**
 * Templates shown in the builder. Only `restaurant` | `spa` are selectable today;
 * others are reserved so the UI can list “próximamente” without DB changes.
 */
export const ASSISTANT_TEMPLATE_META: Record<
  string,
  { label: string; available: boolean; blurb: string }
> = {
  restaurant: {
    label: 'Restaurante',
    available: true,
    blurb: 'Flujo actual de pedidos y menú (sin cambios).',
  },
  spa: {
    label: 'Spa',
    available: true,
    blurb: 'Atención y solicitud de citas (demo web; sin agenda automática).',
  },
  clinic: {
    label: 'Clínica / salud',
    available: false,
    blurb: 'Próximamente.',
  },
  clothing: {
    label: 'Tienda de ropa',
    available: false,
    blurb: 'Próximamente.',
  },
  digital: {
    label: 'Servicios digitales',
    available: false,
    blurb: 'Próximamente.',
  },
};

/** Allowlisted interactive capabilities that already exist in the sales chatbot. */
export const ASSISTANT_COMPONENT_KEYS = [
  'business_info',
  'catalog',
  'hours',
  'whatsapp',
  'human_contact',
  'appointment_request',
  /** Spa only: first WA reply with business text + public /v/{slug}/chat link. Off by default. */
  'wa_web_invite',
] as const;
export type AssistantComponentKey = (typeof ASSISTANT_COMPONENT_KEYS)[number];

export const ASSISTANT_INSTRUCTIONS_MAX = 800;
export const ASSISTANT_WELCOME_MAX = 280;

export const ASSISTANT_COMPONENT_META: Record<
  AssistantComponentKey,
  { label: string; description: string }
> = {
  business_info: {
    label: 'Información del negocio',
    description: 'Nombre, dirección y datos públicos.',
  },
  catalog: {
    label: 'Catálogo / servicios',
    description: 'Servicios publicados en el menú/catálogo del comercio.',
  },
  hours: {
    label: 'Horarios de apertura',
    description: 'Horario semanal (no es agenda de citas).',
  },
  whatsapp: {
    label: 'Enlace de WhatsApp',
    description: 'WhatsApp publicado del local (contacto, no bot de plataforma).',
  },
  human_contact: {
    label: 'Contacto humano',
    description: 'Derivar a una persona del local cuando lo pidan.',
  },
  appointment_request: {
    label: 'Solicitud de cita',
    description:
      'El cliente puede enviar una solicitud (servicio, horario, contacto). El spa confirma o rechaza en el panel. No agenda sola ni envía WhatsApp real.',
  },
  wa_web_invite: {
    label: 'Invitación WhatsApp → chat web',
    description:
      'Apagado por defecto. Si se activa, la primera respuesta por WhatsApp usa tu bienvenida y enlaza al asistente web público (/v/{slug}/chat). No confirma citas ni recordatorios.',
  },
};

/** Tools never exposed on Spa (orders / cart / delivery). */
export const SPA_BLOCKED_CHAT_TOOLS = [
  'get_available_fulfillment_methods',
  'get_delivery_conditions',
  'get_cart_snapshot',
  'prepare_cart_line_proposal',
  'propose_cart_remove',
  'propose_cart_update_qty',
  'propose_open_checkout',
] as const;

/**
 * Allowlisted Gemini tools per Spa component.
 * Tools not listed here are unavailable on Spa unless mapped below.
 */
export const SPA_COMPONENT_TOOL_MAP: Record<
  AssistantComponentKey,
  readonly string[]
> = {
  business_info: ['get_business_information'],
  hours: ['get_business_information'],
  whatsapp: ['get_business_information'],
  human_contact: ['get_business_information'],
  appointment_request: [
    'get_business_information',
    'prepare_appointment_request',
    'ask_appointment_fields',
    'ask_choice',
  ],
  /** Channel flag only — no Gemini tools on the web chat. */
  wa_web_invite: [],
  catalog: [
    'search_products',
    'get_product_details',
    'get_categories',
    'find_cheapest_products',
    'recommend_products',
    'suggest_cheaper_alternatives',
    'convert_menu_price',
    'get_exchange_rate',
  ],
};

const TEMPLATE_SET = new Set<string>(ASSISTANT_OPERATION_TEMPLATES);
const COMPONENT_SET = new Set<string>(ASSISTANT_COMPONENT_KEYS);

const DEFAULT_SPA_COMPONENTS: AssistantComponentKey[] = [
  'business_info',
  'catalog',
  'hours',
  'whatsapp',
  'human_contact',
  'appointment_request',
  // wa_web_invite intentionally omitted — off until the owner enables it.
];

/** Classic restaurant capabilities (no Spa citas / WA→web invite). */
const DEFAULT_RESTAURANT_COMPONENTS: AssistantComponentKey[] = [
  'business_info',
  'catalog',
  'hours',
  'whatsapp',
  'human_contact',
];

/** Tools only for Spa template — never declared for restaurant. */
export const SPA_ONLY_CHAT_TOOLS = [
  'prepare_appointment_request',
  'ask_appointment_fields',
  'ask_choice',
] as const;

export type AssistantServiceConfigRow = {
  assistant_operation_template?: unknown;
  assistant_custom_instructions?: unknown;
  assistant_welcome_message?: unknown;
  assistant_enabled_components?: unknown;
};

export type ResolvedAssistantServiceConfig = {
  template: AssistantOperationTemplate;
  /** True only when template is Spa. */
  isServicesTemplate: boolean;
  instructions: string | null;
  welcomeMessage: string | null;
  components: AssistantComponentKey[];
  bookingsAvailable: false;
};

function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\0/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, max);
}

export function normalizeAssistantTemplate(
  value: unknown,
): AssistantOperationTemplate {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (raw && TEMPLATE_SET.has(raw)) {
    return raw as AssistantOperationTemplate;
  }
  return 'restaurant';
}

export function isAssistantComponentKey(value: unknown): value is AssistantComponentKey {
  return typeof value === 'string' && COMPONENT_SET.has(value.trim());
}

/**
 * Strict parse for API writes: rejects non-arrays and unknown keys.
 * Empty array is allowed only when template will supply defaults elsewhere.
 */
export function parseAssistantComponentsStrict(
  value: unknown,
):
  | { ok: true; components: AssistantComponentKey[]; rejected: string[] }
  | { ok: false; error: 'components_not_array' | 'invalid_components'; rejected: string[] } {
  if (value == null) {
    return { ok: true, components: [], rejected: [] };
  }
  if (!Array.isArray(value)) {
    return { ok: false, error: 'components_not_array', rejected: [] };
  }
  const rejected: string[] = [];
  const out: AssistantComponentKey[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      rejected.push(String(item));
      continue;
    }
    const key = item.trim();
    if (!COMPONENT_SET.has(key)) {
      rejected.push(key);
      continue;
    }
    const typed = key as AssistantComponentKey;
    if (!out.includes(typed)) out.push(typed);
  }
  if (rejected.length > 0) {
    return { ok: false, error: 'invalid_components', rejected };
  }
  return { ok: true, components: out, rejected: [] };
}

export function normalizeAssistantComponents(
  value: unknown,
  template: AssistantOperationTemplate,
): AssistantComponentKey[] {
  const fallback =
    template === 'spa'
      ? [...DEFAULT_SPA_COMPONENTS]
      : [...DEFAULT_RESTAURANT_COMPONENTS];
  // Missing / null → defaults. Explicit [] for Spa stays empty (no optional tools).
  if (value == null) return fallback;
  const parsed = parseAssistantComponentsStrict(value);
  if (!parsed.ok) return fallback;
  if (template === 'spa') return parsed.components;
  return parsed.components.length > 0 ? parsed.components : fallback;
}

export type AssistantConfigLoadStatus =
  | 'ok'
  | 'migration_pending'
  | 'unavailable';

export type AssistantConfigLoadResult =
  | { status: 'ok'; config: ResolvedAssistantServiceConfig }
  | { status: 'migration_pending'; config: ResolvedAssistantServiceConfig }
  | { status: 'unavailable' };

/** Public-menu hint (no instructions) used only when the full DB read fails. */
export function resolveAssistantConfigFromPublicHint(
  row: Record<string, unknown> | null | undefined,
): ResolvedAssistantServiceConfig {
  if (!row) return resolveAssistantServiceConfig(null);
  return resolveAssistantServiceConfig({
    assistant_operation_template: row.assistant_operation_template,
    assistant_welcome_message: row.assistant_welcome_message,
    assistant_enabled_components: row.assistant_enabled_components,
    // Never trust instructions from a public DTO.
    assistant_custom_instructions: null,
  });
}

/** Tools Gemini may call for this resolved config. Restaurant → null (use full set). */
export function resolveAllowedChatToolNames(
  config: ResolvedAssistantServiceConfig,
): ReadonlySet<string> | null {
  if (!config.isServicesTemplate) return null;
  const names = new Set<string>();
  for (const key of config.components) {
    for (const tool of SPA_COMPONENT_TOOL_MAP[key] || []) {
      names.add(tool);
    }
  }
  for (const blocked of SPA_BLOCKED_CHAT_TOOLS) {
    names.delete(blocked);
  }
  return names;
}

export function isChatToolAllowedForConfig(
  config: ResolvedAssistantServiceConfig,
  toolName: string,
): boolean {
  const allowed = resolveAllowedChatToolNames(config);
  if (!allowed) return true;
  return allowed.has(toolName);
}

export function filterChatToolDeclarations<T extends { name: string }>(
  declarations: readonly T[],
  config: ResolvedAssistantServiceConfig,
): T[] {
  const allowed = resolveAllowedChatToolNames(config);
  if (!allowed) return [...declarations];
  return declarations.filter((d) => allowed.has(d.name));
}

/** Deterministic client actions that must not run on Spa. */
export function isSpaBlockedDeterministicAction(action: string | null | undefined): boolean {
  const a = (action || '').trim();
  return (
    a === 'summarize_cart' ||
    a === 'delivery_info' ||
    a === 'complete_pending_config'
  );
}

export function resolveAssistantServiceConfig(
  row: AssistantServiceConfigRow | null | undefined,
): ResolvedAssistantServiceConfig {
  const template = normalizeAssistantTemplate(row?.assistant_operation_template);
  const isServicesTemplate = template === 'spa';
  const instructionsRaw = cleanText(
    row?.assistant_custom_instructions,
    ASSISTANT_INSTRUCTIONS_MAX,
  );
  const welcomeRaw = cleanText(
    row?.assistant_welcome_message,
    ASSISTANT_WELCOME_MAX,
  );
  return {
    template,
    isServicesTemplate,
    instructions: isServicesTemplate && instructionsRaw ? instructionsRaw : null,
    welcomeMessage: isServicesTemplate && welcomeRaw ? welcomeRaw : null,
    components: normalizeAssistantComponents(
      row?.assistant_enabled_components,
      template,
    ),
    bookingsAvailable: false,
  };
}

/** Public surface for the commerce web chat (never includes instructions). */
export function toPublicAssistantSurface(config: ResolvedAssistantServiceConfig) {
  return {
    template: config.template,
    welcomeMessage: config.welcomeMessage,
    components: config.components,
    bookingsAvailable: false as const,
  };
}

export function buildDefaultSpaWelcome(businessName: string): string {
  const name = businessName.trim() || 'nuestro spa';
  return `¡Hola! Bienvenido a ${name}. ¿En qué te puedo ayudar hoy?`;
}

export type AssistantConfigWriteInput = {
  template: unknown;
  instructions: unknown;
  welcomeMessage: unknown;
  components: unknown;
};

export type AssistantConfigWriteResult =
  | {
      ok: true;
      row: {
        assistant_operation_template: AssistantOperationTemplate | null;
        assistant_custom_instructions: string | null;
        assistant_welcome_message: string | null;
        assistant_enabled_components: AssistantComponentKey[] | null;
      };
    }
  | { ok: false; error: string; rejected?: string[] };

export function sanitizeAssistantConfigWrite(
  input: AssistantConfigWriteInput,
): AssistantConfigWriteResult {
  const template = normalizeAssistantTemplate(input.template);
  const instructions = cleanText(input.instructions, ASSISTANT_INSTRUCTIONS_MAX);
  const welcomeMessage = cleanText(input.welcomeMessage, ASSISTANT_WELCOME_MAX);

  if (typeof input.instructions === 'string' && input.instructions.length > ASSISTANT_INSTRUCTIONS_MAX) {
    return { ok: false, error: 'instructions_too_long' };
  }
  if (
    typeof input.welcomeMessage === 'string' &&
    input.welcomeMessage.length > ASSISTANT_WELCOME_MAX
  ) {
    return { ok: false, error: 'welcome_too_long' };
  }

  // Restaurant template clears service fields so the classic food path stays identical.
  if (template === 'restaurant') {
    return {
      ok: true,
      row: {
        assistant_operation_template: null,
        assistant_custom_instructions: null,
        assistant_welcome_message: null,
        assistant_enabled_components: null,
      },
    };
  }

  if (input.components == null) {
    return {
      ok: true,
      row: {
        assistant_operation_template: template,
        assistant_custom_instructions: instructions || null,
        assistant_welcome_message: welcomeMessage || null,
        assistant_enabled_components: [...DEFAULT_SPA_COMPONENTS],
      },
    };
  }

  const parsed = parseAssistantComponentsStrict(input.components);
  if (parsed.ok === false) {
    return {
      ok: false,
      error: parsed.error,
      rejected: parsed.rejected,
    };
  }
  if (parsed.components.length === 0) {
    return { ok: false, error: 'components_required' };
  }

  return {
    ok: true,
    row: {
      assistant_operation_template: template,
      assistant_custom_instructions: instructions || null,
      assistant_welcome_message: welcomeMessage || null,
      assistant_enabled_components: parsed.components,
    },
  };
}
