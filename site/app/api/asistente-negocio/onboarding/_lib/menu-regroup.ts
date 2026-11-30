/**
 * After several menu photos are read, the AI function leaves one category per photo ("Cinnamon
 * Rolls", "Postres", "Box Qrolls", "Rolls"… for what is really "Boxes"). The model understands which
 * categories are the same kind of thing and words their names; THIS file only validates what it
 * returns (known ids, sane names, nothing lost) and turns it into moves. Fail closed: any problem →
 * the menu stays exactly as it was.
 */
import { geminiModel } from '../../_lib/gemini-nlu';
import { foldMenuName } from './onboarding';

export type RegroupDish = { id: string; nombre: string; descripcion: string };
export type RegroupCategory = { id: string; nombre: string; orden: number; dishes: RegroupDish[] };

export type RegroupPlan = {
  groups: Array<{ name: string; categoryIds: string[] }>;
  descriptions: Array<{ productId: string; descripcion: string }>;
};

const NAME_MAX = 40;
const DESC_MAX = 160;

function cleanName(raw: unknown): string | null {
  const s = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length < 2 || s.length > NAME_MAX) return null;
  if (/[<>{}]|https?:|www\./i.test(s)) return null;
  return s;
}

/** Keeps only what is safe. Every category ends up in exactly one group; unknown ids are dropped. */
export function validateRegroup(raw: unknown, cats: RegroupCategory[]): RegroupPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as { groups?: unknown; descriptions?: unknown };
  if (!Array.isArray(obj.groups)) return null;
  const known = new Map(cats.map((c) => [c.id, c]));
  const used = new Set<string>();
  const groups: RegroupPlan['groups'] = [];
  for (const g of obj.groups) {
    if (!g || typeof g !== 'object') continue;
    const name = cleanName((g as { name?: unknown }).name);
    const ids = (g as { categoryIds?: unknown }).categoryIds;
    if (!name || !Array.isArray(ids)) continue;
    const ok = ids.map(String).filter((id) => known.has(id) && !used.has(id));
    const unique = [...new Set(ok)];
    if (!unique.length) continue;
    unique.forEach((id) => used.add(id));
    groups.push({ name, categoryIds: unique });
  }
  // Whatever the model forgot keeps its own category and name.
  for (const c of cats) {
    if (!used.has(c.id)) groups.push({ name: c.nombre, categoryIds: [c.id] });
  }
  const dishIds = new Set(cats.flatMap((c) => c.dishes.map((d) => d.id)));
  const descriptions: RegroupPlan['descriptions'] = [];
  if (Array.isArray(obj.descriptions)) {
    for (const d of obj.descriptions) {
      if (!d || typeof d !== 'object') continue;
      const id = String((d as { productId?: unknown }).productId ?? '');
      const text = String((d as { descripcion?: unknown }).descripcion ?? '').replace(/\s+/g, ' ').trim();
      if (!dishIds.has(id) || text.length < 3 || text.length > DESC_MAX || /[<>{}]|https?:/i.test(text)) continue;
      descriptions.push({ productId: id, descripcion: text });
    }
  }
  return { groups, descriptions };
}

export type RegroupMoves = {
  /** Category that survives for each merged group (renamed when `rename` is set). */
  keep: Array<{ categoryId: string; rename: string | null; orden: number }>;
  moves: Array<{ productIds: string[]; toCategoryId: string }>;
  deleteCategoryIds: string[];
};

/**
 * @param existingNames other categories of the shop (not part of this regroup): a group named like
 *   one of them is merged into it instead of creating a duplicate name.
 */
export function planRegroupMoves(
  cats: RegroupCategory[],
  plan: RegroupPlan,
  existingNames: Array<{ id: string; nombre: string; orden: number }> = [],
): RegroupMoves {
  const byId = new Map(cats.map((c) => [c.id, c]));
  const out: RegroupMoves = { keep: [], moves: [], deleteCategoryIds: [] };
  for (const g of plan.groups) {
    const members = g.categoryIds.map((id) => byId.get(id)!).filter(Boolean);
    if (members.length < 2) continue; // a lone category is left exactly as the reader named it
    const ordered = [...members].sort((a, b) => a.orden - b.orden);
    const key = foldMenuName(g.name);
    const sameName = ordered.find((c) => foldMenuName(c.nombre) === key);
    const outside = existingNames.find((c) => foldMenuName(c.nombre) === key);
    const target = outside ? { id: outside.id, orden: outside.orden } : sameName ?? ordered[0]!;
    const rename = outside || sameName ? null : g.name;
    out.keep.push({ categoryId: target.id, rename, orden: Math.min(...ordered.map((c) => c.orden), target.orden) });
    for (const c of ordered) {
      if (c.id === target.id) continue;
      if (c.dishes.length) out.moves.push({ productIds: c.dishes.map((d) => d.id), toCategoryId: target.id });
      out.deleteCategoryIds.push(c.id);
    }
  }
  return out;
}

const SYSTEM = [
  'Eres un organizador de menús de comida para negocios venezolanos.',
  'Recibes las categorías que una IA creó al leer varias fotos (casi una por foto, por eso quedan desordenadas) con sus platos.',
  'Tu trabajo: (1) juntar en UNA categoría las que son claramente el mismo tipo de producto, con un nombre corto, natural y en español (ej. "Boxes", "Bebidas", "Postres"); (2) traducir al español, en máximo 140 caracteres, las descripciones que estén en otro idioma.',
  'Reglas: no inventes platos, precios ni ingredientes que no estén en el texto. Si el negocio ya separa a propósito niveles o tamaños con nombre propio (ej. "Roll clásico", "Roll especial"), déjalos separados. Las cajas, combos, paquetes o promociones que agrupan varios productos van en su propia categoría ("Boxes", "Combos"), aparte de los productos individuales; los postres o bebidas sueltos también van aparte de la comida. Si dudas, deja la categoría sola con su mismo nombre. Cada categoría debe aparecer en un solo grupo.',
  'Responde SOLO JSON: {"groups":[{"name":"...","categoryIds":["c1","c2"]}],"descriptions":[{"productId":"p3","descripcion":"..."}]}. "descriptions" solo incluye las que cambias.',
].join('\n');

export type RegroupModelCall = (system: string, user: string) => Promise<string | null>;

async function callGemini(system: string, user: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string | null> {
  const apiKey = (env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  const model = geminiModel(env);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 900, responseMimeType: 'application/json' },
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

/** One bounded model call (short timeout, small output). Returns null on any failure. */
export async function regroupWithModel(
  cats: RegroupCategory[],
  opts: { env?: NodeJS.ProcessEnv; call?: RegroupModelCall; timeoutMs?: number } = {},
): Promise<RegroupPlan | null> {
  if (cats.length < 3) return null;
  // Short ids keep the prompt small and give the model nothing to mistype.
  const cid = new Map(cats.map((c, i) => [`c${i + 1}`, c.id]));
  const pid = new Map<string, string>();
  const catKey = new Map(cats.map((c, i) => [c.id, `c${i + 1}`]));
  let n = 0;
  const view = cats.map((c) => ({
    id: catKey.get(c.id)!,
    nombre: c.nombre,
    platos: c.dishes.slice(0, 12).map((d) => {
      const k = `p${++n}`;
      pid.set(k, d.id);
      return { id: k, nombre: d.nombre, descripcion: d.descripcion.slice(0, 200) };
    }),
  }));
  const user = `Categorías actuales:\n${JSON.stringify(view)}`;
  const env = opts.env ?? process.env;
  const raw = await (opts.call ? opts.call(SYSTEM, user) : callGemini(SYSTEM, user, env, opts.timeoutMs ?? 12_000));
  if (!raw) return null;
  const parsed = parseJson(raw) as { groups?: Array<{ name?: unknown; categoryIds?: unknown }>; descriptions?: Array<{ productId?: unknown; descripcion?: unknown }> } | null;
  if (!parsed) return null;
  // Translate the short ids back to real ones before validating.
  const mapped = {
    groups: (parsed.groups || []).map((g) => ({
      name: g?.name,
      categoryIds: Array.isArray(g?.categoryIds) ? g.categoryIds.map((k) => cid.get(String(k)) ?? '') : [],
    })),
    descriptions: (parsed.descriptions || []).map((d) => ({ productId: pid.get(String(d?.productId)) ?? '', descripcion: d?.descripcion })),
  };
  return validateRegroup(mapped, cats);
}
