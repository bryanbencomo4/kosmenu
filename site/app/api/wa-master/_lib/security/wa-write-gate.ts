/**
 * The ONLY door for changing business data from WhatsApp. Fail-closed on every check:
 *
 *  1. Feature switch (`PLATFORM_WA_MASTER_WRITES`, default OFF).
 *  2. The identity lookup must have worked (a DB outage is not "no business").
 *  3. The principal must be a VERIFIED account. A phone match is a signal, not ownership, so a
 *     plain WhatsApp number can never write (until the phone↔account link is verified).
 *  4. Tenant: the business must be one of the scope's businesses. Nobody touches another business.
 *  5. Role: the account's role in THAT business must allow the operation (same rules as the web
 *     assistant: `asistente-negocio/_lib/permissions.ts`).
 *  6. A durable, single-use confirmation bound to (user, business, op, exact data).
 *  7. Every attempt — allowed or denied — is audited.
 *
 * In this first version no WhatsApp flow calls it with a verified principal, so WhatsApp stays
 * read/guide-only; the gate and its tests exist so opening writes later cannot skip a check.
 */

import {
  canManageCatalog,
  canManageMarketing,
  canManageOrders,
  canManageSettings,
  canManageStaff,
} from '../../../asistente-negocio/_lib/permissions';
import type { BusinessShop } from '../../../asistente-negocio/_lib/auth';
import { scopeAllowsShop, type TurnScope } from '../router/scope';
import type { WaAuditEvent } from './audit';
import { consumeConfirmation, type ConfirmDeny } from './confirmations';
import type { WaSecurityKv } from './kv';

export type WaWriteDeny =
  | 'writes_disabled'
  | 'identity_unavailable'
  | 'not_verified'
  | 'tenant_mismatch'
  | 'role_denied'
  | 'unknown_op'
  | `confirmation_${ConfirmDeny}`
  | 'execute_failed';

export type WaWriteResult<T> = { ok: true; value: T } | { ok: false; reason: WaWriteDeny };

const CATALOG_OPS = new Set([
  'set_price', 'set_availability', 'create_product', 'update_product', 'delete_product', 'create_category',
  'update_category', 'delete_category', 'set_product_image', 'clear_product_image', 'set_product_options',
]);
const SETTINGS_OPS = new Set(['set_hours', 'set_en_linea', 'set_tasa', 'set_delivery_config', 'update_business_profile', 'upsert_payment_method', 'delete_payment_method', 'sync_payment_methods']);
const MARKETING_OPS = new Set(['set_upsell_badge', 'upsert_promo_rule', 'toggle_promo_rule', 'delete_promo_rule']);
const ORDER_OPS = new Set(['set_order_status']);
const STAFF_OPS = new Set(['invite_staff', 'revoke_staff']);

export function roleAllowsOp(role: string | null, op: string): boolean | 'unknown_op' {
  const shop = { role: role ?? '' } as BusinessShop;
  if (CATALOG_OPS.has(op)) return canManageCatalog(shop);
  if (SETTINGS_OPS.has(op)) return canManageSettings(shop);
  if (MARKETING_OPS.has(op)) return canManageMarketing(shop);
  if (ORDER_OPS.has(op)) return canManageOrders(shop);
  if (STAFF_OPS.has(op)) return canManageStaff(shop);
  return 'unknown_op';
}

export function writesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.PLATFORM_WA_MASTER_WRITES ?? '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

export async function guardedWaWrite<T>(p: {
  scope: TurnScope;
  comercioId: string;
  op: string;
  data: Record<string, unknown>;
  confirmNonce: string;
  kv: WaSecurityKv;
  audit: (e: WaAuditEvent) => void;
  env?: NodeJS.ProcessEnv;
  nowMs?: number;
  execute: () => Promise<T>;
}): Promise<WaWriteResult<T>> {
  const deny = (reason: WaWriteDeny): WaWriteResult<T> => {
    p.audit({ kind: 'wa_write_denied', comercioId: p.comercioId, detail: { op: p.op, reason, principal: p.scope.principal, channel: p.scope.channel } });
    return { ok: false, reason };
  };

  if (!writesEnabled(p.env)) return deny('writes_disabled');
  if (p.scope.identityStatus === 'unavailable') return deny('identity_unavailable');
  if (p.scope.principal !== 'verified_user' || !p.scope.userId) return deny('not_verified');
  if (!scopeAllowsShop(p.scope, p.comercioId)) return deny('tenant_mismatch');

  const shop = p.scope.shops.find((s) => s.comercioId === p.comercioId)!;
  if (shop.provenance !== 'verified') return deny('not_verified');
  const allowed = roleAllowsOp(shop.role, p.op);
  if (allowed === 'unknown_op') return deny('unknown_op');
  if (!allowed) return deny('role_denied');

  const c = await consumeConfirmation(p.kv, {
    nonce: p.confirmNonce,
    userId: p.scope.userId,
    comercioId: p.comercioId,
    op: p.op,
    data: p.data,
    nowMs: p.nowMs,
  });
  if ('reason' in c) return deny(`confirmation_${c.reason}` as WaWriteDeny);

  try {
    const value = await p.execute();
    p.audit({ kind: 'wa_write_applied', comercioId: p.comercioId, detail: { op: p.op, ok: true, principal: 'verified_user', channel: p.scope.channel } });
    return { ok: true, value };
  } catch {
    return deny('execute_failed');
  }
}
