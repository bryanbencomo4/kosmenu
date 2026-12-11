import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

import {
  adminSiteHost,
  appSiteUrl,
  businessSiteHost,
  businessSiteUrl,
  developmentAdminHosts,
  developmentBusinessHosts,
  developmentPublicHosts,
  legalPagePaths,
  publicSiteHost,
} from './app/_lib/public-site-config';

const EXCLUDED_PREFIXES = [
  '/api',
  '/asistente',
  '/asistente-negocio',
  '/business',
  '/kit',
  '/d',
  '/wp-json',
  '/_next',
  '/o',
  '/p',
  '/v',
  '/preview',
  '/orders',
  '/delivery',
  '/panel',
  '/cita',
  '/.well-known',
];
const EXCLUDED_EXACT = new Set(['/favicon.ico', '/robots.txt', '/sitemap.xml', ...legalPagePaths]);
const CANONICAL_HOST = publicSiteHost;
const CANONICAL_REDIRECT_HOSTS = new Set([
  'www.elmenuxfa.com',
  'kosmenu.vercel.app',
]);
const BUSINESS_HOSTS = new Set<string>([businessSiteHost, ...developmentBusinessHosts]);
const ADMIN_HOSTS = new Set<string>([adminSiteHost, ...developmentAdminHosts]);
const LOCAL_DEVELOPMENT_HOSTS = new Set<string>(['localhost', '127.0.0.1', '0.0.0.0']);
const LOCAL_DEVELOPMENT_ALIAS_HOSTS = new Set<string>([
  ...developmentPublicHosts,
  ...developmentBusinessHosts,
  ...developmentAdminHosts,
]);
const ADMIN_INTERNAL_PREFIX = '/admin';
const ADMIN_FORGOT_PASSWORD_PATH = '/admin/forgot-password';
const ADMIN_LOGIN_PATH = '/admin/login';
const ADMIN_RESET_PASSWORD_PATH = '/admin/reset-password';
const ADMIN_UNAUTHORIZED_PATH = '/admin/unauthorized';
const ADMIN_SESSION_COOKIE = 'elmenuxfa_admin_access_token';
const ADMIN_HOST_HEADER = 'x-admin-host';
const ADMIN_INTERNAL_PATH_HEADER = 'x-admin-internal-path';
const PUBLIC_ADMIN_API_PATHS = new Set(['/admin/api/auth/recover']);

function isOrderTrackingPath(pathname: string) {
  if (pathname.startsWith('/orders/')) return true;
  // /v/{slug}/orders/{orderId}
  return /^\/v\/[^/]+\/orders\/[^/]+/.test(pathname);
}

function isOwnerMenuPreviewPath(pathname?: string) {
  return Boolean(pathname && pathname.startsWith('/preview/'));
}

/** Merchant assistant chat can be embedded by the Flutter shell (app.elmenuxfa.com). */
function isAssistantEmbedPath(pathname?: string) {
  return pathname === '/asistente-negocio' || pathname === '/asistente-negocio/';
}

function applySecurityHeaders(response: NextResponse, pathname?: string) {
  if (process.env.NODE_ENV === 'production') {
    response.headers.set(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains; preload',
    );
  }
  if (process.env.VERCEL_ENV === 'preview' || isOwnerMenuPreviewPath(pathname)) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  response.headers.set('X-Content-Type-Options', 'nosniff');
  // Tracking URLs carry a secret token query param — never leak via Referer.
  response.headers.set(
    'Referrer-Policy',
    pathname && isOrderTrackingPath(pathname) ? 'no-referrer' : 'strict-origin-when-cross-origin',
  );
  if (isOwnerMenuPreviewPath(pathname) || isAssistantEmbedPath(pathname)) {
    // Override catch-all next.config headers so the Flutter app can iframe preview.
    const localPreviewDev = process.env.NODE_ENV !== 'production';
    response.headers.delete('X-Frame-Options');
    response.headers.set(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        `script-src 'self' 'unsafe-inline'${localPreviewDev ? " 'unsafe-eval'" : ''} https://maps.googleapis.com https://maps.gstatic.com`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https:",
        "font-src 'self' data: https://fonts.gstatic.com",
        `connect-src 'self'${localPreviewDev ? ' http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*' : ''} https://*.supabase.co wss://*.supabase.co https://maps.googleapis.com https://maps.gstatic.com`,
        "frame-src 'self' https://*.supabase.co https://maps.googleapis.com https://maps.gstatic.com https://app.elmenuxfa.com http://localhost:5000 http://localhost:8080 http://127.0.0.1:5000 http://127.0.0.1:8080",
        "frame-ancestors 'self' https://app.elmenuxfa.com http://localhost:3000 http://localhost:5000 http://localhost:8080 http://127.0.0.1:3000 http://127.0.0.1:5000 http://127.0.0.1:8080",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
        "manifest-src 'self'",
        "media-src 'self' data: blob: https:",
        "worker-src 'self' blob:",
        ...(localPreviewDev ? [] : ['upgrade-insecure-requests']),
      ].join('; '),
    );
  } else {
    response.headers.set('X-Frame-Options', 'DENY');
  }
  return response;
}

function requestHost(request: NextRequest) {
  return (
    request.headers.get('x-forwarded-host') ??
    request.headers.get('host') ??
    request.nextUrl.host
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
}

function requestProto(request: NextRequest) {
  return (
    request.headers.get('x-forwarded-proto') ??
    request.nextUrl.protocol.replace(':', '')
  )
    .split(',')[0]
    .trim()
    .toLowerCase();
}

function requestHostname(host: string) {
  return host.split(':')[0].trim().toLowerCase();
}

function cloneRedirectUrl(request: NextRequest) {
  const clonedUrl = request.nextUrl.clone();
  clonedUrl.protocol = `${requestProto(request)}:`;
  clonedUrl.host = requestHost(request);
  return clonedUrl;
}

function shouldPreserveHostForWellKnown(pathname: string) {
  return pathname === '/.well-known/apple-app-site-association' ||
      pathname === '/.well-known/assetlinks.json';
}

function hasFileExtension(pathname: string) {
  return /\.[^/]+$/.test(pathname);
}

function isInternalAdminPath(pathname: string) {
  return pathname === ADMIN_INTERNAL_PREFIX || pathname.startsWith(`${ADMIN_INTERNAL_PREFIX}/`);
}

function isAdminAliasPath(pathname: string) {
  return (
    pathname === '/forgot-password' ||
    pathname === '/login' ||
    pathname === '/reset-password' ||
    pathname === '/unauthorized'
  );
}

function isVercelPreviewHost(hostname: string) {
  if (process.env.VERCEL_ENV !== 'preview') return false;
  const deploymentHost = requestHostname(process.env.VERCEL_URL ?? '');
  return deploymentHost.length > 0 && hostname === deploymentHost;
}

function isAssetRequest(pathname: string) {
  return pathname.startsWith('/_next/') || shouldPreserveHostForWellKnown(pathname) || hasFileExtension(pathname);
}

function resolveAdminInternalPath(pathname: string) {
  if (pathname === '/') {
    return ADMIN_INTERNAL_PREFIX;
  }

  if (pathname === '/forgot-password') {
    return ADMIN_FORGOT_PASSWORD_PATH;
  }

  if (pathname === '/login') {
    return ADMIN_LOGIN_PATH;
  }

  if (pathname === '/reset-password') {
    return ADMIN_RESET_PASSWORD_PATH;
  }

  if (pathname === '/unauthorized') {
    return ADMIN_UNAUTHORIZED_PATH;
  }

  if (isInternalAdminPath(pathname)) {
    return pathname;
  }

  return `${ADMIN_INTERNAL_PREFIX}${pathname}`;
}

function adminLoginUrl(request: NextRequest, nextPath: string) {
  const redirectUrl = request.nextUrl.clone();
  const search = request.nextUrl.search || '';
  const destination =
    nextPath && nextPath !== '/'
      ? `${nextPath}${search}`
      : search
        ? `/${search}`
        : '/admin';

  redirectUrl.pathname = ADMIN_LOGIN_PATH;
  redirectUrl.search = '';
  redirectUrl.searchParams.set('next', destination);
  return redirectUrl;
}

function isExcludedPath(pathname: string) {
  if (EXCLUDED_EXACT.has(pathname)) {
    return true;
  }

  return EXCLUDED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isPublicAuthCodeCallback(request: NextRequest, hostname: string) {
  if (hostname !== publicSiteHost) {
    return false;
  }

  return request.nextUrl.searchParams.has('code');
}

function buildAppAuthCallbackRedirect(request: NextRequest) {
  const redirectUrl = cloneRedirectUrl(request);
  const appUrl = new URL(appSiteUrl);
  redirectUrl.protocol = appUrl.protocol;
  redirectUrl.host = appUrl.host;
  return redirectUrl;
}

function businessSiteRedirect(pathname = '/', search = '') {
  const target = new URL(businessSiteUrl);
  target.pathname = pathname === '/' ? '/' : pathname;
  target.search = search;
  return target;
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const host = requestHost(request);
  const hostname = requestHostname(host);
  const proto = requestProto(request);
  const isLocalDevelopmentHost = LOCAL_DEVELOPMENT_HOSTS.has(hostname);
  const isLocalDevelopmentAliasHost = LOCAL_DEVELOPMENT_ALIAS_HOSTS.has(hostname);
  const isDevelopmentHost = isLocalDevelopmentHost || isLocalDevelopmentAliasHost;
  const isBusinessHost = BUSINESS_HOSTS.has(hostname);
  const isAdminHost = ADMIN_HOSTS.has(hostname);
  const isPreviewAdminPath =
    isVercelPreviewHost(hostname) &&
    (isInternalAdminPath(pathname) || isAdminAliasPath(pathname));
  const isLocalAdminPath = isLocalDevelopmentHost && isInternalAdminPath(pathname);

  const needsCanonicalHost =
    !isDevelopmentHost &&
    !isBusinessHost &&
    CANONICAL_REDIRECT_HOSTS.has(hostname) &&
    !shouldPreserveHostForWellKnown(pathname);
  const needsHttps =
    !isDevelopmentHost &&
    proto === 'http' &&
    !shouldPreserveHostForWellKnown(pathname);

  if (needsCanonicalHost) {
    const redirectUrl = cloneRedirectUrl(request);
    redirectUrl.protocol = 'https';
    redirectUrl.host = CANONICAL_HOST;
    return applySecurityHeaders(NextResponse.redirect(redirectUrl, 308), pathname);
  }

  if (needsHttps) {
    const redirectUrl = cloneRedirectUrl(request);
    redirectUrl.protocol = 'https';
    return applySecurityHeaders(NextResponse.redirect(redirectUrl, 308), pathname);
  }

  if (isPublicAuthCodeCallback(request, hostname)) {
    return applySecurityHeaders(
      NextResponse.redirect(buildAppAuthCallbackRedirect(request), 307),
      pathname,
    );
  }

  if (
    !isAdminHost &&
    !isPreviewAdminPath &&
    !isLocalAdminPath &&
    (isInternalAdminPath(pathname) || isAdminAliasPath(pathname))
  ) {
    const redirectUrl = cloneRedirectUrl(request);
    redirectUrl.pathname = '/';
    redirectUrl.search = '';
    return applySecurityHeaders(NextResponse.redirect(redirectUrl, 307), pathname);
  }

  if (isAdminHost || isPreviewAdminPath || isLocalAdminPath) {
    if (pathname.startsWith('/api/') || pathname.startsWith('/wp-json/')) {
      return applySecurityHeaders(NextResponse.next(), pathname);
    }
    const internalAdminPath = isAdminHost || isPreviewAdminPath
      ? resolveAdminInternalPath(pathname)
      : pathname;
    const requestHeaders = new Headers(request.headers);
    const hasAdminSession = Boolean(request.cookies.get(ADMIN_SESSION_COOKIE)?.value?.trim());
    const isAdminPublicApiPath = PUBLIC_ADMIN_API_PATHS.has(internalAdminPath);
    const isAdminPublicPath =
      internalAdminPath === ADMIN_FORGOT_PASSWORD_PATH ||
      internalAdminPath === ADMIN_LOGIN_PATH ||
      internalAdminPath === ADMIN_RESET_PASSWORD_PATH ||
      internalAdminPath === ADMIN_UNAUTHORIZED_PATH;
    const isAdminApiPath = internalAdminPath.startsWith('/admin/api/');

    requestHeaders.set(ADMIN_HOST_HEADER, '1');
    requestHeaders.set(ADMIN_INTERNAL_PATH_HEADER, internalAdminPath);

    if (isAssetRequest(pathname)) {
      return applySecurityHeaders(
        NextResponse.next({ request: { headers: requestHeaders } }),
        pathname,
      );
    }

    if (!hasAdminSession && !isAdminPublicPath && !isAdminPublicApiPath) {
      if (isAdminApiPath) {
        return applySecurityHeaders(
          NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
          pathname,
        );
      }

      return applySecurityHeaders(
        NextResponse.redirect(adminLoginUrl(request, pathname), 307),
        pathname,
      );
    }

    if (internalAdminPath !== pathname) {
      const rewriteUrl = request.nextUrl.clone();
      rewriteUrl.pathname = internalAdminPath;
      return applySecurityHeaders(
        NextResponse.rewrite(rewriteUrl, { request: { headers: requestHeaders } }),
        pathname,
      );
    }

    return applySecurityHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      pathname,
    );
  }

  // Legacy consumer path → apex home
  if (pathname === '/clientes' || pathname.startsWith('/clientes/')) {
    const redirectUrl = cloneRedirectUrl(request);
    redirectUrl.pathname = '/';
    redirectUrl.search = request.nextUrl.search;
    return applySecurityHeaders(NextResponse.redirect(redirectUrl, 308), pathname);
  }

  // Business marketing site lives on business.* (local/dev can use /business).
  if (isBusinessHost) {
    // Alias: business.*/asistente → Next business assistant implementation.
    if (pathname === '/asistente' || pathname.startsWith('/asistente/')) {
      const rewriteUrl = request.nextUrl.clone();
      rewriteUrl.pathname = '/asistente-negocio';
      return applySecurityHeaders(NextResponse.rewrite(rewriteUrl), pathname);
    }
    if (pathname === '/' || pathname === '') {
      const rewriteUrl = request.nextUrl.clone();
      rewriteUrl.pathname = '/business';
      return applySecurityHeaders(NextResponse.rewrite(rewriteUrl), pathname);
    }
    // No restaurant-slug rewrite on the business host.
    return applySecurityHeaders(NextResponse.next(), pathname);
  }

  // On apex/production, send /business to the business subdomain.
  if (
    (pathname === '/business' || pathname.startsWith('/business/')) &&
    !isDevelopmentHost
  ) {
    const suffix = pathname === '/business' ? '/' : pathname.slice('/business'.length) || '/';
    return applySecurityHeaders(
      NextResponse.redirect(businessSiteRedirect(suffix, request.nextUrl.search), 308),
      pathname,
    );
  }

  if (pathname === '/') {
    return applySecurityHeaders(NextResponse.next(), pathname);
  }

  if (isExcludedPath(pathname) || hasFileExtension(pathname)) {
    return applySecurityHeaders(NextResponse.next(), pathname);
  }

  const redirectUrl = cloneRedirectUrl(request);
  redirectUrl.pathname = `/v${pathname}`;

  const response = NextResponse.redirect(redirectUrl, 308);
  response.headers.set('Cache-Control', 'no-store');
  return applySecurityHeaders(response, pathname);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image).*)'],
};
