/**
 * A spoken pizza is a product plus the options the shop actually configured.
 * Prices come from resolveCartLineUnitPrice, using the Auto Pizzas Nápoles ids:
 * Queso y Bocadillo base 16000, Grande option o_bd7zdd4j adds 24000.
 */
import { describe, expect, it } from 'vitest';

import { offerMemoryOf, resolveConfiguredOffer } from '../app/api/wa-master/_lib/brain/offer';
import { dishEvidence } from '../app/api/wa-master/_lib/brain/respond';
import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
  type WaMasterMemory,
} from '../app/api/wa-master/_lib';
import type { WaMasterDiscoveryExecute } from '../app/api/wa-master/_lib/discovery-bridge';
import { createMemoryWaHandoffStore } from '../app/api/_lib/wa-handoff';
import { genericOfferSnapshot, napolesOfferSnapshot } from './fixtures/catalog-offer-menu';

const napoles = napolesOfferSnapshot();
const generic = genericOfferSnapshot();
const QUESO = '8851cf86-18a5-465c-a2bc-d326a0594fbb';
const MARGARITA = '8212f2c3-3b56-4eb9-89e9-5e44c78de1cf';

describe('configured offer — Auto Pizzas Nápoles', () => {
  it('prices Grande from the size group, not the small base', () => {
    const offer = resolveConfiguredOffer(napoles, 'Quiero una pizza de bocadillo y queso grande');
    expect(offer.kind).toBe('configured');
    expect(offer.productId).toBe(QUESO);
    expect(offer.productName).toBe('Queso y Bocadillo');
    expect(offer.available).toBe(true);
    expect(offer.sizeSource).toBe('grupo');
    expect(offer.picks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ groupId: 'g_x8cpfu7o', optionId: 'o_bd7zdd4j', optionName: 'Grande', role: 'size' }),
      ]),
    );
    expect(offer.price).toBe(40000);
    expect(offer.price).not.toBe(16000);
  });

  it('asks for the size instead of quoting the small one', () => {
    const offer = resolveConfiguredOffer(napoles, 'Quiero una pizza de bocadillo y queso');
    expect(offer.kind).toBe('ask');
    expect(offer.productId).toBe(QUESO);
    expect(offer.price).toBeNull();
    expect(offer.sizeQuotes.map((size) => [size.id, size.price])).toEqual([
      ['o_c9b2j0ab', 16000],
      ['o_bd7zdd4j', 40000],
    ]);
  });

  it('adds the size-dependent extra and leaves a free removal unchanged', () => {
    const extra = resolveConfiguredOffer(napoles, 'Quiero una pizza de bocadillo y queso grande y le agrego extra');
    expect(extra.productId).toBe(QUESO);
    expect(extra.picks).toEqual(expect.arrayContaining([expect.objectContaining({ optionId: 'o_y5ru4cxr', extra: 5000, role: 'modifier' })]));
    expect(extra.price).toBe(45000);

    const plain = resolveConfiguredOffer(napoles, 'Quiero una pizza de bocadillo y queso grande');
    const without = resolveConfiguredOffer(napoles, 'Quiero esa pizza de bocadillo y queso grande sin bocadillo');
    expect(without.exclusionesIds).toEqual(['r_lem867x4']);
    expect(without.price).toBe(plain.price);
  });

  it('refuses a removal that is not configured and a pair of sizes', () => {
    const missing = resolveConfiguredOffer(napoles, 'Quiero una pizza de bocadillo y queso grande sin salsa secreta');
    expect(missing.productId).toBe(QUESO);
    expect(missing.unknown).toContain('salsa');
    expect(missing.exclusionesIds).not.toContain('salsa');
    expect(missing.price).toBe(40000);

    const clash = resolveConfiguredOffer(napoles, 'Quiero la pizza de bocadillo y queso normal y grande');
    expect(clash.kind).toBe('conflict');
    expect(clash.price).toBeNull();
  });

  it('keeps the flavor when the size changes, and the size when the flavor changes', () => {
    const large = resolveConfiguredOffer(napoles, 'Quiero una pizza de bocadillo y queso grande');
    const memory = offerMemoryOf(large);
    const smaller = resolveConfiguredOffer(napoles, 'mejor normal', memory);
    expect(smaller.productId).toBe(QUESO);
    expect(smaller.picks).toEqual(expect.arrayContaining([expect.objectContaining({ optionId: 'o_c9b2j0ab', optionName: 'Normal' })]));
    expect(smaller.price).toBe(16000);

    const swapped = resolveConfiguredOffer(napoles, 'cambiala a margarita', memory);
    expect(swapped.productId).toBe(MARGARITA);
    expect(swapped.picks).toEqual(expect.arrayContaining([expect.objectContaining({ optionId: 'o_bd7zdd4j', optionName: 'Grande' })]));
    expect(swapped.price).toBe(40000);
  });

  it('does not offer a product that is not on the published menu', () => {
    const offer = resolveConfiguredOffer(napoles, 'Quiero una pizza hawaiana grande');
    expect(offer.kind).toBe('absent');
    expect(offer.productId).toBeNull();
    expect(offer.price).toBeNull();
  });

  it('answers which size is the biggest from the prices, not the name', () => {
    const first = resolveConfiguredOffer(napoles, 'Quiero una pizza de bocadillo y queso');
    const biggest = resolveConfiguredOffer(napoles, '¿Cuál es la más grande?', offerMemoryOf(first));
    expect(biggest.productId).toBe(QUESO);
    expect(biggest.tamanoLabel).toBe('Grande');
    expect(biggest.price).toBe(40000);
  });
});

describe('configured offer — generic name, flavor in a group, size in tamanos', () => {
  it('resolves flavor and size that are not the product name', () => {
    const offer = resolveConfiguredOffer(generic, 'Quiero una pizza de bocadillo y queso grande');
    expect(offer.kind).toBe('configured');
    expect(offer.productId).toBe('p_generica');
    expect(offer.productName).toBe('Pizza');
    expect(offer.sizeSource).toBe('tamano');
    expect(offer.tamanoId).toBe('t_gra');
    expect(offer.picks).toEqual(expect.arrayContaining([expect.objectContaining({ optionId: 'o_byq', role: 'flavor' })]));
    expect(offer.price).toBe(18000);
  });

  it('charges a priced modifier and ignores a free one', () => {
    const paid = resolveConfiguredOffer(generic, 'Pizza de pepperoni grande con extra queso');
    expect(paid.productId).toBe('p_generica');
    expect(paid.picks).toEqual(expect.arrayContaining([expect.objectContaining({ optionId: 'o_pep' }), expect.objectContaining({ optionId: 'o_exq', extra: 2000 })]));
    expect(paid.price).toBe(21500);

    const free = resolveConfiguredOffer(generic, 'Pizza de pepperoni grande con maíz');
    expect(free.picks).toEqual(expect.arrayContaining([expect.objectContaining({ optionId: 'o_maiz', extra: 0 })]));
    expect(free.price).toBe(19500);
  });

  it('asks when the flavor was not chosen', () => {
    const offer = resolveConfiguredOffer(generic, '¿Tienen pizza grande?');
    expect(offer.kind).toBe('ask');
    expect(offer.price).toBeNull();
  });
});

describe('directory evidence does not require the size inside the product name', () => {
  it('matches Queso y Bocadillo at a pizzeria', () => {
    const card = {
      id: 'shop-napoles',
      slug: 'auto-pizzas-napoles',
      nombre: 'Auto Pizzas Nápoles',
      menuUrl: 'https://elmenuxfa.com/v/auto-pizzas-napoles',
      productNames: ['Queso y Bocadillo', 'Margarita'],
    };
    expect(dishEvidence(card, 'pizza de bocadillo y queso grande')).toBe('Queso y Bocadillo');
    expect(dishEvidence(card, 'pastel de chucho')).toBeNull();
  });
});

describe('WhatsApp turn keeps the combination across replies', () => {
  const USER = '584120088800';
  const snap = napolesOfferSnapshot();
  const discovery: WaMasterDiscoveryExecute = async (name) => ({
    ok: true,
    tool: name,
    restaurants: [
      {
        id: 'shop-napoles',
        slug: 'auto-pizzas-napoles',
        nombre: 'Auto Pizzas Nápoles',
        menuUrl: 'https://elmenuxfa.com/v/auto-pizzas-napoles',
        isOpen: true,
        categoria: 'pizzas',
        zona: 'Táriba',
        distanceKm: 12,
        productNames: ['Queso y Bocadillo', 'Margarita'],
      },
    ],
  });

  async function say(text: string, memory: WaMasterMemory) {
    const identity = resolveWaMasterIdentity({ fromDigits: USER, catalog: [] });
    return runWaMasterOrchestrator(
      { fromDigits: USER, text, messageId: `m_${Math.random().toString(36).slice(2)}`, nowMs: Date.now(), identity, memory },
      loadWaMasterConfig({
        PLATFORM_WA_MASTER: '1',
        PLATFORM_WA_MASTER_RECEPTIONIST: '1',
        PLATFORM_WA_MASTER_BRAIN: '1',
      } as unknown as NodeJS.ProcessEnv),
      {
        executeDiscovery: discovery,
        loadPublicMenu: async () => snap,
        handoffStore: createMemoryWaHandoffStore(),
        compose: async () => null,
      },
    );
  }

  it('quotes the large combination and then only changes the size', async () => {
    const fresh = createEmptyMemory(USER, Date.now(), 86_400_000);
    const first = await say('Quiero una pizza de bocadillo y queso grande en Valencia', fresh);
    const text = first.replies.join('\n');
    expect(text).toMatch(/Queso y Bocadillo/);
    expect(text).toMatch(/Grande/);
    expect(text).toMatch(/40\.000 COP/);
    expect(text).not.toMatch(/no veo a ningún restaurante/i);
    expect(first.memory.summary.lastMenuView?.offer?.productId).toBe(QUESO);

    const second = await say('pero normal', first.memory);
    const next = second.replies.join('\n');
    expect(next).toMatch(/Queso y Bocadillo/);
    expect(next).toMatch(/Normal/);
    expect(next).toMatch(/16\.000 COP/);
    expect(second.memory.summary.lastMenuView?.offer?.productId).toBe(QUESO);
    expect(second.memory.summary.lastMenuView?.offer?.grupos?.g_x8cpfu7o).toEqual(['o_c9b2j0ab']);
  });
});
