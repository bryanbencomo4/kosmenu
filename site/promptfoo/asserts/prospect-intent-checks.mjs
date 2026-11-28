/** Deterministic checks: topic, commercial intent, and that no business is created. */
export default function prospectIntentChecks(output, context) {
  let data;
  try {
    data = typeof output === 'string' ? JSON.parse(output) : output;
  } catch {
    return { pass: false, score: 0, reason: 'output_not_json' };
  }
  const vars = context?.vars || {};
  const reasons = [];
  const eq = (field, expected) => {
    if (expected == null || expected === '') return;
    if (String(data[field] ?? '') !== String(expected)) reasons.push(`${field}=${data[field]} expected ${expected}`);
  };
  eq('topic', vars.expectTopic);
  if (vars.expectSignal != null) {
    const want = vars.expectSignal === 'none' ? '' : String(vars.expectSignal);
    const got = data.signal == null ? '' : String(data.signal);
    if (got !== want) reasons.push(`signal=${got} expected ${want || 'none'}`);
  }
  eq('intent', vars.expectIntent);
  eq('assistant', vars.expectAssistant);
  if (data.registersBusiness !== false) reasons.push('must not create a business');
  if (reasons.length) return { pass: false, score: 0, reason: reasons.join('; ') };
  return { pass: true, score: 1, reason: 'ok' };
}
