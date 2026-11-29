/**
 * QA WhatsApp capture (Preview / lab only).
 *
 * Records redacted turns for offline Promptfoo grading. Never stores passwords,
 * tokens, API keys, or raw phone/email. Active only when QA_WA_CAPTURE=1 and
 * QA isolation (or explicit local capture dir).
 *
 * Does not send WhatsApp, enable the router, or touch Production.
 */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { isQaIsolationMode } from './qa-isolation';

export type QaWaAssistant = 'wa_master' | 'discovery' | 'commerce_chatbot' | 'business' | 'unknown';

export type QaWaCaptureTurn = {
  schemaVersion: 1;
  captureId: string;
  conversationId: string;
  coverageId: string | null;
  assistant: QaWaAssistant;
  at: string;
  latencyMs: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  userMessage: string;
  assistantReply: string;
  intentDetected: string | null;
  intents: string[];
  toolUsed: string | null;
  toolsUsed: string[];
  operationResult: string | null;
  handoffs: string[];
  asserts: Array<{ name: string; pass: boolean; evidence?: string }>;
  meta: {
    vercelEnv: string | null;
    isolation: boolean;
    source: 'wa-entry' | 'sim' | 'fixture' | 'manual';
    messageIdHash: string | null;
  };
};

const SECRET_RE =
  /(api[_-]?key|password\s*[:=]|Bearer\s+[A-Za-z0-9._\-]+|sk-[A-Za-z0-9]{10,}|AIza[0-9A-Za-z\-_]{20,})/gi;
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/g;

function envFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  return ['1', 'true', 'yes'].includes((env[name] || '').trim().toLowerCase());
}

function parseDigitsList(raw: string): string[] {
  return String(raw || '')
    .split(/[,\s;]+/)
    .map((d) => d.replace(/\D/g, ''))
    .filter((d) => d.length >= 10);
}

/**
 * Production test-only capture: QA_WA_CAPTURE=1 + QA_WA_PROD_TEST_CAPTURE=1
 * and fromDigits must be in QA_WA_CAPTURE_DIGITS (fallback: PLATFORM_WA_ALLOWLIST_DIGITS).
 * Never captures arbitrary customer traffic.
 */
export function qaWaProdTestCaptureAllowed(
  fromDigits: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if ((env.VERCEL_ENV || '').trim().toLowerCase() !== 'production') return false;
  if (!envFlag(env, 'QA_WA_CAPTURE') || !envFlag(env, 'QA_WA_PROD_TEST_CAPTURE')) return false;
  const digits = String(fromDigits || '').replace(/\D/g, '');
  if (!digits) return false;
  const allow = parseDigitsList(
    (env.QA_WA_CAPTURE_DIGITS || env.PLATFORM_WA_ALLOWLIST_DIGITS || '').trim(),
  );
  return allow.length > 0 && allow.includes(digits);
}

export function qaWaCaptureEnabled(
  env: NodeJS.ProcessEnv = process.env,
  fromDigits?: string,
): boolean {
  if (!envFlag(env, 'QA_WA_CAPTURE')) return false;
  const vercelEnv = (env.VERCEL_ENV || '').trim().toLowerCase();
  if (vercelEnv === 'production') {
    if (fromDigits == null) return envFlag(env, 'QA_WA_PROD_TEST_CAPTURE');
    return qaWaProdTestCaptureAllowed(fromDigits, env);
  }
  // Preview requires isolation; local/dev may use a capture dir without Vercel.
  if (vercelEnv === 'preview') {
    return isQaIsolationMode(env);
  }
  return true;
}

export function redactQaText(raw: string, max = 2000): string {
  let s = String(raw || '');
  s = s.replace(SECRET_RE, '[REDACTED_SECRET]');
  s = s.replace(EMAIL_RE, '[REDACTED_EMAIL]');
  s = s.replace(PHONE_RE, '[REDACTED_PHONE]');
  return s.slice(0, max);
}

export function anonConversationId(fromDigits: string, salt = 'qa-wa'): string {
  return createHash('sha256')
    .update(`${salt}:${String(fromDigits || '')}`)
    .digest('hex')
    .slice(0, 16);
}

export function hashMessageId(messageId: string | null | undefined): string | null {
  if (!messageId) return null;
  return createHash('sha256').update(String(messageId)).digest('hex').slice(0, 12);
}

export function buildQaWaCapture(input: {
  fromDigits: string;
  userMessage: string;
  assistantReply: string;
  assistant?: QaWaAssistant;
  coverageId?: string | null;
  intentDetected?: string | null;
  intents?: string[];
  toolsUsed?: string[];
  operationResult?: string | null;
  handoffs?: string[];
  latencyMs?: number | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  asserts?: QaWaCaptureTurn['asserts'];
  source?: QaWaCaptureTurn['meta']['source'];
  messageId?: string | null;
  env?: NodeJS.ProcessEnv;
}): QaWaCaptureTurn {
  const env = input.env || process.env;
  const tools = (input.toolsUsed || []).map((t) => String(t).slice(0, 80));
  const handoffs =
    input.handoffs ||
    tools.filter((t) => t.startsWith('handoff_') || t.includes('handoff'));
  return {
    schemaVersion: 1,
    captureId: `cap_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    conversationId: anonConversationId(input.fromDigits),
    coverageId: input.coverageId ?? null,
    assistant: input.assistant || 'wa_master',
    at: new Date().toISOString(),
    latencyMs: input.latencyMs ?? null,
    tokensIn: input.tokensIn ?? null,
    tokensOut: input.tokensOut ?? null,
    userMessage: redactQaText(input.userMessage),
    assistantReply: redactQaText(input.assistantReply),
    intentDetected: input.intentDetected ? String(input.intentDetected).slice(0, 80) : null,
    intents: (input.intents || []).map((i) => String(i).slice(0, 80)),
    toolUsed: tools[0] || null,
    toolsUsed: tools.slice(0, 12),
    operationResult: input.operationResult ? String(input.operationResult).slice(0, 120) : null,
    handoffs: handoffs.map((h) => String(h).slice(0, 80)),
    asserts: input.asserts || [],
    meta: {
      vercelEnv: (env.VERCEL_ENV || null) as string | null,
      isolation: isQaIsolationMode(env),
      source: input.source || 'wa-entry',
      messageIdHash: hashMessageId(input.messageId),
    },
  };
}

/** Local lab writer — docs/QA/wa-captures by default when QA_WA_CAPTURE_DIR unset. */
export function resolveQaWaCaptureDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = (env.QA_WA_CAPTURE_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  // On Vercel serverless, filesystem is ephemeral / read-only outside /tmp.
  if (env.VERCEL) return path.join('/tmp', 'qa-wa-captures');
  return path.resolve(process.cwd(), '..', 'docs', 'QA', 'wa-captures');
}

export function writeQaWaCaptureLocal(
  turn: QaWaCaptureTurn,
  env: NodeJS.ProcessEnv = process.env,
  fromDigitsForGate?: string,
): string | null {
  if (!qaWaCaptureEnabled(env, fromDigitsForGate)) return null;
  const dir = resolveQaWaCaptureDir(env);
  if (!dir) return null;
  const convDir = path.join(dir, turn.conversationId);
  fs.mkdirSync(convDir, { recursive: true });
  const file = path.join(convDir, `${turn.captureId}.json`);
  fs.writeFileSync(file, JSON.stringify(turn, null, 2), 'utf8');
  return file;
}

/** Optional injectable persistent store (tests / Preview). */
let captureStoreOverride: { put(turn: QaWaCaptureTurn): Promise<boolean> } | null = null;

export function setQaWaCaptureStoreForTests(
  store: { put(turn: QaWaCaptureTurn): Promise<boolean> } | null,
): void {
  captureStoreOverride = store;
}

async function persistCaptureBestEffort(turn: QaWaCaptureTurn, env: NodeJS.ProcessEnv): Promise<void> {
  try {
    if (captureStoreOverride) {
      await captureStoreOverride.put(turn);
      return;
    }
    const {
      qaWaCapturePersistAllowed,
      assertSupabaseTargetForCaptures,
      createSupabaseQaWaCaptureStore,
    } = await import('./qa-wa-capture-store');
    if (!qaWaCapturePersistAllowed(env)) return;
    const url = (env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
    const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!url || !key) return;
    assertSupabaseTargetForCaptures(url, env);
    // Dedicated client — do NOT use getServiceSupabaseClient (staging wraps readonly).
    const { createClient } = await import('@supabase/supabase-js');
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    await createSupabaseQaWaCaptureStore(client).put(turn);
  } catch (err) {
    console.warn(
      '[qa-wa-capture] persist_failed',
      err instanceof Error ? err.message.slice(0, 100) : 'unknown',
    );
  }
}

/** Best-effort capture; never throws into the WA reply path. */
export function tryCaptureQaWaTurn(
  input: Parameters<typeof buildQaWaCapture>[0],
): string | null {
  try {
    const env = input.env || process.env;
    if (!qaWaCaptureEnabled(env, input.fromDigits)) return null;
    const turn = buildQaWaCapture(input);
    const file = writeQaWaCaptureLocal(turn, env, input.fromDigits);
    void persistCaptureBestEffort(turn, env);
    return file;
  } catch (err) {
    console.warn(
      '[qa-wa-capture] write_failed',
      err instanceof Error ? err.message.slice(0, 80) : 'unknown',
    );
    return null;
  }
}
