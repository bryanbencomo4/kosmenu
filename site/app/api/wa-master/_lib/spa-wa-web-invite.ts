/**
 * Spa → WhatsApp first reply that invites the person onto the public web assistant.
 * Fail-closed: template=spa AND component `wa_web_invite` AND validated session binding
 * AND QA-safe public site URL (never silent prod fallback in QA).
 */

import { buildPublicChatEntryPath } from '../../../_lib/chatbot-preview';
import {
  buildDefaultSpaWelcome,
  resolveAssistantServiceConfig,
  type ResolvedAssistantServiceConfig,
} from '../../chat/_lib/assistant-service-config';
import type { WaMasterMemory, WaMasterSummary } from './types';
import { resolveWaInvitePublicSiteUrl } from './qa-public-site-url';

export const SPA_WA_WEB_INVITE_COMPONENT = 'wa_web_invite' as const;

export type SpaWaWebInviteTarget = {
  comercioId: string;
  slug: string;
  nombre: string;
  config: ResolvedAssistantServiceConfig;
};

export function spaWaWebInviteAlreadySent(
  summary: WaMasterSummary | null | undefined,
  comercioId: string,
): boolean {
  const sentFor = (summary?.spaWaWebInviteSentFor || '').trim();
  return Boolean(sentFor && sentFor === comercioId.trim());
}

export function isSpaWaWebInviteEnabled(
  config: ResolvedAssistantServiceConfig | null | undefined,
): boolean {
  if (!config?.isServicesTemplate) return false;
  return config.components.includes(SPA_WA_WEB_INVITE_COMPONENT);
}

/**
 * Build /v/{slug}/chat on an explicit origin only (caller must resolve QA-safe base).
 */
export function buildSpaPublicChatUrl(slug: string, siteOrigin: string): string {
  const base = String(siteOrigin || '')
    .trim()
    .replace(/\/$/, '');
  if (!base) return '';
  return `${base}${buildPublicChatEntryPath(slug)}`;
}

/**
 * Resolve invite chat URL or fail closed in QA when site base is missing/prod.
 */
export function resolveSpaWaWebInviteChatUrl(
  slug: string,
  env: NodeJS.ProcessEnv = process.env,
):
  | { ok: true; chatUrl: string; origin: string }
  | { ok: false; reason: string } {
  const site = resolveWaInvitePublicSiteUrl(env);
  if (site.ok === false) return { ok: false, reason: site.reason };
  const chatUrl = buildSpaPublicChatUrl(slug, site.origin);
  if (!chatUrl) return { ok: false, reason: 'missing_site_url' };
  return { ok: true, chatUrl, origin: site.origin };
}

export function buildSpaWaWebInviteMessage(params: {
  businessName?: string | null;
  welcomeMessage?: string | null;
  chatUrl: string;
}): string {
  const name = (params.businessName || '').trim() || 'nuestro spa';
  const welcome =
    (params.welcomeMessage || '').trim() || buildDefaultSpaWelcome(name);
  const url = (params.chatUrl || '').trim();
  return [
    welcome,
    '',
    'Puedes continuar con el asistente del spa aquí (información y solicitud de cita; no confirma agenda ni envía recordatorios):',
    url,
  ].join('\n');
}

export function shouldSendSpaWaWebInvite(params: {
  memory: WaMasterMemory;
  target: SpaWaWebInviteTarget | null;
}): boolean {
  const { memory, target } = params;
  if (!target) return false;
  if (!isSpaWaWebInviteEnabled(target.config)) return false;
  if (!target.slug.trim()) return false;
  if (spaWaWebInviteAlreadySent(memory.summary, target.comercioId)) return false;
  // First reply only: do not hijack mid-thread Master conversations.
  const turns = Array.isArray(memory.turns) ? memory.turns : [];
  const hasAssistantTurn = turns.some((t) => t?.role === 'assistant');
  if (hasAssistantTurn) return false;
  return true;
}

export function markSpaWaWebInviteSent(
  memory: WaMasterMemory,
  comercioId: string,
  nowMs: number,
): WaMasterMemory {
  return {
    ...memory,
    summary: {
      ...memory.summary,
      spaWaWebInviteSentFor: comercioId,
      updatedAtMs: nowMs,
    },
  };
}

export function resolveAssistantConfigFromCommerceRow(
  row: {
    assistant_operation_template?: unknown;
    assistant_custom_instructions?: unknown;
    assistant_welcome_message?: unknown;
    assistant_enabled_components?: unknown;
  } | null,
): ResolvedAssistantServiceConfig {
  return resolveAssistantServiceConfig(row);
}
