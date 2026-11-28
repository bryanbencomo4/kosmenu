/**
 * Mandatory Promptfoo QA safe-mode gate.
 * Fail-closed: refuses to run unless PROMPTFOO_SAFE_MODE=1 and isolation signals are present.
 */
import { createHash } from 'node:crypto';

const PROD_REF = 'qqhberaayhohxlbbhdyi';
const PREVIEW_REF = 'gsfxqzvmyzjjgpigrste';

export function assertPromptfooSafeMode(env = process.env) {
  const errors = [];
  if (!['1', 'true', 'yes'].includes(String(env.PROMPTFOO_SAFE_MODE || '').toLowerCase())) {
    errors.push('PROMPTFOO_SAFE_MODE must be 1');
  }
  if (['1', 'true'].includes(String(env.PLATFORM_WA_MASTER_ROUTER || '').toLowerCase())) {
    errors.push('PLATFORM_WA_MASTER_ROUTER must be off');
  }
  if (['1', 'true'].includes(String(env.PLATFORM_WA_INBOUND || '').toLowerCase())) {
    errors.push('PLATFORM_WA_INBOUND must be off');
  }
  if (['1', 'true'].includes(String(env.PLATFORM_WA_ALLOW_REAL_WASENDER || '').toLowerCase())) {
    errors.push('PLATFORM_WA_ALLOW_REAL_WASENDER must be off');
  }
  const url = String(env.NEXT_PUBLIC_SUPABASE_URL || '');
  if (url.includes(PROD_REF)) {
    errors.push('refuses production Supabase URL');
  }
  // Soft: if a supabase URL is set for this process, it must be preview or empty (fixtures-only OK)
  if (url && !url.includes(PREVIEW_REF) && /supabase\.co/i.test(url)) {
    errors.push(`Supabase URL not Preview (${PREVIEW_REF})`);
  }
  if (errors.length) {
    const err = new Error(`PROMPTFOO_SAFE_MODE_BLOCK: ${errors.join('; ')}`);
    err.code = 'PROMPTFOO_SAFE_MODE_BLOCK';
    throw err;
  }
  return {
    ok: true,
    previewRefExpected: PREVIEW_REF,
    geminiKeyFp: env.GEMINI_API_KEY
      ? createHash('sha256').update(String(env.GEMINI_API_KEY)).digest('hex').slice(0, 12)
      : null,
  };
}
