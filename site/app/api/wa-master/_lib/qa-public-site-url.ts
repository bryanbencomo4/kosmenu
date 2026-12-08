/**
 * Public site origin for Spa WA→web invite links.
 * QA/preview: fail closed if missing or if it would silently become production apex.
 * Never invent tunnels.
 */

const PROD_HOSTS = new Set(['elmenuxfa.com', 'www.elmenuxfa.com']);

function isQaInviteContext(env: NodeJS.ProcessEnv): boolean {
  const isolation = (env.QA_ISOLATION_MODE || '').trim().toLowerCase();
  if (isolation === '1' || isolation === 'true' || isolation === 'yes') return true;
  if (env.VITEST === 'true' || env.VITEST === '1') return true;
  if ((env.NODE_ENV || '').trim().toLowerCase() === 'test') return true;
  const supabase = (env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || '')
    .trim()
    .toLowerCase();
  // Preview project ref used by .env.qa-isolated.local
  if (supabase.includes('gsfxqzvmyzjjgpigrste')) return true;
  return false;
}

function firstValidOrigin(
  ...candidates: Array<string | undefined | null>
): string | null {
  for (const raw of candidates) {
    const trimmed = String(raw || '')
      .trim()
      .replace(/\/$/, '');
    if (!trimmed) continue;
    try {
      return new URL(trimmed).origin;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export type QaPublicSiteUrlResult =
  | { ok: true; origin: string; qaContext: boolean }
  | {
      ok: false;
      reason: 'missing_site_url' | 'prod_host_forbidden_in_qa';
      qaContext: boolean;
    };

/**
 * Resolve invite base URL from existing QA/site env (no secret files edited).
 * In QA context: never fall back to https://elmenuxfa.com.
 */
export function resolveWaInvitePublicSiteUrl(
  env: NodeJS.ProcessEnv = process.env,
): QaPublicSiteUrlResult {
  const qaContext = isQaInviteContext(env);
  const origin = firstValidOrigin(
    env.SITE_URL,
    env.NEXT_PUBLIC_PUBLIC_SITE_URL,
    env.NEXT_PUBLIC_SITE_URL,
  );

  if (!origin) {
    return { ok: false, reason: 'missing_site_url', qaContext };
  }

  let host = '';
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return { ok: false, reason: 'missing_site_url', qaContext };
  }

  if (qaContext && PROD_HOSTS.has(host)) {
    return { ok: false, reason: 'prod_host_forbidden_in_qa', qaContext };
  }

  return { ok: true, origin, qaContext };
}
