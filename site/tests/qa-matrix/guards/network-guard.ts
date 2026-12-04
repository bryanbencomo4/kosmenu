/**
 * Bloqueo técnico de red del módulo de pruebas con Gemini Real.
 *
 * Política: DEFAULT-DENY. Solo pasan los hosts de la lista blanca (Gemini y
 * loopback). Todo lo demás se rechaza ANTES de salir de la máquina y queda
 * registrado con su categoría (whatsapp / notificación / cobro / otro).
 * Cubre fetch, http.request/get y https.request/get.
 *
 * Nada de esto lee ni imprime credenciales: en los registros solo se guarda
 * host, ruta sin query y categoría.
 */
import http from 'node:http';
import https from 'node:https';

export type BlockCategory = 'whatsapp' | 'notificacion' | 'cobro' | 'otro';

export class QaBlockedNetworkError extends Error {
  readonly category: BlockCategory;
  readonly host: string;
  constructor(category: BlockCategory, host: string) {
    super(`qa_network_blocked:${category}:${host}`);
    this.name = 'QaBlockedNetworkError';
    this.category = category;
    this.host = host;
  }
}

export type BlockedAttempt = { at: string; category: BlockCategory; host: string; path: string };

export const DEFAULT_ALLOWED_HOSTS = ['generativelanguage.googleapis.com', 'localhost', '127.0.0.1', '::1'];

const CATEGORY_RULES: Array<{ category: BlockCategory; re: RegExp }> = [
  { category: 'whatsapp', re: /(wasender|whatsapp|graph\.facebook|facebook\.com|wa\.me|twilio|360dialog|gupshup|ultramsg)/i },
  { category: 'cobro', re: /(stripe|paypal|zeno|bdv|banvenez|mercantil|pagomovil|pago-movil|mercadopago|binance|coinbase|payu|checkout|payment|billing)/i },
  { category: 'notificacion', re: /(onesignal|fcm\.googleapis|firebase|expo\.host|exp\.host|resend|sendgrid|mailgun|postmark|smtp|mailchimp|push\.|ses\.amazonaws|sns\.)/i },
];

export function categorize(host: string): BlockCategory {
  for (const r of CATEGORY_RULES) if (r.re.test(host)) return r.category;
  return 'otro';
}

export type NetworkGuard = {
  readonly blocked: BlockedAttempt[];
  readonly allowedCalls: number;
  uninstall(): void;
};

function hostOf(input: unknown): { host: string; path: string } | null {
  try {
    if (typeof input === 'string') {
      const u = new URL(input);
      return { host: u.hostname, path: u.pathname };
    }
    if (input instanceof URL) return { host: input.hostname, path: input.pathname };
    if (input && typeof input === 'object' && 'url' in (input as Record<string, unknown>)) {
      const u = new URL(String((input as { url: string }).url));
      return { host: u.hostname, path: u.pathname };
    }
  } catch {
    /* host ilegible → se trata como bloqueado */
  }
  return null;
}

export function installNetworkGuard(opts: { allowHosts?: string[] } = {}): NetworkGuard {
  const allow = new Set([...(opts.allowHosts ?? []), ...DEFAULT_ALLOWED_HOSTS].map((h) => h.toLowerCase()));
  const blocked: BlockedAttempt[] = [];
  let allowedCalls = 0;

  const check = (host: string | undefined, p: string) => {
    const h = (host || '').toLowerCase();
    if (h && allow.has(h)) {
      allowedCalls += 1;
      return;
    }
    const category = categorize(h || 'desconocido');
    blocked.push({ at: new Date().toISOString(), category, host: h || 'desconocido', path: p });
    throw new QaBlockedNetworkError(category, h || 'desconocido');
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const t = hostOf(input as unknown);
    check(t?.host, t?.path ?? '');
    return origFetch(input as RequestInfo, init);
  }) as typeof fetch;

  const patched: Array<() => void> = [];
  for (const [mod, name] of [
    [http, 'request'],
    [http, 'get'],
    [https, 'request'],
    [https, 'get'],
  ] as const) {
    const m = mod as unknown as Record<string, (...a: unknown[]) => unknown>;
    const orig = m[name];
    m[name] = (...args: unknown[]) => {
      const a0 = args[0] as unknown;
      let host: string | undefined;
      let p = '';
      if (typeof a0 === 'string' || a0 instanceof URL) {
        const t = hostOf(a0);
        host = t?.host;
        p = t?.path ?? '';
      } else if (a0 && typeof a0 === 'object') {
        const o = a0 as { hostname?: string; host?: string; path?: string };
        host = (o.hostname || o.host || '').replace(/:\d+$/, '');
        p = (o.path || '').split('?')[0];
      }
      check(host, p);
      return orig.apply(mod, args);
    };
    patched.push(() => {
      m[name] = orig;
    });
  }

  return {
    blocked,
    get allowedCalls() {
      return allowedCalls;
    },
    uninstall() {
      globalThis.fetch = origFetch;
      for (const undo of patched) undo();
    },
  };
}
