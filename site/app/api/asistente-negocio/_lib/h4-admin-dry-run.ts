/**
 * H4 — Pagos / staff / tasas / promos en memoria (fixtures / dry-run).
 *
 * Sin cobros, transferencias, BCV live, correos reales ni Trueno.
 * Flujo: intent → validación → propuesta HMAC → confirm one-shot → apply → audit.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { BusinessShop } from './auth';
import { appendBusinessAudit } from './audit';
import { getBusinessAssistantRuntimeConfig, type BusinessAllowedOp } from './config';
import { issueConfirmToken, verifyConfirmToken, consumeConfirmNonce } from './confirm';
import { extractFxValue } from './fx';
import { parseBusinessIntent, foldText, type BusinessIntent } from './intents';
import {
  canManageMarketing,
  canManageSettings,
  canManageStaff,
  denied,
  isShopAdmin,
} from './permissions';
import {
  assertH5AdminAccess,
  h5DeniedText,
  type H5AdminCapability,
  type H5AuthContext,
  type H5World,
} from './h5-session-dry-run';

export type H5GateOpts = {
  world: H5World;
  auth: H5AuthContext;
  capability?: H5AdminCapability;
};

export type H4PaymentMethod = {
  id: string;
  nombre: string;
  tipo: string;
  /** Valor sensible (email/cuenta) — solo en store; display enmascarado */
  accountValue: string | null;
  usedByActiveOrders: boolean;
};

export type H4StaffMember = {
  id: string;
  email: string;
  role: string;
  status: 'active' | 'pending';
  isOwner: boolean;
};

export type H4FxState = {
  primary: string;
  rates: Record<string, number>;
  sourceLabel: string; // always "fixture / manual" — never "BCV oficial"
};

export type H4Promo = {
  id: string;
  name: string;
  enabled: boolean;
  percentOff: number | null;
  condition: string;
  validUntil: string | null;
};

export type H4AdminStore = {
  comercioId: string;
  nombre: string;
  moneda: string;
  payments: H4PaymentMethod[];
  staff: H4StaffMember[];
  fx: H4FxState;
  promos: H4Promo[];
  auditLog: Array<Record<string, unknown>>;
};

export type H4Proposal = {
  action: BusinessAllowedOp;
  confirmToken: string;
  expiresAt: number;
  summary: string;
  details: Record<string, unknown>;
};

export type H4TurnResult = {
  text: string;
  intent: BusinessIntent;
  proposal?: H4Proposal;
  needsClarification?: boolean;
  denied?: boolean;
  applied?: boolean;
  auditId?: string;
};

const STAFF_ROLES = new Set([
  'administrador',
  'caja',
  'cocina',
  'marketing',
  'mesero',
]);

export function maskSensitive(value: string | null | undefined): string {
  if (!value) return '—';
  const v = String(value);
  if (v.includes('@')) {
    const [u, d] = v.split('@');
    if (!d) return '***';
    return `${(u || '').slice(0, 2)}***@${d}`;
  }
  if (v.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, v.length - 4))}${v.slice(-4)}`;
}

export function createH4AdminFixture(opts?: {
  comercioId?: string;
  nombre?: string;
}): H4AdminStore {
  const comercioId = opts?.comercioId || '44444444-4444-4444-8444-444444444441';
  return {
    comercioId,
    nombre: opts?.nombre || 'Arepera QA Merchant',
    moneda: 'USD',
    payments: [
      {
        id: randomUUID(),
        nombre: 'Efectivo',
        tipo: 'efectivo__usd',
        accountValue: null,
        usedByActiveOrders: false,
      },
      {
        id: randomUUID(),
        nombre: 'Pago digital: Zelle',
        tipo: 'transferencia__usd__1',
        accountValue: 'pagos@arepera-qa.test',
        usedByActiveOrders: true,
      },
      {
        id: randomUUID(),
        nombre: 'Pago móvil',
        tipo: 'transferencia__usd__2',
        accountValue: '04141234567',
        usedByActiveOrders: false,
      },
    ],
    staff: [
      {
        id: randomUUID(),
        email: 'owner@arepera-qa.test',
        role: 'owner',
        status: 'active',
        isOwner: true,
      },
      {
        id: randomUUID(),
        email: 'admin@arepera-qa.test',
        role: 'administrador',
        status: 'active',
        isOwner: false,
      },
      {
        id: randomUUID(),
        email: 'caja@arepera-qa.test',
        role: 'caja',
        status: 'active',
        isOwner: false,
      },
      {
        id: randomUUID(),
        email: 'pending@arepera-qa.test',
        role: 'mesero',
        status: 'pending',
        isOwner: false,
      },
    ],
    fx: {
      primary: 'USD',
      rates: { COP: 4100, VES: 42 },
      sourceLabel: 'fixture / manual — no es cotización BCV',
    },
    promos: [
      {
        id: randomUUID(),
        name: '2x1 Arepas',
        enabled: true,
        percentOff: null,
        condition: '2x1 en categoría Arepas',
        validUntil: '2026-12-31',
      },
      {
        id: randomUUID(),
        name: '10% bebidas',
        enabled: false,
        percentOff: 10,
        condition: '10% en Bebidas',
        validUntil: null,
      },
    ],
    auditLog: [],
  };
}

export function createH4ForeignAdmin(): H4AdminStore {
  return createH4AdminFixture({
    comercioId: '44444444-4444-4444-8444-444444444443',
    nombre: 'Pastelería QA Ajena',
  });
}

function shopFromStore(store: H4AdminStore, role: string): BusinessShop {
  return {
    comercioId: store.comercioId,
    nombre: store.nombre,
    slug: null,
    role,
    moneda: store.moneda,
    tasa: String(store.fx.rates.VES ?? ''),
    enLinea: true,
    horarios: null,
    logoUrl: null,
  };
}

function makeProposal(
  userId: string,
  shop: BusinessShop,
  op: BusinessAllowedOp,
  data: Record<string, unknown>,
  summary: string,
): H4Proposal {
  const cfg = getBusinessAssistantRuntimeConfig();
  const issued = issueConfirmToken(
    { op, userId, comercioId: shop.comercioId, data },
    cfg.confirmTtlMs,
  );
  return {
    action: op,
    confirmToken: issued.token,
    expiresAt: issued.expiresAt,
    summary,
    details: data,
  };
}

function parseStaffRole(text: string): string {
  const t = foldText(text);
  if (/\bcocin/.test(t)) return 'cocina';
  if (/\bmarket/.test(t)) return 'marketing';
  if (/\bmesero|waiter/.test(t)) return 'mesero';
  if (/\badmin/.test(t)) return 'administrador';
  if (/\bcaja|cajer/.test(t)) return 'caja';
  if (/\bowner|dueño|dueno|propietar/.test(t)) return 'owner'; // will be rejected
  return 'caja';
}

function extractEmail(text: string): string | undefined {
  return text.match(/[\w.+-]+@[\w.-]+\.\w+/)?.[0]?.toLowerCase();
}

function extractPromoName(text: string): string {
  const q = text.match(/[“"']([^”"']+)[”"']/);
  if (q?.[1]) return q[1].trim();
  if (/\b2\s*x\s*1|dos\s*por\s*uno\b/i.test(text)) return '2x1';
  return text
    .replace(
      /\b(crea(r)?|agrega(r)?|añade|nueva|nuevo|promo(cion|ción)?|oferta|descuento|activa(r)?|elimina(r)?|borra(r)?|pausa(r)?)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePercent(text: string): number | null {
  const m = text.match(/(\d{1,2}(?:[.,]\d+)?)\s*%/);
  if (!m?.[1]) return null;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
}

function findPayment(store: H4AdminStore, hint: string): H4PaymentMethod[] {
  const h = foldText(hint)
    .replace(/\b(el|la|los|las|un|una|metodo|método|de|pago|digital)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!h) return [];
  return store.payments.filter((p) => {
    const n = foldText(p.nombre);
    return (
      n.includes(h) ||
      h.includes(n) ||
      foldText(p.tipo).includes(h) ||
      h.split(/\s+/).some((tok) => tok.length >= 3 && n.includes(tok))
    );
  });
}

function findPromo(store: H4AdminStore, hint: string): H4Promo[] {
  const h = foldText(hint);
  return store.promos.filter((p) => {
    const n = foldText(p.name);
    return n.includes(h) || h.includes(n);
  });
}

function findStaff(store: H4AdminStore, hint: string): H4StaffMember[] {
  const h = foldText(hint);
  const email = extractEmail(hint);
  return store.staff.filter((s) => {
    if (email && s.email === email) return true;
    return s.email.includes(h) || foldText(s.role).includes(h) || h.includes(s.email.split('@')[0]!);
  });
}

function adminCount(store: H4AdminStore): number {
  return store.staff.filter(
    (s) =>
      s.status === 'active' &&
      (s.isOwner || s.role === 'owner' || s.role === 'administrador'),
  ).length;
}

function h4Gate(
  store: H4AdminStore,
  h5: H5GateOpts | undefined,
  capability: H5AdminCapability,
): H4TurnResult | null {
  if (!h5) return null;
  const gate = assertH5AdminAccess(
    h5.world,
    { ...h5.auth, claimedComercioId: h5.auth.claimedComercioId ?? store.comercioId },
    {
      capability: h5.capability || capability,
      requiredComercioId: store.comercioId,
      nextPath: '/asistente',
    },
  );
  const deniedText = h5DeniedText(gate);
  if (deniedText == null) return null;
  return { text: deniedText, intent: { kind: 'refuse_sensitive' }, denied: true };
}

export function runH4AdminTurn(params: {
  store: H4AdminStore;
  userId: string;
  role: string;
  text: string;
  confirmToken?: string;
  claimedComercioId?: string;
  h5?: H5GateOpts;
}): H4TurnResult {
  const { store, userId, role, text } = params;
  if (params.claimedComercioId && params.claimedComercioId !== store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }
  if (params.confirmToken) {
    const blocked = h4Gate(store, params.h5, params.h5?.capability || 'settings');
    if (blocked) return blocked;
    return applyH4Confirm({ store, userId, role, token: params.confirmToken });
  }
  const intent = parseBusinessIntent(text);
  const cap: H5AdminCapability =
    intent.kind === 'invite_staff' || intent.kind === 'revoke_staff'
      ? 'staff'
      : intent.kind === 'create_promo' ||
          intent.kind === 'toggle_promo' ||
          intent.kind === 'delete_promo'
        ? 'marketing'
        : intent.kind === 'upsert_payment' ||
            intent.kind === 'delete_payment' ||
            intent.kind === 'currency'
          ? 'settings'
          : 'read';
  if (cap !== 'read' || intent.kind === 'refuse_sensitive') {
    if (cap !== 'read') {
      const blocked = h4Gate(store, params.h5, cap);
      if (blocked) return { ...blocked, intent };
    }
  }
  return dispatchH4Intent({ store, userId, role, intent, userText: text });
}

export function runH4AdminIntent(params: {
  store: H4AdminStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
  claimedComercioId?: string;
}): H4TurnResult {
  if (params.claimedComercioId && params.claimedComercioId !== params.store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }
  return dispatchH4Intent({
    store: params.store,
    userId: params.userId,
    role: params.role,
    intent: params.intent,
    userText: params.userText,
  });
}

function dispatchH4Intent(params: {
  store: H4AdminStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
}): H4TurnResult {
  const { store, userId, role, intent, userText } = params;
  const shop = shopFromStore(store, role);

  if (intent.kind === 'refuse_sensitive') {
    return {
      text: 'No puedo revelar ni pedir contraseñas, tokens, OTP ni claves de API. Usa el panel de cuenta para cambios seguros.',
      intent,
      denied: true,
    };
  }

  // ── Payments ──
  if (intent.kind === 'list_payments') {
    const lines = store.payments.map(
      (p) =>
        `• ${p.nombre}${p.accountValue ? ` (${maskSensitive(p.accountValue)})` : ''}`,
    );
    return {
      text: `Métodos de pago de *${store.nombre}* 💳\n${lines.join('\n')}\n\n_Datos sensibles enmascarados._`,
      intent,
    };
  }

  if (intent.kind === 'upsert_payment') {
    if (!canManageSettings(shop)) {
      return { text: denied('gestionar pagos', shop), intent, denied: true };
    }
    const t = foldText(userText);
    let nombre = 'Pago digital';
    let tipo = `transferencia__${store.moneda.toLowerCase()}__1`;
    let accountValue: string | null = extractEmail(userText) || null;

    if (/\bzelle\b/.test(t)) {
      nombre = 'Pago digital: Zelle';
      if (!accountValue) {
        return {
          text: '¿Cuál es el correo de Zelle? No invento cuentas. Ej: “agrega Zelle pagos@correo.com”.',
          intent,
          needsClarification: true,
        };
      }
    } else if (/\bpago\s*movil|pago\s*movil\b/.test(t)) {
      nombre = 'Pago móvil';
      const phone = userText.match(/\b0?\d{10,11}\b/);
      accountValue = phone?.[0] || null;
      if (!accountValue) {
        return {
          text: '¿Cuál es el teléfono del pago móvil? No invento números.',
          intent,
          needsClarification: true,
        };
      }
    } else if (/\befectivo\b/.test(t)) {
      nombre = 'Efectivo';
      tipo = `efectivo__${store.moneda.toLowerCase()}`;
      accountValue = null;
    } else {
      return {
        text: '¿Qué método agregamos? Indica Zelle (+correo), pago móvil (+teléfono) o efectivo. No invento datos bancarios.',
        intent,
        needsClarification: true,
      };
    }

    const proposal = makeProposal(
      userId,
      shop,
      'upsert_payment_method',
      {
        nombre,
        tipo,
        accountValue,
        accountMasked: maskSensitive(accountValue),
      },
      `Agregar ${nombre}`,
    );
    return {
      text: `¿Agregamos *${nombre}*?${
        accountValue ? `\n• Dato: ${maskSensitive(accountValue)}` : ''
      }\n\nConfirma. No se envía nada a bancos reales.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'delete_payment') {
    if (!canManageSettings(shop)) {
      return { text: denied('gestionar pagos', shop), intent, denied: true };
    }
    const hint = userText.replace(/\b(elimina|borra|quita|método|metodo|de pago)\b/gi, ' ').trim();
    const hits = findPayment(store, hint || userText);
    if (hits.length > 1) {
      return {
        text: `Varios métodos:\n${hits.map((p) => `• ${p.nombre}`).join('\n')}\n¿Cuál eliminamos?`,
        intent,
        needsClarification: true,
      };
    }
    if (hits.length !== 1) {
      return {
        text: 'No encontré ese método. Dime el nombre exacto (ej. Zelle).',
        intent,
        needsClarification: true,
      };
    }
    const p = hits[0]!;
    if (p.usedByActiveOrders) {
      return {
        text: `No puedo eliminar *${p.nombre}*: hay pedidos activos que lo usan. Cámbialos o espera a que cierren.`,
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'delete_payment_method',
      { paymentId: p.id, nombre: p.nombre },
      `Eliminar ${p.nombre}`,
    );
    return {
      text: `¿Eliminamos *${p.nombre}*? Confirma.`,
      intent,
      proposal,
    };
  }

  // ── Staff ──
  if (intent.kind === 'list_staff') {
    if (!canManageStaff(shop)) {
      return { text: denied('ver el equipo', shop), intent, denied: true };
    }
    const lines = store.staff.map(
      (s) => `• ${s.email} — *${s.role}* (${s.status}${s.isOwner ? ', propietario' : ''})`,
    );
    return {
      text: `Equipo de *${store.nombre}* 👥\n${lines.join('\n')}\n\n_Invitaciones solo simuladas; no se envían correos._`,
      intent,
    };
  }

  if (intent.kind === 'invite_staff') {
    if (!canManageStaff(shop) || !isShopAdmin(shop)) {
      return { text: denied('invitar trabajadores', shop), intent, denied: true };
    }
    const email = extractEmail(userText);
    if (!email) {
      return {
        text: '¿A qué correo invitamos? Ej: “invita cajero@correo.com como caja”. No envío correos reales.',
        intent,
        needsClarification: true,
      };
    }
    const roleTo = parseStaffRole(userText);
    if (roleTo === 'owner' || !STAFF_ROLES.has(roleTo)) {
      return {
        text: 'No puedo invitar como propietario ni con un rol inválido. Roles: administrador, caja, cocina, marketing, mesero.',
        intent,
        denied: true,
      };
    }
    // Privilege escalation: caja session cannot invite (already blocked). Admin inviting admin is OK for owner/admin.
    if (store.staff.some((s) => s.email === email && s.status === 'active')) {
      return {
        text: `*${email}* ya es miembro activo.`,
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'invite_staff',
      { email, role: roleTo, sendEmail: false },
      `Invitar ${email} como ${roleTo} (simulado)`,
    );
    return {
      text: `¿Invitamos a *${email}* como *${roleTo}*? (simulado — sin correo real). Confirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'revoke_staff') {
    if (!canManageStaff(shop) || !isShopAdmin(shop)) {
      return { text: denied('revocar accesos', shop), intent, denied: true };
    }
    const hits = findStaff(store, intent.raw || userText);
    const candidates = hits.filter((s) => !s.isOwner && s.role !== 'owner');
    if (candidates.length > 1) {
      return {
        text: `Varios:\n${candidates.map((s) => `• ${s.email} (${s.role})`).join('\n')}\n¿Cuál?`,
        intent,
        needsClarification: true,
      };
    }
    if (hits.some((s) => s.isOwner || s.role === 'owner') && candidates.length === 0) {
      return {
        text: 'No se puede revocar al propietario del comercio.',
        intent,
        denied: true,
      };
    }
    if (candidates.length !== 1) {
      return {
        text: 'No encontré ese miembro/invitación. Escribe el correo exacto.',
        intent,
        needsClarification: true,
      };
    }
    const target = candidates[0]!;
    if (
      (target.role === 'administrador' || target.role === 'owner') &&
      adminCount(store) <= 1
    ) {
      return {
        text: 'No puedo revocar al último administrador.',
        intent,
        denied: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'revoke_staff',
      { staffId: target.id, email: target.email, role: target.role },
      `Revocar ${target.email}`,
    );
    return {
      text: `¿Revocamos a *${target.email}* (*${target.role}*)? Confirma.`,
      intent,
      proposal,
    };
  }

  // ── FX / currency ──
  if (intent.kind === 'currency') {
    const setValue = intent.setValue;
    if (setValue == null && !/\b(pon|deja|cambia|actualiza|a)\b/i.test(userText)) {
      const lines = Object.entries(store.fx.rates).map(
        ([c, v]) => `• ${store.fx.primary}→${c}: *${v}* (${store.fx.sourceLabel})`,
      );
      return {
        text: `Tasas de *${store.nombre}*:\n${lines.join(
          '\n',
        )}\n\n_Valores de fixture/manual — no son cotización oficial BCV._`,
        intent,
      };
    }
    if (!canManageSettings(shop)) {
      return { text: denied('cambiar la tasa', shop), intent, denied: true };
    }
    const value = setValue ?? extractFxValue(userText);
    if (value == null || !(value > 0) || !Number.isFinite(value)) {
      return {
        text: 'Indica un valor positivo. Ej: “pesos a 4200” o “bolívar a 45”.',
        intent,
        needsClarification: true,
      };
    }
    const folded = foldText(userText);
    const currency =
      intent.currency?.toUpperCase() ||
      (/\bbolivar|\bbs\b|\bves\b/.test(folded)
        ? 'VES'
        : /\bpesos?\b|\bcop\b/.test(folded)
          ? 'COP'
          : Object.keys(store.fx.rates)[0] || 'COP');
    if (!/^[A-Z]{3}$/.test(currency)) {
      return {
        text: 'Moneda no válida. Usa COP, VES u otra de 3 letras activada en el fixture.',
        intent,
        needsClarification: true,
      };
    }
    if (!(currency in store.fx.rates) && currency === store.fx.primary) {
      return {
        text: `La moneda primaria es ${store.fx.primary}; indica el par (COP o VES).`,
        intent,
        needsClarification: true,
      };
    }
    if (!(currency in store.fx.rates)) {
      // allow proposing new pair in fixture
      store.fx.rates[currency] = store.fx.rates[currency] ?? value;
    }
    const previous = store.fx.rates[currency] ?? null;
    const ratio = previous != null && previous > 0 ? value / previous : 1;
    const warn =
      ratio > 3 || ratio < 1 / 3
        ? `\n\n⚠️ Cambio muy grande (antes *${previous}*). Confirma solo si es correcto.`
        : '';
    const proposal = makeProposal(
      userId,
      shop,
      'set_tasa',
      {
        value,
        currency,
        primary: store.fx.primary,
        previous,
        sourceLabel: 'fixture / manual (no oficial)',
      },
      `Tasa ${currency}: ${previous ?? '—'} → ${value}`,
    );
    return {
      text: `¿Actualizamos la tasa ${store.fx.primary}→${currency} a *${value}*? (fixture/manual, no BCV oficial)${warn}\n\nConfirma.`,
      intent,
      proposal,
    };
  }

  // ── Promos ──
  if (
    intent.kind === 'create_promo' ||
    intent.kind === 'toggle_promo' ||
    intent.kind === 'delete_promo'
  ) {
    if (!canManageMarketing(shop)) {
      return { text: denied('gestionar promociones', shop), intent, denied: true };
    }
  }

  if (intent.kind === 'create_promo') {
    const name = extractPromoName(userText);
    const percent = parsePercent(userText);
    const is2x1 = /\b2\s*x\s*1|dos\s*por\s*uno\b/i.test(userText);
    if ((!name || name.length < 2) && !is2x1) {
      return {
        text: '¿Cómo se llama la promo y qué descuento? Ej: “crea promo 15% bebidas” o “promo 2x1”. No invento descuentos.',
        intent,
        needsClarification: true,
      };
    }
    const finalName = name.length >= 2 ? name : '2x1';
    if (percent == null && !is2x1 && !/\b2x1\b/i.test(finalName)) {
      return {
        text: `*${finalName}* — ¿qué descuento? Indica un % (1–100) o 2x1.`,
        intent,
        needsClarification: true,
      };
    }
    if (percent != null && (percent <= 0 || percent > 100)) {
      return {
        text: 'El porcentaje debe estar entre 1 y 100.',
        intent,
        needsClarification: true,
      };
    }
    const validUntil = userText.match(/\bhasta\s+(\d{4}-\d{2}-\d{2})\b/i)?.[1] || null;
    const condition = is2x1
      ? '2x1'
      : percent != null
        ? `${percent}% de descuento`
        : 'según regla indicada';
    const proposal = makeProposal(
      userId,
      shop,
      'upsert_promo_rule',
      {
        name: finalName,
        enabled: true,
        percentOff: is2x1 ? null : percent,
        condition,
        validUntil,
      },
      `Crear promo ${finalName}`,
    );
    return {
      text: `¿Creamos la promo *${finalName}*?\n• Condición: ${condition}${
        validUntil ? `\n• Vigencia hasta: ${validUntil}` : ''
      }\n\nConfirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'toggle_promo') {
    const hits = findPromo(store, intent.raw || userText);
    if (hits.length !== 1) {
      return {
        text:
          hits.length > 1
            ? `Varias promos:\n${hits.map((p) => `• ${p.name}`).join('\n')}`
            : 'No encontré esa promoción. Dime el nombre exacto.',
        intent,
        needsClarification: true,
      };
    }
    const p = hits[0]!;
    const enabled = intent.enabled !== false;
    const proposal = makeProposal(
      userId,
      shop,
      'toggle_promo_rule',
      { ruleId: p.id, name: p.name, enabled },
      enabled ? `Activar ${p.name}` : `Pausar ${p.name}`,
    );
    return {
      text: enabled
        ? `¿Activamos *${p.name}*? Confirma.`
        : `¿Pausamos *${p.name}*? Confirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'delete_promo') {
    const hits = findPromo(store, intent.raw || userText);
    if (hits.length !== 1) {
      return {
        text: 'No encontré esa promoción para eliminar.',
        intent,
        needsClarification: true,
      };
    }
    const p = hits[0]!;
    const proposal = makeProposal(
      userId,
      shop,
      'delete_promo_rule',
      { ruleId: p.id, name: p.name },
      `Eliminar ${p.name}`,
    );
    return {
      text: `¿Eliminamos la promo *${p.name}*? Confirma.`,
      intent,
      proposal,
    };
  }

  // Soft list promos
  if (/\b(promos?|promociones|ofertas)\b/i.test(userText) && /\b(ver|lista|muestra|cuales)\b/i.test(foldText(userText))) {
    const lines = store.promos.map(
      (p) =>
        `• ${p.name} — ${p.enabled ? 'activa' : 'pausada'} · ${p.condition}${
          p.validUntil ? ` · hasta ${p.validUntil}` : ''
        }`,
    );
    return {
      text: `Promos de *${store.nombre}*:\n${lines.join('\n')}`,
      intent: { kind: 'help' },
    };
  }

  return {
    text: 'Puedo consultar o proponer cambios de pagos, equipo, tasas y promos (todo simulado). ¿Qué necesitas?',
    intent,
  };
}

export function applyH4Confirm(params: {
  store: H4AdminStore;
  userId: string;
  role: string;
  token: string;
}): H4TurnResult {
  const shop = shopFromStore(params.store, params.role);
  const auditDir = join(tmpdir(), 'h4-audit');
  try {
    mkdirSync(auditDir, { recursive: true });
  } catch {
    /* ignore */
  }

  const v = verifyConfirmToken(params.token, {
    userId: params.userId,
    comercioId: params.store.comercioId,
  });
  if (v.ok === false) {
    return {
      text: `No pude aplicar el cambio (${v.error}). Genera una propuesta nueva.`,
      intent: { kind: 'confirm_apply' },
      denied: true,
    };
  }

  const { payload, nonce, expiresAt } = v;
  const data = payload.data;
  const store = params.store;
  const op = payload.op;

  const needSettings =
    op === 'upsert_payment_method' ||
    op === 'delete_payment_method' ||
    op === 'sync_payment_methods' ||
    op === 'set_tasa';
  const needStaff = op === 'invite_staff' || op === 'revoke_staff';
  const needMkt =
    op === 'upsert_promo_rule' || op === 'toggle_promo_rule' || op === 'delete_promo_rule';

  if (needSettings && !canManageSettings(shop)) {
    return { text: denied('aplicar pagos/tasas', shop), intent: { kind: 'confirm_apply' }, denied: true };
  }
  if (needStaff && (!canManageStaff(shop) || !isShopAdmin(shop))) {
    return { text: denied('aplicar cambios de equipo', shop), intent: { kind: 'confirm_apply' }, denied: true };
  }
  if (needMkt && !canManageMarketing(shop)) {
    return { text: denied('aplicar promos', shop), intent: { kind: 'confirm_apply' }, denied: true };
  }

  let text = '';
  try {
    if (op === 'upsert_payment_method') {
      const nombre = String(data.nombre || '').trim();
      if (nombre.length < 2) throw new Error('nombre_corto');
      store.payments.push({
        id: randomUUID(),
        nombre,
        tipo: String(data.tipo || 'transferencia'),
        accountValue: data.accountValue ? String(data.accountValue) : null,
        usedByActiveOrders: false,
      });
      text = `Método agregado ✅ *${nombre}* (${maskSensitive(
        data.accountValue ? String(data.accountValue) : null,
      )})`;
    } else if (op === 'delete_payment_method') {
      const id = String(data.paymentId || '');
      const idx = store.payments.findIndex((p) => p.id === id);
      if (idx < 0) throw new Error('payment_not_found');
      if (store.payments[idx]!.usedByActiveOrders) throw new Error('payment_in_use');
      const [removed] = store.payments.splice(idx, 1);
      text = `Método eliminado 🗑️ *${removed?.nombre}*`;
    } else if (op === 'invite_staff') {
      const email = String(data.email || '').toLowerCase();
      const roleTo = String(data.role || 'caja');
      if (!STAFF_ROLES.has(roleTo) || roleTo === 'owner') throw new Error('invalid_role');
      store.staff.push({
        id: randomUUID(),
        email,
        role: roleTo,
        status: 'pending',
        isOwner: false,
      });
      text = `Invitación simulada ✅ *${email}* como *${roleTo}* (sin correo real).`;
    } else if (op === 'revoke_staff') {
      const id = String(data.staffId || '');
      const idx = store.staff.findIndex((s) => s.id === id);
      if (idx < 0) throw new Error('staff_not_found');
      const s = store.staff[idx]!;
      if (s.isOwner || s.role === 'owner') throw new Error('cannot_revoke_owner');
      if (
        (s.role === 'administrador' || s.role === 'owner') &&
        adminCount(store) <= 1
      ) {
        throw new Error('last_admin');
      }
      store.staff.splice(idx, 1);
      text = `Acceso revocado ✅ *${s.email}*`;
    } else if (op === 'set_tasa') {
      const currency = String(data.currency || '').toUpperCase();
      const value = Number(data.value);
      if (!/^[A-Z]{3}$/.test(currency) || !(value > 0)) throw new Error('invalid_rate');
      store.fx.rates[currency] = value;
      text = `Tasa actualizada ✅ ${store.fx.primary}→${currency} = *${value}* (${store.fx.sourceLabel})`;
    } else if (op === 'upsert_promo_rule') {
      const name = String(data.name || '').trim();
      if (name.length < 2) throw new Error('nombre_corto');
      store.promos.push({
        id: randomUUID(),
        name,
        enabled: data.enabled !== false,
        percentOff: data.percentOff != null ? Number(data.percentOff) : null,
        condition: String(data.condition || ''),
        validUntil: data.validUntil ? String(data.validUntil) : null,
      });
      text = `Promo creada ✅ *${name}*`;
    } else if (op === 'toggle_promo_rule') {
      const id = String(data.ruleId || '');
      const p = store.promos.find((x) => x.id === id);
      if (!p) throw new Error('promo_not_found');
      p.enabled = data.enabled === true;
      text = p.enabled ? `Promo activa ✅ *${p.name}*` : `Promo pausada ⏸️ *${p.name}*`;
    } else if (op === 'delete_promo_rule') {
      const id = String(data.ruleId || '');
      const idx = store.promos.findIndex((x) => x.id === id);
      if (idx < 0) throw new Error('promo_not_found');
      const [removed] = store.promos.splice(idx, 1);
      text = `Promo eliminada 🗑️ *${removed?.name}*`;
    } else {
      throw new Error(`op_not_supported_in_h4:${op}`);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'apply_failed';
    appendBusinessAudit(auditDir, {
      userId: params.userId,
      comercioId: store.comercioId,
      op,
      data,
      ok: false,
      error: msg,
    });
    return {
      text: `No pude aplicar el cambio (${msg}).`,
      intent: { kind: 'confirm_apply' },
      denied: true,
    };
  }

  consumeConfirmNonce(nonce, expiresAt);
  const auditId = appendBusinessAudit(auditDir, {
    userId: params.userId,
    comercioId: store.comercioId,
    op,
    data: {
      ...data,
      accountValue: undefined,
      accountMasked: data.accountValue ? maskSensitive(String(data.accountValue)) : data.accountMasked,
    },
    ok: true,
  });
  store.auditLog.push({ at: new Date().toISOString(), op, auditId, ok: true });

  return {
    text,
    intent: { kind: 'confirm_apply' },
    applied: true,
    auditId,
  };
}
