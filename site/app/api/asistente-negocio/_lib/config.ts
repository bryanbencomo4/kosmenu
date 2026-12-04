/**
 * Business admin assistant — server config (fail-closed flags live in business-assistant.ts).
 */

export type BusinessAllowedOp =
  | 'set_price'
  | 'set_availability'
  | 'set_hours'
  | 'set_en_linea'
  | 'create_product'
  | 'update_product'
  | 'delete_product'
  | 'create_category'
  | 'update_category'
  | 'delete_category'
  | 'set_upsell_badge'
  | 'set_product_image'
  | 'clear_product_image'
  | 'set_tasa'
  | 'set_order_status'
  | 'upsert_payment_method'
  | 'delete_payment_method'
  | 'sync_payment_methods'
  | 'set_delivery_config'
  | 'set_product_options'
  | 'upsert_promo_rule'
  | 'toggle_promo_rule'
  | 'delete_promo_rule'
  | 'update_business_profile'
  | 'set_pre_checkout_upsell'
  | 'invite_staff'
  | 'revoke_staff'
  | 'create_cash_sale'
  | 'set_kiosk_home';

export const BUSINESS_ALLOWED_OPS: readonly BusinessAllowedOp[] = [
  'set_price',
  'set_availability',
  'set_hours',
  'set_en_linea',
  'create_product',
  'update_product',
  'delete_product',
  'create_category',
  'update_category',
  'delete_category',
  'set_upsell_badge',
  'set_product_image',
  'clear_product_image',
  'set_tasa',
  'set_order_status',
  'upsert_payment_method',
  'delete_payment_method',
  'sync_payment_methods',
  'set_delivery_config',
  'set_product_options',
  'upsert_promo_rule',
  'toggle_promo_rule',
  'delete_promo_rule',
  'update_business_profile',
  'set_pre_checkout_upsell',
  'invite_staff',
  'revoke_staff',
  'create_cash_sale',
  'set_kiosk_home',
] as const;

export type BusinessAssistantRuntimeConfig = {
  rateLimitPerIpPerMinute: number;
  rateLimitPerUserPerMinute: number;
  confirmTtlMs: number;
  maxProductsSample: number;
  maxRecentOrders: number;
  panelUrl: string;
  /** Login at app root; `next` resumes assistant after auth. */
  loginUrl: string;
  registerUrl: string;
  canonicalAppUrl: string;
  auditDir: string;
};

function envInt(name: string, fallback: number, env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export function getBusinessAssistantRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): BusinessAssistantRuntimeConfig {
  return {
    rateLimitPerIpPerMinute: envInt('BUSINESS_ASSISTANT_RATE_LIMIT_PER_IP_PER_MIN', 30, env),
    rateLimitPerUserPerMinute: envInt('BUSINESS_ASSISTANT_RATE_LIMIT_PER_USER_PER_MIN', 40, env),
    confirmTtlMs: envInt('BUSINESS_ASSISTANT_CONFIRM_TTL_MS', 10 * 60 * 1000, env),
    maxProductsSample: envInt('BUSINESS_ASSISTANT_MAX_PRODUCTS_SAMPLE', 40, env),
    maxRecentOrders: envInt('BUSINESS_ASSISTANT_MAX_RECENT_ORDERS', 8, env),
    panelUrl: 'https://app.elmenuxfa.com/',
    loginUrl: 'https://app.elmenuxfa.com/?next=/asistente',
    registerUrl: 'https://app.elmenuxfa.com/?tab=register',
    canonicalAppUrl: 'https://app.elmenuxfa.com/asistente',
    auditDir:
      (env.BUSINESS_ASSISTANT_AUDIT_DIR ?? '').trim() ||
      `${process.cwd()}/.data/business-assistant-audit`,
  };
}

export function isBusinessAllowedOp(op: string): op is BusinessAllowedOp {
  return (BUSINESS_ALLOWED_OPS as readonly string[]).includes(op);
}
