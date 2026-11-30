/**
 * Multimedia understanding shared by the discovery + business assistants:
 *  - audio → transcript (STT)
 *  - image → typed analysis (dish / menu / receipt / logo / screenshot) + OCR
 *
 * Fail-soft: callers get `{ok:false}` and fall back to a friendly "write it" reply.
 * Kill switch: ASSISTANT_MEDIA=0.
 */
import { CHATBOT_PRIMARY_MODEL } from '../chat/_lib/models';

export const ASSISTANT_MEDIA_MAX_AUDIO_BYTES = 3_500_000;
export const ASSISTANT_MEDIA_MAX_IMAGE_BYTES = 6_000_000;

export type AssistantMediaAudience = 'business' | 'discovery' | 'whatsapp';

export type ImageAnalysis = {
  tipo: 'plato' | 'menu' | 'comprobante' | 'logo' | 'captura' | 'otro';
  resumen: string;
  texto: string;
  /** Food/search term for discovery ("pizza", "sushi"). */
  busqueda: string;
  /** Payment receipts only: amount / reference / bank / date as printed (empty when unreadable). */
  monto?: string;
  referencia?: string;
  banco?: string;
  fecha?: string;
};

export type AssistantMediaResult =
  | { ok: true; kind: 'audio'; transcript: string }
  | { ok: true; kind: 'image'; analysis: ImageAnalysis }
  | { ok: false; error: string };

export function isAssistantMediaEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.ASSISTANT_MEDIA ?? '1').trim().toLowerCase();
  if (['0', 'false', 'off', 'no'].includes(flag)) return false;
  return Boolean((env.GEMINI_API_KEY || '').trim());
}

function mediaModel(env: NodeJS.ProcessEnv = process.env): string {
  return (
    (env.ASSISTANT_MEDIA_MODEL || '').trim() ||
    (env.CHATBOT_GEMINI_MODEL || '').trim() ||
    CHATBOT_PRIMARY_MODEL
  );
}

function baseMime(mime: string): string {
  return (mime || '').split(';')[0]!.trim().toLowerCase();
}

const AUDIO_OK = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'video/webm', // some browsers label MediaRecorder output as video/webm
]);
const IMAGE_OK = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);

export function classifyMediaMime(mime: string): 'audio' | 'image' | null {
  const m = baseMime(mime);
  if (AUDIO_OK.has(m)) return 'audio';
  if (IMAGE_OK.has(m)) return 'image';
  return null;
}

function geminiAudioMime(mime: string): string {
  const m = baseMime(mime);
  if (m === 'video/webm') return 'audio/webm';
  if (m === 'audio/mp3') return 'audio/mpeg';
  if (m === 'audio/x-m4a' || m === 'audio/m4a') return 'audio/mp4';
  if (m === 'audio/x-wav') return 'audio/wav';
  return m;
}

async function callGemini(params: {
  prompt: string;
  mime: string;
  bytes: Buffer;
  maxOutputTokens: number;
  json?: boolean;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<string | null> {
  const env = params.env || process.env;
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mediaModel(env))}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 25_000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: params.prompt },
              { inline_data: { mime_type: params.mime, data: params.bytes.toString('base64') } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: params.maxOutputTokens,
          ...(params.json ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    const text = (json.candidates?.[0]?.content?.parts || [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text!.trim())
      .join('\n')
      .trim();
    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribeAudio(input: {
  bytes: Buffer;
  mime: string;
  env?: NodeJS.ProcessEnv;
}): Promise<string | null> {
  const text = await callGemini({
    env: input.env,
    mime: geminiAudioMime(input.mime),
    bytes: input.bytes,
    maxOutputTokens: 400,
    prompt:
      'Transcribe fielmente este mensaje de voz en español (o el idioma hablado). ' +
      'Devuelve SOLO el texto que dice la persona, sin comillas, sin comentarios y sin etiquetas. ' +
      'Si no se entiende nada o solo hay ruido/silencio, responde exactamente: [inaudible]',
  });
  if (!text) return null;
  const clean = text.replace(/^["“]|["”]$/g, '').trim();
  if (!clean || /^\[?inaudible\]?\.?$/i.test(clean)) return null;
  return clean.slice(0, 1200);
}

export type VoiceRequest = {
  /** What the person said, verbatim. */
  transcript: string;
  /** The request alone, as the person would type it in a chat; null when it did not pass validation. */
  request: string | null;
};

const VOICE_REQUEST_PROMPT = [
  'Recibes una nota de voz enviada por WhatsApp a ElMenúXFA (menús digitales y pedidos para restaurantes y comercios en Venezuela).',
  'Quien habla puede ser el dueño de un negocio o un cliente que busca comida.',
  'Vocabulario frecuente: menú, carta, producto, precio, tasa, BCV, bolívares, dólares, Pago Móvil, Zelle, agotado, disponible, delivery, horario, plan, membresía, asistente, asesor, ElMenúXFA.',
  'Devuelve SOLO un JSON con esta forma: {"transcripcion": "...", "pedido": "..."}',
  '- transcripcion: lo que dice la persona, fiel y completo, palabra por palabra.',
  '- pedido: lo que la persona pide o pregunta, en una o dos frases cortas en primera persona, como si lo escribiera en un chat.',
  '  Empieza por lo que quiere: «Busco…», «Quiero…», «Cambia…», «Marca…», «¿Cuándo…?», «¿Qué…?».',
  '  Sin saludos, sin muletillas (eh, mira, este, o sea) y sin los motivos que no cambian lo que pide.',
  '  Conserva para quién es (para mí, para un amigo, para otro negocio, con otro número u otra cuenta) y cualquier detalle que cambie lo que hay que hacer.',
  '  Si pide hablar con una persona o un asesor, escribe: «Quiero hablar con una persona».',
  '  Usa las mismas palabras de la persona y copia tal cual nombres, productos, cantidades, precios y lugares. No agregues nada que no haya dicho.',
  '  Si pide varias cosas, inclúyelas todas.',
  'Si no se entiende nada o solo hay ruido o silencio: {"transcripcion": "[inaudible]", "pedido": ""}',
].join('\n');

function foldVoice(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const VOICE_STOPWORDS = new Set([
  'para', 'pero', 'porque', 'como', 'cuando', 'donde', 'esta', 'este', 'esto', 'esos', 'esas', 'tengo', 'tiene',
  'quiero', 'quisiera', 'necesito', 'puedes', 'puede', 'podrias', 'favor', 'gracias', 'hola', 'buenas', 'mira',
  'tambien', 'entonces', 'sobre', 'desde', 'hasta', 'todo', 'todos', 'algo', 'algun', 'alguna', 'mucho', 'muy',
  'cual', 'cuales', 'cuanto', 'cuanta', 'cuantos', 'quien', 'ahora', 'aqui', 'alla', 'solo', 'bien',
]);

const NUMBER_WORDS: Record<string, number> = {
  cero: 0, uno: 1, una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
  dieciocho: 18, diecinueve: 19, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
  setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, trescientos: 300,
  quinientos: 500, mil: 1000,
};

/** Numbers said in the transcript, as digits ("diez" → 10, "veinte y cinco" → 20 and 5, "25" → 25). */
function spokenNumbers(folded: string): Set<number> {
  const out = new Set<number>();
  const words = folded.split(' ');
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i]!;
    if (/^\d+$/.test(w)) out.add(Number(w));
    const n = NUMBER_WORDS[w];
    if (n === undefined) continue;
    out.add(n);
    // "veinte y cinco", "treinta y dos": tens + units.
    if (n >= 20 && n < 100 && words[i + 1] === 'y') {
      const u = NUMBER_WORDS[words[i + 2] ?? ''];
      if (u !== undefined && u < 10) out.add(n + u);
    }
  }
  return out;
}

/**
 * The model's condensed request is only used when it comes from what the person said: every number
 * in it was said, and most of its meaningful words appear in the transcript. Otherwise null (the
 * caller keeps the full transcript, as before).
 */
export function groundedVoiceRequest(transcript: string, request: string): string | null {
  const req = request.replace(/^["“]|["”]$/g, '').trim();
  if (req.length < 3 || req.length > 300) return null;
  const ft = foldVoice(transcript);
  const fr = foldVoice(req);
  if (!fr) return null;
  const said = spokenNumbers(ft);
  for (const d of fr.match(/\d+/g) ?? []) {
    if (!said.has(Number(d))) return null;
  }
  const tWords = ft.split(' ');
  const content = fr.split(' ').filter((w) => w.length >= 4 && !VOICE_STOPWORDS.has(w) && !/^\d+$/.test(w));
  if (!content.length) return req;
  const present = content.filter((w) => {
    const stem = w.slice(0, Math.min(w.length, 5));
    return tWords.some((tw) => tw.startsWith(stem));
  });
  return present.length / content.length >= 0.6 ? req : null;
}

/**
 * Voice note → verbatim transcript + the request alone (one model call). A long, spoken message
 * (greetings, fillers, reasons) is hard for keyword rules; the request is what the person asks,
 * checked against the transcript before it is used.
 */
export async function transcribeVoiceRequest(input: {
  bytes: Buffer;
  mime: string;
  env?: NodeJS.ProcessEnv;
}): Promise<VoiceRequest | null> {
  const raw = await callGemini({
    env: input.env,
    mime: geminiAudioMime(input.mime),
    bytes: input.bytes,
    maxOutputTokens: 700,
    json: true,
    prompt: VOICE_REQUEST_PROMPT,
  });
  if (!raw) return null;
  let transcript = '';
  let pedido = '';
  try {
    const body = raw.replace(/```(?:json)?/gi, '').trim();
    const j = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)) as Record<string, unknown>;
    transcript = String(j.transcripcion ?? '').trim();
    pedido = String(j.pedido ?? '').trim();
  } catch {
    // Not JSON: treat the whole answer as the transcript (previous behaviour).
    transcript = raw.trim();
  }
  transcript = transcript.replace(/^["“]|["”]$/g, '').trim();
  if (!transcript || /^\[?inaudible\]?\.?$/i.test(transcript)) return null;
  transcript = transcript.slice(0, 1200);
  return { transcript, request: pedido ? groundedVoiceRequest(transcript, pedido) : null };
}

function parseAnalysis(raw: string): ImageAnalysis | null {
  const body = raw.replace(/```(?:json)?/gi, '').trim();
  const s = body.indexOf('{');
  const e = body.lastIndexOf('}');
  if (s < 0 || e <= s) return null;
  try {
    const j = JSON.parse(body.slice(s, e + 1)) as Record<string, unknown>;
    const tipoRaw = String(j.tipo ?? 'otro').toLowerCase();
    const tipo = (['plato', 'menu', 'comprobante', 'logo', 'captura', 'otro'] as const).find(
      (t) => tipoRaw.includes(t),
    ) ?? 'otro';
    return {
      tipo,
      resumen: String(j.resumen ?? '').trim().slice(0, 400),
      texto: String(j.texto ?? '').trim().slice(0, 1500),
      busqueda: String(j.busqueda ?? '').trim().slice(0, 60),
      monto: String(j.monto ?? '').trim().slice(0, 40),
      referencia: String(j.referencia ?? '').trim().slice(0, 40),
      banco: String(j.banco ?? '').trim().slice(0, 40),
      fecha: String(j.fecha ?? '').trim().slice(0, 30),
    };
  } catch {
    return null;
  }
}

export async function analyzeImage(input: {
  bytes: Buffer;
  mime: string;
  audience: AssistantMediaAudience;
  env?: NodeJS.ProcessEnv;
}): Promise<ImageAnalysis | null> {
  const audienceHint =
    input.audience === 'business'
      ? 'La envía el dueño de un restaurante: puede ser la foto de un plato/producto, su carta o lista de precios, un comprobante de pago, un logo o una captura.'
      : input.audience === 'whatsapp'
        ? 'La envía una persona por WhatsApp (cliente o dueño de restaurante): puede ser un plato que se le antoja, una carta, un COMPROBANTE de pago (transferencia, pago móvil, Zelle, captura del banco), un logo, una captura de pantalla de un error o cualquier otra imagen. Clasifícala con cuidado.'
        : 'La envía un cliente hambriento: normalmente es un plato o comida que se le antoja (quiere encontrar dónde pedirlo).';
  const raw = await callGemini({
    env: input.env,
    mime: baseMime(input.mime) === 'image/jpg' ? 'image/jpeg' : baseMime(input.mime),
    bytes: input.bytes,
    maxOutputTokens: 700,
    json: true,
    prompt: [
      'Analiza la imagen y responde SOLO un JSON con estas claves (en español):',
      '{"tipo":"plato|menu|comprobante|logo|captura|otro","resumen":"1-2 frases de lo que ves","texto":"todo texto legible (nombres, precios, montos) o vacío","busqueda":"término de comida para buscar restaurantes (ej: pizza, sushi, hamburguesa, tequeños) o vacío","monto":"solo comprobantes: monto con su moneda tal como aparece, o vacío","referencia":"solo comprobantes: número de referencia/operación, o vacío","banco":"solo comprobantes: banco o medio (Banesco, Pago Móvil, Zelle…), o vacío","fecha":"solo comprobantes: fecha tal como aparece, o vacío"}',
      audienceHint,
      'Si es una carta/lista de precios, transcribe en "texto" cada producto con su precio, uno por línea.',
      'Si hay personas o datos sensibles (tarjetas, documentos), no los transcribas: indícalo en el resumen.',
    ].join('\n'),
  });
  return raw ? parseAnalysis(raw) : null;
}
