/**
 * Regresiones de hallazgos reales (se conservan como prueba permanente).
 *
 *  FX-1 · Router apagado: el consumidor que ya eligió/menciona un restaurante y pide productos
 *         debe conservar el restaurante y los productos, y poder completar el pedido (traspaso al
 *         asistente del comercio con contexto), no recibir otra búsqueda ni perder el restaurante.
 *  FX-2 · El extracto de la conversación del traspaso no repite el mismo mensaje del usuario.
 *
 * Estas pruebas se escribieron ANTES de la corrección y fallaban (ver informe); no se adaptaron
 * para pasar: las expectativas son el comportamiento acordado (continuidad con contexto).
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory, loadWaMasterConfig, resolveWaMasterIdentity, runWaMasterOrchestrator } from '../../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../../app/api/_lib/wa-handoff';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from '../fixtures/wa-qa-world';
import { scenarioRecorder } from './record';

vi.mock('../../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/api/_lib/geocode')>();
  const world = await import('../fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (t: string) => world.qaGeocode(t) };
});

const cfg = loadWaMasterConfig({ PLATFORM_WA_MASTER: '1', PLATFORM_WA_MASTER_RECEPTIONIST: '1', PLATFORM_WA_MASTER_BRAIN: '1' } as unknown as NodeJS.ProcessEnv);

/** Consumidor sin negocio, SIN router (comportamiento base). */
async function consumer(texts: string[]) {
  const from = '584129000002';
  const store = createMemoryWaHandoffStore();
  const identity = resolveWaMasterIdentity({ fromDigits: from, catalog: [] });
  let m = createEmptyMemory(from, Date.now(), 86_400_000);
  const replies: string[] = [];
  for (const text of texts) {
    const r = await runWaMasterOrchestrator(
      { fromDigits: from, text, messageId: `m_${Math.random()}`, nowMs: Date.now(), identity, memory: m },
      cfg,
      { executeDiscovery: qaDiscovery, loadShopDelivery: loadQaDelivery, loadPublicMenu: loadQaMenu, handoffStore: store, compose: async () => null },
    );
    m = r.memory;
    replies.push(r.replies.join('\n'));
  }
  const last = replies[replies.length - 1]!;
  // Menu-only restaurants omit chatbot=1; assistant-active ones keep it. Always extract h=.
  const code = /[?&]h=([A-Za-z0-9_-]+)/.exec(last)?.[1];
  return { replies, last, record: code ? await store.peek(code) : null };
}

describe('FX-1 · router apagado: el consumidor conserva restaurante y productos', () => {
  const rec = scenarioRecorder('FX-1');
  afterAll(() => rec.finish());
  const search = 'busco hamburguesas en Maracaibo';

  it('"quiero 2 hamburguesas de <restaurante>" lleva al asistente del comercio con restaurante, ítems y texto literal', async () => {
    const r = await consumer([search, 'quiero 2 hamburguesas de QA Burger Maracaibo']);
    rec.check('responde sobre el restaurante nombrado', /QA Burger Maracaibo/.test(r.last), r.last.slice(0, 120).replace(/\n/g, ' '));
    rec.check('entrega el enlace de ESE comercio con código de contexto', r.record?.destination === 'commerce_chatbot' && r.record.payload.slug === 'qa-burger-maracaibo', JSON.stringify(r.record?.payload.slug));
    rec.check('sin ?chatbot=1 (QA Burger no tiene asistente activo)', /\/v\/qa-burger-maracaibo\?h=/.test(r.last) && !/chatbot=1/.test(r.last), r.last.slice(0, 160).replace(/\n/g, ' '));
    rec.check('el contexto conserva los productos con su cantidad', r.record?.payload.items?.some((i) => /hamburguesa/i.test(i.name) && i.qty === 2) === true, JSON.stringify(r.record?.payload.items));
    rec.check('el contexto conserva lo que dijo la persona, literal', /2 hamburguesas de QA Burger Maracaibo/.test(r.record?.payload.conversationHint ?? ''), r.record?.payload.conversationHint ?? '');
  });

  it('"el de QA Burger, 2 hamburguesas para delivery" no pierde el restaurante ni vuelve a pedir ubicación', async () => {
    const r = await consumer([search, 'el de QA Burger, 2 hamburguesas para delivery']);
    rec.check('no vuelve a preguntar dónde está (ya hay restaurante elegido)', !/dónde estás|ubicación actual/i.test(r.last), r.last.slice(0, 140).replace(/\n/g, ' '));
    rec.check('retoma el restaurante de la lista', r.record?.payload.slug === 'qa-burger-maracaibo', JSON.stringify(r.record?.payload.slug));
    rec.check('retoma los productos y la cantidad', r.record?.payload.items?.some((i) => /hamburguesa/i.test(i.name) && i.qty === 2) === true, JSON.stringify(r.record?.payload.items));
  });

  it('control: una pregunta sobre el menú NO dispara traspaso (no se sobre-corrige)', async () => {
    const r = await consumer([search, 'qué tiene QA Burger Maracaibo']);
    rec.check('responde con el menú, sin enlace de traspaso', /Su menú:/.test(r.last) && !/chatbot=1&h=/.test(r.last), r.last.slice(0, 100).replace(/\n/g, ' '));
  });
});

describe('FX-2 · el traspaso no duplica el último mensaje en el extracto', () => {
  const rec = scenarioRecorder('FX-2');
  afterAll(() => rec.finish());

  const noConsecutiveDuplicates = (label: string, excerpt: string) => {
    const lines = excerpt.split('\n').filter(Boolean);
    rec.check(`${label}: hay extracto para comprobar`, lines.length > 0, `líneas=${lines.length}`);
    const dup = lines.some((l, i) => i > 0 && l === lines[i - 1]);
    rec.check(`${label}: ninguna línea se repite de forma consecutiva`, !dup, excerpt.replace(/\n/g, ' ⏎ ').slice(0, 300));
  };

  it('comerciante → asistente de negocio: el extracto no repite el mensaje', async () => {
    const OWNER = '584140821633';
    const shop = { comercioId: '22222222-2222-4222-8222-222222222222', publicName: 'Bitech Pizza', slug: 'bitech-pizza', whatsapp: OWNER, telefonos: null, supervisionWhatsapp: null };
    const store = createMemoryWaHandoffStore();
    const identity = resolveWaMasterIdentity({ fromDigits: OWNER, catalog: [shop] });
    const r = await runWaMasterOrchestrator(
      { fromDigits: OWNER, text: 'quiero cambiar el precio de la pizza margarita a 10', messageId: 'm_fx2', nowMs: Date.now(), identity, memory: createEmptyMemory(OWNER, Date.now(), 86_400_000) },
      cfg,
      { executeDiscovery: qaDiscovery, loadShopDelivery: loadQaDelivery, loadPublicMenu: loadQaMenu, handoffStore: store, compose: async () => null },
    );
    const code = /[?&#]h=([A-Za-z0-9_-]+)/.exec(r.replies.join('\n'))?.[1];
    const record = code ? await store.peek(code) : null;
    noConsecutiveDuplicates('negocio', record?.payload.transcriptExcerpt ?? '');
  });

  it('consumidor → asistente del comercio: el extracto no repite el mensaje', async () => {
    const r = await consumer(['busco hamburguesas en Maracaibo', 'quiero 2 hamburguesas de QA Burger Maracaibo']);
    noConsecutiveDuplicates('comercio', r.record?.payload.transcriptExcerpt ?? '');
  });
});
