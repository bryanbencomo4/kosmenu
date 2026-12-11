/**
 * Server-side chat CTA gating for discovery cards.
 * Client helpers only know UX slug + preview; production also requires
 * the commerce UUID in CHATBOT_ALLOWED_COMMERCE_IDS (same effective allowlist
 * as restaurant Gemini — not slug-only) AND comercios.chatbot_enabled = true.
 */
import { createClient } from '@supabase/supabase-js';

import {
  buildDiscoveryChatUrl,
  canOfferDiscoveryChatLink,
} from '../../../_lib/discovery-assistant';
import {
  isCommerceChatbotEnabled,
  isSpaChatbotAccessAllowed,
  parseAllowedCommerceIds,
} from '../../chat/_lib/commerce-auth';

export function canOfferDiscoveryChatLinkServer(
  slug: string | null | undefined,
  commerceId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (
    !canOfferDiscoveryChatLink(slug, {
      nodeEnv: env.NODE_ENV,
      publicPreviewFlag: env.NEXT_PUBLIC_CHATBOT_PREVIEW,
    })
  ) {
    return false;
  }

  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  if (nodeEnv !== 'production') {
    return true;
  }

  const id = (commerceId ?? '').trim().toLowerCase();
  if (!id) return false;

  const allowed = parseAllowedCommerceIds(env.CHATBOT_ALLOWED_COMMERCE_IDS);
  // Fail-closed: empty allowlist denies chat CTAs in production
  // unless the async Spa path confirms template+flag (see Async helper).
  if (allowed.size === 0) return false;
  return allowed.has(id);
}

function tryServiceSupabase() {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Sync allowlist/preview gate only (no DB). Prefer
 * `buildServerDiscoveryChatUrlAsync` when advertising chat to users.
 */
export function buildServerDiscoveryChatUrl(
  slug: string,
  commerceId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!canOfferDiscoveryChatLinkServer(slug, commerceId, env)) return null;
  return buildDiscoveryChatUrl(slug);
}

/**
 * Full gate: allowlist/preview + fresh `comercios.chatbot_enabled`.
 * Returns null when the assistant is off — callers must fall back to menu only.
 */
export async function buildServerDiscoveryChatUrlAsync(
  slug: string,
  commerceId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const id = (commerceId ?? '').trim();
  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  const onAllowlist = canOfferDiscoveryChatLinkServer(slug, commerceId, env);

  if (!onAllowlist) {
    // Spa alternate: template=spa + chatbot_enabled (no env widen).
    if (
      !canOfferDiscoveryChatLink(slug, {
        nodeEnv: env.NODE_ENV,
        publicPreviewFlag: env.NEXT_PUBLIC_CHATBOT_PREVIEW,
      })
    ) {
      return null;
    }
    if (!id || nodeEnv !== 'production') {
      return nodeEnv === 'production' ? null : buildDiscoveryChatUrl(slug);
    }
    try {
      const supabase = tryServiceSupabase();
      if (!supabase) return null;
      const spaOk = await isSpaChatbotAccessAllowed({
        supabase,
        commerceId: id,
      });
      return spaOk ? buildDiscoveryChatUrl(slug) : null;
    } catch {
      return null;
    }
  }

  if (!id) {
    return nodeEnv === 'production' ? null : buildDiscoveryChatUrl(slug);
  }
  try {
    const supabase = tryServiceSupabase();
    if (!supabase) {
      // Unit tests / local without service role: keep allowlist-only behaviour.
      return nodeEnv === 'production' ? null : buildDiscoveryChatUrl(slug);
    }
    const enabled = await isCommerceChatbotEnabled({
      supabase,
      commerceId: id,
    });
    if (!enabled) return null;
  } catch {
    return null;
  }
  return buildDiscoveryChatUrl(slug);
}
