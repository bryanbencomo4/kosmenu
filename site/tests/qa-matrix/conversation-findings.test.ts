/**
 * Regresiones de las 20 conversaciones reales con Gemini (corrida qa-gemini20-20261127203623).
 *
 * Cada prueba reproduce un fallo (o reserva) leído en las transcripciones. Se escribieron ANTES
 * de corregir y fallaban (ver docs/QA/evidencia/hallazgos-g-antes-de-la-correccion.txt). Siguen
 * la regla "el modelo interpreta, el código valida": cuando el fallo vino de la interpretación,
 * la prueba simula la salida del modelo tal como la dio en la conversación real (contrato) y
 * comprueba que el código valida y responde bien; no se añadió ninguna regla por frase.
 *
 *  G-01 registro sin enlace                    G-02 prospecto con errores de ortografía
 *  G-03 contexto al volver a un restaurante    G-04 negocio inexistente aceptado
 *  G-05 leer horario ≠ ajustar horario         G-06 métricas / agregar producto / pedidos
 *  G-08 respuesta repetida tras "no entiendes" G-11/12 redirección sin enlace
 *  G-16 conversión de moneda sin tasa          G-17 cerrar negocio ≠ agotar producto
 *  G-19 moneda de la tasa no capturada
 */
import { describe, expect, it, vi } from 'vitest';
import { createEmptyMemory, loadWaMasterConfig, resolveWaMasterIdentity, runWaMasterOrchestrator, type WaMasterMemory } from '../../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../../app/api/_lib/wa-handoff';
import { buildTurnScope, type WaMasterRouterTurn } from '../../app/api/wa-master/_lib/router/scope';
import type { RouterModelFn, RouterModelOutput, VisitorModelFn, VisitorModelOutput } from '../../app/api/wa-master/_lib/router/gemini-interpret';
import { validateComposed } from '../../app/api/wa-master/_lib/brain/compose';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from '../fixtures/wa-qa-world';

vi.mock('server-only', () => ({}));
vi.mock('../../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/api/_lib/geocode')>();
  const world = await import('../fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (t: string) => world.qaGeocode(t) };
});

const cfg = loadWaMasterConfig({ PLATFORM_WA_MASTER: '1', PLATFORM_WA_MASTER_RECEPTIONIST: '1', PLATFORM_WA_MASTER_BRAIN: '1' } as unknown as NodeJS.ProcessEnv);

const OWNER = '584140821633';
const SHOP = { comercioId: '44444444-4444-4444-8444-444444444441', publicName: 'Arepera QA Merchant', slug: 'arepera-qa-merchant', whatsapp: OWNER, telefonos: null, supervisionWhatsapp: null };

type Opts = { catalog?: Array<typeof SHOP>; router?: boolean; interpret?: RouterModelFn; visitor?: VisitorModelFn; from?: string };

async function converse(texts: string[], o: Opts = {}) {
  const from = o.from ?? (o.catalog?.length ? OWNER : '584129000777');
  const identity = resolveWaMasterIdentity({ fromDigits: from, catalog: o.catalog ?? [] });
  let m: WaMasterMemory = createEmptyMemory(from, Date.now(), 86_400_000);
  const store = createMemoryWaHandoffStore();
  const replies: string[] = [];
  for (const text of texts) {
    const router: WaMasterRouterTurn | undefined = o.router
      ? { active: true, scope: buildTurnScope({ channel: 'whatsapp', identity }), interpret: o.interpret, interpretVisitor: o.visitor }
      : undefined;
    const r = await runWaMasterOrchestrator(
      { fromDigits: from, text, messageId: `m_${Math.random()}`, nowMs: Date.now(), identity, memory: m, ...(router ? { router } : {}) },
      cfg,
      { executeDiscovery: qaDiscovery, loadShopDelivery: loadQaDelivery, loadPublicMenu: loadQaMenu, handoffStore: store, compose: async () => null },
    );
    m = r.memory;
    replies.push(r.replies.join('\n'));
  }
  return replies;
}

const merchantBase: RouterModelOutput = {
  mode: 'merchant', action: 'none', itemId: null, taskKind: null, domain: null, product: null, value: null,
  targetBusiness: null, clarify: false, closing: false, confidence: 0.95,
};
const says = (o: Partial<RouterModelOutput>): RouterModelFn => async () => ({ ...merchantBase, ...o });
const visitorSays = (o: Partial<VisitorModelOutput>): VisitorModelFn => async () => ({ kind: 'other', topic: null, businessName: null, confidence: 0.95, ...o });

const norm = (s: string) => s.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

describe('G-02 · prospecto con errores de ortografía: el modelo interpreta, el código valida', () => {
  it('"qué es esto de menu digital" (número sin negocio) se responde como pregunta sobre la plataforma, no como búsqueda de restaurante', async () => {
    const [r] = await converse(['Hola, qué es esto de menu digital?'], { router: true, visitor: visitorSays({ kind: 'platform', topic: 'what_is' }) });
    expect(r).toMatch(/ElMenúXFA/);
    expect(r).not.toMatch(/nombre del restaurante/i);
  });
  it('"tengo una empanaderia y quiero q me pidan por ahi" se responde como alta de negocio, no pidiendo ubicación', async () => {
    const [r] = await converse(['no es para ver es para mi. tengo una empanaderia y quiero q me pidan por ahi'], { router: true, visitor: visitorSays({ kind: 'own_business', topic: 'register' }) });
    expect(r).toMatch(/registrar tu negocio/i);
    expect(r).not.toMatch(/ubicaci[oó]n|dónde estás/i);
  });
  it('"hay q pagar algo al mes? necesito bajar una app?" responde con los precios publicados, no con "no necesitas descargar"', async () => {
    const [r] = await converse(['hay q pagar algo al mes? necesito bajar una app?'], { router: true, visitor: visitorSays({ kind: 'platform', topic: 'pricing' }) });
    expect(r).toMatch(/\/mes|mensual|\$10/i);
  });
  it('validación: una salida del modelo fuera del contrato o con baja confianza NO cambia nada', async () => {
    const legacy = await converse(['busco hamburguesas en Maracaibo'], { router: false });
    const bad = await converse(['busco hamburguesas en Maracaibo'], { router: true, visitor: visitorSays({ kind: 'own_business', topic: 'register', confidence: 0.3 }) });
    const off = await converse(['busco hamburguesas en Maracaibo'], { router: true, visitor: async () => null });
    expect(norm(bad[0]!)).toBe(norm(legacy[0]!));
    expect(norm(off[0]!)).toBe(norm(legacy[0]!));
  });
  it('un negocio que el modelo dice que la persona nombró pero que NO aparece en el directorio nunca se acepta', async () => {
    const [r] = await converse(['quiero dos de "Burger Shack" por favor'], { router: true, visitor: visitorSays({ kind: 'consumer', businessName: 'Burger Shack' }) });
    expect(r).toMatch(/no (lo )?encuentro|no aparece|no est[aá] en el directorio/i);
    expect(r).not.toMatch(/https?:\/\//);
  });
  it('un nombre que el modelo "inventa" (no está literal en el texto) se descarta', async () => {
    const legacy = await converse(['quiero hamburguesas en Maracaibo'], { router: false });
    const [r] = await converse(['quiero hamburguesas en Maracaibo'], { router: true, visitor: visitorSays({ kind: 'consumer', businessName: 'Burger Shack' }) });
    expect(norm(r!)).toBe(norm(legacy[0]!));
  });
});

describe('G-01 · el registro siempre entrega el enlace oficial', () => {
  it('"cómo registro mi arepera en valencia" incluye el enlace de registro', async () => {
    const [r] = await converse(['quiero registrar mi negocio, una arepera en Valencia'], { router: false });
    expect(r).toContain('https://app.elmenuxfa.com/?tab=register');
  });
});

describe('G-06 / G-05 / G-08 · consultar no es modificar; métricas, agregar producto y pedidos se distinguen', () => {
  it('"cuántos pedidos y cuánto vendimos" (métricas) no se lee como "cambiar el estado de un pedido"', async () => {
    const [r] = await converse(['Hola! Como me fue hoy? Cuantos pedidos y cuanto vendimos?'], { catalog: [SHOP], router: true, interpret: says({ domain: 'metrics', ask: 'view' }) });
    expect(r).toMatch(/ventas/i);
    expect(r).not.toMatch(/cambiar el estado de un pedido/i);
  });
  it('"cómo hago para agregar un producto nuevo" explica cómo, no pregunta "¿sobre qué producto?"', async () => {
    const [r] = await converse(['como hago para agregar un producto nuevo al menu?'], {
      catalog: [SHOP], router: true, interpret: says({ action: 'start', taskKind: 'draft', domain: 'product', ask: 'howto' }),
    });
    expect(r).toMatch(/agregar/i);
    expect(r).not.toMatch(/¿Sobre qué producto/i);
  });
  it('"cuántos pedidos tenemos pendientes" (consulta) no se lee como cambiar el estado de un pedido', async () => {
    const [r] = await converse(['cuantos pedidos tenemo pendientes?'], { catalog: [SHOP], router: true, interpret: says({ domain: 'order_status', ask: 'view' }) });
    expect(r).toMatch(/pendientes|pedidos/i);
    expect(r).not.toMatch(/cambiar el estado de un pedido/i);
  });
  it('"hasta qué hora estamos abiertos hoy" (leer horario) no se lee como "ajustar el horario"', async () => {
    const [r] = await converse(['Ajá y hasta q hora tenemos nosotros abierto hoy?'], { catalog: [SHOP], router: true, interpret: says({ domain: 'hours', ask: 'view' }) });
    expect(r).toMatch(/horario/i);
    expect(r).not.toMatch(/ajustar el horario|cerrar temporalmente/i);
  });
  it('el mismo malentendido dos veces seguidas NO produce la misma respuesta: se reconoce y se pregunta distinto', async () => {
    // Tal cual la conversación G-08: el modelo (con el contrato anterior) leyó AMBAS consultas como
    // "cambiar el estado de un pedido", y la segunda respuesta fue idéntica a la primera.
    // En el turno 3 el modelo además reconoce la queja ("no entiendes?") con la marca `repair`.
    const model: RouterModelFn = async (input) =>
      input.items.length
        ? { ...merchantBase, domain: 'order_status', ask: 'change', repair: /no entiendes/i.test(input.text) }
        : { ...merchantBase, action: 'start', taskKind: 'edit', domain: 'price', product: 'pizza familiar', value: '15' };
    const [, a, b] = await converse(
      [
        'epale. puedes cambiarme el presio de la pizza familiar a 15 dolares.',
        'cuantos pedidos tenemo pendientes a esta hora',
        'no, no quiero cambiar un pedido. quiero saber cuantos pedidos tenemos pendientes, cuantos clientes estan esperando. no entiendes?',
      ],
      { catalog: [SHOP], router: true, interpret: model },
    );
    expect(norm(b!)).not.toBe(norm(a!));
    expect(b).toMatch(/perdona|no te estoy entendiendo|otras palabras/i);
  });
  it('una respuesta idéntica a la anterior nunca se envía igual (consumidor, sin router)', async () => {
    const [a, b] = await converse(['asdf qwer', 'asdf qwer'], { router: false });
    expect(norm(b!)).not.toBe(norm(a!));
  });
});

describe('G-03 · contexto al volver a un restaurante y "la más barata" dentro de lo buscado', () => {
  it('"la más barata" tras buscar hamburguesas se compara entre hamburguesas, no entre jugos', async () => {
    const rs = await converse(['Epale, necesito hamburguesas en Maracaibo que no esten muy caras.', 'Verga, solo una en Maracaibo? No tienes otras opciones aqui? Y esta QA Burger es la mas barata?'], { router: false });
    expect(rs[1]).toMatch(/QA Burger Maracaibo/);
    expect(rs[1]).not.toMatch(/JUGO|REFRESCO|AGUA/i);
  });
  it('tras mirar pizzerías, "2 hamburguesas en QA Burger con delivery" vuelve a QA Burger Maracaibo (no empieza una búsqueda nueva)', async () => {
    const rs = await converse(
      [
        'Epale, necesito hamburguesas en Maracaibo que no esten muy caras.',
        'Verga, solo una en Maracaibo? No tienes otras opciones aqui? Y esta QA Burger es la mas barata?',
        'Que es COP? Yo quiero saber de precios de hamburgesa no jugo. tienes pizzerias por aqui?',
        'Coño pero yo quiero hamburguesas. Cuanto me salen 2 hamburguesas en QA Burger con delivery?',
      ],
      { router: false },
    );
    expect(rs[3]).toMatch(/QA Burger Maracaibo/);
    expect(rs[3]).not.toMatch(/dónde conseguir \*hamburguesas\* cerca de ti/i);
  });
});

describe('G-04 · el redactor nunca bendice un negocio que solo existe en el texto del usuario', () => {
  const draft = ['Para darte opciones necesito saber dónde estás: envíame tu ubicación o escribe tu sector.'];
  it('rechaza una negrita con un nombre que viene solo del mensaje de la persona', () => {
    expect(validateComposed(draft, 'Entendido, para confirmar cuál de los dos *Burger Shack* te queda cerca necesito tu ubicación.', 'quiero el "Burger Shack" de milagro norte')).toBe(false);
  });
  it('control: acepta una negrita que viene del borrador verificado', () => {
    expect(validateComposed(['Tengo a *QA Burger Maracaibo* en Centro.'], 'Claro, *QA Burger Maracaibo* está en el Centro de Maracaibo.', 'dónde queda qa burger')).toBe(true);
  });
});

describe('G-11 / G-12 · el asistente de descubrimiento redirige con enlaces oficiales y nunca con enlaces inventados', () => {
  it('su instrucción incluye los enlaces oficiales de registro y panel', async () => {
    const { buildDiscoverySystemPrompt } = await import('../../app/api/asistente/_lib/prompt');
    const p = buildDiscoverySystemPrompt();
    expect(p).toContain('https://app.elmenuxfa.com/?tab=register');
    expect(p).toContain('https://app.elmenuxfa.com');
  });
  it('un enlace que el modelo invente se elimina; los oficiales y los de las herramientas se conservan', async () => {
    const mod = (await import('../../app/api/asistente/_lib/prompt')) as { sanitizeDiscoveryLinks?: (text: string, toolUrls: string[]) => string };
    expect(typeof mod.sanitizeDiscoveryLinks).toBe('function');
    const out = mod.sanitizeDiscoveryLinks!(
      'Regístrate en https://registro-falso.example/alta, mira https://elmenuxfa.com/v/qa-burger-altamira y https://app.elmenuxfa.com/?tab=register',
      ['https://elmenuxfa.com/v/qa-burger-altamira'],
    );
    expect(out).not.toContain('registro-falso.example');
    expect(out).toContain('https://elmenuxfa.com/v/qa-burger-altamira');
    expect(out).toContain('https://app.elmenuxfa.com/?tab=register');
  });
});

describe('G-17 / G-19 · asistente de negocio: cerrar el negocio ≠ agotar un producto; la moneda de la tasa se conserva', () => {
  it('"cerrar la pizzería por hoy" se convierte en abrir/cerrar el negocio, nunca en disponibilidad de un producto sin producto', async () => {
    const { mapGeminiClassifyToTurn } = await import('../../app/api/asistente-negocio/_lib/gemini-nlu');
    const turn = mapGeminiClassifyToTurn({ intent: 'propose_availability', available: false, enLinea: false } as never, 'vamos a cerrar la pizzería por hoy');
    expect(turn?.intent.kind).toBe('propose_en_linea');
  });
  it('su instrucción distingue cerrar el negocio de agotar un producto', async () => {
    const mod = (await import('../../app/api/asistente-negocio/_lib/gemini-nlu')) as { buildBusinessSystemPromptForTests?: (n: string) => string };
    expect(typeof mod.buildBusinessSystemPromptForTests).toBe('function');
    const p = mod.buildBusinessSystemPromptForTests!('Pizzería QA');
    expect(p).toMatch(/cerrar o abrir el negocio|cerrar el negocio/i);
    expect(p).toMatch(/propose_en_linea/);
  });
  it('"el dólar a 5 mil bolívares" conserva la moneda (VES) además del valor', async () => {
    const { mapGeminiClassifyToTurn } = await import('../../app/api/asistente-negocio/_lib/gemini-nlu');
    const turn = mapGeminiClassifyToTurn({ intent: 'currency', value: 5000, currency: 'VES' } as never, 'cambiar el precio del dolar para el bolivar a 5mil');
    expect(turn?.intent).toMatchObject({ kind: 'currency', setValue: 5000, currency: 'VES' });
  });
});

describe('G-16 · el chatbot del comercio nunca convierte con una tasa que no existe', () => {
  it('sin tasa verificable hacia la moneda pedida no devuelve la misma cifra con otra etiqueta', async () => {
    const { convertMenuPrice } = await import('../../app/api/chat/_lib/chat-currency');
    const menu = {
      comercio: { moneda: 'COP', currency: 'COP' },
      comercioRow: { moneda: 'COP', currency: 'COP' },
      checkoutExchange: { currencies: ['COP'], exchangeRates: {}, exchangeRateModes: {}, exchangeRateSources: {}, exchangeRateAdjustments: {} },
      marketRates: null,
    } as never;
    const r = convertMenuPrice(menu, 15000, 'USD');
    expect(r.ok).toBe(false);
  });
});
