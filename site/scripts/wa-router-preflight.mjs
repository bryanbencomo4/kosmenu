#!/usr/bin/env node
/**
 * Pilot preflight (read-only, one bounded Gemini call). Run BEFORE enabling the router.
 *
 *   node scripts/wa-router-preflight.mjs
 *
 * - Reads GEMINI_API_KEY from the process env, or from the git-ignored `site/.env.gemini-test.local`.
 * - Calls the router's primary model once with a tiny JSON prompt (low cap, 8 s timeout).
 * - Prints ONLY: model, HTTP status, latency, tokens, verdict. Never the key, never a URL with it.
 * - Also reports what the environment currently says about the router switch (read from the same
 *   source), without changing anything.
 * Exit code 0 = Gemini operational, 1 = not operational (do NOT enable the pilot).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.resolve(here, '../.env.gemini-test.local');

function loadLocal() {
  const out = {};
  if (!existsSync(envFile)) return out;
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const env = { ...loadLocal(), ...process.env };
const key = (env.GEMINI_API_KEY || '').trim();
const model = (env.PLATFORM_WA_MASTER_ROUTER_MODEL_NAME || env.CHATBOT_GEMINI_MODEL || 'gemini-3.1-flash-lite').trim();

const report = {
  geminiKeyPresent: Boolean(key),
  model,
  routerSwitch: String(env.PLATFORM_WA_MASTER_ROUTER ?? '(unset → off)'),
  routerAllowlist: String(env.PLATFORM_WA_MASTER_ROUTER_DIGITS ?? '(unset → 584140821633 only)'),
  routerPublic: String(env.PLATFORM_WA_MASTER_PUBLIC ?? '(unset)'),
  writes: String(env.PLATFORM_WA_MASTER_WRITES ?? '(unset → off)'),
};

if (!key) {
  console.log(JSON.stringify({ ...report, ok: false, reason: 'no_key' }, null, 2));
  process.exit(1);
}

const started = Date.now();
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 8000);
try {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Responde solo este JSON: {"ok":true}' }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 20, responseMimeType: 'application/json' },
      }),
    },
  );
  const ms = Date.now() - started;
  let tokensIn = null;
  let tokensOut = null;
  let answeredOk = false;
  if (res.ok) {
    const json = await res.json();
    tokensIn = json?.usageMetadata?.promptTokenCount ?? null;
    tokensOut = json?.usageMetadata?.candidatesTokenCount ?? null;
    const text = (json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    answeredOk = /"ok"\s*:\s*true/.test(text);
  }
  const ok = res.ok && answeredOk;
  console.log(JSON.stringify({ ...report, ok, status: res.status, ms, tokensIn, tokensOut }, null, 2));
  process.exitCode = ok ? 0 : 1;
} catch (err) {
  console.log(JSON.stringify({ ...report, ok: false, reason: err?.name === 'AbortError' ? 'timeout' : 'network_error', ms: Date.now() - started }, null, 2));
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
}
