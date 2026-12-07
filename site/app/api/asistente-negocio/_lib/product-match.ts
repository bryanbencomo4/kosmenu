import { foldText } from './intents';

export type ProductRow = {
  id: unknown;
  nombre: unknown;
  precio?: unknown;
  disponible?: unknown;
  imagen_url?: unknown;
  categoria_id?: unknown;
  descripcion?: unknown;
  opciones_menu?: unknown;
};

export type ProductMatchResult =
  | { status: 'exact'; product: ProductRow }
  | { status: 'ambiguous'; candidates: ProductRow[] }
  | { status: 'none' };

const NOISE =
  /\b(cambia(r)?|actualiza(r)?|modifica(r)?|pon(er)?|deja(r)?|marca(r)?|activa(r)?|desactiva(r)?|agota(r)?|agotada|agotado|disponible|ocultar|oculta|habilita(r)?|reactiva(r)?|precio|cuanto|cuesta|vale|sale|cual|cuale|es|esta|está|en|me|dime|decir|saber|consult\w*|a|de|la|el|los|las|un|una|como|otra?\s+vez|producto|plato|item|foto|imagen)\b/gi;

/** Strip admin verbs so the remaining tokens look like a product name. */
export function extractProductHint(raw?: string): string {
  if (!raw) return '';
  return foldText(raw)
    .replace(NOISE, ' ')
    .replace(/\$?\d+(?:[.,]\d{1,2})?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Safe product resolution — never silently substitutes an unrelated product.
 * Prefer exact / full-name containment; if several match, ask the merchant.
 */
const STOP = new Set([
  'de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'y', 'con', 'para', 'por', 'en', 'que',
  'quiero', 'ahora', 'esa', 'ese', 'esta', 'este', 'mi', 'tu', 'es', 'son', 'al', 'lo', 'le',
]);

/** "Agua 1 Lt." / "agua 1L" / "AGUA 1 litro" → ["agua","1l"]. */
function nameTokens(raw: string): string[] {
  const t = foldText(raw)
    .replace(/(\d+)\s*(?:litros?|lts?|lt|l)\b/g, '$1l')
    .replace(/(\d+)\s*(?:mililitros?|ml)\b/g, '$1ml')
    .replace(/(\d+)\s*(?:gramos?|grs?|gr|g)\b/g, '$1g')
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();
  return t
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
}

/** Words that never name a dish: requests, questions and the action itself. */
const GENERIC_WORDS = new Set([
  'puedo', 'puede', 'podemo', 'podria', 'podrias', 'podes', 'posible', 'se', 'me', 'te', 'le', 'les',
  'quisiera', 'necesito', 'deseo', 'gustaria', 'como', 'hago', 'hacer', 'hay', 'forma', 'manera', 'ayuda',
  'ayudame', 'ayudas', 'favor', 'porfa', 'porfavor', 'hola', 'buenas', 'ok', 'si', 'no', 'o', 'ya', 'solo',
  'tambien', 'cual', 'cuale', 'algun', 'alguno', 'alguna', 'uno', 'otro', 'otra', 'mis', 'todo', 'toda',
  'esto', 'eso', 'aqui', 'hoy', 'dime', 'tengo', 'tiene', 'cosa', 'sera', 'seria', 'bien', 'menu', 'carta',
  'producto', 'plato', 'item', 'articulo', 'precio', 'valor', 'costo', 'monto', 'nombre', 'descripcion',
  'categoria', 'foto', 'imagen', 'imagene', 'descripcione', 'nuevo', 'nueva', 'disponible', 'agotado', 'agotada', 'oculto',
  'poner', 'ponle', 'ponerle', 'pon', 'subir', 'sube', 'subele', 'subirle', 'bajar', 'baja', 'bajale', 'bajarle',
  'cuanto', 'cuesta', 'vale', 'sale', 'consultar', 'consultalo', 'consultarlo',
]);
const GENERIC_VERB = /^(cambi|modific|actualiz|edit|elimin|borr|quit|agot|activ|desactiv|ocult|habilit|deshabilit|marc|dej|renombr)/;

/**
 * Words of the message that could be (part of) a dish name. Empty means the person did not name a
 * product at all ("¿puedo cambiar el precio?"), so the assistant must ask which one instead of
 * reporting it as not found.
 */
export function productNameWords(raw?: string): string[] {
  if (!raw) return [];
  return nameTokens(extractProductHint(raw)).filter(
    (w) => w.length >= 2 && !STOP.has(w) && !GENERIC_WORDS.has(w) && !GENERIC_VERB.test(w),
  );
}

export const NO_PRODUCTS_TEXT =
  'Todavía no tienes platos en tu menú 📋\n\nMándame una foto de tu carta o dime “quiero agregar un plato” y lo armamos aquí mismo.';

/**
 * When no product matched: if the person never named one, just ask which (it is not an error);
 * if they named something that is not on the menu, say what was searched and ask again.
 */
export function whichProductText(question: string, hint?: string): string {
  const words = productNameWords(hint);
  if (!words.length) return question;
  return `No encontré “${words.join(' ')}” en tu menú 🙈\n\n${question}`;
}

/** Tappable product chips for "which product?" questions. */
export function productChips(products: ProductRow[], limit = 8) {
  return products.slice(0, limit).map((p) => ({
    id: String(p.id),
    nombre: String(p.nombre || ''),
    precio: p.precio,
    disponible: typeof p.disponible === 'boolean' ? p.disponible : null,
  }));
}

/** True when a and b differ by a single insertion/deletion/substitution. */
function editDistance1(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diff = 0;
    for (let i = 0; i < la; i++) if (a[i] !== b[i] && ++diff > 1) return false;
    return diff === 1;
  }
  const [shorter, longer] = la < lb ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
      continue;
    }
    if (skipped) return false;
    skipped = true;
    j++;
  }
  return true;
}

function productHaystackTokens(p: ProductRow): string[] {
  const name = nameTokens(String(p.nombre || ''));
  const desc = nameTokens(String(p.descripcion || ''));
  return [...new Set([...name, ...desc])];
}

/** “la/el/esa/ese de(l) maíz” → ingredient token used as a weak nickname. */
export function nicknameIngredientToken(raw?: string): string | null {
  if (!raw) return null;
  const t = foldText(raw);
  const m = t.match(/\b(?:el|la|esa|ese)\s+de(?:l)?\s+([a-z0-9áéíóúüñ]{3,40})\b/);
  if (!m?.[1]) return null;
  return nameTokens(m[1]).filter((w) => !STOP.has(w) && !GENERIC_WORDS.has(w))[0] || null;
}

function tokenHitsProduct(p: ProductRow, token: string): boolean {
  return productHaystackTokens(p).some(
    (n) =>
      n === token ||
      (token.length >= 3 && n.startsWith(token)) ||
      (n.length >= 4 && token.startsWith(n)) ||
      (token.length >= 4 && n.length >= 4 && editDistance1(token, n)),
  );
}

/**
 * Ingredient nicknames are weak: never assert a multi-word dish from a single token
 * when another product also mentions it (or when the name is itself a compound).
 */
function softenIngredientNickname(
  products: ProductRow[],
  hint: string | undefined,
  result: ProductMatchResult,
): ProductMatchResult {
  const token = nicknameIngredientToken(hint);
  if (!token || result.status === 'none') return result;
  // "La del agua 1 lt" already names size/unit — keep the precise match.
  const extras = nameTokens(extractProductHint(hint))
    .filter((w) => w !== token && !STOP.has(w) && !GENERIC_WORDS.has(w));
  if (extras.length > 0) return result;
  const hits = products.filter((p) => tokenHitsProduct(p, token));
  if (hits.length >= 2) {
    return { status: 'ambiguous', candidates: hits.slice(0, 6) };
  }
  if (result.status === 'exact') {
    const nombre = String(result.product.nombre || '');
    const nameWords = nameTokens(nombre).filter((w) => !STOP.has(w) && w.length >= 2);
    // Ingredient-list names ("Jamón, Queso y Maíz") matched only via one topping → ask.
    if (nameWords.length >= 3 && /\by\b/i.test(foldText(nombre))) {
      return { status: 'ambiguous', candidates: [result.product] };
    }
  }
  return result;
}

function fuzzyMatch(products: ProductRow[], raw: string): ProductMatchResult | null {
  const stripped = raw
    .replace(NOISE, ' ')
    .replace(/\b(esa|ese|esta|este|aquel|esa del|ese del|del|de la)\b/gi, ' ');
  const base = nameTokens(stripped).filter((w) => !STOP.has(w) && !GENERIC_WORDS.has(w));
  if (!base.length) return null;
  const attempts = [base, base.filter((w) => !/^\d/.test(w))].filter(
    (a, i) => a.length > 0 && (i === 0 || a.length !== base.length),
  );
  for (const hint of attempts) {
    const scored: Array<{ p: ProductRow; score: number }> = [];
    for (const p of products) {
      const nt = productHaystackTokens(p);
      if (!nt.length) continue;
      const ok = hint.every((h) =>
        nt.some(
          (n) =>
            n === h ||
            (h.length >= 3 && n.startsWith(h)) ||
            (n.length >= 4 && h.startsWith(n)) ||
            (h.length >= 4 && n.length >= 4 && editDistance1(h, n)),
        ),
      );
      if (!ok) continue;
      scored.push({ p, score: 50 + Math.round((50 * hint.length) / nt.length) });
    }
    if (!scored.length) continue;
    scored.sort((a, b) => b.score - a.score);
    const top = scored[0]!.score;
    const group = scored.filter((s) => s.score >= top - 1).map((s) => s.p);
    if (group.length === 1) return { status: 'exact', product: group[0]! };
    return { status: 'ambiguous', candidates: group.slice(0, 6) };
  }
  return null;
}

export function resolveProductMatch(
  products: ProductRow[],
  hint?: string,
): ProductMatchResult {
  if (!products.length) return { status: 'none' };
  let result: ProductMatchResult = { status: 'none' };
  if (hint) {
    const fuzzy = fuzzyMatch(products, hint);
    if (fuzzy) result = fuzzy;
  }
  if (result.status === 'none') {
    const cleaned = extractProductHint(hint);
    if (!cleaned || cleaned.length < 2) return { status: 'none' };

    const scored: Array<{ p: ProductRow; score: number }> = [];
    for (const p of products) {
      const name = foldText(String(p.nombre || ''));
      const descFold = foldText(String(p.descripcion || ''));
      if (!name && !descFold) continue;
      if (name === cleaned) {
        scored.push({ p, score: 100 });
        continue;
      }
      // Utterance contains the full product name (longest wins later).
      if (cleaned.includes(name) && name.length >= 3) {
        scored.push({ p, score: 80 + Math.min(15, name.length) });
        continue;
      }
      // Product name starts with / equals the cleaned hint.
      if (name.startsWith(cleaned) && cleaned.length >= 3) {
        scored.push({ p, score: 70 + Math.min(10, cleaned.length) });
        continue;
      }
      // Hint is a substantial unique token of the name (whole word, ≥4 chars).
      const words = name.split(/\s+/).filter((w) => w.length >= 4);
      if (words.some((w) => w === cleaned)) {
        scored.push({ p, score: 60 });
        continue;
      }
      // Nickname via description / stem ("esa del queso", "el ahumado ese").
      const hintWords = cleaned.split(/\s+/).filter((w) => w.length >= 3);
      if (hintWords.length > 0) {
        const hay = `${name} ${descFold}`;
        const hit = hintWords.filter(
          (w) =>
            hay.includes(w) ||
            words.some((nw) => nw.startsWith(w) || w.startsWith(nw)) ||
            descFold.split(/\s+/).some((dw) => dw.length >= 4 && (dw === w || dw.startsWith(w))),
        );
        if (hit.length >= 1 && hit.length >= Math.min(hintWords.length, 2)) {
          scored.push({ p, score: 55 + hit.length * 5 });
        }
      }
    }

    if (!scored.length) return { status: 'none' };
    scored.sort((a, b) => b.score - a.score);
    const top = scored[0]!.score;
    const topGroup = scored.filter((s) => s.score >= top - 5).map((s) => s.p);
    // Dedupe by id
    const seen = new Set<string>();
    const unique = topGroup.filter((p) => {
      const id = String(p.id);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    result =
      unique.length === 1
        ? { status: 'exact', product: unique[0]! }
        : { status: 'ambiguous', candidates: unique.slice(0, 6) };
  }
  return softenIngredientNickname(products, hint, result);
}

export function resolveShopByName<T extends { nombre: string }>(
  shops: T[],
  rawHint: string,
): T | null {
  const folded = foldText(rawHint);
  const cleaned = folded
    .replace(
      /^(usar|seleccionar|elegir|cambiar(\s+(a|al|de))?|seguir\s+con|negocio|local|comercio|tienda)\s+/g,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  const exact = shops.find((s) => foldText(s.nombre) === cleaned);
  if (exact) return exact;

  const hits = shops.filter((s) => {
    const n = foldText(s.nombre);
    return n.includes(cleaned) || cleaned.includes(n);
  });
  if (hits.length === 1) return hits[0]!;
  // Prefer longest name contained in hint
  const contained = shops
    .filter((s) => cleaned.includes(foldText(s.nombre)))
    .sort((a, b) => foldText(b.nombre).length - foldText(a.nombre).length);
  if (contained.length === 1) return contained[0]!;
  if (contained.length > 1 && foldText(contained[0]!.nombre) !== foldText(contained[1]!.nombre)) {
    // Unique longest containment
    if (
      foldText(contained[0]!.nombre).length > foldText(contained[1]!.nombre).length
    ) {
      return contained[0]!;
    }
  }
  return null;
}
