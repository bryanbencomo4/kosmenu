/**
 * Master → web handoff helpers (receptionist mode).
 */

import { createClient } from '@supabase/supabase-js';

import {
  buildWaHandoffUrl,
  WA_HANDOFF_COMMERCE_TTL_MS,
  type WaHandoffDestination,
  type WaHandoffPayload,
  type WaHandoffStore,
} from '../../_lib/wa-handoff';
import { resolveWaHandoffStore } from '../../_lib/wa-handoff-store';
import { isCommerceChatbotEnabled } from '../../chat/_lib/commerce-auth';
import type { WaMasterConfig } from './config';

export function getDefaultWaHandoffStore(): WaHandoffStore {
  return resolveWaHandoffStore();
}

/**
 * Lightweight service client for the chatbot_enabled gate only.
 * Avoid importing `supabase-server` here — that module is `server-only` and
 * would break vitest suites that import handoff helpers.
 */
function tryServiceSupabaseForChatbotGate() {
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
 * Commerce handoffs: only open ?chatbot=1 when the shop's assistant is live.
 * Otherwise keep menu + cart seed (`?h=`) so the order still arrives assembled.
 */
async function resolveOpenChatbot(params: {
  destination: WaHandoffDestination;
  openChatbot?: boolean;
  comercioId?: string | null;
}): Promise<boolean> {
  if (params.destination !== 'commerce_chatbot') return true;
  if (params.openChatbot === false) return false;
  const comercioId = (params.comercioId || '').trim();
  if (!comercioId) return false;
  return commerceAssistantIsLive(comercioId);
}

/**
 * Fresh check that a commerce may receive ?chatbot=1 links.
 * Use before advertising chatUrl in copy that does not mint a handoff.
 */
export async function commerceAssistantIsLive(
  comercioId: string | null | undefined,
): Promise<boolean> {
  const id = (comercioId || '').trim();
  if (!id) return false;
  try {
    const supabase = tryServiceSupabaseForChatbotGate();
    if (!supabase) {
      const nodeEnv = (process.env.NODE_ENV || '').trim().toLowerCase();
      return nodeEnv !== 'production';
    }
    return await isCommerceChatbotEnabled({ supabase, commerceId: id });
  } catch {
    return false;
  }
}
export async function issueMasterHandoff(params: {
  store?: WaHandoffStore;
  config: WaMasterConfig;
  destination: WaHandoffDestination;
  payload: WaHandoffPayload;
  fromDigits: string;
  nowMs?: number;
  /**
   * Commerce only: whether the issued URL should open ?chatbot=1.
   * Pass false when the restaurant assistant is not active — the public menu
   * still receives `h=` so the cart can be prefilled. Default true, then
   * re-checked against comercios.chatbot_enabled before minting the URL.
   */
  openChatbot?: boolean;
}): Promise<{
  url: string;
  code: string;
  expiresAtMs: number;
  /** Final gate after DB check — callers must use this, not the input flag. */
  openChatbot: boolean;
} | null> {
  // Merchant specialist handoffs must work whenever Master is on.
  // Other destinations still require receptionist mode (pilot safety).
  if (
    !params.config.enabled ||
    (!params.config.receptionistMode && params.destination !== 'business_assistant')
  ) {
    return null;
  }
  const store = params.store ?? getDefaultWaHandoffStore();
  const openChatbot = await resolveOpenChatbot({
    destination: params.destination,
    openChatbot: params.openChatbot,
    comercioId: params.payload.comercioId,
  });
  try {
    const record = await store.issue({
      destination: params.destination,
      payload: {
        ...params.payload,
        profile:
          params.payload.profile ||
          (params.destination === 'business_assistant'
            ? 'business'
            : params.destination === 'commerce_chatbot'
              ? 'commerce'
              : 'consumer_discovery'),
        source: params.payload.source || 'wa_platform',
      },
      fromDigits: params.fromDigits,
      nowMs: params.nowMs,
      ttlMs:
        params.destination === 'commerce_chatbot'
          ? WA_HANDOFF_COMMERCE_TTL_MS
          : undefined,
    });
    const url = buildWaHandoffUrl({
      destination: params.destination,
      code: record.code,
      consumerBaseUrl: params.config.consumerAssistantUrl,
      businessAssistantBaseUrl: params.config.businessAssistantUrl,
      publicSiteBaseUrl: params.config.publicSiteUrl,
      slug: params.payload.slug,
      openChatbot,
    });
    return {
      url,
      code: record.code,
      expiresAtMs: record.expiresAtMs,
      openChatbot,
    };
  } catch {
    return null;
  }
}
