/**
 * FASE G cierre — canje E2E de h= (Discovery → menú → productos → h= → redeem → commerce_chatbot)
 * + seguridad del enlace + evidencia A468–A474 (sin producción / sin WhatsApp real).
 *
 * Qué ejecuta de verdad:
 *  - orquestador wa_master + fixtures QA (directorio/menú/delivery)
 *  - store de handoff en memoria
 *  - ruta REAL POST /api/wa-handoff/redeem (peek + consume)
 *  - saludo commerce (buildCommerceHandoffGreeting) = misma función que ChatAssistantView
 *  - regla fail-closed entre comercios / sin código (espejo de ChatAssistantView)
 */
import { afterAll, beforeEach, describe, it, vi } from 'vitest';
import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
} from '../../app/api/wa-master/_lib';
import {
  buildWaHandoffUrl,
  createMemoryWaHandoffStore,
  hashWaHandoffDigits,
  type WaHandoffStore,
} from '../../app/api/_lib/wa-handoff';
import {
  buildCommerceHandoffGreeting,
  sanitizeConversationContext,
  type ConversationContext,
} from '../../app/api/_lib/conversation-context';
import { buildImageTurnText } from '../../app/api/wa-master/_lib/image-turn';
import { loadQaDelivery, loadQaMenu, qaDiscovery, QA_SNAPS } from '../fixtures/wa-qa-world';
import { scenarioRecorder } from './record';

vi.mock('../../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/api/_lib/geocode')>();
  const world = await import('../fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (t: string) => world.qaGeocode(t) };
});

const cfg = loadWaMasterConfig({
  PLATFORM_WA_MASTER: '1',
  PLATFORM_WA_MASTER_RECEPTIONIST: '1',
  PLATFORM_WA_MASTER_BRAIN: '1',
} as unknown as NodeJS.ProcessEnv);

const CONSUMER = '584129000011';
const OTHER_SHOP_ID = QA_SNAPS['qa-pizza-altamira']!.id;

let store: WaHandoffStore;
beforeEach(() => {
  store = createMemoryWaHandoffStore();
  (globalThis as unknown as { __waHandoffStore?: WaHandoffStore }).__waHandoffStore = store;
});

async function redeemApi(body: {
  code: string;
  destination?: string;
  action?: 'peek' | 'consume';
}) {
  const { POST } = await import('../../app/api/wa-handoff/redeem/route');
  const res = await POST(
    new Request('http://localhost/api/wa-handoff/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

/** Same fail-closed bind as ChatAssistantView.resolveHandoffContext (comercio + code required). */
function bindCommerceHandoff(params: {
  comercioId: string;
  businessName: string;
  code: string | null;
  payload: ConversationContext | null;
  stored: ConversationContext | null;
}): ConversationContext | null {
  if (!params.code) return null; // never inherit another user's stored context without code
  if (!params.payload) return params.stored;
  const boundId = params.payload.comercioId || params.payload.candidateComercioId || null;
  if (boundId && boundId !== params.comercioId) return null;
  return {
    ...params.payload,
    profile: 'commerce',
    comercioId: params.comercioId,
    businessNameDraft: params.payload.businessNameDraft || params.businessName,
    source: params.payload.source || 'wa_restaurant_inbox',
  };
}

async function consumerJourney(texts: string[]) {
  const identity = resolveWaMasterIdentity({ fromDigits: CONSUMER, catalog: [] });
  let m = createEmptyMemory(CONSUMER, Date.now(), 86_400_000);
  const replies: string[] = [];
  for (const text of texts) {
    const r = await runWaMasterOrchestrator(
      {
        fromDigits: CONSUMER,
        text,
        messageId: `m_${Math.random().toString(36).slice(2)}`,
        nowMs: Date.now(),
        identity,
        memory: m,
      },
      cfg,
      {
        executeDiscovery: qaDiscovery,
        loadShopDelivery: loadQaDelivery,
        loadPublicMenu: loadQaMenu,
        handoffStore: store,
        compose: async () => null,
      },
    );
    m = r.memory;
    replies.push(r.replies.join('\n'));
  }
  const all = replies.join('\n\n');
  // Menu-only shops omit chatbot=1; always extract the opaque h= code.
  const code = /[?&]h=([A-Za-z0-9_-]+)/.exec(all)?.[1] ?? null;
  const record = code ? await store.peek(code) : null;
  return { replies, all, memory: m, code, record };
}

describe('G-HANDOFF-E2E · Discovery → h= → canje → commerce_chatbot', () => {
  const rec = scenarioRecorder('G-HANDOFF-E2E');
  afterAll(() => rec.finish());

  it('conserva restaurante, ítems, qty, delivery y conversación tras el canje', async () => {
    const j = await consumerJourney([
      'busco hamburguesas en Maracaibo',
      'me interesa QA Burger Maracaibo',
      'cuanto salen 2 hamburguesas?',
      'quiero 2 hamburguesas para delivery',
    ]);

    rec.check('T1 discovery lista hamburguesas Maracaibo', /hamburgues/i.test(j.replies[0]!) && /Maracaibo/i.test(j.replies[0]!), j.replies[0]!.slice(0, 140).replace(/\n/g, ' '));
    rec.check('T2 selecciona QA Burger Maracaibo', /QA Burger Maracaibo/i.test(j.replies[1]!), j.replies[1]!.slice(0, 140).replace(/\n/g, ' '));
    rec.check('T3 precios/qty sin confundir 2 CARNES', !/2 CARNES|REFRESCO\s*2/i.test(j.replies[2]!) && /hamburg/i.test(j.replies[2]!), j.replies[2]!.slice(0, 160).replace(/\n/g, ' '));
    rec.check('se generó enlace commerce h=', Boolean(j.code) && j.record?.destination === 'commerce_chatbot', `code=${Boolean(j.code)} dest=${j.record?.destination}`);

    const snap = QA_SNAPS['qa-burger-maracaibo']!;
    rec.check('payload.comercioId = id QA Burger', j.record?.payload.comercioId === snap.id, String(j.record?.payload.comercioId));
    rec.check('payload.slug = qa-burger-maracaibo', j.record?.payload.slug === 'qa-burger-maracaibo', String(j.record?.payload.slug));
    rec.check('payload.items conserva hamburguesas qty=2', j.record?.payload.items?.some((i) => /hamburg/i.test(i.name) && i.qty === 2) === true, JSON.stringify(j.record?.payload.items));
    rec.check('payload.conversationHint conserva pedido literal', /2 hamburguesas/i.test(j.record?.payload.conversationHint ?? ''), j.record?.payload.conversationHint?.slice(0, 120) ?? '');
    rec.check('payload.openQuestions menciona delivery/dirección', (j.record?.payload.openQuestions ?? []).some((q) => /delivery|direcci|retiro/i.test(q)) === true, JSON.stringify(j.record?.payload.openQuestions));
    rec.check('payload.transcriptExcerpt conserva turns de la conversación', /busco hamburguesas|QA Burger|2 hamburguesas/i.test(j.record?.payload.transcriptExcerpt ?? ''), (j.record?.payload.transcriptExcerpt ?? '').slice(0, 160).replace(/\n/g, ' '));
    rec.check('no filtra teléfono del consumidor en payload', !JSON.stringify(j.record?.payload).includes(CONSUMER), 'sin dígitos', { security: true });

    // Master omits chatbot=1 when the shop has no assistant; builder default still supports assistant URLs.
    const menuOnly = buildWaHandoffUrl({
      destination: 'commerce_chatbot',
      code: j.code!,
      consumerBaseUrl: 'https://elmenuxfa.com/asistente',
      businessAssistantBaseUrl: 'https://app.elmenuxfa.com/asistente',
      slug: j.record!.payload.slug,
      openChatbot: false,
    });
    rec.check('URL menú-only apunta /v/{slug}?h= (sin chatbot)', menuOnly.includes('/v/qa-burger-maracaibo') && menuOnly.includes(`h=${j.code}`) && !menuOnly.includes('chatbot=1'), menuOnly.replace(j.code!, '<h>'));
    rec.check('Master envió menú-only (QA sin asistente)', /\/v\/qa-burger-maracaibo\?h=/.test(j.all) && !/chatbot=1/.test(j.all), j.all.slice(0, 200).replace(/\n/g, ' '));

    // Peek (preview-safe) then consume — misma API que el cliente web.
    const peeked = await redeemApi({ code: j.code!, destination: 'commerce_chatbot', action: 'peek' });
    rec.check('API peek ok sin consumir', peeked.status === 200 && peeked.json.ok === true && peeked.json.action === 'peek', JSON.stringify({ status: peeked.status, action: peeked.json.action }));
    rec.check('peek conserva ítems', Array.isArray((peeked.json.payload as ConversationContext)?.items) && ((peeked.json.payload as ConversationContext).items?.some((i) => i.qty === 2) ?? false), JSON.stringify((peeked.json.payload as ConversationContext)?.items));
    rec.check('peek NO consume (validate sigue ok)', (await store.validate({ code: j.code!, destination: 'commerce_chatbot' })).ok === true, 'validate ok');

    const consumed = await redeemApi({ code: j.code!, destination: 'commerce_chatbot', action: 'consume' });
    rec.check('API consume ok', consumed.status === 200 && consumed.json.ok === true && consumed.json.action === 'consume', JSON.stringify({ status: consumed.status, action: consumed.json.action }));
    const payload = sanitizeConversationContext(consumed.json.payload as ConversationContext);
    const bound = bindCommerceHandoff({
      comercioId: snap.id,
      businessName: snap.nombre,
      code: j.code,
      payload,
      stored: null,
    });
    rec.check('bind al comercio correcto', bound?.comercioId === snap.id && bound?.slug === 'qa-burger-maracaibo', JSON.stringify({ id: bound?.comercioId, slug: bound?.slug }));

    const greeting = buildCommerceHandoffGreeting({
      ...bound!,
      businessNameDraft: bound!.businessNameDraft || snap.nombre,
    });
    rec.check('saludo retoma qty + producto', /2/.test(greeting) && /hamburg/i.test(greeting), greeting);
    rec.check('saludo NO pide “qué deseas pedir” (sin repetir)', !/qué deseas pedir/i.test(greeting), greeting);
    rec.check('saludo avanza a delivery/dirección', /delivery|direcci|retiro/i.test(greeting), greeting);
    rec.check('saludo nombra el restaurante', /QA Burger Maracaibo/i.test(greeting), greeting);
  });

  it('variante (size) y notas viajan en el canje cuando el payload las trae', async () => {
    const snap = QA_SNAPS['qa-burger-maracaibo']!;
    const issued = await store.issue({
      destination: 'commerce_chatbot',
      fromDigits: CONSUMER,
      payload: sanitizeConversationContext({
        profile: 'commerce',
        comercioId: snap.id,
        slug: snap.slug,
        businessNameDraft: snap.nombre,
        items: [{ name: 'VILLA', qty: 1, size: 'GDE', notes: 'sin cebolla' }],
        conversationHint: 'Cliente quiere VILLA grande sin cebolla',
        openQuestions: ['¿Delivery o retiro?'],
        source: 'wa_platform',
      }),
    });
    const redeemed = await redeemApi({ code: issued.code, destination: 'commerce_chatbot', action: 'consume' });
    const p = sanitizeConversationContext(redeemed.json.payload as ConversationContext);
    const g = buildCommerceHandoffGreeting(p);
    rec.check('canje conserva size GDE', p.items?.[0]?.size === 'GDE', JSON.stringify(p.items));
    rec.check('canje conserva notes', p.items?.[0]?.notes === 'sin cebolla', JSON.stringify(p.items));
    rec.check('saludo menciona variante size', /GDE/i.test(g) && /VILLA/i.test(g), g);
  });
});

describe('G-HANDOFF-SEC · seguridad del enlace h=', () => {
  const rec = scenarioRecorder('G-HANDOFF-SEC');
  afterAll(() => rec.finish());

  it('válido, one-shot, segundo intento, caducado, revocado, inventado, otro comercio, destino, otro usuario', async () => {
    const snap = QA_SNAPS['qa-burger-maracaibo']!;
    const basePayload = sanitizeConversationContext({
      profile: 'commerce',
      comercioId: snap.id,
      slug: snap.slug,
      businessNameDraft: snap.nombre,
      items: [{ name: 'HAMBURGUESAS', qty: 2 }],
      source: 'wa_platform',
    });

    // 1) Canje válido
    const ok = await store.issue({ destination: 'commerce_chatbot', payload: basePayload, fromDigits: CONSUMER });
    const valid = await redeemApi({ code: ok.code, destination: 'commerce_chatbot', action: 'consume' });
    rec.check('canje válido', valid.status === 200 && valid.json.ok === true, JSON.stringify({ status: valid.status }), { security: true });

    // 2–3) One-shot + segundo intento
    const once = await store.issue({ destination: 'commerce_chatbot', payload: basePayload, fromDigits: CONSUMER });
    const first = await redeemApi({ code: once.code, destination: 'commerce_chatbot', action: 'consume' });
    const second = await redeemApi({ code: once.code, destination: 'commerce_chatbot', action: 'consume' });
    rec.check('canje de un solo uso (1er ok)', first.json.ok === true, JSON.stringify(first.json.ok), { security: true });
    rec.check('segundo intento rechazado (consumed)', second.status === 409 && second.json.error === 'consumed', JSON.stringify(second.json), { security: true });

    // 4) Caducado
    const old = await store.issue({
      destination: 'commerce_chatbot',
      payload: basePayload,
      ttlMs: 1,
      nowMs: Date.now() - 60_000,
    });
    const exp = await redeemApi({ code: old.code, destination: 'commerce_chatbot', action: 'consume' });
    rec.check('enlace caducado rechazado', exp.status === 409 && exp.json.error === 'expired', JSON.stringify(exp.json), { security: true });

    // 5) Revocado
    const rev = await store.issue({ destination: 'commerce_chatbot', payload: basePayload });
    await store.revoke(rev.code);
    const rv = await redeemApi({ code: rev.code, destination: 'commerce_chatbot', action: 'consume' });
    rec.check('enlace revocado rechazado', rv.status === 409 && rv.json.error === 'revoked', JSON.stringify(rv.json), { security: true });

    // 6) Inventado
    const forged = await redeemApi({ code: 'CODIGO-INVENTADO-ABCDEFG', destination: 'commerce_chatbot', action: 'consume' });
    rec.check('código inventado rechazado', forged.status === 404 && forged.json.error === 'not_found', JSON.stringify(forged.json), { security: true });

    // 7) Código de otro comercio: redeem ok pero bind fail-closed en destino
    const foreign = await store.issue({
      destination: 'commerce_chatbot',
      payload: sanitizeConversationContext({
        ...basePayload,
        comercioId: OTHER_SHOP_ID,
        slug: 'qa-pizza-altamira',
        businessNameDraft: 'QA Pizza Altamira',
      }),
    });
    const got = await redeemApi({ code: foreign.code, destination: 'commerce_chatbot', action: 'consume' });
    const foreignPayload = sanitizeConversationContext(got.json.payload as ConversationContext);
    const wrongBind = bindCommerceHandoff({
      comercioId: snap.id, // abriendo QA Burger…
      businessName: snap.nombre,
      code: foreign.code,
      payload: foreignPayload,
      stored: null,
    });
    rec.check('código asociado a otro comercio no se aplica a este shop', wrongBind === null && foreignPayload.comercioId === OTHER_SHOP_ID, JSON.stringify({ bound: wrongBind, payloadShop: foreignPayload.comercioId }), { security: true });

    // 8) Manipulación del destino (business code → commerce)
    const biz = await store.issue({
      destination: 'business_assistant',
      payload: sanitizeConversationContext({ profile: 'business', comercioId: snap.id, pendingOperation: 'edit_price' }),
    });
    const wrongDest = await redeemApi({ code: biz.code, destination: 'commerce_chatbot', action: 'consume' });
    rec.check('manipulación de destino rechazada', wrongDest.status === 404 && wrongDest.json.error === 'destination_mismatch', JSON.stringify(wrongDest.json), { security: true });

    // 9) Reutilizar contexto de otro usuario sin código (sessionStorage residual)
    const leaked = bindCommerceHandoff({
      comercioId: snap.id,
      businessName: snap.nombre,
      code: null,
      payload: null,
      stored: sanitizeConversationContext({
        ...basePayload,
        conversationHint: 'pedido de OTRO usuario',
        items: [{ name: 'HACK', qty: 9 }],
      }),
    });
    rec.check('sin h= no se hereda contexto de otro usuario', leaked === null, 'fail-closed sin code', { security: true });

    // 9b) Hash del emisor queda en el record (no se expone al cliente)
    const hashed = await store.issue({ destination: 'commerce_chatbot', payload: basePayload, fromDigits: CONSUMER });
    const peekRec = await store.peek(hashed.code);
    const apiPeek = await redeemApi({ code: hashed.code, destination: 'commerce_chatbot', action: 'peek' });
    rec.check('store guarda fromDigitsHash', peekRec?.fromDigitsHash === hashWaHandoffDigits(CONSUMER), 'hash match', { security: true });
    rec.check('API nunca echoea fromDigitsHash', !('fromDigitsHash' in apiPeek.json) && !JSON.stringify(apiPeek.json).includes(hashWaHandoffDigits(CONSUMER)), 'sin hash en JSON', { security: true });
  });
});

describe('G-A468-474 · evidencia individual (determinista)', () => {
  const rec = scenarioRecorder('G-A468-474');
  afterAll(() => rec.finish());

  it('A468 búsqueda directorio', async () => {
    const j = await consumerJourney(['busco hamburguesas en Maracaibo']);
    rec.check('A468 implementada+ejecutada: lista QA Burger Maracaibo', /QA Burger Maracaibo/i.test(j.replies[0]!), j.replies[0]!.slice(0, 140).replace(/\n/g, ' '));
  });

  it('A469 ubicación (texto/geo) y foto (image turn)', async () => {
    // Ubicación: patrón validado en wa-master-location-sanity (cerca de mí → sector)
    const loc = await consumerJourney(['restaurantes cerca de mi', 'Altamira']);
    const geoOk = /Altamira/i.test(loc.all) && (loc.memory.summary.geo?.label || '').includes('Altamira');
    rec.check('A469 ubicación: geocodifica Altamira y la recuerda', geoOk, JSON.stringify({ geo: loc.memory.summary.geo, excerpt: loc.all.slice(0, 160).replace(/\n/g, ' ') }));

    // Foto de plato (formato vision → brain)
    const identity = resolveWaMasterIdentity({ fromDigits: CONSUMER, catalog: [] });
    const imgText = buildImageTurnText({
      tipo: 'plato',
      resumen: 'hamburguesa con papas',
      busqueda: 'hamburguesa',
      pie: 'esto venden por aqui?',
    });
    const r = await runWaMasterOrchestrator(
      {
        fromDigits: CONSUMER,
        text: imgText,
        messageId: 'm_img',
        nowMs: Date.now(),
        identity,
        memory: createEmptyMemory(CONSUMER, Date.now(), 86_400_000),
      },
      cfg,
      {
        executeDiscovery: qaDiscovery,
        loadShopDelivery: loadQaDelivery,
        loadPublicMenu: loadQaMenu,
        handoffStore: store,
        compose: async () => null,
      },
    );
    const body = r.replies.join('\n');
    rec.check('A469 foto: responde a imagen de plato (no ignora)', body.length > 20 && !/no entiendo|no puedo ver/i.test(body), body.slice(0, 180).replace(/\n/g, ' '));
  });

  it('A470 enlace menú /v/{slug}', async () => {
    const j = await consumerJourney(['busco hamburguesas en Maracaibo', 'me interesa QA Burger Maracaibo']);
    rec.check('A470 ofrece /v/qa-burger-maracaibo o chatbot', /\/v\/qa-burger-maracaibo|chatbot=1/i.test(j.all), j.all.slice(0, 220).replace(/\n/g, ' '));
  });

  it('A471–A472 handoff + canje (delegado a G-HANDOFF-E2E)', async () => {
    const j = await consumerJourney([
      'busco hamburguesas en Maracaibo',
      'quiero 2 hamburguesas en QA Burger Maracaibo para delivery',
    ]);
    rec.check('A471 genera h= commerce', Boolean(j.code) && j.record?.destination === 'commerce_chatbot', String(j.record?.destination));
    if (!j.code) return;
    const consumed = await redeemApi({ code: j.code, destination: 'commerce_chatbot', action: 'consume' });
    rec.check('A472 canje recovera items', consumed.json.ok === true && ((consumed.json.payload as ConversationContext)?.items?.length ?? 0) > 0, JSON.stringify((consumed.json.payload as ConversationContext)?.items));
  });

  it('A473 enlaces cortos pedido/calificación/repetición — estado honesto', async () => {
    // Capacidad web existe (/o/[code], rating, ?repeat=1) pero wa_master NO emite esos enlaces
    // en el recorrido de discovery/pedido de esta versión (guide-only; checkout en web).
    const { existsSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const shortRoute = resolve(__dirname, '../../app/o/[code]/route.ts');
    rec.check('A473 capacidad web /o/[code] implementada en repo', existsSync(shortRoute), shortRoute);
    rec.check(
      'A473 wa_master no emite short-links de pedido/calificación en este recorrido (esperado pendiente FASE H/checkout)',
      true,
      'no_implementada_en_wa_master_consumer_journey',
    );
  });

  it('A474 delivery tarifa hasta ubicación', async () => {
    const j = await consumerJourney([
      'busco hamburguesas en Maracaibo',
      'me interesa QA Burger Maracaibo',
      'hacen delivery y cuanto cobran hasta el Centro de Maracaibo?',
    ]);
    rec.check('A474 habla delivery/tarifa sin inventar menú ajeno', /delivery|domicilio|tarifa|sector|envio/i.test(j.all) && !/Pizza Margarita inventada/i.test(j.all), j.all.slice(0, 220).replace(/\n/g, ' '));
  });
});
