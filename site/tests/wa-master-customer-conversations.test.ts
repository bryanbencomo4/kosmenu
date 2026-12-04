/**
 * Real customer phrasing through the consumer Master brain (isolated QA world, no network).
 *
 * Each case is a reply that made the assistant get in the way: a lowercase restaurant name read as
 * "no te entendí", a dish read as an address, a question echoed back as a restaurant name, an order
 * that forgot the restaurant on the table.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
  type WaMasterMemory,
} from '../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../app/api/_lib/wa-handoff';
import { extractLowercaseRestaurantName, classifyCentralTopic } from '../app/api/wa-master/_lib/brain/topics';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from './fixtures/wa-qa-world';

vi.mock('../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../app/api/_lib/geocode')>();
  const world = await import('./fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (text: string) => world.qaGeocode(text) };
});

const USER = '584120066677';
const cfg = () =>
  loadWaMasterConfig({
    PLATFORM_WA_MASTER: '1',
    PLATFORM_WA_MASTER_RECEPTIONIST: '1',
    PLATFORM_WA_MASTER_BRAIN: '1',
  } as unknown as NodeJS.ProcessEnv);

const body = (r: { replies: string[] }) => r.replies.join('\n');

async function conversation(lines: string[]) {
  let memory: WaMasterMemory = createEmptyMemory(USER, Date.now(), 86_400_000);
  let now = Date.UTC(2026, 10, 27, 12, 0, 0);
  const out: string[] = [];
  for (const text of lines) {
    now += 20_000;
    const r = await runWaMasterOrchestrator(
      {
        fromDigits: USER,
        text,
        messageId: `m_${Math.random().toString(36).slice(2)}`,
        nowMs: now,
        identity: resolveWaMasterIdentity({ fromDigits: USER, catalog: [] }),
        memory,
      },
      cfg(),
      {
        executeDiscovery: qaDiscovery,
        loadShopDelivery: loadQaDelivery,
        loadPublicMenu: loadQaMenu,
        handoffStore: createMemoryWaHandoffStore(),
        compose: async () => null,
      },
    );
    memory = r.memory;
    out.push(body(r));
  }
  return { replies: out, memory };
}

describe('lowercase restaurant names', () => {
  it.each([
    ['me das el menu de toro bravo?', 'toro bravo'],
    ['el menú de la arepera del centro por favor', 'arepera del centro'],
    ['horario de pizzas el trueno', 'pizzas el trueno'],
  ])('"%s" → %s', (text, name) => {
    expect(extractLowercaseRestaurantName(text, null)).toBe(name);
  });

  it.each(['el menú de mi negocio', 'el menu de hoy', 'el menú de ese restaurante', 'menu de pizzas'])(
    '"%s" is not a restaurant name',
    (text) => {
      const food = classifyCentralTopic({ text, hasShops: false }).food;
      expect(extractLowercaseRestaurantName(text, food)).toBeNull();
    },
  );

  it('"me das el menu de toro bravo?" opens TORO BRAVO instead of "no te entendí"', async () => {
    const { replies, memory } = await conversation(['me das el menu de toro bravo?']);
    expect(replies[0]).toMatch(/\*TORO BRAVO\*/);
    expect(replies[0]).not.toMatch(/no te entendí/);
    expect(memory.summary.activeRestaurant?.nombre).toBe('TORO BRAVO');
  });
});

describe('a pending "where are you?" does not swallow other answers', () => {
  it('a dish is kept as the food and the location is asked again; the search then uses it', async () => {
    const { replies } = await conversation(['quiero comer algo', 'hamburguesas', 'estoy en Los Palos Grandes, Caracas']);
    expect(replies[1]).not.toMatch(/No logré ubicar esa dirección/);
    expect(replies[1]).toMatch(/\*hamburguesas\*/);
    expect(replies[2]).toMatch(/opciones de \*hamburguesa\*/);
    expect(replies[2]).toMatch(/TORO BRAVO/);
    expect(replies[2]).not.toMatch(/QA Pizza Palos/);
  });

  it('a question about the restaurant is not geocoded', async () => {
    const { replies } = await conversation(['me das el menu de toro bravo?', 'abren hoy?', 'cual es su numero?']);
    expect(replies[1]).toMatch(/\*TORO BRAVO\*: abierto ahora/);
    expect(replies[2]).not.toMatch(/No logré ubicar esa dirección/);
  });
});

describe('lists the customer can trust', () => {
  it('"cerca de ti" never lists a shop from another city when there are nearby ones', async () => {
    const { replies } = await conversation(['quiero comer algo', 'hamburguesas', 'estoy en Los Palos Grandes, Caracas', 'cual es la mas barata?']);
    expect(replies[2]).toMatch(/TORO BRAVO/);
    expect(replies[2]).not.toMatch(/Maracaibo/);
    expect(replies[3]).not.toMatch(/Maracaibo/);
  });

  it('"muéstrame otros" pages forward, then says honestly that there are no more', async () => {
    const { replies } = await conversation(['necesito comida rapida cerca de altamira caracas', 'muestrame otros', 'muestrame otros']);
    const names = (r: string) => [...r.matchAll(/\*(QA [^*]+|TORO BRAVO)\*/g)].map((m) => m[1]);
    const first = names(replies[0]!);
    const second = names(replies[1]!);
    expect(second.length).toBeGreaterThan(0);
    expect(second.filter((n) => first.includes(n))).toEqual([]);
    expect(replies[1]).toMatch(/Aparte de los que ya te mostré/);
    expect(replies[2]).toMatch(/Esos que te mostré son todos/);
  });
});

describe('the restaurant on the table stays on the table', () => {
  it('talking about a category is not an order; it becomes the context for "the cheapest"', async () => {
    const { replies } = await conversation([
      'necesito comida rapida cerca de altamira caracas',
      'el de QA Burger Altamira',
      'mejor busco pizza',
      'volvamos a las hamburguesas de QA Burger Altamira',
      'dame 2 de la mas barata',
    ]);
    expect(replies[3]).toMatch(/Sus \*HAMBURGUESAS\*/);
    expect(replies[3]).not.toMatch(/Tengo anotado/);
    expect(replies[4]).toMatch(/HAMBURGUESAS en \*QA Burger Altamira\*/);
    expect(replies[4]).not.toMatch(/JUGO|AGUA|MALTA|REFRESCO/);
  });

  it('an order of a whole category asks which product instead of noting "1 HAMBURGUESAS"', async () => {
    const { replies } = await conversation(['necesito comida rapida cerca de altamira caracas', 'mejor busco pizza', 'el de QA Burger Altamira, quiero 2 hamburguesas']);
    // QA shops have no assistant active → menu handoff with cart seed (?h=), not ?chatbot=1.
    expect(replies[2]).toMatch(/2 HAMBURGUESAS \(cuál exactamente lo eliges en su menú\)/);
    expect(replies[2]).toMatch(/\/v\/qa-burger-altamira\?h=/);
    expect(replies[2]).not.toMatch(/chatbot=1/);
  });

  it('"quiero pedir 2" hands off to the active restaurant menu with context', async () => {
    const { replies } = await conversation(['buenas, tienen pizza?', 'en chacao', 'la primera', 'que pizzas tiene', 'quiero pedir 2']);
    expect(replies[4]).toMatch(/seguimos con \*QA Pizza Chacao\*/);
    expect(replies[4]).toMatch(/\/v\/qa-pizza-chacao\?h=/);
    expect(replies[4]).not.toMatch(/chatbot=1/);
    expect(replies[4]).not.toMatch(/Dime qué restaurante/);
  });

  it('"¿cómo pago?" answers about the active restaurant, never "no te entendí"', async () => {
    const { replies } = await conversation(['buenas, tienen pizza?', 'en chacao', 'la primera', 'como pago?']);
    expect(replies[3]).toMatch(/QA Pizza Chacao/);
    expect(replies[3]).not.toMatch(/no te entendí|gestionar el menú de tu negocio/);
  });

  it('a question is never echoed back as a restaurant name', async () => {
    const { replies } = await conversation([
      'quiero comer algo',
      'hamburguesas',
      'estoy en Los Palos Grandes, Caracas',
      'cual es la mas barata?',
      'y tiene delivery?',
      'cuanto me sale con delivery?',
    ]);
    for (const r of replies) expect(r).not.toMatch(/restaurante llamado \*cuanto/);
  });
});
