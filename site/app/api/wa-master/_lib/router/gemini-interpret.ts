/**
 * Semantic interpretation for the router. The MODEL understands what the person means; the code
 * only VALIDATES what it says (closed vocabulary, ids that exist, values and names that really
 * appear in the message, businesses that belong to the scope). The model never writes data and
 * never produces text for the user.
 *
 * Used for every non-trivial turn of a number that has a registered business (one bounded call:
 * low token caps, short timeout). Fail-safe: any error / timeout / invalid JSON → null → the
 * deterministic fallback rules decide alone, i.e. the previous behaviour.
 */

import { resolveChatbotModelPair } from '../../../chat/_lib/models';
import { buildThinkingConfigForModel } from '../../../chat/_lib/thinking';
import { modelCallAllowed, recordModelCall } from './metrics';

export type RouterModelItem = {
  id: string;
  kind: 'edit' | 'draft';
  field: string;
  product: string | null;
  state: string;
  missing: string[];
};

export type RouterModelInput = {
  text: string;
  /** Live work items of this person (open / parked / awaiting). */
  items: RouterModelItem[];
  lastAssistant: string | null;
  /** Names of the businesses linked to this number. */
  shops: string[];
};

export type RouterAction = 'none' | 'start' | 'continue' | 'resume' | 'cancel';

export const ROUTER_DOMAINS = [
  'fx', 'price', 'product', 'availability', 'delivery', 'links', 'hours', 'payments', 'logo', 'photo',
  'promo', 'category', 'order_status', 'staff', 'metrics', 'settings',
] as const;
/** What the merchant wants to DO with the domain: change it, just look at it, or learn how it is done. */
export const ROUTER_ASKS = ['change', 'view', 'howto'] as const;
export type RouterAsk = (typeof ROUTER_ASKS)[number];
export type RouterDomain = (typeof ROUTER_DOMAINS)[number];

export type RouterModelOutput = {
  mode: 'merchant' | 'consumer' | 'unclear';
  action: RouterAction;
  /** One of the ids given in `items` (continue / resume / cancel). */
  itemId: string | null;
  taskKind: 'edit' | 'draft' | null;
  domain: RouterDomain | null;
  /** change = wants to modify; view = only wants to see/consult it (read); howto = asks how it is done. */
  ask?: RouterAsk;
  /** Product name as the person wrote it. */
  product: string | null;
  /** A value the person literally said (e.g. "8.99"). Never inferred. */
  value: string | null;
  /** A business the person refers to by name (as written), or null. */
  targetBusiness: string | null;
  /** The request is too vague to act on without asking. */
  clarify: boolean;
  /** The person says (or shows) they were NOT understood: the previous answer did not address their request. */
  repair?: boolean;
  /** The message is only thanks / a farewell / an acknowledgement ("gracias", "listo, chao"). */
  closing: boolean;
  confidence: number;
};

export type RouterModelFn = (input: RouterModelInput) => Promise<RouterModelOutput | null>;

export function routerModelEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.PLATFORM_WA_MASTER_ROUTER_MODEL ?? '1').trim().toLowerCase();
  if (['0', 'false', 'off', 'no'].includes(flag)) return false;
  return Boolean((env.GEMINI_API_KEY || '').trim());
}

const ACTIONS = new Set<string>(['none', 'start', 'continue', 'resume', 'cancel']);
const DOMAINS = new Set<string>(ROUTER_DOMAINS);

function str(v: unknown, max: number): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  return s && s.length <= max ? s : null;
}

/** Pure: validates the model JSON shape. Anything off-contract → null. */
export function validateModelOutput(raw: unknown): RouterModelOutput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const mode = r.mode === 'merchant' || r.mode === 'consumer' || r.mode === 'unclear' ? r.mode : null;
  if (!mode) return null;
  if (typeof r.action !== 'string' || !ACTIONS.has(r.action)) return null;
  const conf = Number(r.confidence);
  if (!Number.isFinite(conf) || conf < 0 || conf > 1) return null;
  const domain = typeof r.domain === 'string' && DOMAINS.has(r.domain) ? (r.domain as RouterDomain) : null;
  const taskKind = r.task_kind === 'edit' || r.task_kind === 'draft' ? r.task_kind : null;
  return {
    mode,
    action: r.action as RouterAction,
    itemId: str(r.item_id, 80),
    taskKind,
    domain,
    ask: r.ask === 'view' || r.ask === 'howto' ? r.ask : 'change',
    product: str(r.product, 80),
    value: str(r.value, 40),
    targetBusiness: str(r.target_business, 80),
    clarify: r.clarify === true,
    repair: r.repair === true,
    closing: r.closing === true,
    confidence: conf,
  };
}

const SYSTEM = [
  'Eres el intérprete de intención del WhatsApp de ElMenúXFA (menús digitales). La persona tiene negocio(s) registrado(s). Entiende su ÚLTIMO mensaje (jerga venezolana, tipeos, notas de voz transcritas).',
  'Responde SOLO JSON con estas claves: {"mode","action","item_id","task_kind","domain","ask","product","value","target_business","clarify","repair","closing","confidence"}',
  '- repair=true SOLO si la persona dice o deja ver que NO la entendieron o que la respuesta anterior no era lo que preguntó ("no entiendes", "te pregunté otra cosa", "eso no es lo que pedí"); si no, false. Una petición nueva o repetida sin queja NO es repair.',
  '- mode: merchant = gestiona datos de su negocio o pregunta por la configuración de su negocio; consumer = actúa como cliente (buscar comida, pedir, otros restaurantes); unclear.',
  '- action: start = tarea NUEVA de catálogo (domain price|availability|product|photo|category|promo; task_kind draft = crear producto, edit = modificar uno). resume/continue = tarea de "items" con su item_id exacto (resume si la nombra o alude de pasada; continue si sigue la abierta). cancel = SOLO si dice de forma explícita que no quiere hacer la tarea ("olvídalo", "cancela", "mejor no", "déjalo así"). Muletillas, disculpas o "no me hagas caso" NO cancelan; si además pide algo vago, usa action=none y clarify=true. none = todo lo demás; gracias/ok/listo/saludos NUNCA cancelan.',
  '- Si nombra un producto DISTINTO al de una tarea de "items", es una tarea NUEVA (start) y no resume/continue; "lo mismo que X" copia el valor de X pero el producto es el que nombra.',
  '- domain: fx|price|product|availability|delivery|links|hours|payments|logo|photo|promo|category|order_status|staff|metrics|settings, o null. order_status = el ESTADO de un pedido concreto o gestionar los pedidos; metrics = cifras del negocio (cuántos pedidos y cuánto se vendió, ventas, ingresos, clientes, lo más vendido).',
  '- ask: change = quiere MODIFICAR algo; view = solo quiere VER/CONSULTAR un dato (cuántos pedidos hay pendientes, qué horario tiene, cuánto vendió, qué precio tiene) sin cambiar nada; howto = pregunta CÓMO se hace algo ("cómo agrego un producto"). Consultar NUNCA es modificar: si solo pregunta un dato, ask=view y action=none.',
  '- Referencias al contexto ("súbela a 10", "ponle lo mismo", "esa") se resuelven con items y el último mensaje del asistente. Si no se puede saber de qué hablan, clarify=true.',
  '- product y value: SOLO lo que escribió literalmente (value p. ej. "10"); si no, null. Nunca inventes ni deduzcas.',
  '- target_business: solo un nombre propio de negocio ("Bitech Pizza"); "mi negocio" = null.',
  '- clarify=true si pide algo pero es demasiado vago o ambiguo para actuar sin preguntar (falta producto, cambio o referencia).',
  '- Si pide contraseñas, claves, códigos o accesos de una cuenta: clarify=false y action=none (otro sistema lo responde).',
  '- closing=true si es SOLO agradecimiento/despedida/confirmación; entonces action=none.',
  '- confidence 0..1; si dudas, valor bajo y action=none. Solo JSON.',
].join('\n');

const SYSTEM_PLACE = [
  'Eres un clasificador. El asistente de WhatsApp acaba de pedirle al usuario DÓNDE está (dirección, sector, ciudad o punto de referencia).',
  'Clasifica el ÚLTIMO mensaje del usuario. Responde SOLO JSON {"kind":"place|request|other"}.',
  '- place: indica un lugar donde está (dirección, sector, ciudad, referencia).',
  '- request: pide otra cosa (comida, un menú, restaurantes, hacer un pedido, precios).',
  '- other: agradecimiento, despedida, saludo, queja o cualquier otra cosa sin lugar.',
].join('\n');

function buildUserPrompt(input: RouterModelInput): string {
  const items = input.items.length
    ? input.items
        .map(
          (i) =>
            `- id=${i.id} | ${i.kind === 'draft' ? 'crear producto' : 'editar'} "${i.product ?? '(sin nombre)'}" | campo=${i.field} | estado=${i.state}${i.missing.length ? ` | falta=${i.missing.join(',')}` : ''}`,
        )
        .join('\n')
    : '(ninguna)';
  return [
    `Negocios de esta persona: ${input.shops.join(', ') || '(ninguno)'}.`,
    `Tareas existentes (items):\n${items}`,
    input.lastAssistant ? `Último mensaje del asistente: ${input.lastAssistant.replace(/\s+/g, ' ').slice(0, 280)}` : '',
    `ÚLTIMO MENSAJE DE LA PERSONA: ${input.text.replace(/\s+/g, ' ').slice(0, 300)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * One bounded JSON call (short timeout, low token cap, no retry storm: at most the configured
 * primary + fallback model). Returns the parsed object or null. Never logs user text.
 */
async function callJson(
  system: string,
  user: string,
  maxOutputTokens: number,
  label: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<unknown | null> {
  if (!routerModelEnabled(env)) return null;
  if (!modelCallAllowed()) return null; // safe mode: Gemini is failing, use the deterministic path
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  const models = resolveChatbotModelPair({
    primaryRaw: env.PLATFORM_WA_MASTER_ROUTER_MODEL_NAME || env.CHATBOT_GEMINI_MODEL,
    fallbackRaw: env.CHATBOT_GEMINI_MODEL_FALLBACK,
  });
  const started = Date.now();
  for (const model of [models.model, models.modelFallback]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens,
            responseMimeType: 'application/json',
            thinkingConfig: buildThinkingConfigForModel(model),
          },
        }),
      });
      if (!res.ok) {
        console.warn('[wa-router] model_http', { label, model, status: res.status, ms: Date.now() - started });
        recordModelCall({ label, model, ms: Date.now() - started, tokensIn: null, tokensOut: null, ok: false, status: res.status });
        continue;
      }
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = (json.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text!.trim())
        .join('\n')
        .replace(/```(?:json)?/gi, '')
        .trim();
      let parsed: unknown = null;
      try {
        const s = text.indexOf('{');
        const e = text.lastIndexOf('}');
        parsed = s >= 0 && e > s ? JSON.parse(text.slice(s, e + 1)) : null;
      } catch {
        parsed = null;
      }
      // Measurement: tokens in/out, latency, model, validity (no user text).
      console.info('[wa-router] model_call', {
        label,
        model,
        ms: Date.now() - started,
        tokensIn: json.usageMetadata?.promptTokenCount ?? null,
        tokensOut: json.usageMetadata?.candidatesTokenCount ?? null,
        valid: parsed !== null,
      });
      recordModelCall({
        label,
        model,
        ms: Date.now() - started,
        tokensIn: json.usageMetadata?.promptTokenCount ?? null,
        tokensOut: json.usageMetadata?.candidatesTokenCount ?? null,
        ok: parsed !== null,
        status: res.status,
      });
      return parsed;
    } catch {
      recordModelCall({ label, model, ms: Date.now() - started, tokensIn: null, tokensOut: null, ok: false, status: 0 });
      /* try the fallback model */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function geminiRouterInterpret(
  input: RouterModelInput,
  env: NodeJS.ProcessEnv = process.env,
  opts: { timeoutMs?: number } = {},
): Promise<RouterModelOutput | null> {
  const parsed = await callJson(SYSTEM, buildUserPrompt(input), 260, 'interpret', env, opts.timeoutMs ?? 6_000);
  return validateModelOutput(parsed);
}

// ── Visitor (number with NO registered business) ───────────────────────────────────────────────
// The keyword brain reads "qué es esto del menu digital" as a restaurant search and "tengo una
// empanadería y quiero que me pidan por ahí" as a food search. The MODEL decides what the person
// wants (closed vocabulary); the code validates it and the existing knowledge base answers.
export const VISITOR_TOPICS = ['what_is', 'pricing', 'how_start', 'register', 'feature', 'no_app', 'coverage', 'assistant_info', 'example_menu'] as const;
export type VisitorTopic = (typeof VISITOR_TOPICS)[number];
export type VisitorKind = 'platform' | 'own_business' | 'consumer' | 'other';
export type VisitorModelOutput = {
  kind: VisitorKind;
  topic: VisitorTopic | null;
  /** A restaurant / business the person names, as written (validated by the code: literal in the text). */
  businessName: string | null;
  /** The person says (or shows) they were NOT understood: the previous answer did not address their request. */
  repair?: boolean;
  confidence: number;
};
export type VisitorModelFn = (input: { text: string; lastAssistant: string | null }) => Promise<VisitorModelOutput | null>;

const VISITOR_SET = new Set<string>(VISITOR_TOPICS);

/** Pure: validates the model JSON shape. Anything off-contract → null. */
export function validateVisitorOutput(raw: unknown): VisitorModelOutput | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind === 'platform' || r.kind === 'own_business' || r.kind === 'consumer' || r.kind === 'other' ? r.kind : null;
  if (!kind) return null;
  const conf = Number(r.confidence);
  if (!Number.isFinite(conf) || conf < 0 || conf > 1) return null;
  const topic = typeof r.topic === 'string' && VISITOR_SET.has(r.topic) ? (r.topic as VisitorTopic) : null;
  return { kind, topic, businessName: str(r.business_name, 80), repair: r.repair === true, confidence: conf };
}

const SYSTEM_VISITOR = [
  'Eres el intérprete de intención del WhatsApp de ElMenúXFA (menús digitales para restaurantes y comercios en Venezuela). La persona NO tiene negocio registrado. Entiende su ÚLTIMO mensaje (jerga, faltas de ortografía, abreviaciones, frases cortas, notas de voz transcritas).',
  'Responde SOLO JSON {"kind","topic","business_name","repair","confidence"}.',
  '- repair: true solo si la persona dice o deja ver que NO la entendieron o que tu respuesta anterior no era lo que pidió ("no entiendes", "te pregunté otra cosa", "eso no es lo que pedí"); si no, false.',
  '- kind: platform = pregunta qué es ElMenúXFA, cómo funciona, cuánto cuesta, si hay que pagar, si necesita app, en qué ciudades está, o si OTROS negocios ya usan la plataforma; own_business = habla en primera persona de SU negocio (mi arepera/empanadería/local/puesto, se llama X, quiero recibir pedidos, que mis clientes me pidan, registrar MI negocio, vender por WhatsApp); consumer = busca comida o un restaurante AJENO para pedir o ver precios como cliente; other = saludo, gracias o algo sin relación.',
  '- NO clasifiques como consumer solo porque nombra una ciudad o un tipo de comida: si dice "mi …", "para recibir pedidos", "para MI negocio" o el nombre de SU local, es own_business aunque escriba mal.',
  '- topic (solo si kind es platform u own_business): what_is | pricing | how_start | register | feature | no_app | coverage | assistant_info | example_menu.',
  '- business_name: si nombra un restaurante o SU negocio (p. ej. "Las Empanadas de Rosita"), cópialo EXACTAMENTE; si no, null. Nunca inventes.',
  '- Usa el contexto del último mensaje del asistente: si corrige ("no quiero buscar, es para mí") reinterpreta.',
  '- Si dudas entre consumer y own_business y hay primera persona de negocio, elige own_business. Solo JSON.',
].join('\n');

/**
 * Structural first-person ownership of a business (not a closed phrase list). Used to validate the
 * visitor model: a "consumer" reading is rejected when the person is clearly talking about THEIR shop.
 */
export function looksLikeOwnBusinessIntent(text: string): boolean {
  const t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (t.length < 8) return false;
  // "mi/mis …eria|negocio|local|puesto|…" or "mi X se llama"
  if (/\b(?:mi|mis)\s+(?:\w+\s+){0,3}(?:negocio|restaurante|local|puesto|emprendimiento|\w*eria)\b/.test(t)) return true;
  if (/\bmi\s+\w+.{0,40}\bse llama\b/.test(t)) return true;
  // Receiving orders / customers ordering from them
  if (/\b(?:recibir pedidos|me pidan|mis clientes|para mi negocio|para mi local|para mi)\b/.test(t) &&
      /\b(?:pedido|menu|negocio|vender|registrar|cliente|whatsapp)\b/.test(t)) return true;
  // Explicit correction away from diner search
  if (/\bno\s+(?:quiero|es)\s+(?:buscar|ver)\b/.test(t) && /\b(?:mi|negocio|yo)\b/.test(t)) return true;
  if (/\bes para mi\b|\byo quiero es para mi\b|\bpara mi negocio\b/.test(t)) return true;
  const branded = t
    .replace(/\b(?:el\s+)?menu\s*x\s*f\s*a\b/g, 'elmenuxfa')
    .replace(/\b(?:el\s+)?menu\s*xfa\b/g, 'elmenuxfa')
    .replace(/\b(?:el\s+)?menuxfa\b/g, 'elmenuxfa')
    .replace(/\b(?:el\s+)?xfa\b/g, 'elmenuxfa');
  if (/\b(formar parte|ser parte|unirme|afiliarme|registrar mi)\b/.test(branded)) return true;
  if (/\b(trabajar|colaborar) con (ustedes|elmenuxfa)\b/.test(branded)) return true;
  return false;
}

/** "¿venden a pizzerías?" / "¿alguna usa esto?" = platform adoption, not a diner food search. */
export function looksLikePlatformAdoptionAsk(text: string): boolean {
  const t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return (
    /\b(?:usan?|usa|usan esto|usa esto|usan la plataforma|trabajan con (ustedes|elmenuxfa)|venden a)\b/.test(t) &&
    /\b(?:restaurante|pizzer|areper|negocio|comercio|local|algun[oa]|conoces si)\b/.test(t)
  );
}

export async function geminiVisitorInterpret(
  input: { text: string; lastAssistant: string | null },
  env: NodeJS.ProcessEnv = process.env,
  opts: { timeoutMs?: number } = {},
): Promise<VisitorModelOutput | null> {
  const user = [
    input.lastAssistant ? `Último mensaje del asistente: ${input.lastAssistant.replace(/\s+/g, ' ').slice(0, 280)}` : '',
    `ÚLTIMO MENSAJE DE LA PERSONA: ${input.text.replace(/\s+/g, ' ').slice(0, 300)}`,
  ]
    .filter(Boolean)
    .join('\n');
  return validateVisitorOutput(await callJson(SYSTEM_VISITOR, user, 90, 'visitor', env, opts.timeoutMs ?? 5_000));
}

export type PlaceClassifyInput = { text: string; lastAssistant: string | null };
export type PlaceKind = 'place' | 'request' | 'other';
export type PlaceClassifyFn = (input: PlaceClassifyInput) => Promise<PlaceKind | null>;

/**
 * "Does this message give a place?" — asked only while the assistant is waiting for the person's
 * location and the message does not look like a short place. The model decides; the geocoder (code)
 * still validates that the place exists. null = unknown → previous behaviour.
 */
export async function geminiClassifyPlace(
  input: PlaceClassifyInput,
  env: NodeJS.ProcessEnv = process.env,
  opts: { timeoutMs?: number } = {},
): Promise<PlaceKind | null> {
  const user = [
    input.lastAssistant ? `Asistente: ${input.lastAssistant.replace(/\s+/g, ' ').slice(0, 200)}` : '',
    `Usuario: ${input.text.replace(/\s+/g, ' ').slice(0, 240)}`,
  ]
    .filter(Boolean)
    .join('\n');
  const parsed = (await callJson(SYSTEM_PLACE, user, 40, 'place', env, opts.timeoutMs ?? 4_000)) as { kind?: unknown } | null;
  return parsed && (parsed.kind === 'place' || parsed.kind === 'request' || parsed.kind === 'other') ? parsed.kind : null;
}
