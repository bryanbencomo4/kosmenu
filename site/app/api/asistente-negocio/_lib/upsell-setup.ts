/**
 * "Ventas sugeridas" (pre-checkout upsell): before paying, the customer sees extras of the right
 * kind (bebida / postre / acompañamiento / otro). Which category is which kind is a question of
 * meaning, so the model answers it; this file only validates the answer (known ids, known kinds)
 * and builds the same `upsell_config.pre_checkout` the app's panel writes. Fail closed: no answer
 * from the model means only the kinds the shop already set.
 */
import {
  PRE_CHECKOUT_UPSELL_KINDS,
  parseCategoryUpsellKind,
  parsePreCheckoutUpsell,
  type PreCheckoutUpsellConfig,
  type PreCheckoutUpsellKind,
} from '../../../_lib/pre-checkout-upsell';
import { geminiModel, isBusinessGeminiEnabled } from './gemini-nlu';

export type UpsellCategory = {
  id: string;
  nombre: string;
  /** Existing kind set in the panel (categorias.rol), if any. */
  rol?: unknown;
  dishes: string[];
};

export const UPSELL_KIND_LABEL: Record<PreCheckoutUpsellKind, string> = {
  bebida: 'Bebidas',
  postre: 'Postres',
  acompanamiento: 'Complementos',
  otro: 'Extras',
};

export type UpsellModelCall = (system: string, user: string) => Promise<string | null>;

const SYSTEM = [
  'Eres un asistente que organiza las "ventas sugeridas" de un menú de comida (español, Venezuela).',
  'Recibes las categorías del menú con algunos platos. Para CADA categoría di qué clase de producto es para sugerirla como adicional al pagar:',
  '"bebida" (jugos, refrescos, café), "postre" (dulces sueltos), "acompanamiento" (papas, salsas, adicionales pequeños), "otro" (cajas, combos o extras que se pueden sumar a un pedido), o "principal" (lo que el cliente ya pide a propósito como plato fuerte; no se sugiere).',
  'Si dudas entre "principal" y un extra, usa "principal". No inventes categorías.',
  'Responde SOLO JSON: {"categories":[{"id":"c1","tipo":"otro"}]}.',
].join('\n');

async function callGemini(system: string, user: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string | null> {
  if (!isBusinessGeminiEnabled(env)) return null;
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel(env))}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 500, responseMimeType: 'application/json' },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n').trim();
    return text || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text: string): unknown {
  const t = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  try {
    return JSON.parse(fence ? fence[1]! : t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(t.slice(a, b + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/** Only known ids and known kinds survive; "principal" and anything else means "not suggested". */
export function validateUpsellKinds(raw: unknown, cats: UpsellCategory[]): Map<string, PreCheckoutUpsellKind> {
  const out = new Map<string, PreCheckoutUpsellKind>();
  const ids = new Set(cats.map((c) => c.id));
  const list = raw && typeof raw === 'object' ? (raw as { categories?: unknown }).categories : null;
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = String((item as { id?: unknown }).id ?? '');
    const kind = parseCategoryUpsellKind((item as { tipo?: unknown }).tipo);
    if (ids.has(id) && kind) out.set(id, kind);
  }
  return out;
}

/** Kind of each category: what the shop already set wins; the model decides the rest. */
export async function classifyUpsellCategories(
  cats: UpsellCategory[],
  opts: { env?: NodeJS.ProcessEnv; call?: UpsellModelCall; timeoutMs?: number } = {},
): Promise<Map<string, PreCheckoutUpsellKind>> {
  const result = new Map<string, PreCheckoutUpsellKind>();
  const pending: UpsellCategory[] = [];
  for (const c of cats) {
    const own = parseCategoryUpsellKind(c.rol);
    if (own) result.set(c.id, own);
    else pending.push(c);
  }
  if (!pending.length) return result;

  const short = new Map(pending.map((c, i) => [`c${i + 1}`, c.id]));
  const view = pending.map((c, i) => ({ id: `c${i + 1}`, nombre: c.nombre, platos: c.dishes.slice(0, 8) }));
  const user = `Categorías:\n${JSON.stringify(view)}`;
  const raw = await (opts.call
    ? opts.call(SYSTEM, user)
    : callGemini(SYSTEM, user, opts.env ?? process.env, opts.timeoutMs ?? 10_000));
  if (!raw) return result;
  const parsed = parseJson(raw) as { categories?: Array<{ id?: unknown; tipo?: unknown }> } | null;
  if (!parsed || !Array.isArray(parsed.categories)) return result;
  const mapped = {
    categories: parsed.categories.map((c) => ({ id: short.get(String(c?.id)) ?? '', tipo: c?.tipo })),
  };
  for (const [id, kind] of validateUpsellKinds(mapped, pending)) result.set(id, kind);
  return result;
}

/** The `pre_checkout` block the app's panel writes (same shape), merged over what exists. */
export function buildPreCheckoutConfig(
  existing: unknown,
  kinds: Map<string, PreCheckoutUpsellKind>,
  enabled: boolean,
): PreCheckoutUpsellConfig {
  const prev = parsePreCheckoutUpsell(existing);
  const byId = new Map(prev.categorias.map((c) => [c.id, c.tipo]));
  for (const [id, kind] of kinds) byId.set(id, kind);
  const categorias = [...byId].map(([id, tipo]) => ({ id, tipo }));
  const present = new Set(categorias.map((c) => c.tipo));
  const tipos = PRE_CHECKOUT_UPSELL_KINDS.filter((k) => present.has(k));
  return {
    activo: enabled,
    tipos: tipos.length ? [...tipos] : prev.tipos,
    max_productos: prev.max_productos,
    reglas: prev.reglas,
    categorias,
  };
}

export function mergeUpsellConfig(existing: unknown, config: PreCheckoutUpsellConfig): Record<string, unknown> {
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? ({ ...(existing as Record<string, unknown>) } as Record<string, unknown>)
      : {};
  base.pre_checkout = config;
  base.upselling = config.activo;
  return base;
}
