#!/usr/bin/env node
/** Fingerprint env already injected (e.g. via `vercel env run`). No secret output. */
const crypto = require('crypto');
const PROD = 'qqhberaayhohxlbbhdyi';
const PREVIEW = 'gsfxqzvmyzjjgpigrste';
function fp(s) {
  return crypto.createHash('sha256').update(String(s || '')).digest('hex').slice(0, 12);
}
function refFromUrl(u) {
  try {
    const m = new URL(String(u || '')).hostname.match(/^([a-z0-9]+)\.supabase/i);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const service = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const ref = refFromUrl(url);
console.log(
  JSON.stringify(
    {
      source: process.env.FP_SOURCE || 'runtime',
      gitBranchHint: process.env.VERCEL_GIT_COMMIT_REF || null,
      supabaseUrlRef: ref,
      isExpectedPreview: ref === PREVIEW,
      isProduction: ref === PROD,
      serviceFp: service ? fp(service) : null,
      anonFp: anon ? fp(anon) : null,
      hasService: Boolean(service),
      hasAnon: Boolean(anon),
      siteUrlHost: (() => {
        try {
          return new URL(process.env.SITE_URL || '').hostname;
        } catch {
          return null;
        }
      })(),
      nextSiteHost: (() => {
        try {
          return new URL(process.env.NEXT_PUBLIC_SITE_URL || '').hostname;
        } catch {
          return null;
        }
      })(),
      flags: {
        PLATFORM_WA_MASTER_ROUTER: process.env.PLATFORM_WA_MASTER_ROUTER ?? null,
        PLATFORM_WA_ROUTER: process.env.PLATFORM_WA_ROUTER ?? null,
        PLATFORM_WA_INBOUND: process.env.PLATFORM_WA_INBOUND ?? null,
        PLATFORM_WA_ALLOW_REAL_WASENDER: process.env.PLATFORM_WA_ALLOW_REAL_WASENDER ?? null,
        PLATFORM_WA_MASTER_PUBLIC: process.env.PLATFORM_WA_MASTER_PUBLIC ?? null,
        CHATBOT_BLOCK_ORDERS: process.env.CHATBOT_BLOCK_ORDERS ?? null,
        CHATBOT_STAGING_MODE: process.env.CHATBOT_STAGING_MODE ?? null,
        CHATBOT_ALLOW_PRODUCTION: process.env.CHATBOT_ALLOW_PRODUCTION ?? null,
        CHATBOT_ENABLED: process.env.CHATBOT_ENABLED ?? null,
        BUSINESS_ASSISTANT_ENABLED: process.env.BUSINESS_ASSISTANT_ENABLED ?? null,
        DISCOVERY_ASSISTANT_ALLOW_PRODUCTION: process.env.DISCOVERY_ASSISTANT_ALLOW_PRODUCTION ?? null,
        QA_ISOLATION_MODE: process.env.QA_ISOLATION_MODE ?? null,
        QA_ALLOWED_COMMERCE_IDS: process.env.QA_ALLOWED_COMMERCE_IDS ? '[set]' : null,
        WASENDER_API_KEY: process.env.WASENDER_API_KEY ? '[set]' : null,
        BDV_SHARED_SECRET: process.env.BDV_SHARED_SECRET ? '[set]' : null,
        RESEND_API_KEY: process.env.RESEND_API_KEY ? '[set]' : null,
      },
    },
    null,
    2,
  ),
);
