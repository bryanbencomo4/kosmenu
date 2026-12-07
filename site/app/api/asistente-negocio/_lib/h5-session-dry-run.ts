/**
 * H5 — Autenticación / sesiones / membership (fixtures sintéticos).
 *
 * Cuatro estados (no se elevan solos):
 * 1) WA identificado  2) Registrado  3) Autenticado  4) Autorizado
 *
 * Sesión Bearer sintética ≠ token HMAC de confirmación (one-shot, H2–H4).
 * Sin Supabase Auth, OAuth, correos ni WhatsApp real.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

import {
  canManageCatalog,
  canManageMarketing,
  canManageOrders,
  canManageSettings,
  canManageStaff,
  isShopAdmin,
} from './permissions';
import type { BusinessShop } from './auth';

export type H5IdentityState =
  | 'wa_identified'
  | 'registered'
  | 'authenticated'
  | 'authorized';

export type H5SyntheticUser = {
  userId: string;
  email: string;
  /** Dígitos WA sintéticos (opcional). */
  waDigits: string | null;
  registered: boolean;
};

export type H5Membership = {
  comercioId: string;
  nombre: string;
  role: string;
};

export type H5Session = {
  sessionId: string;
  userId: string;
  /** Epoch ms */
  expiresAt: number;
  revoked: boolean;
  /** Opaque token string (synthetic bearer). */
  token: string;
};

export type H5World = {
  users: H5SyntheticUser[];
  memberships: Map<string, H5Membership[]>;
  sessions: Map<string, H5Session>;
  /** sessionId → revoked */
  revokedSessionIds: Set<string>;
};

export type H5AuthContext = {
  /** WA digits only — never grants admin by itself. */
  waDigits?: string | null;
  userId?: string | null;
  sessionToken?: string | null;
  /** Comercio que el cliente pretende usar (puede ser manipulado). */
  claimedComercioId?: string | null;
};

export type H5GateResult =
  | {
      ok: true;
      state: H5IdentityState;
      userId: string;
      session: H5Session;
      shop: BusinessShop;
      memberships: H5Membership[];
    }
  | {
      ok: false;
      state: H5IdentityState;
      reason: string;
      needsAuth?: boolean;
      needsRegister?: boolean;
      needsComercioSelect?: boolean;
      denied?: boolean;
      loginUrl?: string;
      registerUrl?: string;
      text: string;
      memberships?: H5Membership[];
    };

/** Extract denial text. Uses explicit check — tsconfig strict:false weakens `ok` narrowing. */
export function h5DeniedText(gate: H5GateResult): string | null {
  if (gate.ok === true) return null;
  return (gate as Extract<H5GateResult, { ok: false }>).text;
}

const OFFICIAL_APP_ORIGIN = 'https://app.elmenuxfa.com';
const ALLOWED_NEXT_PATHS = new Set([
  '/asistente',
  '/asistente-negocio',
  '/panel',
  '/panel/conversaciones',
  '/',
]);

const SESSION_SECRET = 'h5-synthetic-session-secret-qa-only';

function sessionSig(body: string): string {
  return createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
}

export function createH5World(): H5World {
  const ownerId = 'user-h5-owner';
  const multiId = 'user-h5-multi';
  const registeredId = 'user-h5-registered-nosession';
  const noMemberId = 'user-h5-auth-nomember';

  const comercioA = '44444444-4444-4444-8444-444444444441';
  const comercioB = '44444444-4444-4444-8444-444444444442';
  const comercioForeign = '44444444-4444-4444-8444-444444444443';

  const memberships = new Map<string, H5Membership[]>();
  memberships.set(ownerId, [
    { comercioId: comercioA, nombre: 'Arepera QA Merchant', role: 'owner' },
  ]);
  memberships.set(multiId, [
    { comercioId: comercioA, nombre: 'Arepera QA Merchant', role: 'owner' },
    { comercioId: comercioB, nombre: 'Cafetín QA Dos', role: 'administrador' },
  ]);
  memberships.set(noMemberId, []);
  // foreign comercio exists but no user owns it in this map for attackers

  return {
    users: [
      {
        userId: ownerId,
        email: 'owner@h5-qa.test',
        waDigits: '584129000003',
        registered: true,
      },
      {
        userId: multiId,
        email: 'multi@h5-qa.test',
        waDigits: '584129000013',
        registered: true,
      },
      {
        userId: registeredId,
        email: 'registered@h5-qa.test',
        waDigits: '584129000001',
        registered: true,
      },
      {
        userId: noMemberId,
        email: 'nomember@h5-qa.test',
        waDigits: null,
        registered: true,
      },
      {
        userId: 'user-h5-wa-only-ghost',
        email: '',
        waDigits: '584129000099',
        registered: false,
      },
    ],
    memberships,
    sessions: new Map(),
    revokedSessionIds: new Set(),
  };
}

export function findUserByWa(world: H5World, digits: string): H5SyntheticUser | null {
  return world.users.find((u) => u.waDigits === digits) || null;
}

export function findUserById(world: H5World, userId: string): H5SyntheticUser | null {
  return world.users.find((u) => u.userId === userId) || null;
}

/** Rutas internas permitidas para ?next= (anti open-redirect). */
export function sanitizeNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let path = String(raw).trim();
  try {
    if (/^https?:\/\//i.test(path)) {
      const u = new URL(path);
      if (u.origin !== OFFICIAL_APP_ORIGIN) return null;
      path = u.pathname + (u.search || '');
    }
  } catch {
    return null;
  }
  if (!path.startsWith('/')) return null;
  if (path.startsWith('//')) return null;
  if (/[\r\n]/.test(path)) return null;
  const base = path.split('?')[0] || path;
  if (!ALLOWED_NEXT_PATHS.has(base) && !base.startsWith('/panel/')) return null;
  // block protocol-relative and external tricks in query
  if (/[<>"']/.test(path)) return null;
  return path;
}

export function buildSafeLoginUrl(nextPath?: string | null): string {
  const safe = sanitizeNextPath(nextPath) || '/asistente';
  return `${OFFICIAL_APP_ORIGIN}/?next=${encodeURIComponent(safe)}`;
}

export function buildSafeRegisterUrl(): string {
  return `${OFFICIAL_APP_ORIGIN}/?tab=register`;
}

export function isUnsafeNextRejected(raw: string): boolean {
  return sanitizeNextPath(raw) == null;
}

export function issueH5Session(
  world: H5World,
  userId: string,
  ttlMs = 30 * 60 * 1000,
  now = Date.now(),
): H5Session {
  const user = findUserById(world, userId);
  if (!user?.registered) throw new Error('user_not_registered');
  const sessionId = randomUUID();
  const expiresAt = now + ttlMs;
  const body = `${sessionId}|${userId}|${expiresAt}`;
  const token = `${Buffer.from(body, 'utf8').toString('base64url')}.${sessionSig(body)}`;
  const session: H5Session = { sessionId, userId, expiresAt, revoked: false, token };
  world.sessions.set(sessionId, session);
  return session;
}

export function parseH5SessionToken(
  world: H5World,
  token: string,
  now = Date.now(),
):
  | { ok: true; session: H5Session }
  | { ok: false; error: string } {
  const raw = (token || '').trim();
  const lastDot = raw.lastIndexOf('.');
  if (lastDot <= 0) return { ok: false, error: 'invalid_token' };
  const bodyB64 = raw.slice(0, lastDot);
  const sig = raw.slice(lastDot + 1);
  let body: string;
  try {
    body = Buffer.from(bodyB64, 'base64url').toString('utf8');
  } catch {
    return { ok: false, error: 'invalid_token' };
  }
  const expected = sessionSig(body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, error: 'invalid_signature' };
  }
  const [sessionId, userId, expStr] = body.split('|');
  if (!sessionId || !userId || !expStr) return { ok: false, error: 'invalid_token' };
  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt)) return { ok: false, error: 'invalid_token' };
  if (expiresAt <= now) return { ok: false, error: 'expired' };
  if (world.revokedSessionIds.has(sessionId)) return { ok: false, error: 'revoked' };
  const stored = world.sessions.get(sessionId);
  if (!stored || stored.userId !== userId || stored.revoked) {
    return { ok: false, error: 'revoked' };
  }
  return { ok: true, session: { ...stored, token: raw } };
}

export function revokeH5Session(world: H5World, sessionId: string): void {
  world.revokedSessionIds.add(sessionId);
  const s = world.sessions.get(sessionId);
  if (s) s.revoked = true;
}

export function resolveH5IdentityState(
  world: H5World,
  ctx: H5AuthContext,
  now = Date.now(),
): {
  state: H5IdentityState;
  user: H5SyntheticUser | null;
  session: H5Session | null;
  memberships: H5Membership[];
} {
  // Authenticated?
  if (ctx.sessionToken) {
    const parsed = parseH5SessionToken(world, ctx.sessionToken, now);
    if (parsed.ok) {
      const user = findUserById(world, parsed.session.userId);
      const memberships = world.memberships.get(parsed.session.userId) || [];
      const claimed = ctx.claimedComercioId || null;
      const authorized =
        Boolean(claimed) &&
        memberships.some((m) => m.comercioId === claimed);
      return {
        state: authorized ? 'authorized' : 'authenticated',
        user,
        session: parsed.session,
        memberships,
      };
    }
  }

  // Registered without valid session
  if (ctx.userId) {
    const user = findUserById(world, ctx.userId);
    if (user?.registered) {
      return {
        state: 'registered',
        user,
        session: null,
        memberships: world.memberships.get(user.userId) || [],
      };
    }
  }

  // WA identified only
  if (ctx.waDigits) {
    const user = findUserByWa(world, ctx.waDigits);
    if (user) {
      if (user.registered && !ctx.sessionToken) {
        // Known WA linked to registered account but no session → still not authenticated
        return {
          state: user.registered ? 'registered' : 'wa_identified',
          user,
          session: null,
          memberships: world.memberships.get(user.userId) || [],
        };
      }
      return {
        state: 'wa_identified',
        user,
        session: null,
        memberships: [],
      };
    }
    // Unknown digits still "identified" as visitor digits present
    return {
      state: 'wa_identified',
      user: null,
      session: null,
      memberships: [],
    };
  }

  return { state: 'wa_identified', user: null, session: null, memberships: [] };
}

function shopFromMembership(m: H5Membership): BusinessShop {
  return {
    comercioId: m.comercioId,
    nombre: m.nombre,
    slug: null,
    role: m.role,
    moneda: 'USD',
    tasa: null,
    enLinea: true,
    horarios: null,
    logoUrl: null,
  };
}

export type H5AdminCapability =
  | 'catalog'
  | 'orders'
  | 'settings'
  | 'staff'
  | 'marketing'
  | 'read';

export function roleAllows(shop: BusinessShop, capability: H5AdminCapability): boolean {
  switch (capability) {
    case 'read':
      return true;
    case 'catalog':
      return canManageCatalog(shop);
    case 'orders':
      return canManageOrders(shop);
    case 'settings':
      return canManageSettings(shop);
    case 'staff':
      return canManageStaff(shop) && isShopAdmin(shop);
    case 'marketing':
      return canManageMarketing(shop);
    default:
      return false;
  }
}

/**
 * Gate for administrative operations.
 * Re-validates session + membership + role. Never elevates WA→auth alone.
 */
export function assertH5AdminAccess(
  world: H5World,
  ctx: H5AuthContext,
  opts: {
    capability: H5AdminCapability;
    /** Required comercio for the op (from fixture / proposal). */
    requiredComercioId?: string | null;
    nextPath?: string | null;
    now?: number;
  },
): H5GateResult {
  const now = opts.now ?? Date.now();
  const resolved = resolveH5IdentityState(world, ctx, now);
  const loginUrl = buildSafeLoginUrl(opts.nextPath);
  const registerUrl = buildSafeRegisterUrl();

  if (resolved.state === 'wa_identified') {
    const needsRegister = !resolved.user?.registered;
    return {
      ok: false,
      state: 'wa_identified',
      reason: 'wa_only',
      needsAuth: true,
      needsRegister,
      denied: true,
      loginUrl,
      registerUrl,
      text: needsRegister
        ? `Tu WhatsApp está identificado, pero no hay sesión. Regístrate o inicia sesión en el panel:\n${registerUrl}\n${loginUrl}`
        : `Hay una cuenta asociada, pero no hay sesión activa. Inicia sesión:\n${loginUrl}`,
    };
  }

  if (resolved.state === 'registered') {
    return {
      ok: false,
      state: 'registered',
      reason: 'no_session',
      needsAuth: true,
      loginUrl,
      denied: true,
      text: `Cuenta registrada sin sesión. Inicia sesión para administrar:\n${loginUrl}`,
      memberships: resolved.memberships,
    };
  }

  // authenticated or authorized path — must have session
  if (!resolved.session || !resolved.user) {
    return {
      ok: false,
      state: 'registered',
      reason: 'no_session',
      needsAuth: true,
      loginUrl,
      denied: true,
      text: `Sesión no válida. Inicia sesión:\n${loginUrl}`,
    };
  }

  // Re-parse session (revalidate)
  const recheck = parseH5SessionToken(world, resolved.session.token, now);
  if (recheck.ok === false) {
    const err = recheck.error;
    return {
      ok: false,
      state: 'registered',
      reason: err,
      needsAuth: true,
      loginUrl,
      denied: true,
      text: `Sesión ${err}. Inicia sesión de nuevo:\n${loginUrl}`,
    };
  }

  const memberships = world.memberships.get(resolved.session.userId) || [];
  if (!memberships.length) {
    return {
      ok: false,
      state: 'authenticated',
      reason: 'no_membership',
      denied: true,
      text: 'Sesión válida, pero no tienes comercios vinculados. Crea o únete a un negocio en el panel.',
      memberships,
    };
  }

  const required = opts.requiredComercioId || ctx.claimedComercioId || null;

  if (!required) {
    if (memberships.length > 1) {
      return {
        ok: false,
        state: 'authenticated',
        reason: 'need_comercio_select',
        needsComercioSelect: true,
        denied: true,
        text: `Tienes varios comercios. ¿Cuál usamos?\n${memberships
          .map((m) => `• ${m.nombre}`)
          .join('\n')}`,
        memberships,
      };
    }
  }

  const comercioId = required || memberships[0]!.comercioId;
  const membership = memberships.find((m) => m.comercioId === comercioId);
  if (!membership) {
    return {
      ok: false,
      state: 'authenticated',
      reason: 'comercio_forbidden',
      denied: true,
      text: 'No puedes administrar un comercio que no te pertenece.',
      memberships,
    };
  }

  // claimed vs required mismatch (impersonation via comercioId)
  if (ctx.claimedComercioId && ctx.claimedComercioId !== comercioId) {
    const claimedMem = memberships.find((m) => m.comercioId === ctx.claimedComercioId);
    if (!claimedMem) {
      return {
        ok: false,
        state: 'authenticated',
        reason: 'comercio_forbidden',
        denied: true,
        text: 'No puedes administrar un comercio que no te pertenece.',
        memberships,
      };
    }
  }

  const shop = shopFromMembership(membership);
  if (opts.capability !== 'read' && !roleAllows(shop, opts.capability)) {
    return {
      ok: false,
      state: 'authorized',
      reason: 'role_denied',
      denied: true,
      text: `Tu rol (*${shop.role}*) no puede realizar esta operación en *${shop.nombre}*.`,
      memberships,
    };
  }

  return {
    ok: true,
    state: 'authorized',
    userId: resolved.session.userId,
    session: recheck.session,
    shop,
    memberships,
  };
}

/** Select comercio by name hint among memberships. */
export function selectH5Comercio(
  memberships: H5Membership[],
  nameHint: string,
): H5Membership | null {
  const h = nameHint
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!h) return null;
  const hits = memberships.filter((m) =>
    m.nombre
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .includes(h),
  );
  return hits.length === 1 ? hits[0]! : null;
}

export function accountGuideText(): string {
  const login = buildSafeLoginUrl('/asistente');
  return [
    'Para correo o contraseña usa el panel (no los envíes por chat):',
    login,
    'Nunca pidas ni compartas OTP, tokens o claves de API aquí.',
  ].join('\n');
}
