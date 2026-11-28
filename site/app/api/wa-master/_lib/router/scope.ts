/**
 * Router scope: WHO is talking and WHAT they may touch, computed once per turn from the database
 * (identity catalog) and passed to everything downstream. Channel-agnostic: the same shape is
 * produced for WhatsApp (phone signal) and, later, for the web (verified Supabase user).
 *
 * Fail-closed rules:
 *  - A phone match is a SIGNAL, never ownership (`principal: 'phone_signal'`).
 *  - A database failure is `identityStatus: 'unavailable'`: never "this number has no business".
 *  - Only a verified account (web session) can be `verified_user`; that is the only principal
 *    that may ever pass the write gate.
 */

import type { WaMasterIdentity } from '../types';
import type { RouterModelFn, VisitorModelFn } from './gemini-interpret';

export type RouterChannel = 'whatsapp' | 'web';
export type RouterPrincipal = 'anonymous' | 'phone_signal' | 'verified_user';
export type RouterIdentityStatus = 'ok' | 'unavailable' | 'truncated';

export type TurnScope = {
  channel: RouterChannel;
  principal: RouterPrincipal;
  /** Digits of the WhatsApp number (empty on web). */
  fromDigits: string;
  /** Supabase user id — only present for a verified account. */
  userId: string | null;
  shops: Array<{ comercioId: string; role: string | null; provenance: 'phone_signal' | 'verified' }>;
  identityStatus: RouterIdentityStatus;
};

/** What the orchestrator receives when the router is active for this turn. */
export type WaMasterRouterTurn = {
  active: true;
  scope: TurnScope;
  /** Model-assisted interpretation (only used for ambiguous turns). Injectable for tests. */
  interpret?: RouterModelFn;
  /** Model-assisted reading of a number with NO registered business (platform question / own business / diner). */
  interpretVisitor?: VisitorModelFn;
  /** "Does this message give a place?" while we wait for the person's location. Injectable for tests. */
  classifyPlace?: (input: { text: string; lastAssistant: string | null }) => Promise<'place' | 'request' | 'other' | null>;
  /** Security audit sink (best effort, never blocks the turn). */
  audit?: (event: { kind: string; comercioId?: string | null; detail?: Record<string, unknown> }) => void;
};

export function buildTurnScope(params: {
  channel: RouterChannel;
  identity: WaMasterIdentity;
  identityStatus?: RouterIdentityStatus;
  /** Verified Supabase user (web only). */
  verifiedUserId?: string | null;
  verifiedShops?: Array<{ comercioId: string; role: string }>;
}): TurnScope {
  const status = params.identityStatus ?? 'ok';
  if (params.verifiedUserId && params.channel === 'web') {
    return {
      channel: 'web',
      principal: 'verified_user',
      fromDigits: '',
      userId: params.verifiedUserId,
      shops: (params.verifiedShops ?? []).map((s) => ({
        comercioId: s.comercioId,
        role: s.role,
        provenance: 'verified' as const,
      })),
      identityStatus: status,
    };
  }
  const shops = params.identity.comercios.map((c) => ({
    comercioId: c.comercioId,
    role: null,
    provenance: 'phone_signal' as const,
  }));
  return {
    channel: params.channel,
    principal: shops.length ? 'phone_signal' : 'anonymous',
    fromDigits: params.identity.fromDigits,
    userId: null,
    shops,
    identityStatus: status,
  };
}

/** Tenant check: a scope may only ever touch the businesses it was resolved for. */
export function scopeAllowsShop(scope: TurnScope, comercioId: string | null | undefined): boolean {
  if (!comercioId) return false;
  return scope.shops.some((s) => s.comercioId === comercioId);
}
