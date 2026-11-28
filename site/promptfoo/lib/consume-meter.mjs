/**
 * Hard caps for Promptfoo Gemini usage (pilot).
 */
export function createConsumeMeter(opts = {}) {
  const maxCalls = Number(opts.maxCalls || process.env.PROMPTFOO_MAX_GEMINI_CALLS || 24);
  const maxTokOut = Number(opts.maxTokOut || process.env.PROMPTFOO_MAX_TOKENS_OUT || 8_000);
  const calls = [];
  let tokIn = 0;
  let tokOut = 0;

  return {
    maxCalls,
    record(call) {
      if (calls.length >= maxCalls) {
        throw new Error(`PROMPTFOO_BUDGET: max Gemini calls (${maxCalls}) exceeded`);
      }
      calls.push(call);
      tokIn += call.tokIn || 0;
      tokOut += call.tokOut || 0;
      if (tokOut > maxTokOut) {
        throw new Error(`PROMPTFOO_BUDGET: max output tokens (${maxTokOut}) exceeded`);
      }
    },
    snapshot() {
      return {
        calls: calls.length,
        maxCalls,
        tokIn,
        tokOut,
        maxTokOut,
        details: calls,
      };
    },
  };
}

/** Singleton for one promptfoo process */
let meter = null;
export function getMeter() {
  if (!meter) meter = createConsumeMeter();
  return meter;
}
export function resetMeter() {
  meter = createConsumeMeter();
  return meter;
}
