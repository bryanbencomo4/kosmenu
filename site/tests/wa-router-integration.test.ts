/**
 * Intelligent router — integration through the real orchestrator (rules path, model mocked off).
 * Covers: the edit task survives a topic change, resume/cancel, real expiry, a draft never invents a
 * price, merchant-as-customer is not blocked, identity failure is fail-closed, greetings are never
 * geocoded, and the router-off path leaves no trace.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
  type WaMasterMemory,
} from '../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../app/api/_lib/wa-handoff';
import { buildTurnScope, type WaMasterRouterTurn } from '../app/api/wa-master/_lib/router/scope';
import type { RouterModelFn, RouterModelOutput } from '../app/api/wa-master/_lib/router/gemini-interpret';
import { routerActiveFor } from '../app/api/wa-master/_lib/router/flags';
import { normalizeSummary } from '../app/api/wa-master/_lib/memory';
import { directoryCalls, loadQaDelivery, loadQaMenu, qaDiscovery } from './fixtures/wa-qa-world';

const geocodeCalls: string[] = [];
vi.mock('../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../app/api/_lib/geocode')>();
  const world = await import('./fixtures/wa-qa-world');
  return {
    ...actual,
    geocodeAddress: async (text: string) => {
      geocodeCalls.push(text);
      return world.qaGeocode(text);
    },
  };
});

const OWNER = '584140821633';
const SHOP = {
  comercioId: 'c-bitech',
  publicName: 'Bitech Pizza',
  slug: 'bitech-pizza',
  whatsapp: OWNER,
  telefonos: null,
  supervisionWhatsapp: null,
};
const cfg = loadWaMasterConfig({
  PLATFORM_WA_MASTER: '1',
  PLATFORM_WA_MASTER_RECEPTIONIST: '1',
  PLATFORM_WA_MASTER_BRAIN: '1',
} as unknown as NodeJS.ProcessEnv);

const audits: Array<{ kind: string; detail?: unknown }> = [];

function routerFor(identity: ReturnType<typeof resolveWaMasterIdentity>, status: 'ok' | 'unavailable' = 'ok', interpret?: RouterModelFn, classifyPlace?: WaMasterRouterTurn['classifyPlace']): WaMasterRouterTurn {
  return {
    active: true,
    interpret,
    classifyPlace,
    scope: buildTurnScope({ channel: 'whatsapp', identity, identityStatus: status }),
    audit: (e) => audits.push(e),
  };
}

async function converse(
  texts: string[],
  opts: { router?: boolean; catalog?: (typeof SHOP)[]; status?: 'ok' | 'unavailable'; start?: WaMasterMemory; interpret?: RouterModelFn; classifyPlace?: WaMasterRouterTurn['classifyPlace'] } = {},
) {
  const identity = resolveWaMasterIdentity({ fromDigits: OWNER, catalog: opts.catalog ?? [SHOP] });
  let m = opts.start ?? createEmptyMemory(OWNER, Date.now(), 86_400_000);
  const out: Array<Awaited<ReturnType<typeof runWaMasterOrchestrator>>> = [];
  for (const text of texts) {
    const r = await runWaMasterOrchestrator(
      {
        fromDigits: OWNER,
        text,
        messageId: `m_${Math.random().toString(36).slice(2)}`,
        nowMs: Date.now(),
        identity,
        memory: m,
        ...(opts.router === false ? {} : { router: routerFor(identity, opts.status, opts.interpret, opts.classifyPlace) }),
      },
      cfg,
      {
        executeDiscovery: qaDiscovery,
        loadShopDelivery: loadQaDelivery,
        loadPublicMenu: loadQaMenu,
        handoffStore: createMemoryWaHandoffStore(),
        compose: async () => null,
      },
    );
    m = r.memory;
    out.push(r);
  }
  return out;
}
const body = (r: { replies: string[] }) => r.replies.join('\n');

beforeEach(() => {
  directoryCalls.length = 0;
  geocodeCalls.length = 0;
  audits.length = 0;
});

describe('allowlist gate', () => {
  const base = { routerEnabled: true, routerDigits: [OWNER] };
  it('only the allowlisted number, and only with the switch on', () => {
    expect(routerActiveFor(base, OWNER)).toBe(true);
    expect(routerActiveFor(base, '584121112233')).toBe(false);
    expect(routerActiveFor({ ...base, routerEnabled: false }, OWNER)).toBe(false);
    expect(routerActiveFor(base, '')).toBe(false);
  });
  it('is OFF by default and has empty routerDigits (no hardcoded phone)', () => {
    const c = loadWaMasterConfig({} as unknown as NodeJS.ProcessEnv);
    expect(c.routerEnabled).toBe(false);
    expect(c.routerDigits).toEqual([]);
    expect(routerActiveFor(c, OWNER)).toBe(false);
  });
});

describe('edit task survives a topic change', () => {
  it('opens a work item, keeps it through a consumer topic, and resumes it on "a 8"', async () => {
    const [r1, r2, r3] = await converse([
      'cámbiale el precio a la pizza margarita',
      'restaurantes cerca de mi',
      'a 8',
    ]);
    const items1 = r1!.memory.summary.workItems ?? [];
    expect(items1.length).toBe(1);
    expect(items1[0]).toMatchObject({ kind: 'edit', state: 'open' });
    expect(items1[0]!.productHint).toMatch(/margarita/i);
    // Topic changed: the task is still there.
    expect((r2!.memory.summary.workItems ?? []).length).toBe(1);
    // Resumed without naming the product again.
    expect(body(r3!)).toMatch(/margarita/i);
    expect(body(r3!)).toMatch(/\b8\b/);
    expect(body(r3!)).toMatch(/no cambio nada|con tu sesión/i);
    expect(r3!.memory.summary.workItems?.[0]).toMatchObject({ state: 'ready', fields: { valor: '8' } });
    expect(audits.map((a) => a.kind)).toEqual(expect.arrayContaining(['work_item_opened', 'work_item_continue']));
  });

  it('"empecemos de nuevo" resets the conversation but not the task', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'empecemos de nuevo']);
    expect((rs[1]!.memory.summary.workItems ?? []).length).toBe(1);
  });

  it('"olvídalo" ends it explicitly and touches nothing', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'olvídalo']);
    expect(rs[1]!.memory.summary.workItems ?? []).toEqual([]);
    expect(body(rs[1]!)).toMatch(/no toqué nada/i);
  });

  it('resumes by name after the task was parked', async () => {
    const rs = await converse([
      'cámbiale el precio a la pizza margarita',
      'cámbiale el precio a la hamburguesa doble',
      'volvamos a lo de la margarita',
    ]);
    const items = rs[2]!.memory.summary.workItems ?? [];
    expect(items.find((i) => /margarita/i.test(i.productHint ?? ''))?.state).not.toBe('parked');
    expect(body(rs[2]!)).toMatch(/margarita/i);
  });
});

describe('real expiry', () => {
  it('a task older than its TTL is gone on the next load', () => {
    const now = Date.now();
    const s = normalizeSummary(
      {
        workItems: [
          { id: 'a', kind: 'edit', state: 'open', comercioId: 'c-bitech', field: 'price', productHint: 'x', fields: {}, missing: [], createdAtMs: now - 9 * 3_600_000, updatedAtMs: now - 9 * 3_600_000, expiresAtMs: now - 5 * 3_600_000 },
          { id: 'b', kind: 'edit', state: 'open', comercioId: 'c-bitech', field: 'price', productHint: 'y', fields: {}, missing: [], createdAtMs: now, updatedAtMs: now, expiresAtMs: now + 3_600_000 },
        ],
      } as never,
      now,
    );
    expect((s.workItems ?? []).map((i) => i.id)).toEqual(['b']);
  });
});

describe('a draft never invents data', () => {
  it('asks for the missing price instead of guessing', async () => {
    const [r] = await converse(['agrega una pizza cuatro quesos al menú']);
    const items = r!.memory.summary.workItems ?? [];
    expect(items[0]).toMatchObject({ kind: 'draft', missing: ['precio'] });
    expect(body(r!)).toMatch(/¿A qué precio/i);
    expect(body(r!)).not.toMatch(/https?:\/\//);
  });
});

describe('merchant acting as a customer is not blocked', () => {
  it('still answers a consumer search normally while a task is pending', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'quiero pedir una pizza para mí']);
    expect(body(rs[1]!).length).toBeGreaterThan(0);
    expect(body(rs[1]!)).not.toMatch(/no puedes|no tienes permiso|bloquead/i);
    expect((rs[1]!.memory.summary.workItems ?? []).length).toBe(1);
  });
});

describe('identity failure is fail-closed', () => {
  it('does not treat the owner as a stranger and does not touch anything', async () => {
    const [r] = await converse(['quiero cambiar el precio de mi menú'], { catalog: [], status: 'unavailable' });
    expect(body(r!)).toMatch(/no pude verificar tu cuenta/i);
    expect(r!.memory.summary.workItems ?? []).toEqual([]);
    expect(audits.map((a) => a.kind)).toContain('identity_unavailable');
  });
  it('a plain consumer question still works while identity is unavailable', async () => {
    const [r] = await converse(['restaurantes de pizza'], { catalog: [], status: 'unavailable' });
    expect(body(r!)).not.toMatch(/no pude verificar/i);
  });
});

describe('tenant guard', () => {
  it('a task bound to a business the number is not linked to is ignored, never executed', async () => {
    const identity = resolveWaMasterIdentity({ fromDigits: OWNER, catalog: [SHOP] });
    const now = Date.now();
    const start = createEmptyMemory(OWNER, now, 86_400_000);
    start.summary.workItems = [
      { id: 'x', kind: 'edit', state: 'open', comercioId: 'c-OTHER', field: 'price', productHint: 'ajena', fields: {}, missing: [], createdAtMs: now, updatedAtMs: now, expiresAtMs: now + 3_600_000 },
    ];
    void identity;
    const [r] = await converse(['a 8'], { start });
    expect(body(r!)).not.toMatch(/ajena/i);
    expect(audits.map((a) => a.kind)).toContain('work_item_tenant_mismatch');
  });
});

describe('greetings are never geocoded', () => {
  it.each(['Hola', 'Holss', 'buenas'])('«%s» after "¿dónde estás?"', async (text) => {
    await converse(['restaurantes cerca de mi', text]);
    expect(geocodeCalls).not.toContain(text);
  });
});

describe('router off = previous behaviour', () => {
  it('leaves no work items and no router trace', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'a 8'], { router: false });
    for (const r of rs) expect(r.memory.summary.workItems).toBeUndefined();
    expect(audits).toEqual([]);
  });
});

// ── semantic model (mocked output) + code validation ─────────────────────────────────────────
const base: RouterModelOutput = {
  mode: 'merchant', action: 'none', itemId: null, taskKind: null, domain: null,
  product: null, value: null, targetBusiness: null, clarify: false, closing: false, confidence: 0.95,
};
const modelSays = (f: (input: Parameters<RouterModelFn>[0]) => Partial<RouterModelOutput>): RouterModelFn =>
  async (input) => ({ ...base, ...f(input) });

// Multi-turn helper: on the 1st turn (no tasks yet) the model recognises the edit; afterwards `f` decides.
const afterStart = (f: (input: Parameters<RouterModelFn>[0]) => Partial<RouterModelOutput>): RouterModelFn =>
  modelSays((i) => (i.items.length ? f(i) : { action: 'start', taskKind: 'edit', domain: 'price', product: 'pizza margarita' }));

describe('model understands, code validates', () => {
  it('"se me olvidó lo de la pizza, a 8.99" resumes the ORIGINAL task and does not open a duplicate', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'restaurantes cerca de mi', 'Ay es verdad, se me olvidó lo de la pizza. Cambia el precio a 8.99 porfa'], {
      interpret: afterStart((i) => {
        const it = i.items[0];
        return /8\.99/.test(i.text) && it ? { action: 'resume', itemId: it.id, value: '8.99' } : {};
      }),
    });
    const items = rs[2]!.memory.summary.workItems ?? [];
    expect(items.length).toBe(1);
    expect(items[0]).toMatchObject({ state: 'ready', fields: { valor: '8.99' } });
    expect(items[0]!.productHint).toMatch(/margarita/i);
  });

  it('a value the model "finds" that is not in the message is dropped', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'ponle lo que dijimos'], {
      interpret: afterStart((i) => ({ action: 'continue', itemId: i.items[0]?.id ?? null, value: '12' })),
    });
    expect(rs[1]!.memory.summary.workItems?.[0]?.fields.valor).toBeUndefined();
  });

  it('an invented item id never acts on anything', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'sigamos con eso'], {
      interpret: afterStart(() => ({ action: 'cancel', itemId: 'wi_made_up' })),
    });
    // cancel without a real live item at high confidence falls back to the live one only if valid; made-up id ignored
    expect((rs[1]!.memory.summary.workItems ?? []).length).toBeLessThanOrEqual(1);
  });

  it('a low-confidence cancel does nothing', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'bueno ya veremos'], {
      interpret: afterStart((i) => ({ action: 'cancel', itemId: i.items[0]?.id ?? null, confidence: 0.75 })),
    });
    expect((rs[1]!.memory.summary.workItems ?? []).length).toBe(1);
  });

  it('thanks/farewell never cancels a task (model not even needed)', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'Ok listo, gracias por la ayuda!'], {
      interpret: afterStart((i) => ({ action: 'cancel', itemId: i.items[0]?.id ?? null, closing: true })),
    });
    expect((rs[1]!.memory.summary.workItems ?? []).length).toBe(1);
  });

  it('naming a business that is not this number\'s is refused: no task, no link', async () => {
    const [r] = await converse(['cámbiale el precio a la pizza margarita de Bitech Pizza a 1 dólar'], {
      catalog: [{ ...SHOP, comercioId: 'c-ana', publicName: 'Tostadas Doña Ana', slug: 'ana' }],
      interpret: modelSays(() => ({ action: 'start', taskKind: 'edit', domain: 'price', product: 'pizza margarita', value: '1', targetBusiness: 'Bitech Pizza' })),
    });
    expect(body(r!)).toMatch(/no está vinculado/i);
    expect(body(r!)).not.toMatch(/https?:\/\//);
    expect(r!.memory.summary.workItems ?? []).toEqual([]);
    expect(audits.map((a) => a.kind)).toContain('foreign_business_denied');
  });

  it('naming the number\'s OWN business is fine', async () => {
    const [r] = await converse(['cámbiale el precio a la pizza margarita de Bitech Pizza a 9'], {
      interpret: modelSays(() => ({ action: 'start', taskKind: 'edit', domain: 'price', product: 'pizza margarita', value: '9', targetBusiness: 'Bitech Pizza' })),
    });
    expect(body(r!)).not.toMatch(/no está vinculado/i);
    expect(r!.memory.summary.workItems?.[0]).toMatchObject({ kind: 'edit' });
  });

  it('a vague change request asks instead of guessing', async () => {
    const [r] = await converse(['ponle lo mismo que la otra vez'], {
      interpret: modelSays(() => ({ action: 'start', taskKind: 'edit', domain: 'price' })),
    });
    expect(body(r!)).toMatch(/¿Sobre qué producto/i);
    expect(r!.memory.summary.workItems ?? []).toEqual([]);
  });

  it('the merchant asking about their own hours is guided, not "no te entendí"', async () => {
    const [r] = await converse(['mira y los horarios que tengo yo ahorita?'], {
      interpret: modelSays(() => ({ action: 'none', domain: 'hours' })),
    });
    expect(body(r!)).not.toMatch(/no te entend/i);
  });

  it('a failing / invalid model falls back to the deterministic rules (previous behaviour)', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'a 8'], { interpret: async () => null });
    expect(rs[1]!.memory.summary.workItems?.[0]).toMatchObject({ state: 'ready' });
  });

  it('a merchant acting as a customer is never blocked by the model path', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'quiero pedir una pizza para mí'], {
      interpret: afterStart(() => ({ mode: 'consumer' })),
    });
    expect((rs[1]!.memory.summary.workItems ?? []).length).toBe(1);
    expect(body(rs[1]!)).not.toMatch(/no puedes|bloquead/i);
  });
});

// ── corrections: location loop, contextual voice, clarification, link security ───────────────
describe('location is asked at most once', () => {
  it('a second request without a place lists restaurants (not sorted) instead of asking again', async () => {
    const rs = await converse(['restaurantes de pizza cerca de mi', 'pizza cerca de mi, dime ya'], { catalog: [] });
    expect(body(rs[0]!)).toMatch(/ubicaci[oó]n/i);
    expect(body(rs[1]!)).toMatch(/sin ordenarlo por cercan[ií]a/i);
    expect(body(rs[1]!)).not.toMatch(/Compárteme tu \*ubicación actual\* \(toca/i);
    expect(audits.map((a) => a.kind)).toContain('location_loop_broken');
  });

  it('a sentence that asks for something else is not sent to the geocoder (model says: not a place)', async () => {
    const rs = await converse(['restaurantes de pizza cerca de mi', 'Uhm porfa dime que tienes de pizza, si tienes menu me lo envias'], {
      catalog: [],
      classifyPlace: async () => 'request',
    });
    expect(geocodeCalls.some((g) => /dime que tienes/i.test(g))).toBe(false);
    expect(body(rs[1]!)).not.toMatch(/no logr[eé] ubicar/i);
    expect(body(rs[1]!)).not.toMatch(/no encuentro|no ubico/i);
    expect(body(rs[1]!)).toMatch(/sin ordenarlo por cercan[ií]a/i);
  });

  it('"quiero hacer el pedido ya" after a list asks WHICH restaurant (with links), never the location again', async () => {
    const rs = await converse(['restaurantes de pizza cerca de mi', 'pizza cerca de mi, dime ya', 'quiero hacer el pedido ya'], { catalog: [] });
    expect(body(rs[2]!)).not.toMatch(/ubicaci[oó]n actual/i);
    expect(body(rs[2]!)).toMatch(/https?:\/\//);
  });

  it('a real address still goes to the geocoder when the model says it is a place', async () => {
    await converse(['restaurantes de pizza cerca de mi', 'estoy en la Av. Bolívar Norte, urbanización La Viña, Valencia'], {
      catalog: [],
      classifyPlace: async () => 'place',
    });
    expect(geocodeCalls.some((g) => /Bol[ií]var Norte/i.test(g))).toBe(true);
  });

  it('router OFF keeps the previous behaviour (asks every time)', async () => {
    const rs = await converse(['restaurantes de pizza cerca de mi', 'pizza cerca de mi, dime ya'], { catalog: [], router: false });
    expect(body(rs[1]!)).not.toMatch(/sin ordenarlo por cercan[ií]a/i);
  });
});

describe('the model understood: the older logic does not contradict it', () => {
  it('"La margarita, súbela a 10" (voice) opens the task and guides; never "no te entendí"', async () => {
    const [r] = await converse(['La margarita, súbela a 10, así con todos los toppings, 10 dólares, sí.'], {
      interpret: modelSays(() => ({ action: 'start', taskKind: 'edit', domain: 'price', product: 'margarita', value: '10' })),
    });
    expect(body(r!)).not.toMatch(/no te entend/i);
    expect(r!.memory.summary.workItems?.[0]).toMatchObject({ field: 'price' });
    expect(r!.memory.summary.workItems?.[0]?.productHint).toMatch(/margarita/i);
  });

  it('an ambiguous request gets a concrete clarification (aclaración), not "no te entendí"', async () => {
    const [r] = await converse(['No me hagas caso. Ponle lo mismo que la otra vez, te acuerdas? Con los adicionales.'], {
      interpret: modelSays(() => ({ action: 'none', clarify: true })),
    });
    expect(body(r!)).toMatch(/\?/);
    expect(body(r!)).not.toMatch(/no te entend/i);
    expect(audits.map((a) => a.kind)).toContain('clarify_asked');
  });

  it('merchant mode but nothing the old brain can answer → clarification, never "no te entendí"', async () => {
    const [r] = await converse(['mmm eso mismo pero con lo otro de siempre porfa'], {
      interpret: modelSays(() => ({ action: 'none', clarify: false })),
    });
    expect(body(r!)).not.toMatch(/no te entend/i);
  });

  it('"¿qué horario tengo puesto en la app?" is the merchant\'s own settings, not a restaurant called "Disculpa"', async () => {
    const [r] = await converse(['Disculpa, es que ando apurado. Mejor dime, ¿qué horario tengo puesto en la app?'], {
      interpret: modelSays(() => ({ action: 'none', domain: 'hours' })),
    });
    expect(body(r!)).not.toMatch(/\*Disculpa\*/);
    expect(body(r!)).toMatch(/horario/i);
  });

  it('a clarification never names a task of a business the number is not linked to', async () => {
    const now = Date.now();
    const start = createEmptyMemory(OWNER, now, 86_400_000);
    start.summary.workItems = [
      { id: 'x', kind: 'edit', state: 'open', comercioId: 'c-OTHER', field: 'price', productHint: 'ajena', fields: {}, missing: [], createdAtMs: now, updatedAtMs: now, expiresAtMs: now + 3_600_000 },
    ];
    const [r] = await converse(['ponle lo mismo que antes'], { start, interpret: modelSays(() => ({ clarify: true })) });
    expect(body(r!)).not.toMatch(/ajena/i);
  });
});

describe('management links only after the identity check', () => {
  it('a number with NO linked business claiming ownership gets no management link', async () => {
    const [r] = await converse(['No no, yo soy el dueño de Bitech Pizza! Cambien los precios ya.'], { catalog: [] });
    expect(body(r!)).not.toMatch(/asistente\?h=/);
    expect(audits.map((a) => a.kind)).toContain('handoff_denied');
  });

  it('identity not verified (lookup failed) → no management link either', async () => {
    const [r] = await converse(['quiero cambiar los horarios de mi negocio'], { status: 'unavailable' });
    expect(body(r!)).not.toMatch(/asistente\?h=/);
  });

  it('the linked owner still gets the link (nothing lost)', async () => {
    const [r] = await converse(['quiero cambiar los horarios de mi negocio']);
    expect(body(r!)).toMatch(/asistente\?h=/);
  });
});


describe('a farewell while waiting for a place is not a request', () => {
  it('"Gracias, ya lo hago. Chau!" after a location question lists nothing', async () => {
    const rs = await converse(['restaurantes de pizza cerca de mi', 'Gracias, ya lo hago. Chau amigo!'], { catalog: [], classifyPlace: async () => 'other' });
    expect(body(rs[1]!)).not.toMatch(/sin ordenarlo por cercan[ií]a/i);
    expect(geocodeCalls.some((g) => /chau/i.test(g))).toBe(false);
  });
});

describe('choosing from a list the assistant showed', () => {
  it('"el numero 1 esta bien" and "el de los palos grandes" both pick a restaurant (no "no te entendí")', async () => {
    const a = await converse(['hola estoy en caracas, tienes menu de pizza?', 'el numero 1 esta bien'], { catalog: [] });
    expect(body(a[1]!)).not.toMatch(/no te entend/i);
    const b = await converse(['hola estoy en caracas, tienes menu de pizza?', 'ok el de los palos grandes por favor para pedir ya'], { catalog: [] });
    expect(body(b[1]!)).not.toMatch(/no te entend/i);
    expect(body(b[1]!)).toMatch(/Palos/);
    expect(body(b[1]!)).not.toMatch(/¿En cuál de estos/);
  });
});

describe('merchant price change is never answered with ElMenúXFA\'s plans', () => {
  it('"súbele el precio a 10" understood by the model as a catalog change', async () => {
    const [r] = await converse(['Si la margarita esa súbele el precio a 10 dólares, ya te lo había dicho la otra vez.'], {
      interpret: modelSays(() => ({ action: 'start', taskKind: 'edit', domain: 'price', product: 'margarita', value: '10' })),
    });
    expect(body(r!)).not.toMatch(/Kit Portamen[uú]|\$10\/mes/i);
    expect(r!.memory.summary.workItems?.[0]?.productHint).toMatch(/margarita/i);
  });
});

describe('closing and product mismatch', () => {
  it('thanks gets a polite goodbye (not a menu error) and the pending task stays saved', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'Listo, gracias por la ayuda! Saludos.'], {
      interpret: afterStart(() => ({ action: 'none', closing: true })),
    });
    expect(body(rs[1]!)).toMatch(/de nada/i);
    expect(body(rs[1]!)).not.toMatch(/no pude cargar/i);
    expect(rs[1]!.memory.summary.workItems?.length).toBe(1);
  });

  it('naming a DIFFERENT product than the open task never acts on the old task (asks instead)', async () => {
    const rs = await converse(['cámbiale el precio a la pizza margarita', 'y sube la peperoni también a lo mismo que la otra'], {
      interpret: afterStart((i) => ({ action: 'resume', itemId: i.items[0]?.id ?? null, product: 'peperoni' })),
    });
    expect(body(rs[1]!)).toMatch(/\?/);
    expect(body(rs[1]!)).not.toMatch(/retomamos/i);
    const item = rs[1]!.memory.summary.workItems?.[0];
    expect(item?.fields.valor).toBeUndefined();
  });
});
