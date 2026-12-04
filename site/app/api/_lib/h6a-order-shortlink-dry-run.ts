/**
 * H6-A · A473 — Emisión / canje de short-links de pedido (sintético).
 * Sin Supabase, sin WhatsApp real, sin notificaciones reales.
 *
 * Intents: track | rate | repeat (espejo de /o/[code]?rate=1&repeat=1).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type ShortLinkIntent = 'track' | 'rate' | 'repeat';

export type SyntheticOrderShortLink = {
  code: string;
  pedidoId: string;
  orderId: string;
  comercioId: string;
  /** Consumer synthetic id (digits or user key) — isolation only. */
  audienceKey: string;
  intent: ShortLinkIntent;
  expiresAt: number;
  revoked: boolean;
  consumedAt: number | null;
  createdAt: number;
};

export type ShortLinkWorld = {
  links: Map<string, SyntheticOrderShortLink>;
  /** pedidoId+intent → code (one active code per intent unless re-issued). */
  byPedidoIntent: Map<string, string>;
};

const OFFICIAL_ORIGIN = 'https://elmenuxfa.com';
const CODE_LEN = 10;
const SECRET = 'h6a-shortlink-qa-secret-only';

function sig(body: string): string {
  return createHmac('sha256', SECRET).update(body).digest('base64url');
}

export function createShortLinkWorld(): ShortLinkWorld {
  return { links: new Map(), byPedidoIntent: new Map() };
}

function allocateCode(world: ShortLinkWorld): string {
  for (let i = 0; i < 8; i++) {
    const code = randomBytes(8).toString('base64url').slice(0, CODE_LEN);
    if (!world.links.has(code)) return code;
  }
  throw new Error('unable_to_allocate_code');
}

export function issueOrderShortLink(
  world: ShortLinkWorld,
  input: {
    pedidoId: string;
    orderId: string;
    comercioId: string;
    audienceKey: string;
    intent?: ShortLinkIntent;
    ttlMs?: number;
    now?: number;
  },
): SyntheticOrderShortLink {
  const now = input.now ?? Date.now();
  const intent = input.intent ?? 'track';
  const code = allocateCode(world);
  const link: SyntheticOrderShortLink = {
    code,
    pedidoId: input.pedidoId,
    orderId: input.orderId,
    comercioId: input.comercioId,
    audienceKey: input.audienceKey,
    intent,
    expiresAt: now + (input.ttlMs ?? 7 * 24 * 60 * 60 * 1000),
    revoked: false,
    consumedAt: null,
    createdAt: now,
  };
  world.links.set(code, link);
  world.byPedidoIntent.set(`${input.pedidoId}|${intent}`, code);
  return link;
}

/** Texto que wa_master emitiría (sintético) — no envía WhatsApp. */
export function formatWaShortLinkMessages(
  links: SyntheticOrderShortLink[],
  origin = OFFICIAL_ORIGIN,
): string[] {
  const base = origin.replace(/\/$/, '');
  return links.map((l) => {
    const url = new URL(`${base}/o/${encodeURIComponent(l.code)}`);
    if (l.intent === 'rate') url.searchParams.set('rate', '1');
    if (l.intent === 'repeat') url.searchParams.set('repeat', '1');
    const label =
      l.intent === 'rate'
        ? 'Calificar tu pedido'
        : l.intent === 'repeat'
          ? 'Repetir este pedido'
          : 'Seguir tu pedido';
    return `${label}: ${url.toString()}`;
  });
}

export function emitOrderLifecycleShortLinks(
  world: ShortLinkWorld,
  input: {
    pedidoId: string;
    orderId: string;
    comercioId: string;
    audienceKey: string;
    now?: number;
  },
): { links: SyntheticOrderShortLink[]; messages: string[] } {
  const intents: ShortLinkIntent[] = ['track', 'rate', 'repeat'];
  const links = intents.map((intent) =>
    issueOrderShortLink(world, { ...input, intent }),
  );
  return { links, messages: formatWaShortLinkMessages(links) };
}

export type RedeemResult =
  | {
      ok: true;
      link: SyntheticOrderShortLink;
      redirectPath: string;
      query: Record<string, string>;
    }
  | { ok: false; error: string; status: number };

/**
 * Canje one-shot: valida destino, comercio, audiencia, expiración y revocación.
 * Tras canje exitoso marca consumed (reutilización → 409).
 */
export function redeemOrderShortLink(
  world: ShortLinkWorld,
  input: {
    code: string;
    /** Comercio que abre el enlace (aislamiento). */
    claimedComercioId?: string | null;
    /** Audience que intenta canjear. */
    audienceKey?: string | null;
    /** Si true, no consume (peek). */
    peek?: boolean;
    now?: number;
  },
): RedeemResult {
  const now = input.now ?? Date.now();
  const code = (input.code || '').trim();
  if (!/^[A-Za-z0-9_-]{10}$/.test(code)) {
    return { ok: false, error: 'invalid_code', status: 404 };
  }
  const link = world.links.get(code);
  if (!link) return { ok: false, error: 'not_found', status: 404 };
  if (link.revoked) return { ok: false, error: 'revoked', status: 409 };
  if (link.expiresAt <= now) return { ok: false, error: 'expired', status: 409 };
  if (link.consumedAt != null && !input.peek) {
    return { ok: false, error: 'consumed', status: 409 };
  }
  if (input.claimedComercioId && input.claimedComercioId !== link.comercioId) {
    return { ok: false, error: 'comercio_mismatch', status: 403 };
  }
  if (input.audienceKey && input.audienceKey !== link.audienceKey) {
    return { ok: false, error: 'audience_mismatch', status: 403 };
  }

  const query: Record<string, string> = { s: link.code };
  if (link.intent === 'rate') query.rate = '1';
  if (link.intent === 'repeat') query.repeat = '1';
  const redirectPath = `/orders/${encodeURIComponent(link.orderId)}`;

  if (!input.peek) {
    link.consumedAt = now;
  }

  return { ok: true, link, redirectPath, query };
}

export function revokeOrderShortLink(world: ShortLinkWorld, code: string): boolean {
  const link = world.links.get(code.trim());
  if (!link) return false;
  link.revoked = true;
  return true;
}

/** Firma auxiliar para demostrar que el código no es un token HMAC de confirmación business. */
export function shortLinkIntegrityToken(link: SyntheticOrderShortLink): string {
  const body = `${link.code}|${link.pedidoId}|${link.comercioId}|${link.expiresAt}`;
  return `${Buffer.from(body, 'utf8').toString('base64url')}.${sig(body)}`;
}

export function verifyShortLinkIntegrityToken(
  link: SyntheticOrderShortLink,
  token: string,
): boolean {
  const expected = shortLinkIntegrityToken(link);
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function buildRedirectUrl(
  result: Extract<RedeemResult, { ok: true }>,
  origin = OFFICIAL_ORIGIN,
): string {
  const u = new URL(result.redirectPath, origin);
  for (const [k, v] of Object.entries(result.query)) u.searchParams.set(k, v);
  return u.toString();
}
