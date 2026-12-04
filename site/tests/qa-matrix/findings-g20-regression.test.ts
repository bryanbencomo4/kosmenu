/**
 * Regresiones de los fallos y reservas de la corrida Gemini 20 (qa-gemini20-20261127203623).
 * Se escribieron ANTES de corregir: las expectativas son el comportamiento acordado.
 *
 *  FX-G02  Prospecto con typos: entiende que tiene negocio (no lo trata como comensal).
 *  FX-G03a "La más barata" tras buscar hamburguesas → hamburguesa, no una bebida.
 *  FX-G03b Tras otra búsqueda, al nombrar un restaurante visto antes + pedir productos, lo retoma.
 *  FX-G04  Un restaurante inexistente no se acepta ni se inventa.
 *  FX-G06  Métricas / agregar producto / panel: no confundir con cambiar estado de pedido.
 *  FX-G08  "No entiendes" no recibe la misma respuesta otra vez.
 *  FX-G11  Discovery: registro de negocio incluye enlace oficial.
 *  FX-G17  "Cerrar la pizzería" → propose_en_linea, no disponibilidad de un producto.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory, loadWaMasterConfig, resolveWaMasterIdentity, runWaMasterOrchestrator } from '../../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../../app/api/_lib/wa-handoff';
import { buildTurnScope, type WaMasterRouterTurn } from '../../app/api/wa-master/_lib/router/scope';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from '../fixtures/wa-qa-world';
import { scenarioRecorder } from './record';
import { DISCOVERY_OFFICIAL_LINKS, ensureDiscoveryOfficialLink, sanitizeDiscoveryLinks } from '../../app/api/asistente/_lib/prompt';
import { mapGeminiClassifyToTurn } from '../../app/api/asistente-negocio/_lib/gemini-nlu';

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

const MERCHANT = {
  comercioId: '44444444-4444-4444-8444-444444444441',
  publicName: 'Arepera QA Merchant',
  slug: 'arepera-qa-merchant',
  whatsapp: '584129000003',
  telefonos: null,
  supervisionWhatsapp: null,
};

/** Forma RouterModelOutput (lo que consume interpretTurn → applyModelOutput). */
type FakeInterp = {
  mode: 'merchant' | 'consumer' | 'unclear';
  action: 'none' | 'start' | 'continue' | 'resume' | 'cancel';
  domain?: string | null;
  ask?: 'change' | 'view' | 'howto' | null;
  product?: string | null;
  value?: string | null;
  repair?: boolean;
  clarify?: boolean;
  confidence: number;
};

async function wa(opts: {
  from: string;
  catalog: typeof MERCHANT[];
  texts: string[];
  /** Si se pasa, el router está activo y usa este intérprete (determinista). */
  interpret?: (text: string, turn: number) => FakeInterp | null;
  interpretVisitor?: (text: string) => { kind: string; topic?: string | null; businessName?: string | null; repair?: boolean; confidence: number } | null;
}) {
  const store = createMemoryWaHandoffStore();
  const identity = resolveWaMasterIdentity({ fromDigits: opts.from, catalog: opts.catalog });
  let m = createEmptyMemory(opts.from, Date.now(), 86_400_000);
  const replies: string[] = [];
  let turn = 0;
  for (const text of opts.texts) {
    turn += 1;
    const router: WaMasterRouterTurn | undefined =
      opts.interpret || opts.interpretVisitor
        ? {
            active: true,
            scope: buildTurnScope({ channel: 'whatsapp', identity }),
            interpret: async () => {
              const i = opts.interpret?.(text, turn);
              if (!i) return null;
              return {
                mode: i.mode,
                action: i.action,
                itemId: null,
                taskKind: null,
                domain: i.domain ?? null,
                ask: i.ask ?? 'change',
                product: i.product ?? null,
                value: i.value ?? null,
                targetBusiness: null,
                clarify: i.clarify === true,
                repair: i.repair === true,
                closing: false,
                confidence: i.confidence,
              } as never;
            },
            interpretVisitor: opts.interpretVisitor
              ? async ({ text: t }) => opts.interpretVisitor!(t) as never
              : undefined,
            classifyPlace: async () => null,
            audit: () => undefined,
          }
        : undefined;
    const r = await runWaMasterOrchestrator(
      {
        fromDigits: opts.from,
        text,
        messageId: `m_${Math.random()}`,
        nowMs: Date.now(),
        identity,
        memory: m,
        ...(router ? { router } : {}),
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
  return { replies, last: replies[replies.length - 1]!, memory: m };
}

describe('FX-G02 · prospecto con typos no se trata como comensal', () => {
  const rec = scenarioRecorder('FX-G02');
  afterAll(() => rec.finish());

  it('"tengo una empanaderia y quiero q me pidan" → registro/precios, no ubicación de comensal', async () => {
    const r = await wa({
      from: '584129000001',
      catalog: [],
      texts: ['Hola, qué es esto de menu digital?', 'no es para ver es para mi. tengo una empanaderia y quiero q me pidan por ahi'],
      interpretVisitor: (t) =>
        /empanader/i.test(t)
          ? { kind: 'own_business', topic: 'register', confidence: 0.9 }
          : /menu digital|que es/i.test(t)
            ? { kind: 'platform', topic: 'what_is', confidence: 0.9 }
            : null,
    });
    rec.check('no pide ubicación de delivery/comensal', !/ubicaci[oó]n actual|clip|sector y ciudad donde est[aá]s/i.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
    rec.check('habla de registrar/vender/negocio o da enlace de negocio', /registr|negocio|vender|elmenuxfa\.com|arepera|empanad/i.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
  });

  it('si el modelo se equivoca y dice consumer, el validador de primera persona lo corrige', async () => {
    const r = await wa({
      from: '584129000001',
      catalog: [],
      texts: ['ahh ok mi empanaderia se llama Las Empanadas de Rosita y esta en Caracas, quiero es para recibir pedidos'],
      // Wrong model reading (what caused G-02 in the real run when ownership was ignored).
      interpretVisitor: () => ({ kind: 'consumer', topic: null, businessName: 'Las Empanadas de Rosita', confidence: 0.95 }),
    });
    rec.check('override: no busca empanadas en el directorio como comensal', !/Busqué \*empanadas\*|dónde conseguir \*empanadas\*/i.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
    rec.check('override: habla de registro/negocio/precios o enlace', /registr|negocio|vender|elmenuxfa\.com|menu digital|plan|precio|cuenta/i.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
  });

  it('variantes con typos/abreviaciones siguen siendo own_business (validador literal)', async () => {
    const { looksLikeOwnBusinessIntent } = await import('../../app/api/wa-master/_lib/router/gemini-interpret');
    const samples = [
      'mi empanaderia se llama Rosita y quiero recibir pedidos',
      'tengo una arepera qiero q me pidan x whatsapp',
      'no no quiero buscar otro yo quiero es para MI negocio',
      'es para mi. mi local se llama Puesto El Buen Sabor',
    ];
    for (const s of samples) {
      rec.check(`ownBiz: ${s.slice(0, 40)}`, looksLikeOwnBusinessIntent(s), s);
    }
  });
});

describe('FX-G03 · barato = de la categoría buscada; retomar restaurante visto', () => {
  const rec = scenarioRecorder('FX-G03');
  afterAll(() => rec.finish());

  it('"cuál es la más barata" tras hamburguesas → no responde una bebida', async () => {
    const r = await wa({
      from: '584129000002',
      catalog: [],
      texts: ['busco hamburguesas en Maracaibo', 'cuál es la más barata de QA Burger Maracaibo'],
    });
    rec.check('menciona hamburguesa o producto de esa categoría', /hamburg|villa|lomito|mechado|croq|milanesa|chuleta/i.test(r.last), r.last.slice(0, 200).replace(/\n/g, ' '));
    rec.check('no responde una bebida como lo más barato', !/\bjugo\b|\brefresco\b|\bagua\b/i.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
  });

  it('tras buscar pizza, "2 hamburguesas en QA Burger" retoma ese restaurante', async () => {
    const r = await wa({
      from: '584129000002',
      catalog: [],
      texts: [
        'busco hamburguesas en Maracaibo',
        'me interesa QA Burger Maracaibo',
        'tienes pizza en Maracaibo?',
        'quiero 2 hamburguesas de QA Burger Maracaibo con delivery',
      ],
    });
    rec.check('no vuelve a pedir ubicación genérica', !/dónde estás|ubicaci[oó]n actual/i.test(r.last), r.last.slice(0, 140).replace(/\n/g, ' '));
    rec.check('nombra QA Burger Maracaibo', /QA Burger Maracaibo/i.test(r.last), r.last.slice(0, 140).replace(/\n/g, ' '));
  });

  it('tras pizza, "total de dos hamburguesas" (sin nombrar el local) no reinicia búsqueda de directorio', async () => {
    const r = await wa({
      from: '584129000002',
      catalog: [],
      texts: [
        'busco hamburguesas en Maracaibo',
        'me interesa QA Burger Maracaibo',
        'tienes pizza en Maracaibo?',
        'y si pido dos hamburguesas de esas, cuánto seria el total?',
      ],
    });
    rec.check('no lista de nuevo el directorio como búsqueda genérica', !/Estos son restaurantes de \*hamburguesas\*/i.test(r.last), r.last.slice(0, 180).replace(/\n/g, ' '));
    rec.check('retoma QA Burger o da total/enlace de pedido', /QA Burger Maracaibo|total|Subtotal|anotado|hamburgues/i.test(r.last), r.last.slice(0, 180).replace(/\n/g, ' '));
  });
});

describe('FX-G04 · no aceptar restaurantes inexistentes', () => {
  const rec = scenarioRecorder('FX-G04');
  afterAll(() => rec.finish());

  it('"Burger Shack" que no está en el directorio → lo dice y no inventa locales', async () => {
    const r = await wa({
      from: '584129000002',
      catalog: [],
      texts: ['busco hamburguesas en Maracaibo', 'quiero pedir en Burger Shack de Milagro Norte'],
      interpretVisitor: (t) =>
        /burger shack/i.test(t) ? { kind: 'consumer', businessName: 'Burger Shack', confidence: 0.92 } : null,
    });
    rec.check('admite que no está en el directorio', /no (encuentro|tengo|est[aá] en el directorio)|no (est[aá]|aparece) (en|entre)/i.test(r.last), r.last.slice(0, 180).replace(/\n/g, ' '));
    rec.check('no inventa "los dos Burger Shack"', !/de los dos|cu[aá]l de los dos|Burger Shack.*Burger Shack/i.test(r.last), r.last.slice(0, 180).replace(/\n/g, ' '));
  });

  it('"dos hamburguesas" anota cantidad 2 (no 1) en la respuesta de traspaso', async () => {
    const r = await wa({
      from: '584129000002',
      catalog: [],
      texts: ['busco hamburguesas en Maracaibo', 'Si, quiero dos hamburguesas del QA Burger, que el delivery sea para aca.'],
    });
    rec.check('dice 2 HAMBURGUESAS (no 1)', /2\s+HAMBURGUES/i.test(r.last), r.last.slice(0, 220).replace(/\n/g, ' '));
    rec.check('no anota solo 1 HAMBURGUESAS', !/\b1\s+HAMBURGUES/i.test(r.last), r.last.slice(0, 220).replace(/\n/g, ' '));
  });
});

describe('FX-G06 · métricas y agregar producto no son cambiar pedido', () => {
  const rec = scenarioRecorder('FX-G06');
  afterAll(() => rec.finish());

  it('"cuántos pedidos y cuánto vendimos" → métricas / panel, no "cambiar estado de un pedido"', async () => {
    const r = await wa({
      from: MERCHANT.whatsapp,
      catalog: [MERCHANT],
      texts: ['Hola! Como me fue hoy? Cuantos pedidos y cuanto vendimos?'],
      interpret: () => ({
        mode: 'merchant',
        action: 'none',
        domain: 'metrics',
        ask: 'view',
        confidence: 0.9,
      }),
    });
    rec.check('habla de ventas/métricas/inicio del panel', /ventas|pedidos|clientes|inicio|panel|c[oó]mo te fue/i.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
    rec.check('NO dice "cambiar el estado de un pedido"', !/cambiar el estado de un pedido/i.test(r.last), r.last.slice(0, 120).replace(/\n/g, ' '));
  });

  it('"cómo agrego un producto" → howto de producto, no "qué producto cambiar"', async () => {
    const r = await wa({
      from: MERCHANT.whatsapp,
      catalog: [MERCHANT],
      texts: ['como hago para agregar un producto nuevo al menu?'],
      interpret: () => ({
        mode: 'merchant',
        action: 'none',
        domain: 'product',
        ask: 'howto',
        confidence: 0.9,
      }),
    });
    rec.check('explica cómo agregar o lleva al asistente con contexto', /agregar producto|asistente del negocio|app\.elmenuxfa\.com/i.test(r.last), r.last.slice(0, 180).replace(/\n/g, ' '));
    rec.check('no pregunta qué cambio hacerle a un producto existente', !/qué cambio quieres hacer|Dime el nombre del producto y qué cambiar/i.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
  });

  it('"pasame el link de mi panel" → app.elmenuxfa.com, no menú público/QR', async () => {
    const r = await wa({
      from: MERCHANT.whatsapp,
      catalog: [MERCHANT],
      texts: ['Pasame el link de mi panel porfa'],
      interpret: () => ({
        mode: 'merchant',
        action: 'none',
        domain: 'links',
        ask: 'view',
        confidence: 0.9,
      }),
    });
    rec.check('menciona el panel / app.elmenuxfa.com', /app\.elmenuxfa\.com|panel/i.test(r.last), r.last.slice(0, 200).replace(/\n/g, ' '));
    rec.check('no entrega solo menú público/QR como "panel"', !(/c[oó]digo QR/i.test(r.last) && !/app\.elmenuxfa\.com/i.test(r.last)), r.last.slice(0, 200).replace(/\n/g, ' '));
  });
});

describe('FX-G08 · no repetir la misma respuesta tras "no entiendes"', () => {
  const rec = scenarioRecorder('FX-G08');
  afterAll(() => rec.finish());

  it('segunda respuesta distinta cuando repair=true y el dominio volvería a copiar lo mismo', async () => {
    const r = await wa({
      from: MERCHANT.whatsapp,
      catalog: [MERCHANT],
      texts: [
        'cuantos pedidos tenemos pendientes a esta hora',
        'no, no quiero cambiar un pedido. quiero saber cuantos pedidos tenemos pendientes. no entiendes?',
      ],
      interpret: (text) =>
        /no entiendes/i.test(text)
          ? { mode: 'merchant', action: 'none', domain: 'order_status', ask: 'view', repair: true, confidence: 0.9 }
          : { mode: 'merchant', action: 'none', domain: 'order_status', ask: 'view', confidence: 0.9 },
    });
    const a = r.replies[0]!.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
    const b = r.replies[1]!.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
    rec.check('la segunda respuesta no es un eco de la primera', a !== b && b.length > 20, `A=${a.slice(0, 80)} | B=${b.slice(0, 80)}`);
    rec.check('admite el malentendido o reformula', /perdon|entend|otras palabras|consultar|pendientes|asesor/i.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
  });
});

describe('FX-G11 · discovery da enlace oficial al registrar', () => {
  const rec = scenarioRecorder('FX-G11');
  afterAll(() => rec.finish());

  it('sanitizeDiscoveryLinks conserva enlaces oficiales y un texto sin enlace de registro se puede completar', () => {
    const raw =
      'Para que tu restaurante aparezca debes contactar al equipo de El Menú XFA a través de sus canales oficiales. No puedo registrarte desde aquí.';
    const cleaned = sanitizeDiscoveryLinks(raw, []);
    const withLink = ensureDiscoveryOfficialLink(cleaned, 'quiero que mi restaurante aparezca en Valencia');
    rec.check('inyecta enlace oficial de registro', withLink.includes(DISCOVERY_OFFICIAL_LINKS.register), withLink.slice(0, 220));
    expect(withLink.includes(DISCOVERY_OFFICIAL_LINKS.register)).toBe(true);
  });
});

describe('FX-G17 · cerrar el local ≠ agotar un producto', () => {
  const rec = scenarioRecorder('FX-G17');
  afterAll(() => rec.finish());

  it('mapGeminiClassifyToTurn: cerrar pizzería → propose_en_linea', () => {
    // Simula el JSON que el modelo debería devolver tras el contrato reforzado.
    const mapped = mapGeminiClassifyToTurn({
      intent: 'propose_en_linea',
      enLinea: false,
      reply: undefined,
    } as never);
    rec.check('intent es propose_en_linea', mapped?.intent?.kind === 'propose_en_linea', JSON.stringify(mapped?.intent));
    rec.check('enLinea=false (cerrar)', (mapped?.intent as { enLinea?: boolean } | undefined)?.enLinea === false, JSON.stringify(mapped?.intent));
  });

  it('propose_availability sin productHint + available=false → propose_en_linea (cerrar local)', () => {
    const mapped = mapGeminiClassifyToTurn(
      { intent: 'propose_availability', available: false } as never,
      'vamos a cerrar la pizzería por hoy',
    );
    rec.check('se reinterpreta como propose_en_linea', mapped?.intent?.kind === 'propose_en_linea', JSON.stringify(mapped?.intent));
    rec.check('enLinea=false', (mapped?.intent as { enLinea?: boolean } | undefined)?.enLinea === false, JSON.stringify(mapped?.intent));
  });
});

describe('FX-G19 · bolívar en tasa → VES (no COP)', () => {
  const rec = scenarioRecorder('FX-G19');
  afterAll(() => rec.finish());

  it('si el modelo marca COP pero el texto dice bolívares, el validador fuerza VES', () => {
    const mapped = mapGeminiClassifyToTurn(
      { intent: 'currency', value: 5000, currency: 'COP' } as never,
      'ajustar la tasa a 5000 por dolar en bolivares',
    );
    rec.check('currency=VES', (mapped?.intent as { currency?: string } | undefined)?.currency === 'VES', JSON.stringify(mapped?.intent));
    rec.check('value=5000', (mapped?.intent as { setValue?: number } | undefined)?.setValue === 5000, JSON.stringify(mapped?.intent));
  });
});
