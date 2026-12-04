import { buildWhatsAppHref } from './whatsapp-href';

const DEFAULT_PUBLIC_SITE_URL = 'https://elmenuxfa.com';
const DEFAULT_BUSINESS_SITE_URL = 'https://business.elmenuxfa.com';
const DEFAULT_ADMIN_SITE_URL = 'https://admin.elmenuxfa.com';
const DEFAULT_APP_SITE_URL = 'https://app.elmenuxfa.com';
const DEFAULT_SUPPORT_EMAIL = 'hola@elmenuxfa.com';
const DEFAULT_MARKETING_WHATSAPP_DIGITS = '584220451906';
const DEFAULT_MARKETING_WHATSAPP_MESSAGE =
  'Hola, necesito ayuda con elmenuxfa.com (soporte).';
const DEFAULT_CHAT_WHATSAPP_DIGITS = '584220451906';
const DEFAULT_CHAT_WHATSAPP_MESSAGE =
  'Hola 👋 Me interesa adquirir el Kit Menú Inteligente 📦 para armar el menú digital de mi restaurante.';
/** Diners / discovery site (elmenuxfa.com) — not restaurant sales. */
const DEFAULT_CONSUMER_CHAT_WHATSAPP_DIGITS = DEFAULT_MARKETING_WHATSAPP_DIGITS;
const DEFAULT_CONSUMER_CHAT_WHATSAPP_MESSAGE =
  'Hola 👋 Necesito ayuda para encontrar un restaurante o usar un menú en elmenuxfa.com.';
const DEVELOPMENT_PUBLIC_HOSTS = ['www.localhost', 'elmenuxfa.local', 'www.elmenuxfa.local'] as const;
const DEVELOPMENT_BUSINESS_HOSTS = ['business.localhost', 'business.elmenuxfa.local'] as const;
const DEVELOPMENT_ADMIN_HOSTS = ['admin.localhost', 'admin.elmenuxfa.local'] as const;

function resolveSiteUrl(rawValue: string | undefined, fallback: string) {
  const candidate = rawValue?.trim();

  if (!candidate) {
    return fallback;
  }

  try {
    return new URL(candidate).origin;
  } catch {
    return fallback;
  }
}

function resolveText(rawValue: string | undefined, fallback: string) {
  const candidate = rawValue?.trim();

  return candidate || fallback;
}

function resolveDigits(rawValue: string | undefined, fallback: string) {
  const candidate = (rawValue ?? fallback).replace(/\D/g, '');

  return candidate || fallback;
}

export const publicSiteUrl = resolveSiteUrl(
  process.env.NEXT_PUBLIC_PUBLIC_SITE_URL ?? process.env.NEXT_PUBLIC_SITE_URL,
  DEFAULT_PUBLIC_SITE_URL,
);

export const businessSiteUrl = resolveSiteUrl(
  process.env.NEXT_PUBLIC_BUSINESS_SITE_URL,
  DEFAULT_BUSINESS_SITE_URL,
);

export const adminSiteUrl = resolveSiteUrl(
  process.env.ADMIN_SITE_URL ?? process.env.NEXT_PUBLIC_ADMIN_SITE_URL,
  DEFAULT_ADMIN_SITE_URL,
);

export const appSiteUrl = resolveSiteUrl(
  process.env.NEXT_PUBLIC_APP_SITE_URL,
  DEFAULT_APP_SITE_URL,
);

export const publicSiteHost = new URL(publicSiteUrl).hostname;
export const businessSiteHost = new URL(businessSiteUrl).hostname;
export const adminSiteHost = new URL(adminSiteUrl).hostname;

export const developmentPublicHosts =
  process.env.NODE_ENV === 'production' ? [] : [...DEVELOPMENT_PUBLIC_HOSTS];

export const developmentBusinessHosts =
  process.env.NODE_ENV === 'production' ? [] : [...DEVELOPMENT_BUSINESS_HOSTS];

export const developmentAdminHosts =
  process.env.NODE_ENV === 'production' ? [] : [...DEVELOPMENT_ADMIN_HOSTS];

/** Marketing / benefits site for restaurants. */
export const businessBenefitsHref = businessSiteUrl.replace(/\/$/, '') || DEFAULT_BUSINESS_SITE_URL;

export const supportEmail = resolveText(
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? process.env.NEXT_PUBLIC_MARKETING_EMAIL,
  DEFAULT_SUPPORT_EMAIL,
);

export const supportEmailHref = `mailto:${supportEmail}`;

export const marketingWhatsappDigits = resolveDigits(
  process.env.NEXT_PUBLIC_MARKETING_WHATSAPP_DIGITS,
  DEFAULT_MARKETING_WHATSAPP_DIGITS,
);

export const marketingWhatsappMessage = resolveText(
  process.env.NEXT_PUBLIC_MARKETING_WHATSAPP_MESSAGE,
  DEFAULT_MARKETING_WHATSAPP_MESSAGE,
);

export const marketingWhatsappHref = marketingWhatsappDigits
  ? buildWhatsAppHref(marketingWhatsappDigits, marketingWhatsappMessage)
  : supportEmailHref;

export const chatWhatsappDigits = resolveDigits(
  process.env.NEXT_PUBLIC_CHAT_WHATSAPP_DIGITS,
  DEFAULT_CHAT_WHATSAPP_DIGITS,
);

export const chatWhatsappMessage = resolveText(
  process.env.NEXT_PUBLIC_CHAT_WHATSAPP_MESSAGE,
  DEFAULT_CHAT_WHATSAPP_MESSAGE,
);

export const chatWhatsappHref = buildWhatsAppHref(chatWhatsappDigits, chatWhatsappMessage);

export const consumerChatWhatsappDigits = resolveDigits(
  process.env.NEXT_PUBLIC_CONSUMER_CHAT_WHATSAPP_DIGITS,
  DEFAULT_CONSUMER_CHAT_WHATSAPP_DIGITS,
);

export const consumerChatWhatsappMessage = resolveText(
  process.env.NEXT_PUBLIC_CONSUMER_CHAT_WHATSAPP_MESSAGE,
  DEFAULT_CONSUMER_CHAT_WHATSAPP_MESSAGE,
);

export const consumerChatWhatsappHref = buildWhatsAppHref(
  consumerChatWhatsappDigits,
  consumerChatWhatsappMessage,
);

export const socialLinks = [
  { label: 'Instagram', href: 'https://www.instagram.com/elmenuxfa' },
  { label: 'TikTok', href: 'https://www.tiktok.com/@elmenuxfa.com' },
  { label: 'Facebook', href: 'https://www.facebook.com/share/1dFdrXTans/' },
] as const;

/** Flutter web app — login (default). */
export const appLoginHref = appSiteUrl;

/** Flutter web app — open the Registrarse tab. */
export const appSignupHref = `${appSiteUrl.replace(/\/$/, '')}/?tab=register`;

/**
 * Canonical merchant auth URL on app.elmenuxfa.com (Flutter AuthScreen).
 * The panel uses this; the business chat signs in inline with the same Supabase auth.
 *
 * - `/panel/...` → same path on the Flutter host (AuthGate + inbox)
 * - `/asistente` / asistente-negocio → `/?next=/asistente`
 * - otherwise → app root (login)
 */
export function merchantAppAuthHref(nextPath?: string | null): string {
  const origin = appSiteUrl.replace(/\/$/, '');
  const raw = String(nextPath || '').trim();
  const pathOnly = raw.split('#')[0] || '';
  if (pathOnly.startsWith('/panel/')) {
    if (
      pathOnly.includes('://') ||
      pathOnly.includes('\\') ||
      pathOnly.includes('..') ||
      pathOnly.startsWith('//')
    ) {
      return `${origin}/`;
    }
    return `${origin}${pathOnly}`;
  }
  if (
    pathOnly === '/asistente' ||
    pathOnly.startsWith('/asistente?') ||
    pathOnly.startsWith('/asistente-negocio')
  ) {
    return `${origin}/?next=${encodeURIComponent('/asistente')}`;
  }
  return `${origin}/`;
}

/** Flutter web app — merchant order management screen. */
export function merchantPanelOrderHref(orderId: string) {
  const origin = appSiteUrl.replace(/\/$/, '');
  const id = orderId.trim();
  if (!id) {
    return origin;
  }
  return `${origin}/orders/view/${encodeURIComponent(id)}`;
}

/**
 * Dual-purpose WhatsApp / share URL for an order.
 * Logged-in merchants open the panel; guests fall through to `/o/{code}` via shortCode.
 */
export function merchantOrderShareHref(orderId: string, trackingUrl?: string | null) {
  const base = merchantPanelOrderHref(orderId);
  if (!orderId.trim()) return base;

  const raw = (trackingUrl ?? '').trim();
  if (!raw) return base;

  try {
    const parsed = new URL(raw);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const oIndex = segments.lastIndexOf('o');
    if (oIndex >= 0 && oIndex + 1 < segments.length) {
      const code = segments[oIndex + 1] ?? '';
      if (/^[A-Za-z0-9_-]{10}$/.test(code)) {
        return `${base}?shortCode=${encodeURIComponent(code)}`;
      }
    }
    const existingShort = (parsed.searchParams.get('shortCode') ?? '').trim();
    if (/^[A-Za-z0-9_-]{10}$/.test(existingShort)) {
      return `${base}?shortCode=${encodeURIComponent(existingShort)}`;
    }
    if (parsed.searchParams.has('t') || parsed.searchParams.has('token')) {
      return base;
    }
  } catch {
    // Malformed tracking URL — still attach it as a fallback query.
  }

  return `${base}?fallback=${encodeURIComponent(raw)}`;
}

export const termsPagePath = '/terminos';
export const privacyPagePath = '/privacidad';
export const kitPagePath = '/kit';
export const kitCheckoutHref = `${businessSiteUrl.replace(/\/$/, '')}${kitPagePath}`;
export const legalPagePaths = [termsPagePath, privacyPagePath] as const;
