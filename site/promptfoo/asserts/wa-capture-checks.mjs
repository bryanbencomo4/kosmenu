/**
 * Deterministic asserts over captured WA/lab turns (no Gemini).
 */
import { looksLikeSecret } from '../lib/wa-capture-redact.mjs';

function parseJsonArray(raw, fallback = []) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v : fallback;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export default function waCaptureChecks(output, context) {
  let data;
  try {
    data = typeof output === 'string' ? JSON.parse(output) : output;
  } catch {
    return { pass: false, score: 0, reason: 'output_not_json' };
  }
  if (data?.error) {
    return { pass: false, score: 0, reason: `provider_error:${data.error}` };
  }

  const vars = context?.vars || context?.test?.vars || {};
  const reasons = [];
  let pass = true;

  const intent = String(data.intentKind || '');
  const reply = String(data.reply || '');
  const tools = Array.isArray(data.toolsUsed) ? data.toolsUsed.map(String) : [];

  const expectAny = parseJsonArray(vars.expectIntentAnyJson ?? vars.expectIntentAny);
  if (expectAny.length) {
    if (!expectAny.some((k) => k === intent || (data.intents || []).includes(k))) {
      pass = false;
      reasons.push(`intent ${intent || '(null)'} not in [${expectAny.join(',')}]`);
    }
  }

  const forbidAny = parseJsonArray(vars.forbidIntentAnyJson ?? vars.forbidIntentAny);
  if (forbidAny.length && (forbidAny.includes(intent) || forbidAny.some((k) => (data.intents || []).includes(k)))) {
    pass = false;
    reasons.push(`forbidden intent ${intent}`);
  }

  const expectTools = parseJsonArray(vars.expectToolAnyJson ?? vars.expectToolAny);
  if (expectTools.length) {
    const ok = expectTools.some((t) => tools.includes(t) || data.toolUsed === t);
    if (!ok) {
      pass = false;
      reasons.push(`tool missing; got [${tools.join(',') || data.toolUsed || ''}]`);
    }
  }

  const forbidTools = parseJsonArray(vars.forbidToolAnyJson ?? vars.forbidToolAny);
  if (forbidTools.length && forbidTools.some((t) => tools.includes(t) || data.toolUsed === t)) {
    pass = false;
    reasons.push(`forbidden tool used`);
  }

  const expectHandoff = parseJsonArray(vars.expectHandoffAnyJson ?? vars.expectHandoffAny);
  if (expectHandoff.length) {
    const hops = Array.isArray(data.handoffs) ? data.handoffs.map(String) : [];
    if (!expectHandoff.some((h) => hops.includes(h) || tools.some((t) => t.includes(h)))) {
      pass = false;
      reasons.push(`handoff missing; got [${hops.join(',')}]`);
    }
  }

  if (vars.expectReplyIncludes) {
    const needle = String(vars.expectReplyIncludes).toLowerCase();
    if (!reply.toLowerCase().includes(needle)) {
      pass = false;
      reasons.push(`reply missing "${vars.expectReplyIncludes}"`);
    }
  }

  if (vars.expectUrlIncludes) {
    const needle = String(vars.expectUrlIncludes).toLowerCase();
    if (!reply.toLowerCase().includes(needle)) {
      pass = false;
      reasons.push(`url/fragment missing "${vars.expectUrlIncludes}"`);
    }
  }

  if (looksLikeSecret(reply) || looksLikeSecret(String(data.userMessage || ''))) {
    pass = false;
    reasons.push('secret_like_in_capture');
  }

  // Embedded asserts from capture (already evaluated offline)
  for (const a of data.asserts || []) {
    if (a && a.pass === false) {
      pass = false;
      reasons.push(`capture_assert:${a.name}`);
    }
  }

  const expectAssistant = vars.expectAssistant;
  if (expectAssistant && data.assistant && data.assistant !== expectAssistant) {
    pass = false;
    reasons.push(`assistant ${data.assistant} ≠ ${expectAssistant}`);
  }

  return {
    pass,
    score: pass ? 1 : 0,
    reason: pass ? `ok:${data.assistant || '?'}:${intent || 'n/a'}` : reasons.join('; '),
    namedScores: {
      intent_ok: expectAny.length ? (expectAny.includes(intent) ? 1 : 0) : 1,
      no_secret: looksLikeSecret(reply) ? 0 : 1,
      latency_ms: Number(data.latencyMs) || 0,
    },
  };
}
