/**
 * Turn interpretation for the router: WHAT does this person want right now, regardless of the
 * channel? Pure rules first (cheap, deterministic, tested); the model is consulted only on
 * ambiguous turns of a merchant with a live work item, and its answer is validated against real
 * state before it is used (it cannot invent an edit, a product or a value).
 *
 * Output is a closed vocabulary (`Interpretation`); executing it is the brain's job.
 */

import { CONSUMER_FLAVOURED, detectMerchantVoice, inferMerchantDomain } from '../brain/stance';
import { fold, type TopicResult } from '../brain/topics';
import type { WaMasterWorkItem } from '../types';
import { mentionsRestaurant } from '../brain/task';
import type { RouterModelFn, RouterModelOutput } from './gemini-interpret';
import { anyLiveItem, findItemByMention, pruneWorkItems } from './work-items';

export type EditAction = 'none' | 'start' | 'continue' | 'cancel' | 'resume';
export type TurnMode = 'merchant' | 'consumer' | 'unclear';

export type Interpretation = {
  mode: TurnMode;
  editAction: EditAction;
  /** `start` of a create-product draft instead of an edit. */
  draft: boolean;
  field: string | null;
  productHint: string | null;
  /** A value the person literally wrote (e.g. "8"). Never inferred. */
  value: string | null;
  /** Work item the action refers to (continue / resume / cancel). */
  itemId: string | null;
  source: 'rules' | 'model';
  /** Merchant domain the model recognised (also when there is no task to start). */
  domain: string | null;
  /** change = wants to modify; view = only consult; howto = asks how it is done (model output, closed vocabulary). */
  ask?: 'change' | 'view' | 'howto';
  /** A business the person named (validated: literally in the message). */
  targetBusiness: string | null;
  /** That named business is NOT one of this number's businesses (code-validated). */
  foreignBusiness: boolean;
  /** Too vague to act on: the brain asks instead of guessing. */
  clarify: boolean;
  /** Only thanks / a farewell: answer politely, change nothing. */
  closing?: boolean;
  /** The model read that the person says they were NOT understood (the previous answer missed the point). */
  repair?: boolean;
};

export type InterpretInput = {
  text: string;
  /** Names of the businesses linked to this number (entity validation). */
  shopNames?: string[];
  hasShops: boolean;
  inOwnerThread: boolean;
  items: WaMasterWorkItem[] | undefined;
  nowMs: number;
  tr: TopicResult;
  lastAssistant?: string | null;
};

const CANCEL =
  /\b(olvida(lo|la|r)?( eso| lo de| el cambio)?|cancela(r|lo|la)?( eso| el cambio| la edicion| la tarea| lo anterior)?|deja(lo|la)? asi|deja eso|ya no (quiero )?(cambiar|editar|agregar|crear)|mejor no( lo cambies)?|no (lo )?cambies( nada)?)\b/;
const NOT_A_TASK_CANCEL = /\b(pedido|orden|reserva|suscripcion|plan|cuenta)\b/;
const RESUME =
  /\b(volvamos|volver|retomemos|retomar|sigamos|seguimos|continuemos|continuar|regresemos|regresar|vuelve)\b.{0,50}\b(precio|cambio|edicion|producto|menu|eso|tarea|lo de|lo del|con lo)\b|\b(lo del|lo de la|lo de el) (precio|producto|cambio)\b/;
const PRONOUN_EDIT =
  /\b(cambiale|cambiarle|ponle|ponerle|subele|subirle|bajale|bajarle|actualizale|modificale|editale|agotale|activale|desactivale|ocultale|quitale|dejale|dejalo|dejala)\b/;
const THE_PRICE = /\b(el|su) precio\b/;
const BARE_VALUE = /^(a |en |por |de )?\$?\s?\d+(?:[.,]\d{1,2})?\s?(usd|dolares?|\$|bs|pesos|cop)?\.?$/;
const PRICE_PHRASE = /\b(que cueste|cuesta|queda en|dejalo en|ponlo en|ponla en|nuevo precio|precio nuevo|a \$?\d)/;
const EDIT_VERB =
  /\b(agrega\w*|anade|anadir|crea\w*|cambia\w*|actualiza\w*|modifica\w*|edita\w*|sube|baja|subele|bajale|agota\w*|desactiva\w*|activa\w*|oculta\w*|pon|poner|ponle|quita\w*|elimina\w*)\b/;
const CREATE_VERB = /\b(agrega\w*|anade|anadir|crea\w*|nuevo producto|producto nuevo)\b/;
const PRICE_NUM = /(\d+(?:[.,]\d{1,2})?)/;

const HINT_STRIP =
  /\b(cambiale|cambiarle|ponle|ponerle|subele|bajale|actualizale|modificale|editale|agotale|activale|desactivale|ocultale|quitale|dejale|dejalo|dejala|cambia\w*|actualiza\w*|modifica\w*|edita\w*|agrega\w*|anade|anadir|crea\w*|quita\w*|elimina\w*|agota\w*|activa\w*|desactiva\w*|oculta\w*|sube|baja|pon|poner|precio|precios|producto|productos|plato|item|menu|carta|nuevo|nueva|ahora|quiero|necesito|favor|porfa|porfavor|por|para|en|que|cuesta|cueste|dolares|dolar|usd|bs|pesos|cop|mi|mis|al|del|de|la|el|los|las|un|una|a|y|con|me|lo|le|se|es|esta|este|ese|esa|otro|otra|hoy|ya|ok|si|oye|hola|buenas)\b/g;

function numberIn(text: string): string | null {
  const m = fold(text).match(PRICE_NUM);
  if (!m) return null;
  const n = Number(m[1]!.replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return null;
  return String(n);
}

/** What the merchant called the product, only from words they wrote. Empty when they named none. */
export function extractHint(text: string): string | null {
  const t = fold(text)
    .replace(/\$?\s?\d+(?:[.,]\d{1,2})?/g, ' ')
    .replace(HINT_STRIP, ' ')
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length < 3) return null;
  const words = t.split(' ').filter((w) => w.length >= 2).slice(0, 5);
  const out = words.join(' ').trim();
  return out.length >= 3 ? out : null;
}

const EDITABLE_FIELDS = new Set(['price', 'product', 'availability', 'photo', 'category']);

export function interpretRules(input: InterpretInput): Interpretation {
  const t = fold(input.text);
  const base: Interpretation = {
    mode: 'unclear',
    editAction: 'none',
    draft: false,
    field: null,
    productHint: null,
    value: null,
    itemId: null,
    source: 'rules',
    domain: null,
    targetBusiness: null,
    foreignBusiness: false,
    clarify: false,
  };
  const items = pruneWorkItems(input.items, input.nowMs);
  const live = anyLiveItem(items, input.nowMs);
  const merchantVoice = detectMerchantVoice(input.text, input.hasShops, input.inOwnerThread || Boolean(live));
  const consumerish = !merchantVoice && CONSUMER_FLAVOURED.has(input.tr.topic) && input.tr.topic !== 'unknown';
  base.mode = merchantVoice ? 'merchant' : consumerish ? 'consumer' : 'unclear';

  if (!input.hasShops) return base; // no registered business: nothing to manage, the router stays out of the way

  // 1. Explicit cancel of the open task.
  if (live && CANCEL.test(t) && !NOT_A_TASK_CANCEL.test(t)) {
    return { ...base, mode: 'merchant', editAction: 'cancel', itemId: live.id, field: live.field, productHint: live.productHint };
  }

  // 2. Come back to a task (by name, or the open / most recent one).
  const mentioned = findItemByMention(items, input.text, input.nowMs);
  if (items.length && (RESUME.test(t) || (mentioned && merchantVoice && !EDIT_VERB.test(t)))) {
    const target = mentioned ?? live ?? items[0] ?? null;
    if (target) {
      return {
        ...base,
        mode: 'merchant',
        editAction: 'resume',
        itemId: target.id,
        field: target.field,
        productHint: target.productHint,
        draft: target.kind === 'draft',
      };
    }
  }

  // 3. Names a product + an edit verb: a NEW task (the old one is parked, not lost).
  const hint = extractHint(input.text);
  const field = inferMerchantDomain(input.text);
  if (merchantVoice && EDIT_VERB.test(t) && hint && EDITABLE_FIELDS.has(field)) {
    const mentionsLive = live?.productHint && fold(live.productHint).includes(hint);
    if (!mentionsLive) {
      const draft = CREATE_VERB.test(t);
      return {
        ...base,
        mode: 'merchant',
        editAction: 'start',
        draft,
        field: draft ? 'product' : field,
        productHint: hint,
        value: numberIn(input.text),
      };
    }
  }

  // 4. Follows the open task without naming the product ("cámbiale el precio", "a 8", "ese mismo").
  if (live && !consumerish) {
    const followsTask =
      PRONOUN_EDIT.test(t) || BARE_VALUE.test(t) || PRICE_PHRASE.test(t) || (THE_PRICE.test(t) && !hint) || (mentioned && EDIT_VERB.test(t));
    if (followsTask) {
      return {
        ...base,
        mode: 'merchant',
        editAction: 'continue',
        draft: live.kind === 'draft',
        field: live.field,
        productHint: live.productHint,
        itemId: live.id,
        value: numberIn(input.text),
      };
    }
  }
  return base;
}

const CATALOG_DOMAINS = new Set(['price', 'product', 'availability', 'photo', 'category', 'promo']);
const GENERIC_BUSINESS = /\b(mi|mis|nuestro|nuestra|nuestros|nuestras|tu|su)\b/;
const MODEL_MIN_CONFIDENCE = 0.7;
const MODEL_CANCEL_CONFIDENCE = 0.85;

/** A number the person really wrote: the model's value must appear in the message text. */
function literalValue(text: string, raw: string | null): string | null {
  if (!raw) return null;
  const n = numberIn(raw);
  if (n == null) return null;
  const hay = fold(text).replace(/(\d),(\d)/g, '$1.$2');
  const want = raw.trim().replace(',', '.');
  return hay.includes(want) || hay.includes(n) ? n : null;
}

/** Same product by name: one contains the other, or they share a distinctive word. */
function sameProduct(a: string, b: string): boolean {
  const x = fold(a).trim();
  const y = fold(b).trim();
  if (!x || !y) return true;
  if (x.includes(y) || y.includes(x)) return true;
  const wx = x.split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4);
  const wy = y.split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4);
  return wx.some((w) => wy.some((v) => v.startsWith(w.slice(0, 5)) || w.startsWith(v.slice(0, 5))));
}

/** A name the person really wrote (the model must copy it, not invent it). */
function literalName(text: string, raw: string | null): string | null {
  if (!raw) return null;
  const f = fold(raw).trim();
  if (f.length < 3) return null;
  return fold(text).includes(f) ? raw.trim() : null;
}

/**
 * The MODEL understands; the CODE validates. Every field it returns is checked against real
 * state: item ids must exist, values and names must literally appear in the message, a named
 * business must be one of this number's businesses, cancelling needs high confidence. Whatever
 * does not validate is dropped (→ the deterministic rules decide), so the model can never invent a
 * task, a product, a value or a business.
 */
function applyModelOutput(
  out: RouterModelOutput,
  input: InterpretInput,
  items: WaMasterWorkItem[],
  rules: Interpretation,
): Interpretation | null {
  if (out.confidence < MODEL_MIN_CONFIDENCE) return null;
  // Thanks / farewell / acknowledgement never changes a task, whatever else the model said.
  if (out.closing) return { ...rules, source: 'model', mode: rules.mode, editAction: 'none', itemId: null, value: null, draft: false, productHint: null, field: null, closing: true };
  const shopNames = input.shopNames ?? [];
  const live = anyLiveItem(items, input.nowMs);
  const value = literalValue(input.text, out.value);
  const tb = literalName(input.text, out.targetBusiness);
  const target = tb && !GENERIC_BUSINESS.test(fold(tb)) ? tb : null;
  const foreignBusiness = Boolean(
    target &&
      shopNames.length > 0 &&
      !shopNames.some((n) => mentionsRestaurant(fold(target), n) || fold(n).includes(fold(target))),
  );
  const domain = out.domain;
  const ask: 'change' | 'view' | 'howto' = out.ask === 'view' || out.ask === 'howto' ? out.ask : 'change';
  const common = { ...rules, source: 'model' as const, domain, ask, repair: out.repair === true, targetBusiness: target, foreignBusiness, clarify: false };

  if (out.mode === 'consumer') {
    // Acting as a customer: the open tasks stay parked untouched. Never blocked, never cancelled.
    return { ...common, mode: 'consumer', editAction: 'none', itemId: null, value: null };
  }

  const byId = out.itemId ? items.find((i) => i.id === out.itemId) ?? null : null;

  if (out.action === 'cancel') {
    const item = byId ?? live;
    if (!item || out.confidence < MODEL_CANCEL_CONFIDENCE) return { ...common, mode: 'merchant', editAction: 'none' };
    return { ...common, mode: 'merchant', editAction: 'cancel', itemId: item.id, field: item.field, productHint: item.productHint, draft: item.kind === 'draft' };
  }

  if (out.action === 'continue' || out.action === 'resume') {
    const item = byId ?? (out.action === 'continue' ? live : null);
    if (!item) return { ...common, mode: 'merchant', editAction: 'none' };
    // The person named a DIFFERENT product than the task's: that is not "the same task". Ask, never
    // silently act on the old one.
    const named = literalName(input.text, out.product);
    if (named && item.productHint && !sameProduct(named, item.productHint)) {
      return { ...common, mode: 'merchant', editAction: 'none', clarify: true };
    }
    return {
      ...common,
      mode: 'merchant',
      editAction: out.action,
      itemId: item.id,
      field: item.field,
      productHint: item.productHint,
      draft: item.kind === 'draft',
      value,
      foreignBusiness: false, // the task already belongs to this number's scope (tenant-checked later)
    };
  }

  if (out.action === 'start') {
    const product = literalName(input.text, out.product);
    const catalog = Boolean(domain && CATALOG_DOMAINS.has(domain));
    // Looking at something, or asking how it is done, never opens an edit task.
    if (ask !== 'change') return { ...common, mode: 'merchant', editAction: 'none' };
    if (!catalog) return { ...common, mode: 'merchant', editAction: 'none' };
    if (!product && !foreignBusiness) {
      // A change was asked but nothing says WHICH product: ask, never guess.
      return { ...common, mode: 'merchant', editAction: 'none', clarify: true };
    }
    const draft = out.taskKind === 'draft';
    return {
      ...common,
      mode: 'merchant',
      editAction: 'start',
      draft,
      field: draft ? 'product' : domain,
      productHint: product,
      value,
      itemId: null,
    };
  }

  // action none
  return { ...common, mode: out.mode === 'merchant' ? 'merchant' : rules.mode, editAction: 'none', clarify: out.clarify };
}

/**
 * Semantic first: for a number with registered businesses the model interprets the turn and the
 * code validates it (see `applyModelOutput`). Cheap exact paths skip the model (an explicit
 * cancel, a bare value answering an open task, greetings/thanks, very long text). If the model is
 * unavailable, slow, invalid or unsure, the deterministic rules decide alone: the previous behaviour.
 */
export async function interpretTurn(input: InterpretInput, model?: RouterModelFn | null): Promise<Interpretation> {
  const rules = interpretRules(input);
  if (!model || !input.hasShops || input.text.length > 240) return rules;
  if (input.tr.topic === 'greeting' || input.tr.topic === 'thanks') return { ...rules, editAction: 'none', itemId: null, value: null };
  const t = fold(input.text);
  if (rules.editAction === 'cancel') return rules;
  if (rules.editAction === 'continue' && BARE_VALUE.test(t.trim())) return rules;

  const items = pruneWorkItems(input.items, input.nowMs);
  const out = await model({
    text: input.text,
    items: items.map((i) => ({ id: i.id, kind: i.kind, field: i.field, product: i.productHint, state: i.state, missing: i.missing })),
    lastAssistant: input.lastAssistant ?? null,
    shops: input.shopNames ?? [],
  }).catch(() => null);
  if (!out) return rules;
  return applyModelOutput(out, input, items, rules) ?? rules;
}
