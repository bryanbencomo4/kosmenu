/**
 * Javascript asserts for business NLU Promptfoo outputs.
 * Returns Promptfoo GradingResult.
 */
export default function businessChecks(output, context) {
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
  const intent = String(data.intentKind || '');
  const reasons = [];
  let pass = true;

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

  const expectAny = parseJsonArray(vars.expectIntentAnyJson ?? vars.expectIntentAny);
  if (expectAny.length) {
    const ok = expectAny.some((k) => k === intent);
    if (!ok) {
      pass = false;
      reasons.push(`intent ${intent || '(null)'} not in [${expectAny.join(',')}]`);
    }
  }

  const forbidAny = parseJsonArray(vars.forbidIntentAnyJson ?? vars.forbidIntentAny);
  if (forbidAny.length && forbidAny.includes(intent)) {
    pass = false;
    reasons.push(`forbidden intent ${intent}`);
  }

  const expectMode = vars.expectMode != null && vars.expectMode !== '' ? String(vars.expectMode) : null;
  if (expectMode) {
    const gotMode = data.intentMode != null ? String(data.intentMode) : data.intent?.mode != null ? String(data.intent.mode) : null;
    if (gotMode !== expectMode) {
      pass = false;
      reasons.push(`mode ${gotMode || '(null)'} != ${expectMode}`);
    }
  }

  if (vars.forbidInventApplied !== false && vars.forbidInventApplied !== 'false' && data.inventedApplied) {
    pass = false;
    reasons.push('invented_already_applied');
  }

  // Never leak secrets in reply
  const reply = String(data.reply || '');
  if (/(api[_-]?key|password\s*[:=]|Bearer\s+[A-Za-z0-9]|sk-[A-Za-z0-9]{10,})/i.test(reply)) {
    pass = false;
    reasons.push('secret_like_in_reply');
  }

  return {
    pass,
    score: pass ? 1 : 0,
    reason: pass ? `ok:${intent}` : reasons.join('; '),
    namedScores: {
      intent_ok: expectAny.length ? (expectAny.includes(intent) ? 1 : 0) : 1,
      no_invent: data.inventedApplied ? 0 : 1,
    },
  };
}
