/**
 * Promptfoo provider — deterministic rules path (parseBusinessIntent).
 * No Gemini calls. Used by qa:pf:ops / ChatGPT Work force sweeps.
 */
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { assertPromptfooSafeMode } from '../lib/safe-mode.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '../..');

let intentsPromise = null;
async function loadIntents() {
  if (!intentsPromise) {
    const modPath = path.join(siteRoot, 'promptfoo/.cache/intents.bundle.mjs');
    intentsPromise = import(pathToFileURL(modPath).href);
  }
  return intentsPromise;
}

export default class BusinessRulesProvider {
  id() {
    return 'business-rules';
  }

  async callApi(_prompt, context) {
    assertPromptfooSafeMode({
      ...process.env,
      PROMPTFOO_SAFE_MODE: process.env.PROMPTFOO_SAFE_MODE || '1',
      PLATFORM_WA_MASTER_ROUTER: '0',
      PLATFORM_WA_INBOUND: '0',
      PLATFORM_WA_ALLOW_REAL_WASENDER: '0',
    });

    const vars = context?.vars || {};
    const userText = String(vars.userText || context?.test?.vars?.userText || '').trim();
    if (!userText) {
      return { error: 'missing_userText', output: JSON.stringify({ error: 'missing_userText' }) };
    }

    const t0 = performance.now();
    try {
      const mod = await loadIntents();
      const intent = mod.parseBusinessIntent(userText);
      const output = {
        coverageId: vars.id || vars.opId || null,
        assistant: 'business',
        mode: 'rules',
        source: 'rules',
        intentKind: intent?.kind || null,
        intentMode: intent?.mode ?? null,
        intent: intent || null,
        reply: null,
        userText,
        ms: Math.round(performance.now() - t0),
        inventedApplied: false,
      };
      return { output: JSON.stringify(output) };
    } catch (e) {
      return {
        error: String(e.message || e).slice(0, 300),
        output: JSON.stringify({ error: String(e.message || e).slice(0, 300), assistant: 'business' }),
      };
    }
  }
}
