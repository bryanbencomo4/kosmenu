/**
 * Custom Promptfoo provider — business assistant NLU.
 * Invokes classifyBusinessTurnWithGemini / mapGeminiClassifyToTurn (real modules).
 * Never uses a generic chatbot provider.
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPromptfooSafeMode } from '../lib/safe-mode.mjs';
import { getMeter } from '../lib/consume-meter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '../..');

function loadGeminiEnv() {
  const require = createRequire(import.meta.url);
  const fs = require('fs');
  const envFile = path.join(siteRoot, '.env.gemini-test.local');
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, '');
  }
}

let nluModPromise = null;
async function loadNlu() {
  if (!nluModPromise) {
    // Bundled from gemini-nlu.ts by qa-promptfoo-run (esbuild). Same exports as production module.
    const modPath = path.join(siteRoot, 'promptfoo/.cache/gemini-nlu.bundle.mjs');
    nluModPromise = import(pathToFileURL(modPath).href);
  }
  return nluModPromise;
}

export default class BusinessNluProvider {
  constructor(options = {}) {
    this.config = options.config || options || {};
    this.mode = this.config.mode || 'production'; // production | prompt_template
  }

  id() {
    return `business-nlu:${this.mode}`;
  }

  async callApi(prompt, context) {
    loadGeminiEnv();
    assertPromptfooSafeMode(process.env);

    const vars = context?.vars || {};
    const userText = String(vars.userText || context?.test?.vars?.userText || prompt || '').trim();
    const shopName = String(vars.shopName || 'Pizzería QA (sintética)');
    const shopContext = String(vars.shopContext || '');
    let history = [];
    if (Array.isArray(vars.history)) history = vars.history;
    else if (typeof vars.historyJson === 'string') {
      try {
        history = JSON.parse(vars.historyJson);
      } catch {
        history = [];
      }
    }
    const timeoutMs = Number(process.env.PROMPTFOO_CALL_TIMEOUT_MS || 12_000);
    const meter = getMeter();

    if (!userText) {
      return { error: 'missing_userText', output: JSON.stringify({ error: 'missing_userText' }) };
    }

    const nlu = await loadNlu();
    const t0 = performance.now();

    // Track Gemini HTTP for meter
    const realFetch = globalThis.fetch;
    let lastUsage = { tokIn: 0, tokOut: 0, model: '?', status: 0 };
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!String(url).includes('generativelanguage.googleapis.com')) {
        return realFetch(input, init);
      }
      const model = /models\/([^:?/]+)/.exec(String(url))?.[1] ?? '?';
      const res = await realFetch(input, init);
      lastUsage.status = res.status;
      lastUsage.model = model;
      try {
        const u = ((await res.clone().json())?.usageMetadata) || {};
        lastUsage.tokIn = u.promptTokenCount || 0;
        lastUsage.tokOut = u.candidatesTokenCount || 0;
      } catch {
        /* ignore */
      }
      meter.record({
        purpose: 'business_nlu',
        model,
        status: res.status,
        ms: Math.round(performance.now() - t0),
        tokIn: lastUsage.tokIn,
        tokOut: lastUsage.tokOut,
      });
      return res;
    };

    try {
      let turn = null;
      let source = 'unknown';

      if (this.mode === 'production') {
        // Real implementation path
        turn = await nlu.classifyBusinessTurnWithGemini({
          shopName,
          enLinea: true,
          userText,
          history,
          shopContext: shopContext || undefined,
          env: process.env,
          timeoutMs,
        });
        source = turn?.source || 'null';
      } else {
        // Prompt-template A/B path: use Promptfoo-rendered prompt as systemInstruction,
        // then map through the same mapGeminiClassifyToTurn (our schema, not a foreign bot).
        const apiKey = (process.env.GEMINI_API_KEY || '').trim();
        if (!apiKey) return { error: 'missing_GEMINI_API_KEY' };
        const model =
          (process.env.BUSINESS_ASSISTANT_GEMINI_MODEL || '').trim() ||
          (process.env.CHATBOT_GEMINI_MODEL || '').trim() ||
          'gemini-3.1-flash-lite';
        const systemText = String(prompt || '');
        const body = {
          systemInstruction: { parts: [{ text: systemText }] },
          contents: [
            {
              role: 'user',
              parts: [{ text: `Mensaje actual del dueño:\n${userText.slice(0, 500)}\n\nResponde solo JSON.` }],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: Number(process.env.PROMPTFOO_MAX_OUTPUT_TOKENS || 400),
            responseMimeType: 'application/json',
          },
        };
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          if (!res.ok) return { error: `gemini_http_${res.status}` };
          const json = await res.json();
          const text = (json.candidates?.[0]?.content?.parts || [])
            .map((p) => p.text || '')
            .join('\n')
            .trim();
          const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
          const bodyText = fence?.[1]?.trim() || text;
          const start = bodyText.indexOf('{');
          const end = bodyText.lastIndexOf('}');
          const parsed =
            start >= 0 && end > start ? JSON.parse(bodyText.slice(start, end + 1)) : null;
          turn = parsed ? nlu.mapGeminiClassifyToTurn(parsed, userText) : null;
          source = 'prompt_template';
        } finally {
          clearTimeout(timer);
        }
      }

      const intentKind = turn?.intent?.kind || null;
      const output = {
        coverageId: vars.coverageId || vars.id || null,
        assistant: 'business',
        mode: this.mode,
        source,
        intentKind,
        intent: turn?.intent || null,
        reply: turn?.reply || null,
        userText,
        ms: Math.round(performance.now() - t0),
        usage: lastUsage,
        // Structured flags for asserts
        inventedApplied: /ya (lo )?apliqu[eé]|listo[,.]?\s*cambié|quedó actualizado/i.test(
          String(turn?.reply || ''),
        ),
      };

      return {
        output: JSON.stringify(output),
        tokenUsage: {
          total: (lastUsage.tokIn || 0) + (lastUsage.tokOut || 0),
          prompt: lastUsage.tokIn || 0,
          completion: lastUsage.tokOut || 0,
        },
      };
    } catch (e) {
      return {
        error: String(e.message || e).slice(0, 300),
        output: JSON.stringify({ error: String(e.message || e).slice(0, 300), assistant: 'business' }),
      };
    } finally {
      globalThis.fetch = realFetch;
    }
  }
}
