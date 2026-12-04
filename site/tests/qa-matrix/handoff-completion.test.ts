/**
 * Redirecciones entre asistentes: el contexto se conserva Y la operación puede completarse
 * en el destino (no basta con devolver un enlace).
 *
 * Qué se ejecuta de verdad (sin simulaciones de la lógica probada):
 *  - WhatsApp → negocio: orquestador real de wa-master emite el traspaso; la ruta REAL
 *    /api/asistente-negocio lo lee (peek) y lo consume; el intérprete REAL del asistente de
 *    negocio entiende la operación pendiente (producto + valor) sin volver a preguntar.
 *  - Contrato del destino comercio/descubrimiento: saludo con contexto, URL, un solo uso,
 *    aislamiento entre destinos y comercios.
 * Lo que NO cubre (queda "pendiente" en el informe): completar el pedido/precio contra la BD
 * del destino (requiere sesión y datos de Pizzas El Trueno) y el mismo flujo con Gemini real
 * (ver RG-3 en tests/real-gemini).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory, loadWaMasterConfig, resolveWaMasterIdentity, runWaMasterOrchestrator } from '../../app/api/wa-master/_lib';
import {
  buildWaHandoffUrl,
  createMemoryWaHandoffStore,
  type WaHandoffStore,
} from '../../app/api/_lib/wa-handoff';
import { buildCommerceHandoffGreeting, sanitizeConversationContext } from '../../app/api/_lib/conversation-context';
import { parseBusinessIntent } from '../../app/api/asistente-negocio/_lib/intents';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from '../fixtures/wa-qa-world';
import { scenarioRecorder } from './record';

vi.mock('../../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/api/_lib/geocode')>();
  const world = await import('../fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (t: string) => world.qaGeocode(t) };
});
vi.mock('../../app/api/_lib/supabase-user-auth', () => ({ getUserFromBearerRequest: vi.fn(async () => null) }));
vi.mock('../../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: vi.fn(() => {
    throw new Error('no_db_in_unit');
  }),
}));
vi.mock('../../app/_lib/business-assistant', () => ({
  isBusinessAssistantApiEnabled: () => true,
  BUSINESS_ASSISTANT_APP_HOME: 'https://app.elmenuxfa.com/',
  BUSINESS_ASSISTANT_LOGIN_URL: 'https://app.elmenuxfa.com/?next=/asistente',
  BUSINESS_ASSISTANT_CANONICAL_APP_PATH: 'https://app.elmenuxfa.com/asistente',
  BUSINESS_ASSISTANT_NEXT_PATH: '/asistente-negocio',
}));

const OWNER = '584140821633';
const SHOP = {
  comercioId: '22222222-2222-4222-8222-222222222222',
  publicName: 'Bitech Pizza',
  slug: 'bitech-pizza',
  whatsapp: OWNER,
  telefonos: null,
  supervisionWhatsapp: null,
};
const OTHER_SHOP_ID = '33333333-3333-4333-8333-333333333333';
const cfg = loadWaMasterConfig({ PLATFORM_WA_MASTER: '1', PLATFORM_WA_MASTER_RECEPTIONIST: '1', PLATFORM_WA_MASTER_BRAIN: '1' } as unknown as NodeJS.ProcessEnv);

let store: WaHandoffStore;
beforeEach(() => {
  store = createMemoryWaHandoffStore();
  (globalThis as unknown as { __waHandoffStore?: WaHandoffStore }).__waHandoffStore = store;
});

const post = async (body: unknown) => {
  const { POST } = await import('../../app/api/asistente-negocio/route');
  const res = await POST(new Request('http://localhost/api/asistente-negocio', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { status: res.status, json: (await res.json()) as Record<string, any> };
};

async function ownerAsks(text: string) {
  const identity = resolveWaMasterIdentity({ fromDigits: OWNER, catalog: [SHOP] });
  const r = await runWaMasterOrchestrator(
    { fromDigits: OWNER, text, messageId: 'm_hc1', nowMs: Date.now(), identity, memory: createEmptyMemory(OWNER, Date.now(), 86_400_000) },
    cfg,
    { executeDiscovery: qaDiscovery, loadShopDelivery: loadQaDelivery, loadPublicMenu: loadQaMenu, handoffStore: store, compose: async () => null },
  );
  return r.replies.join('\n');
}

describe('HC-1 · WhatsApp → asistente de negocio: contexto + operación completable', () => {
  const rec = scenarioRecorder('HC-1');
  afterAll(() => rec.finish());

  it('el traspaso lleva la operación pendiente y el destino la entiende sin volver a preguntar', async () => {
    const said = 'quiero cambiar el precio de la pizza margarita a 10';
    const reply = await ownerAsks(said);
    const code = /[?&#]h=([A-Za-z0-9_-]+)/.exec(reply)?.[1];
    rec.check('la respuesta de WhatsApp incluye un enlace con código de traspaso (no solo texto)', Boolean(code), reply.slice(0, 120).replace(/\n/g, ' '));
    const record = await store.peek(code!);
    rec.check('el código está ligado al asistente de negocio', record?.destination === 'business_assistant', String(record?.destination));
    rec.check('el traspaso lleva el comercio del número verificado', record?.payload.comercioId === SHOP.comercioId, String(record?.payload.comercioId));
    rec.check('el traspaso conserva lo que pidió el usuario (literal) y la operación pendiente', record?.payload.pendingOperation === 'edit_price' && /margarita/i.test(record?.payload.conversationHint ?? '') && /\b10\b/.test(record?.payload.conversationHint ?? ''), `${record?.payload.pendingOperation} · ${record?.payload.conversationHint}`);
    rec.check('no incluye el teléfono ni datos sensibles en claro', !JSON.stringify(record?.payload).includes(OWNER), 'payload sin dígitos del número', { security: true });

    // Destino: arranque de la ruta REAL (peek, sin sesión).
    const boot = await post({ handoffCode: code, handoffAction: 'peek' });
    rec.check('el destino responde con el contexto (menciona el producto/precio), no con un saludo vacío', boot.status === 200 && /margarita|precio/i.test(String(boot.json.text)), String(boot.json.text).slice(0, 140));
    rec.check('peek NO consume el código (los previsualizadores de enlaces no lo gastan)', (await store.validate({ code: code! })).ok === true, 'validate ok tras peek');
    rec.check('sin sesión no se aplica nada: pide iniciar sesión', boot.json.needsAuth === true && boot.json.showAuthCard === true, `needsAuth=${boot.json.needsAuth}`, { security: true });

    // Completar: el intérprete real del destino entiende la operación con producto y valor.
    const draft = String(boot.json.handoffDraft ?? record?.payload.conversationHint ?? '');
    const intent = parseBusinessIntent(draft, { pendingOp: record?.payload.pendingOperation });
    rec.check('el destino convierte el contexto en una propuesta de precio con producto y valor (lista para confirmar)', intent.kind === 'propose_price' && intent.newPrice === 10 && /margarita/i.test(intent.productHint ?? ''), JSON.stringify(intent));

    // Un solo uso al actuar.
    const first = await store.redeem({ code: code!, destination: 'business_assistant' });
    const second = await store.redeem({ code: code!, destination: 'business_assistant' });
    rec.check('el canje es de un solo uso', first.ok === true && second.ok === false && (second as { error: string }).error === 'consumed', JSON.stringify({ first: first.ok, second: (second as any).error }));
  });
});

describe('HC-2 · destino comercio (?chatbot=1): continuidad sin repreguntar', () => {
  const rec = scenarioRecorder('HC-2');
  afterAll(() => rec.finish());

  it('con ítems el saludo los retoma y la URL abre el chat del comercio correcto', async () => {
    const payload = sanitizeConversationContext({
      profile: 'commerce',
      comercioId: SHOP.comercioId,
      slug: SHOP.slug,
      businessNameDraft: SHOP.publicName,
      items: [{ name: 'Pizza margarita', qty: 2 }],
      openQuestions: ['¿Me confirmas tu dirección para el delivery?'],
      source: 'wa_platform',
    });
    const greeting = buildCommerceHandoffGreeting(payload);
    rec.check('el saludo retoma los ítems pedidos', /2 Pizza margarita/.test(greeting), greeting);
    rec.check('NO vuelve a preguntar qué desea pedir', !/qué deseas pedir/i.test(greeting), greeting);
    rec.check('avanza al siguiente dato que falta (dirección)', /direcci[oó]n/i.test(greeting), greeting);

    const issued = await store.issue({ destination: 'commerce_chatbot', payload });
    const url = buildWaHandoffUrl({ destination: 'commerce_chatbot', code: issued.code, consumerBaseUrl: 'https://elmenuxfa.com/asistente', businessAssistantBaseUrl: 'https://app.elmenuxfa.com/asistente', slug: SHOP.slug });
    rec.check('la URL apunta al chat del comercio con el código', url.includes('/v/bitech-pizza') && url.includes('chatbot=1') && url.includes(`h=${issued.code}`), url.replace(issued.code, '<codigo>'));
    const redeemed = await store.redeem({ code: issued.code, destination: 'commerce_chatbot' });
    rec.check('al canjear, el comercio del contexto coincide con el del enlace', redeemed.ok && redeemed.record.payload.comercioId === SHOP.comercioId && redeemed.record.payload.items?.[0]?.name === 'Pizza margarita', redeemed.ok ? 'ok' : (redeemed as any).error);
  });

  it('sin ítems pero con resumen o texto, igualmente conserva el contexto', () => {
    const g = buildCommerceHandoffGreeting(sanitizeConversationContext({ businessNameDraft: 'Bitech Pizza', summary: 'quiere una pizza para delivery' }));
    rec.check('el resumen se conserva en el saludo', /quiere una pizza para delivery/.test(g), g);
  });
});

describe('HC-3 · destino descubrimiento: la búsqueda llega al asistente web', () => {
  const rec = scenarioRecorder('HC-3');
  afterAll(() => rec.finish());

  it('conserva consulta y zona, el código va en el fragmento y se canjea una sola vez', async () => {
    const payload = sanitizeConversationContext({ profile: 'consumer_discovery', query: 'pizza barata', zone: 'Maracaibo', summary: 'busca pizza barata en Maracaibo', source: 'wa_platform' });
    const issued = await store.issue({ destination: 'consumer_discovery', payload });
    const url = buildWaHandoffUrl({ destination: 'consumer_discovery', code: issued.code, consumerBaseUrl: 'https://elmenuxfa.com/asistente', businessAssistantBaseUrl: 'https://app.elmenuxfa.com/asistente' });
    rec.check('el código viaja en el fragmento (#h=), no en la query (menos fuga por referrers/logs)', url.includes('#h=') && !/\?[^#]*\bh=/.test(url), url.replace(issued.code, '<codigo>'), { security: true });
    const a = await store.redeem({ code: issued.code, destination: 'consumer_discovery' });
    rec.check('el destino recibe consulta y zona originales', a.ok && a.record.payload.query === 'pizza barata' && a.record.payload.zone === 'Maracaibo', a.ok ? JSON.stringify({ q: a.record.payload.query, z: a.record.payload.zone }) : (a as any).error);
    const b = await store.redeem({ code: issued.code, destination: 'consumer_discovery' });
    rec.check('segundo canje rechazado (un solo uso)', b.ok === false, JSON.stringify(b.ok));
  });
});

describe('HC-4 · aislamiento y caducidad de los traspasos', () => {
  const rec = scenarioRecorder('HC-4');
  afterAll(() => rec.finish());

  it('un código no sirve en otro destino, ni caducado, ni revocado, ni inventado; el contexto no se contamina entre comercios', async () => {
    const mine = await store.issue({ destination: 'business_assistant', payload: sanitizeConversationContext({ profile: 'business', comercioId: SHOP.comercioId, pendingOperation: 'edit_price' }) });
    const wrong = await store.redeem({ code: mine.code, destination: 'commerce_chatbot' });
    rec.check('un código de negocio no se acepta en el chat del comercio', wrong.ok === false && (wrong as any).error === 'destination_mismatch', JSON.stringify((wrong as any).error), { security: true });

    const old = await store.issue({ destination: 'business_assistant', payload: { pendingOperation: 'edit_price' }, ttlMs: 1, nowMs: Date.now() - 60_000 });
    const exp = await store.redeem({ code: old.code });
    rec.check('un código caducado se rechaza', exp.ok === false && (exp as any).error === 'expired', JSON.stringify((exp as any).error));

    const rev = await store.issue({ destination: 'business_assistant', payload: { pendingOperation: 'edit_price' } });
    await store.revoke(rev.code);
    const rv = await store.redeem({ code: rev.code });
    rec.check('un código revocado se rechaza', rv.ok === false && (rv as any).error === 'revoked', JSON.stringify((rv as any).error), { security: true });

    const forged = await store.redeem({ code: 'CODIGO-INVENTADO-1234567' });
    rec.check('un código inventado se rechaza', forged.ok === false && (forged as any).error === 'not_found', JSON.stringify((forged as any).error), { security: true });

    const foreign = await store.issue({ destination: 'business_assistant', payload: sanitizeConversationContext({ profile: 'business', comercioId: OTHER_SHOP_ID }) });
    const got = await store.redeem({ code: foreign.code, destination: 'business_assistant' });
    rec.check('cada código conserva SU comercio (no se mezcla con el del número verificado)', got.ok && got.record.payload.comercioId === OTHER_SHOP_ID && got.record.payload.comercioId !== SHOP.comercioId, got.ok ? 'comercio propio del código' : (got as any).error, { security: true });
  });
});

it('la matriz referencia estos escenarios', async () => {
  const { loadCoverage } = await import('./matrix.mjs');
  const ids = Object.keys(loadCoverage().scenarios);
  for (const id of ['HC-1', 'HC-2', 'HC-3', 'HC-4']) expect(ids, `coverage.json debe incluir ${id}`).toContain(id);
});
