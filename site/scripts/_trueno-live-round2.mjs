/**
 * Second authorized live smoke — Pizzas El Trueno (3 questions, hard cap 6 HTTP).
 */
const base = process.env.CHATBOT_SMOKE_BASE || 'http://127.0.0.1:3000';
const slug = 'pizzas-el-trueno';
const priceIn = Number(process.env.CHATBOT_PRICE_INPUT_PER_1M || 0.25);
const priceOut = Number(process.env.CHATBOT_PRICE_OUTPUT_PER_1M || 1.5);
const maxGeminiCalls = Number(process.env.CHATBOT_LIVE_MAX_GEMINI_CALLS || 6);

const prompts = [
  '¿Cuál es la pizza más económica que tienen?',
  '¿Qué ingredientes tiene la pizza Hawaiana?',
  '¿Tienen delivery y cuánto cuesta?',
];

function estimateCost(tin, tout) {
  return (tin / 1e6) * priceIn + (tout / 1e6) * priceOut;
}

const sessionId = `s_live_r2_${Date.now().toString(36)}`;
const history = [];
let totalIn = 0;
let totalOut = 0;
let totalGeminiHttp = 0;
const report = [];

async function ask(text) {
  const started = Date.now();
  history.push({ role: 'user', text });
  const res = await fetch(`${base}/api/chat/${encodeURIComponent(slug)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, messages: history.slice(-12) }),
  });
  const raw = await res.text();
  let json = {};
  try {
    json = JSON.parse(raw);
  } catch {
    const row = {
      question: text,
      status: res.status,
      error: 'non_json_response',
      ms: Date.now() - started,
      reply: '',
      usage: null,
      model: null,
    };
    report.push(row);
    console.log('\nQ:', text);
    console.log('NON_JSON', res.status, raw.slice(0, 200));
    return { stop: true };
  }
  const ms = Date.now() - started;
  const row = {
    question: text,
    status: res.status,
    model: json.model || null,
    reply: String(json.reply || json.message || ''),
    usage: json.usage || null,
    error: json.error || null,
    ms,
  };
  report.push(row);
  console.log('\nQ:', text);
  console.log('HTTP', res.status, json.error || 'ok', json.model || '', `${ms}ms`);
  console.log('A:', row.reply);
  if (json.usage) {
    console.log('usage', json.usage);
    totalIn += Number(json.usage.tokensInput || 0);
    totalOut += Number(json.usage.tokensOutput || 0);
    totalGeminiHttp += Number(json.usage.geminiHttpCalls || 0);
  }
  if (json.ok && json.reply) {
    history.push({ role: 'assistant', text: String(json.reply) });
  }
  if (!json.ok || totalGeminiHttp >= maxGeminiCalls) {
    if (totalGeminiHttp >= maxGeminiCalls) {
      console.log('Stopping: absolute Gemini HTTP budget reached.');
    }
    return { stop: !json.ok || totalGeminiHttp >= maxGeminiCalls };
  }
  return { stop: false };
}

console.log('=== Trueno live round 2 ===');
console.log('base', base, 'maxHTTP', maxGeminiCalls);

for (const p of prompts) {
  const { stop } = await ask(p);
  if (stop) break;
}

console.log(
  '\n=== ROUND2 SUMMARY ===\n' +
    JSON.stringify(
      {
        totals: {
          tokensInput: totalIn,
          tokensOutput: totalOut,
          geminiHttpCalls: totalGeminiHttp,
          estimatedCostUsd: estimateCost(totalIn, totalOut),
        },
        turns: report,
      },
      null,
      2,
    ),
);
