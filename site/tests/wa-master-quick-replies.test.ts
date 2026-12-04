/**
 * Numbered quick answers: a reply can end with options, and typing only the number does what that
 * option says. The number is translated into a sentence the brain already understands, so the usual
 * checks (restaurant exists, permissions, delivery, availability) still apply.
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
import { QUICK_TTL_MS, isMainMenuCommand, quickDigit, renderQuick, resolveQuick } from '../app/api/wa-master/_lib/brain/quick';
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

async function conversation(lines: Array<string | { text: string; afterMs: number }>) {
  let memory: WaMasterMemory = createEmptyMemory(USER, Date.now(), 86_400_000);
  let now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const out: Array<{ text: string; body: string; escalate: boolean; tools: string[]; memory: WaMasterMemory }> = [];
  for (const line of lines) {
    const text = typeof line === 'string' ? line : line.text;
    now += typeof line === 'string' ? 20_000 : line.afterMs;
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
    out.push({ text, body: body(r), escalate: Boolean(r.escalateHuman), tools: r.toolsUsed ?? [], memory });
  }
  return out;
}

describe('quickDigit / resolveQuick', () => {
  it.each([
    ['2', 2],
    ['2.', 2],
    ['2)', 2],
    ['2️⃣', 2],
    ['opción 3', 3],
    ['opcion 3', 3],
    ['la 4', 4],
    ['el 1', 1],
    ['número 2', 2],
  ])('"%s" is option %i', (text, n) => {
    expect(quickDigit(text)).toBe(n);
  });

  it.each(['quiero 2 pizzas', 'dame 2', '25', 'el 2 de la lista de precios', 'hola', ''])('"%s" is not a bare option', (text) => {
    expect(quickDigit(text)).toBeNull();
  });

  const state = { atMs: 1_000, options: [{ label: 'A', say: 'di A' }, { label: 'B', say: 'di B' }] };
  it('translates a fresh digit into the option sentence', () => {
    expect(resolveQuick('2', state, 2_000)?.say).toBe('di B');
  });
  it('ignores a digit out of range, stale options, or no options', () => {
    expect(resolveQuick('3', state, 2_000)).toBeNull();
    expect(resolveQuick('1', state, 1_000 + QUICK_TTL_MS + 1)).toBeNull();
    expect(resolveQuick('1', null, 2_000)).toBeNull();
    expect(resolveQuick('1', undefined, 2_000)).toBeNull();
  });
  it('renders keycap lines', () => {
    expect(renderQuick(state.options, '_pista_')).toMatch(/1️⃣ A\n2️⃣ B\n0️⃣ Menú principal\n\n_pista_/);
  });
  it('recognises the ways back to the main menu, and nothing else', () => {
    for (const ok of ['0', '0️⃣', 'menu', 'Menú', 'menú principal', 'inicio', 'volver', 'reiniciar']) {
      expect(isMainMenuCommand(ok), ok).toBe(true);
    }
    for (const no of ['quiero ver el menu de toro bravo', 'menu de pizzas', '10', 'el 0 de la lista']) {
      expect(isMainMenuCommand(no), no).toBe(false);
    }
  });
});

describe('greeting with numbered options', () => {
  it('offers real actions and each number does what it says', async () => {
    const t = await conversation(['hola', '1']);
    expect(t[0]!.body).toMatch(/1️⃣ Buscar comida/);
    expect(t[0]!.body).toMatch(/2️⃣ Ver el menú/);
    expect(t[0]!.body).toMatch(/3️⃣ Tengo un negocio/);
    expect(t[0]!.body).toMatch(/4️⃣ Hablar con una persona/);
    expect(t[0]!.body.length).toBeLessThan(600);
    // 1 → asks where they are (the real first step of a search).
    expect(t[1]!.body).toMatch(/dónde estás/);
    expect(t[1]!.tools).toContain('quick_option');
  });

  it('"4" reaches a person', async () => {
    const t = await conversation(['hola', '4']);
    expect(t[1]!.escalate).toBe(true);
  });

  it('"quiero hablar con una persona", typed by hand, also reaches a person', async () => {
    const t = await conversation(['quiero hablar con una persona']);
    expect(t[0]!.escalate).toBe(true);
    expect(t[0]!.body).not.toMatch(/no te entendí/);
  });

  it('"3" opens the business submenu (register, how it works, prices, example, kit, renew)', async () => {
    const t = await conversation(['hola', '3']);
    expect(t[1]!.body).not.toMatch(/no te entendí/);
    expect(t[1]!.body).toMatch(/1️⃣ Registrar mi negocio/);
    expect(t[1]!.body).toMatch(/2️⃣ ¿Qué es y cómo funciona\?/);
    expect(t[1]!.body).toMatch(/3️⃣ Planes y precios/);
    expect(t[1]!.body).toMatch(/4️⃣ Ver un menú de ejemplo/);
    expect(t[1]!.body).toMatch(/5️⃣ Kit Portamenú/);
    expect(t[1]!.body).toMatch(/6️⃣ Ya soy cliente: renovar o pagar/);
    expect(t[1]!.body).toMatch(/0️⃣ Menú principal/);
  });

  it('"2" asks which restaurant (no invented one)', async () => {
    const t = await conversation(['hola', '2']);
    expect(t[1]!.body).not.toMatch(/no te entendí/);
    expect(t[1]!.body).toMatch(/restaurante|menú/i);
  });

  it('while the place is being asked, a bare number asks for the place again (never a list of "1")', async () => {
    const t = await conversation(['hola', '1', '1']);
    expect(t[2]!.body).toMatch(/dónde estás/);
    expect(t[2]!.body).not.toMatch(/directorio|1️⃣ \*/);
    expect(t[2]!.body).toMatch(/0️⃣ Menú principal/);
  });

  it('options expire: a digit long after is not an option', async () => {
    const t = await conversation(['hola', { text: '1', afterMs: QUICK_TTL_MS + 60_000 }]);
    expect(t[1]!.tools).not.toContain('quick_option');
  });

  it('a reply without numbers of its own shows the main menu, and the next number reads that menu', async () => {
    const t = await conversation(['hola', 'gracias por todo']);
    expect(t[1]!.body).toMatch(/0️⃣ Menú principal/);
    expect(t[1]!.memory.summary.quickOptions?.options).toHaveLength(4);
  });
});

describe('restaurant list and restaurant actions', () => {
  const search = 'necesito comida rapida cerca de altamira caracas';

  it('the list is numbered, short, and a number opens that restaurant', async () => {
    const t = await conversation([search, '2']);
    const names = [...t[0]!.body.matchAll(/^\dï¸?⃣ \*([^*]+)\*/gm)];
    expect(t[0]!.body).toMatch(/^1️⃣ \*/m);
    expect(t[0]!.body).toMatch(/^2️⃣ \*/m);
    expect(t[0]!.body).not.toMatch(/https?:\/\//); // no wall of links in the list
    expect(t[0]!.body).toMatch(/Responde con el número/);
    void names;
    const second = /^2️⃣ \*([^*]+)\*/m.exec(t[0]!.body)![1]!;
    expect(t[1]!.memory.summary.activeRestaurant?.nombre).toBe(second);
    expect(t[1]!.body).toMatch(/https?:\/\//);
    expect(t[1]!.body).toMatch(/1️⃣ Ver .+ y precios/);
    expect(t[1]!.body).toMatch(/2️⃣ Lo más barato/);
    expect(t[1]!.body).toMatch(/Ver otros restaurantes/);
  });

  it('on a restaurant, "2" shows the cheapest and "1" the first category, from its real menu', async () => {
    const cheapest = await conversation([search, '1', '2']);
    expect(cheapest[2]!.tools).toContain('quick_option');
    expect(cheapest[2]!.body).toMatch(/COP/);
    expect(cheapest[2]!.body).not.toMatch(/no te entendí/);
    const category = await conversation([search, '1', '1']);
    expect(category[2]!.body).toMatch(/HAMBURGUESAS/);
    expect(category[2]!.body).toMatch(/COP/);
  });

  it('picking a restaurant never reads its own name as a product ("No veo esa combinación")', async () => {
    const t = await conversation(['hola', '1', 'hamburguesas', 'estoy en Los Palos Grandes, Caracas', '1']);
    expect(t[4]!.body).not.toMatch(/No veo esa combinación/);
    expect(t[4]!.body).toMatch(/TORO BRAVO/);
    expect(t[4]!.body).toMatch(/1️⃣/);
  });

  it('"hacer mi pedido" hands off to the restaurant menu with the context', async () => {
    const t = await conversation([search, '1', '3']);
    // QA shops: no assistant → /v/{slug}?h= (cart seed on traditional menu).
    expect(t[2]!.body).toMatch(/\/v\/[^?\s]+\?h=/);
    expect(t[2]!.body).not.toMatch(/chatbot=1/);
    expect(t[2]!.body.length).toBeLessThan(500);
  });

  it('"0" from a restaurant starts again at the main menu: the restaurant on the table is gone', async () => {
    const t = await conversation([search, '1', '0']);
    expect(t[1]!.memory.summary.activeRestaurant?.nombre).toBeTruthy();
    expect(t[2]!.body).toMatch(/Soy el asistente de \*ElMenúXFA\*/);
    expect(t[2]!.body).toMatch(/1️⃣ Buscar comida cerca de mí/);
    expect(t[2]!.body).toMatch(/0️⃣ Menú principal/);
    expect(t[2]!.memory.summary.activeRestaurant).toBeNull();
    expect(t[2]!.memory.summary.lastRestaurants).toEqual([]);
    expect(t[2]!.memory.summary.quickOptions?.options.length).toBe(4);
  });

  it('"menú" typed at any point restarts too, and a pending question does not block it', async () => {
    const t = await conversation(['hola', '1', 'menú']);
    expect(t[2]!.body).toMatch(/Soy el asistente de \*ElMenúXFA\*/);
    expect(t[2]!.memory.summary.brainPending).toBeNull();
  });

  it('every reply of the consumer closes with the way back to the main menu (escalations excepted)', async () => {
    const t = await conversation([search, '1', '2', '3', 'cuánto cuesta el delivery', 'gracias por todo', 'no entiendo nada de esto']);
    for (const turn of t) {
      if (turn.escalate) continue;
      expect(turn.body, turn.text).toMatch(/0️⃣ Menú principal/);
    }
  });

  it('"Ver más opciones" is a number too and does not repeat shops', async () => {
    const t = await conversation([search, 'muestrame otros']);
    const more = /^(\d)️⃣ Ver más opciones/m.exec(t[0]!.body);
    if (!more) return; // fewer shops than one page: nothing to page
    const t2 = await conversation([search, more[1]!]);
    const first = [...t2[0]!.body.matchAll(/^\d️⃣ \*([^*]+)\*/gm)].map((m) => m[1]);
    const next = [...t2[1]!.body.matchAll(/^\d️⃣ \*([^*]+)\*/gm)].map((m) => m[1]);
    expect(next.filter((n) => first.includes(n))).toEqual([]);
  });

  it('a digit with no options on screen keeps the old behaviour (no crash, no invented option)', async () => {
    const t = await conversation(['7']);
    expect(t[0]!.tools).not.toContain('quick_option');
    expect(t[0]!.body.length).toBeGreaterThan(0);
  });

  it('a number of items is not an option', async () => {
    const t = await conversation([search, 'quiero 2 hamburguesas']);
    expect(t[1]!.tools).not.toContain('quick_option');
  });
});

describe('the business number: its own numbered menu', () => {
  const MERCHANT = '584140821633';
  const CATALOG_ROW = [
    { comercioId: 'c-qa-trueno', publicName: 'Pizzas El Trueno', slug: 'pizzas-el-trueno', whatsapp: MERCHANT, telefonos: null, supervisionWhatsapp: null },
  ];

  async function merchantTalk(lines: string[]) {
    let memory: WaMasterMemory = createEmptyMemory(MERCHANT, Date.now(), 86_400_000);
    let now = Date.UTC(2026, 10, 29, 12, 0, 0);
    const out: Array<{ body: string; memory: WaMasterMemory; escalate: boolean }> = [];
    for (const text of lines) {
      now += 20_000;
      const r = await runWaMasterOrchestrator(
        {
          fromDigits: MERCHANT,
          text,
          messageId: `m_${Math.random().toString(36).slice(2)}`,
          nowMs: now,
          identity: resolveWaMasterIdentity({ fromDigits: MERCHANT, catalog: CATALOG_ROW }),
          memory,
        },
        cfg(),
        { executeDiscovery: qaDiscovery, loadShopDelivery: loadQaDelivery, loadPublicMenu: loadQaMenu, handoffStore: createMemoryWaHandoffStore(), compose: async () => null },
      );
      memory = r.memory;
      out.push({ body: body(r), memory, escalate: Boolean(r.escalateHuman) });
    }
    return out;
  }

  it('the greeting offers the business actions, and each number is a real one', async () => {
    const t = await merchantTalk(['hola']);
    expect(t[0]!.body).toMatch(/Pizzas El Trueno/);
    expect(t[0]!.body).toMatch(/1️⃣ Gestionar mi negocio/);
    expect(t[0]!.body).toMatch(/2️⃣ Cambiar tasas y cobros/);
    expect(t[0]!.body).toMatch(/0️⃣ Menú principal/);
  });

  it('"2" changes the rate through the business assistant, and "0" brings the menu back', async () => {
    const t = await merchantTalk(['hola', '2', '0']);
    expect(t[1]!.body).toMatch(/app\.elmenuxfa\.com\/asistente\?h=/);
    expect(t[2]!.body).toMatch(/Veo \*Pizzas El Trueno\* ligado/);
    expect(t[2]!.memory.summary.quickOptions?.options.length).toBe(8);
  });

  it('a rate answer offers its two real ways (the assistant, or the panel) and "1" takes the first', async () => {
    const t = await merchantTalk(['hola', 'quiero cambiar la tasa']);
    expect(t[1]!.body).toMatch(/1️⃣ Hacerlo con el asistente del negocio/);
    expect(t[1]!.body).toMatch(/2️⃣ Lo hago yo en el panel/);
    expect(t[1]!.body).toMatch(/0️⃣ Menú principal/);
    expect(t[1]!.memory.summary.quickOptions?.options.map((o) => o.say)).toEqual(['sí', 'lo hago yo']);
    const again = await merchantTalk(['hola', 'quiero cambiar la tasa', '1']);
    expect(again[2]!.body).toMatch(/app\.elmenuxfa\.com\/asistente\?h=/);
  });

  it.each(['hola buenas noches', 'hey que tal', 'buenas tardes amigo', 'holaaa'])(
    '"%s" is a greeting: the business greeting with its numbered actions, never the raw menu dump',
    async (text) => {
      const t = await merchantTalk([text]);
      expect(t[0]!.body).toMatch(/Veo \*Pizzas El Trueno\* ligado/);
      expect(t[0]!.body).toMatch(/1️⃣ Gestionar mi negocio/);
      expect(t[0]!.body).not.toMatch(/lectura pública|Sin productos visibles/);
    },
  );

  it.each(['ayuda', 'me ayudas', 'buenas tardes, me ayudas?', 'que puedes hacer', 'hola alguien?'])(
    '"%s" explains what can be done and shows the actions, not the menu dump',
    async (text) => {
      const t = await merchantTalk([text]);
      expect(t[0]!.body).toMatch(/Esto puedo hacer por ti/);
      expect(t[0]!.body).toMatch(/1️⃣ Gestionar mi negocio/);
      expect(t[0]!.body).toMatch(/0️⃣ Menú principal/);
      expect(t[0]!.body).not.toMatch(/lectura pública|Sin productos visibles|No pude cargar/);
    },
  );
});

describe('small talk always gets a friendly answer with the options (consumer)', () => {
  it.each(['ok', 'dale', 'si', 'no', 'jajaja', '👍'])('"%s" is acknowledged, no "no te entendí"', async (text) => {
    const t = await conversation([text]);
    expect(t[0]!.body).toMatch(/Qué quieres hacer ahora/);
    expect(t[0]!.body).toMatch(/1️⃣ Buscar comida/);
    expect(t[0]!.body).toMatch(/0️⃣ Menú principal/);
    expect(t[0]!.body).not.toMatch(/no te entend/i);
  });

  it.each(['ayuda', 'me ayudas', 'info', 'que haces', '?'])('"%s" says what the assistant does and offers the options', async (text) => {
    const t = await conversation([text]);
    expect(t[0]!.body).toMatch(/Esto puedo hacer por ti/);
    expect(t[0]!.body).toMatch(/1️⃣ Buscar comida/);
    expect(t[0]!.body).not.toMatch(/no te entend/i);
  });

  it('a real request that merely contains these words is not swallowed', async () => {
    const t = await conversation(['quiero pizza ok']);
    expect(t[0]!.body).not.toMatch(/Qué quieres hacer ahora|Esto puedo hacer por ti/);
  });

  it('an answer to an open question is still read as an answer ("si" to a pending offer)', async () => {
    const t = await conversation(['quiero comer algo', 'si']);
    expect(t[1]!.body).not.toMatch(/Qué quieres hacer ahora/);
  });
});
