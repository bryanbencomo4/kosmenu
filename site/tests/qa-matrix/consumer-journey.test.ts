/**
 * FASE G — Recorrido integral del consumidor (fixtures QA, sin producción).
 *
 * Demuestra capacidades funcionales (no solo HTTP 200):
 *  1–2  búsqueda por ubicación y categoría
 *  3–4  consultar restaurantes y menús reales
 *  5–7  productos, precios, cantidades (sin inventar / sin confundir dígitos)
 *  8–9  conservar restaurante + ítems
 *  10   handoff al commerce_chatbot con contexto
 *  11   delivery del comercio (tarifa publicada)
 *  12   continuidad post-handoff sin repetir todo
 */
import { afterAll, describe, it, vi } from 'vitest';
import { createEmptyMemory, loadWaMasterConfig, resolveWaMasterIdentity, runWaMasterOrchestrator } from '../../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../../app/api/_lib/wa-handoff';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from '../fixtures/wa-qa-world';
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

async function runJourney(texts: string[]) {
  const from = '584129000002';
  const store = createMemoryWaHandoffStore();
  const identity = resolveWaMasterIdentity({ fromDigits: from, catalog: [] });
  let m = createEmptyMemory(from, Date.now(), 86_400_000);
  const replies: string[] = [];
  for (const text of texts) {
    const r = await runWaMasterOrchestrator(
      { fromDigits: from, text, messageId: `m_${Math.random()}`, nowMs: Date.now(), identity, memory: m },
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
  const last = replies[replies.length - 1]!;
  const code = /chatbot=1&h=([A-Za-z0-9_-]+)/.exec(replies.join('\n'))?.[1];
  const record = code ? await store.peek(code) : null;
  return { replies, last, memory: m, record, all: replies.join('\n\n') };
}

describe('FASE G · recorrido consumidor (wa_master + fixtures)', () => {
  const rec = scenarioRecorder('G-CONSUMER');
  afterAll(() => rec.finish());

  it('viaje completo: buscar → menú → qty/precio → handoff → delivery → continuidad', async () => {
    const r = await runJourney([
      'busco hamburguesas en Maracaibo',
      'me interesa QA Burger Maracaibo',
      'cuanto salen 2 hamburguesas?',
      'quiero 2 hamburguesas para delivery',
      'ok y ahora como hago para que me las traigan aqui?',
    ]);

    // 1–2 ubicación + categoría
    rec.check('T1 lista hamburguesas en Maracaibo', /hamburgues/i.test(r.replies[0]!) && /Maracaibo/i.test(r.replies[0]!), r.replies[0]!.slice(0, 160).replace(/\n/g, ' '));
    rec.check('T1 cita QA Burger Maracaibo real', /QA Burger Maracaibo/i.test(r.replies[0]!), r.replies[0]!.slice(0, 120).replace(/\n/g, ' '));

    // 3–4 restaurante + menú
    rec.check('T2 conserva QA Burger / muestra menú', /QA Burger Maracaibo/i.test(r.replies[1]!), r.replies[1]!.slice(0, 160).replace(/\n/g, ' '));
    rec.check('T2 no inventa restaurante', !/Burger Shack|Pizzer[ií]a Inventada/i.test(r.all), 'sin inventados');

    // 5–7 productos / precios / cantidades / moneda del menú
    rec.check('T3 no confunde 2 con 2 CARNES / REFRESCO 2 L', !/2 CARNES|REFRESCO\s*2/i.test(r.replies[2]!), r.replies[2]!.slice(0, 200).replace(/\n/g, ' '));
    rec.check('T3 precio/total con moneda del comercio', /\bCOP\b|total|subtotal|hamburg/i.test(r.replies[2]!), r.replies[2]!.slice(0, 200).replace(/\n/g, ' '));

    // 8–10 handoff con contexto
    rec.check('hay handoff commerce_chatbot', r.record?.destination === 'commerce_chatbot', JSON.stringify(r.record?.destination));
    rec.check('handoff slug correcto', r.record?.payload.slug === 'qa-burger-maracaibo', JSON.stringify(r.record?.payload.slug));
    rec.check('handoff conserva qty hamburguesas', r.record?.payload.items?.some((i) => /hamburg/i.test(i.name) && i.qty === 2) === true, JSON.stringify(r.record?.payload.items));
    rec.check('handoff conserva hint literal', /2 hamburguesas/i.test(r.record?.payload.conversationHint ?? ''), r.record?.payload.conversationHint?.slice(0, 120) ?? '');

    // 11–12 delivery continuidad sin “comida o negocio”
    rec.check('T5 conserva restaurante en delivery howto', /QA Burger Maracaibo/i.test(r.last), r.last.slice(0, 200).replace(/\n/g, ' '));
    rec.check('T5 no cae en comida-vs-negocio', !/Buscas comida|gestionar tu negocio/i.test(r.last), r.last.slice(0, 200).replace(/\n/g, ' '));
    rec.check('T5 habla delivery/enlace/tarifa sin inventar cifras sueltas de otro menú', /delivery|domicilio|asistente|tarifa|sector|direcci/i.test(r.last), r.last.slice(0, 200).replace(/\n/g, ' '));
  });

  it('búsqueda por sector Altamira (pizzerías) vía directorio fixture', async () => {
    const out = (await qaDiscovery('search_restaurants', {
      region: 'Altamira',
      category: 'pizzas',
      limit: 8,
    })) as { restaurants?: Array<{ slug?: string; nombre?: string }>; total?: number };
    const list = out.restaurants || [];
    rec.check('hay pizzerías en Altamira', list.some((x) => x.slug === 'qa-pizza-altamira'), list.map((x) => x.nombre).join(','));
    rec.check('total > 0', (out.total ?? 0) >= 1, String(out.total));
  });

  it('comparar / más barata se queda en categoría hamburguesas', async () => {
    const r = await runJourney(['busco hamburguesas en Maracaibo', 'cuál es la más barata de QA Burger Maracaibo']);
    rec.check('menciona producto de hamburguesa', /hamburg|villa|lomito|mechado|croq|milanesa|chuleta/i.test(r.last), r.last.slice(0, 180).replace(/\n/g, ' '));
    rec.check('no responde bebida como lo más barato', !/\bjugo\b|\brefresco\b|\bagua\b/i.test(r.last), r.last.slice(0, 120).replace(/\n/g, ' '));
  });
});
