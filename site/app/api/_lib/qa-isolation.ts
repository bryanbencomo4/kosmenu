/**
 * Preview/QA isolation gates.
 * Activates when QA_ISOLATION_MODE=1 (or true/yes), including on Vercel Preview
 * where NODE_ENV=production — unlike CHATBOT_STAGING_MODE which is disabled in production NODE_ENV.
 *
 * Never logs secret values. Avoid importing staging-guards here (circular).
 */

const DEFAULT_TRUENO_ID = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';

function envFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  return ['1', 'true', 'yes'].includes((env[name] ?? '').trim().toLowerCase());
}

function parseIds(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const part of String(raw || '').split(/[\s,;]+/)) {
    const t = part.trim().toLowerCase();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(t)) {
      out.add(t);
    }
  }
  return out;
}

export function isQaIsolationMode(env: NodeJS.ProcessEnv = process.env): boolean {
  if (envFlag(env, 'QA_ISOLATION_MODE')) return true;
  // Fail-closed helper for Preview: if Vercel marks preview AND staging flag set,
  // treat as isolation even when NODE_ENV=production.
  const vercelEnv = (env.VERCEL_ENV || '').trim().toLowerCase();
  if (vercelEnv === 'preview' && envFlag(env, 'CHATBOT_STAGING_MODE')) return true;
  return false;
}

export function getQaAllowedCommerceIds(
  env: NodeJS.ProcessEnv = process.env,
): ReadonlySet<string> {
  return parseIds(env.QA_ALLOWED_COMMERCE_IDS);
}

export function getQaBlockedCommerceIds(
  env: NodeJS.ProcessEnv = process.env,
): ReadonlySet<string> {
  const blocked = parseIds(env.QA_BLOCKED_COMMERCE_IDS);
  // Always include known Trueno production id when isolation is on.
  if (isQaIsolationMode(env)) blocked.add(DEFAULT_TRUENO_ID);
  return blocked;
}

export class QaCommerceWriteBlockedError extends Error {
  code = 'qa_commerce_write_blocked';
  constructor(detail: string) {
    super(detail);
    this.name = 'QaCommerceWriteBlockedError';
  }
}

/**
 * Assert a comercio may receive admin/business writes under QA isolation.
 * - blocked list → deny (Trueno + any real shops listed)
 * - if allowlist non-empty → must be listed
 * - if allowlist empty under isolation → deny-all (fail closed)
 */
export function assertQaCommerceWriteAllowed(
  comercioId: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (!isQaIsolationMode(env)) return;
  const id = String(comercioId || '').trim().toLowerCase();
  if (!id) {
    throw new QaCommerceWriteBlockedError('QA isolation: missing comercioId');
  }
  const blocked = getQaBlockedCommerceIds(env);
  if (blocked.has(id)) {
    throw new QaCommerceWriteBlockedError(
      'QA isolation: writes to this commerce are blocked (Trueno/real shop)',
    );
  }
  const allowed = getQaAllowedCommerceIds(env);
  if (allowed.size === 0 || !allowed.has(id)) {
    throw new QaCommerceWriteBlockedError(
      'QA isolation: commerce not in QA_ALLOWED_COMMERCE_IDS',
    );
  }
}
