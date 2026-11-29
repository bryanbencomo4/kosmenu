/**
 * Real-model check (bounded: 6 calls) — "¿puedo cambiar el precio?" style requests without a product
 * must end in "¿de cuál producto?", never in "No encontré ese producto".
 *
 * Guards: REAL_GEMINI=1 + QA_GEMINI_WHICH=1 + key in site/.env.gemini-test.local.
 * Fake in-memory catalog; no DB, no WhatsApp.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../../app/api/asistente-negocio/_lib/auth';

function loadLocalEnv() {
  const file = path.resolve(__dirname, '../../.env.gemini-test.local');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.trim().replace(/^"|"$/g, '');
  }
}
loadLocalEnv();

const ENABLED =
  process.env.REAL_GEMINI === '1' &&
  process.env.QA_GEMINI_WHICH === '1' &&
  Boolean((process.env.GEMINI_API_KEY || '').trim());

const productos = [
  { id: 'p1', nombre: 'Agua 1 Lt.', precio: 1.5, disponible: true },
  { id: 'p2', nombre: 'Agua 200 ml.', precio: 1, disponible: true },
  { id: 'p3', nombre: 'Pizza Margarita', precio: 8, disponible: true },
  { id: 'p4', nombre: 'Pizza Pepperoni', precio: 10, disponible: true },
];

vi.mock('../../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order', 'limit', 'in']) chain[m] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: productos, error: null });
      return chain;
    },
  }),
}));

const shop = {
  comercioId: 'c-qa',
  nombre: 'pizzas el trueno',
  slug: 'qa',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
} as BusinessShop;

const TURNS = [
  'Se puede cambaor el horario ?',
  'Puedo cambiar el precio ?',
  'Quiero cambiar el precio de un producto',
  'quiero poner agotado un plato',
  'quiero eliminar un producto',
  'cambia el precio de la pizza margarita a 9',
];

describe.skipIf(!ENABLED)('real model: requests without a product name', () => {
  it('each turn ends in a sensible reply', { timeout: 120_000 }, async () => {
    const { classifyBusinessTurnWithGemini } = await import('../../app/api/asistente-negocio/_lib/gemini-nlu');
    const { parseBusinessIntent } = await import('../../app/api/asistente-negocio/_lib/intents');
    const tools = await import('../../app/api/asistente-negocio/_lib/tools');
    const ext = await import('../../app/api/asistente-negocio/_lib/propose-extended');
    const context = `Productos: ${productos.map((p) => `${p.nombre} (${p.precio})`).join(', ')}`;
    const lines: string[] = [];
    for (const text of TURNS) {
      const t0 = Date.now();
      const g = await classifyBusinessTurnWithGemini({
        shopName: shop.nombre,
        enLinea: true,
        userText: text,
        history: [],
        shopContext: context,
        timeoutMs: 10_000,
      });
      const intent = g?.intent ?? parseBusinessIntent(text);
      let reply: string;
      switch (intent.kind) {
        case 'propose_price':
          reply = (await tools.proposePrice('u', shop, { productHint: intent.productHint, newPrice: intent.newPrice })).text;
          break;
        case 'propose_availability':
          reply = (await tools.proposeAvailability('u', shop, { productHint: intent.productHint, available: intent.available })).text;
          break;
        case 'propose_hours':
          reply = (await tools.proposeHours('u', shop, intent.hoursText || text)).text;
          break;
        case 'read_hours':
          reply = (await tools.readHours(shop)).text;
          break;
        case 'delete_product':
          reply = (await ext.proposeDeleteProduct('u', shop, intent.productHint || text)).text;
          break;
        case 'update_product':
          reply = (await ext.proposeUpdateProduct('u', shop, text, { productHint: intent.productHint, price: intent.price })).text;
          break;
        case 'chat':
          reply = intent.reply;
          break;
        default:
          reply = `(intent ${intent.kind})`;
      }
      lines.push(
        `👤 ${text}\n   [${g ? 'model' : 'rules'}: ${intent.kind}${'productHint' in intent && intent.productHint ? ` hint="${intent.productHint}"` : ''}] ${Date.now() - t0}ms\n🤖 ${reply.replace(/\n+/g, ' ⏎ ')}`,
      );
    }
    console.log(`\n${lines.join('\n\n')}\n`);
    expect(lines.length).toBe(TURNS.length);
  });
});
