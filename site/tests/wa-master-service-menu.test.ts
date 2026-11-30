/**
 * Everything about the SERVICE itself, reachable by number or by words: register, how it works, prices,
 * example, kit, renew / pay / due date / change or cancel / payment problem, and winning clients.
 * Each topic offers its own next step (never the food menu again), and every menu ends in "0".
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
import { isRenewAsk } from '../app/api/wa-master/_lib/brain/topics';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from './fixtures/wa-qa-world';

vi.mock('../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../app/api/_lib/geocode')>();
  const world = await import('./fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (text: string) => world.qaGeocode(text) };
});

const VISITOR = '584120066677';
const MERCHANT = '584140821633';
const CATALOG_ROW = [
  { comercioId: 'c-qa-trueno', publicName: 'Pizzas El Trueno', slug: 'pizzas-el-trueno', whatsapp: MERCHANT, telefonos: null, supervisionWhatsapp: null },
];
const cfg = () =>
  loadWaMasterConfig({
    PLATFORM_WA_MASTER: '1',
    PLATFORM_WA_MASTER_RECEPTIONIST: '1',
    PLATFORM_WA_MASTER_BRAIN: '1',
  } as unknown as NodeJS.ProcessEnv);

async function talk(who: string, lines: string[]) {
  let memory: WaMasterMemory = createEmptyMemory(who, Date.now(), 86_400_000);
  let now = Date.UTC(2026, 10, 29, 12, 0, 0);
  const handoffStore = createMemoryWaHandoffStore();
  const out: Array<{ body: string; tools: string[]; escalate: boolean; memory: WaMasterMemory }> = [];
  for (const text of lines) {
    now += 20_000;
    const r = await runWaMasterOrchestrator(
      {
        fromDigits: who,
        text,
        messageId: `m_${Math.random().toString(36).slice(2)}`,
        nowMs: now,
        identity: resolveWaMasterIdentity({ fromDigits: who, catalog: who === MERCHANT ? CATALOG_ROW : [] }),
        memory,
      },
      cfg(),
      { executeDiscovery: qaDiscovery, loadShopDelivery: loadQaDelivery, loadPublicMenu: loadQaMenu, handoffStore, compose: async () => null },
    );
    memory = r.memory;
    out.push({ body: r.replies.join('\n'), tools: r.toolsUsed ?? [], escalate: Boolean(r.escalateHuman), memory });
  }
  return out;
}

const numbered = (body: string) => [...body.matchAll(/^([1-9])️⃣ (.*)$/gm)].map((m) => m[2]!);

describe('a visitor discovering the service', () => {
  it('"Tengo un negocio" (3) opens the submenu, and every number leads somewhere real', async () => {
    const t = await talk(VISITOR, ['hola', '3', '2', '3', '4', '5']);
    // 2 = how it works: the three real steps, then the next steps of that topic
    expect(t[2]!.body).toMatch(/Registras tu negocio/);
    expect(numbered(t[2]!.body)).toEqual(expect.arrayContaining(['Registrar mi negocio 🏪', 'Planes y precios 💰', 'Ver un menú de ejemplo 👀']));
    // The submenu was left, so "3" now reads the how-it-works options (3 = Ver un menú de ejemplo)
    expect(t[3]!.body).toMatch(/mira uno real funcionando|ejemplo/i);
    expect(t[3]!.body).not.toMatch(/no te entendí/);
  });

  it('1 → register asks the business name, and only the way back is offered (no numbers over a name)', async () => {
    const t = await talk(VISITOR, ['hola', '3', '1']);
    expect(t[2]!.body).toMatch(/nombre de tu negocio/i);
    expect(numbered(t[2]!.body)).toEqual([]);
    expect(t[2]!.body).toMatch(/0️⃣ Menú principal/);
  });

  it('3 → prices offers register, example, how it works and a person (not the food menu)', async () => {
    const t = await talk(VISITOR, ['hola', '3', '3']);
    expect(t[2]!.body).toMatch(/\$10/);
    expect(numbered(t[2]!.body)).toEqual(['Registrar mi negocio 🏪', 'Ver un menú de ejemplo 👀', '¿Cómo funciona? 💡', 'Hablar con una persona 🙋']);
    expect(t[2]!.body).not.toMatch(/Buscar comida/);
  });

  it('5 → the kit goes to the web (never taken in chat)', async () => {
    const t = await talk(VISITOR, ['hola', '3', '5']);
    expect(t[2]!.body).toMatch(/\/kit/);
    expect(t[2]!.body).toMatch(/0️⃣ Menú principal/);
  });

  it('6 → "ya soy cliente": no business linked, so no plan is shown; a person can look it up', async () => {
    const t = await talk(VISITOR, ['hola', '3', '6']);
    expect(t[2]!.body).toMatch(/No veo un negocio ligado a este número/);
    expect(t[2]!.body).not.toMatch(/Membresía de|Próximo corte/);
    expect(numbered(t[2]!.body)[0]).toBe('Hablar con una persona 🙋');
    const person = await talk(VISITOR, ['hola', '3', '6', '1']);
    expect(person[3]!.escalate).toBe(true);
  });

  it.each([
    'tengo un negocio',
    'quiero información del servicio',
    'información para mi negocio',
    'servicio para negocios',
  ])('"%s" opens the business submenu', async (text) => {
    const t = await talk(VISITOR, [text]);
    expect(numbered(t[0]!.body)).toContain('Planes y precios 💰');
    expect(numbered(t[0]!.body)).toContain('Ya soy cliente: renovar o pagar 💳');
  });

  it('"quiero renovar" is a renewal, never a search for "renovar" near the person', async () => {
    const t = await talk(VISITOR, ['quiero renovar']);
    expect(t[0]!.body).not.toMatch(/dónde conseguir|dónde estás|cerca de ti/);
    expect(t[0]!.body).toMatch(/No veo un negocio ligado/);
  });

  it('"cómo consigo más clientes" explains what the service gives, with the funnel options', async () => {
    const t = await talk(VISITOR, ['como consigo mas clientes']);
    expect(t[0]!.body).toMatch(/QR/);
    expect(t[0]!.body).not.toMatch(/no te entendí/i);
    expect(numbered(t[0]!.body)).toContain('Registrar mi negocio 🏪');
  });

  it('"qué es elmenuxfa" ends with who it is for, not with the registration question hidden', async () => {
    const t = await talk(VISITOR, ['que es elmenuxfa']);
    expect(numbered(t[0]!.body)).toEqual(['Buscar comida cerca de mí 📍', 'Tengo un negocio 🏪', 'Hablar con una persona 🙋']);
  });

  it('"ver ejemplo de menú" offers register, prices and how it works', async () => {
    const t = await talk(VISITOR, ['ver ejemplo de menu']);
    expect(numbered(t[0]!.body)).toEqual(['Registrar mi negocio 🏪', 'Planes y precios 💰', '¿Cómo funciona? 💡', 'Hablar con una persona 🙋']);
  });
});

describe('renewing: what is asked, what is shown', () => {
  it('recognises renewal wording and ignores restyling the menu or ordering', () => {
    for (const ok of ['quiero renovar', 'renovar mi plan', 'cuando vence mi suscripcion', 'pagar mi mensualidad', 'se me vencio el plan', 'ya pague y no aparece', 'mi membresia']) {
      expect(isRenewAsk(ok), ok).toBe(true);
    }
    for (const no of ['quiero renovar mi menu', 'renovar el logo del local', 'quiero pizza', 'hice un pedido ayer', 'cuanto cuesta']) {
      expect(isRenewAsk(no), no).toBe(false);
    }
  });
});

describe('the business number: its plan and its growth', () => {
  it('the main menu has "Mi plan" and "Conseguir más clientes"', async () => {
    const t = await talk(MERCHANT, ['hola']);
    expect(numbered(t[0]!.body)).toEqual([
      'Gestionar mi negocio 🏪',
      'Cambiar tasas y cobros 💱',
      'Ver el enlace de mi menú 🔗',
      'Mi plan: renovar o ver vencimiento 💳',
      'Conseguir más clientes 📣',
      'Registrar un nuevo menú ➕',
      'Buscar comida para mí 📍',
      'Hablar con una persona 🙋',
    ]);
  });

  it('4 → "Mi plan" submenu with its real actions', async () => {
    const t = await talk(MERCHANT, ['hola', '4']);
    expect(t[1]!.body).toMatch(/Mi plan.*Pizzas El Trueno/s);
    expect(numbered(t[1]!.body)).toEqual([
      'Renovar o pagar mi plan 💳',
      'Ver cuándo vence 📅',
      'Planes y precios 💰',
      'Cambiar o cancelar mi plan ✏️',
      'Tengo un problema con un pago ⚠️',
      'Hablar con una persona 🙋',
    ]);
  });

  it('renew → the assistant with the request already loaded, and "1" opens it again', async () => {
    const t = await talk(MERCHANT, ['hola', '4', '1', '1']);
    expect(t[2]!.tools).toContain('handoff_business');
    expect(t[2]!.body).toMatch(/app\.elmenuxfa\.com\/asistente\?h=/);
    expect(t[2]!.body).toMatch(/Membresía/);
    expect(numbered(t[2]!.body)).toEqual(['Abrir mi membresía 💳', 'Prefiero hacerlo en el panel 🧭', 'Hablar con una persona 🙋']);
    expect(t[3]!.body).toMatch(/app\.elmenuxfa\.com\/asistente\?h=/);
  });

  it('"cuándo vence mi plan": the date is shown only with the verified session, never invented here', async () => {
    const t = await talk(MERCHANT, ['cuando vence mi plan']);
    expect(t[0]!.body).toMatch(/fecha de vencimiento los muestro con tu sesión verificada/);
    expect(t[0]!.body).not.toMatch(/Próximo corte|días para el próximo pago/);
    expect(t[0]!.body).toMatch(/app\.elmenuxfa\.com\/asistente\?h=/);
  });

  it('"2" in the plan menu is the panel path when the assistant link was offered', async () => {
    const t = await talk(MERCHANT, ['hola', '4', '1', '2']);
    expect(t[3]!.body).toMatch(/abre tu membresía/i);
  });

  it('change or cancel goes to a person (the terms are not published), and the person option really escalates', async () => {
    const t = await talk(MERCHANT, ['quiero cancelar mi plan', '1']);
    expect(t[0]!.body).toMatch(/lo confirma una persona/);
    expect(t[0]!.body).toMatch(/no quiero inventarlas/);
    expect(t[1]!.escalate).toBe(true);
  });

  it('a payment that does not show goes to a person, with what to have at hand', async () => {
    const t = await talk(MERCHANT, ['ya pague y no aparece mi pago']);
    expect(t[0]!.body).toMatch(/lo tiene que revisar una persona/);
    expect(t[0]!.body).toMatch(/fecha, el monto y el método/);
    expect(numbered(t[0]!.body)[0]).toBe('Hablar con una persona 🙋');
  });

  it('prices from a business: the plan options, not the prospect funnel', async () => {
    const t = await talk(MERCHANT, ['cuanto cuesta']);
    expect(t[0]!.body).toMatch(/\$10/);
    expect(numbered(t[0]!.body)).toContain('Renovar o pagar mi plan 💳');
    expect(numbered(t[0]!.body)).not.toContain('Registrar mi negocio 🏪');
  });

  it('5 → "Conseguir más clientes": its own links, a promotion, the kit', async () => {
    const t = await talk(MERCHANT, ['hola', '5']);
    expect(t[1]!.body).toMatch(/pizzas-el-trueno/);
    expect(numbered(t[1]!.body)).toEqual(['Crear una promoción 🏷️', 'Kit Portamenú 📦', 'Ver mi enlace y QR 🔗', 'Hablar con una persona 🙋']);
  });

  it('"0" from anywhere in these menus brings the main menu back', async () => {
    const t = await talk(MERCHANT, ['hola', '4', '0']);
    expect(numbered(t[2]!.body)).toContain('Mi plan: renovar o ver vencimiento 💳');
  });
});

describe('registering a new menu (same account or independent)', () => {
  it('6 → asks which kind: same account or an independent business', async () => {
    const t = await talk(MERCHANT, ['hola', '6']);
    expect(t[1]!.body).toMatch(/misma cuenta/);
    expect(t[1]!.body).toMatch(/Independiente/);
    expect(numbered(t[1]!.body)).toEqual(['Otro menú en mi misma cuenta 🏪', 'Un negocio independiente (otro número) 🆕', 'Hablar con una persona 🙋']);
    expect(t[1]!.tools).not.toContain('handoff_business');
  });

  it('same account: the web assistant gets the request loaded (no business is created from WhatsApp)', async () => {
    const t = await talk(MERCHANT, ['hola', '6', '1']);
    expect(t[2]!.tools).toContain('handoff_business');
    expect(t[2]!.body).toMatch(/app\.elmenuxfa\.com\/asistente\?h=/);
    expect(t[2]!.body).toMatch(/mismo número u otro|este mismo número u otro/);
    expect(t[2]!.body).toMatch(/no creo negocios/);
  });

  it('every reply that sends the person to the web also offers a person from the team', async () => {
    const paths: string[][] = [['hola', '6', '1'], ['hola', '6', '2'], ['hola', '1'], ['hola', '2'], ['hola', '3'], ['hola', '4'], ['hola', '5']];
    let withWeb = 0;
    for (const turns of paths) {
      const t = await talk(MERCHANT, turns);
      for (const turn of t) {
        if (!/app\.elmenuxfa\.com|elmenuxfa\.com\/asistente-negocio/i.test(turn.body)) continue;
        withWeb += 1;
        expect(turn.body, turns.join(' > ')).toMatch(/asesor|Hablar con una persona|una persona/i);
      }
    }
    expect(withWeb).toBeGreaterThan(1);
  });

  it('"¿me puedes pasar con una persona?" escalates like "necesito un asesor"', async () => {
    for (const ask of ['¿Me puedes pasar con una persona?', 'pásame con alguien', 'me pasan con un asesor']) {
      const t = await talk(MERCHANT, [ask]);
      expect(t[0]!.escalate, ask).toBe(true);
    }
  });

  it('the owner asking about their OWN hours is guided to their business (not a restaurant search)', async () => {
    for (const ask of ['qué horario tengo configurado', '¿Qué horario tengo puesto en la página?', 'cuál es mi horario']) {
      const t = await talk(MERCHANT, [ask]);
      expect(t[0]!.body, ask).toMatch(/horario/);
      expect(t[0]!.body, ask).not.toMatch(/ubicaci[oó]n actual|No encuentro/);
    }
  });

  it('"hablar con una persona" escalates AND carries a context link for a merchant (no re-explaining)', async () => {
    const t = await talk(MERCHANT, ['hola', 'necesito un asesor']);
    const last = t[t.length - 1]!;
    expect(last.escalate).toBe(true);
    expect(last.tools).toContain('handoff_business');
    expect(last.body).toMatch(/asesor se comunica/);
    expect(last.body).toMatch(/https:\/\/app\.elmenuxfa\.com\/asistente\?h=/);
    expect(last.body).toMatch(/no tienes que explicarlo de nuevo/);
  });

  it('"hablar con una persona" from a number with no business: escalates, with no link', async () => {
    const t = await talk(VISITOR, ['hola', 'necesito un asesor']);
    const last = t[t.length - 1]!;
    expect(last.escalate).toBe(true);
    expect(last.tools).not.toContain('handoff_business');
    expect(last.body).not.toMatch(/asistente\?h=/);
  });

  it('independent: the assistant is offered as a plain link (no handoff tied to this number), plus the register link', async () => {
    const t = await talk(MERCHANT, ['hola', '6', '2']);
    expect(t[2]!.tools).not.toContain('handoff_business');
    expect(t[2]!.body).toMatch(/Hazlo con el asistente del negocio aquí: https:\/\/app\.elmenuxfa\.com\/asistente/);
    expect(t[2]!.body).toMatch(/app\.elmenuxfa\.com\/\?tab=register/);
    expect(t[2]!.body).toMatch(/otro correo/);
    expect(t[2]!.body).not.toMatch(/asistente\?h=/);
    expect(numbered(t[2]!.body)[0]).toMatch(/asistente del negocio/);
    expect(numbered(t[2]!.body)).toContain('Hablar con una persona 🙋');
  });

  it('independent: "sí" resends the plain assistant link without claiming it carries the request context', async () => {
    const t = await talk(MERCHANT, ['hola', '6', '2', 'sí']);
    expect(t[3]!.body).toMatch(/Aquí lo tienes de nuevo: https:\/\/app\.elmenuxfa\.com\/asistente/);
    expect(t[3]!.body).not.toMatch(/ya tiene el contexto/);
  });

  it('in words, without the menu', async () => {
    const a = await talk(MERCHANT, ['quiero registrar un nuevo menú']);
    expect(a[0]!.body).toMatch(/misma cuenta/);
    const b = await talk(MERCHANT, ['quiero registrar otro menú en mi misma cuenta']);
    expect(b[0]!.tools).toContain('handoff_business');
    const c = await talk(MERCHANT, ['quiero registrarle el menú a un negocio independiente con otro número']);
    expect(c[0]!.body).toMatch(/tab=register/);
  });

  it('adding a product or a promotion is NOT a new menu', async () => {
    for (const text of ['quiero agregar otro producto a mi menú', 'crear una nueva promoción para mi negocio', 'agregar una nueva categoría al menú']) {
      const t = await talk(MERCHANT, [text]);
      expect(t[0]!.body, text).not.toMatch(/Independiente|misma cuenta|otro menú/);
    }
  });

  it('a person with no business linked is simply sent to register the first one', async () => {
    const t = await talk(VISITOR, ['quiero registrar un nuevo menú']);
    expect(t[0]!.body).toMatch(/nombre de tu negocio|registro/i);
    expect(t[0]!.body).not.toMatch(/misma cuenta/);
  });
});

describe('the business assistant receives the membership request', () => {
  it('greets with "tu membresía" and puts the membership chip first', async () => {
    const { greetingText } = await import('../app/api/asistente-negocio/_lib/copy');
    const { suggestBusinessChips } = await import('../app/api/asistente-negocio/_lib/chips');
    const payload = { pendingOperation: 'membership', conversationHint: 'mi membresía' } as unknown as Parameters<typeof greetingText>[0];
    expect(greetingText(payload, true)).toMatch(/tu membresía/);
    expect(greetingText(payload, true)).toMatch(/💳 Membresía/);
    const chips = suggestBusinessChips({ phase: 'boot', handoffPending: 'membership' } as Parameters<typeof suggestBusinessChips>[0]);
    expect(chips[0]?.label).toBe('💳 Ver mi membresía');
    expect(chips[0]?.text).toBe('mi membresía');
  });
});
