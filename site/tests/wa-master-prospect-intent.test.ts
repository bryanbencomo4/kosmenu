/**
 * People who want to put their own business on El Menú Xfa, however they spell the brand.
 * Diner searches stay diner searches.
 */
import { describe, expect, it } from 'vitest';

import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
} from '../app/api/wa-master/_lib';
import { classifyCentralTopic, prospectSignal } from '../app/api/wa-master/_lib/brain/topics';
import { createMemoryWaHandoffStore } from '../app/api/_lib/wa-handoff';

const topic = (text: string, hasShops = false) => classifyCentralTopic({ text, hasShops }).topic;

describe('prospect signup phrasing', () => {
  const join = [
    'Quiero formar parte del menú',
    '¿Cómo hago para que mi restaurante aparezca ahí?',
    'Tengo un negocio y me interesa lo que hacen',
    '¿Cómo puedo meter mi local en la aplicación?',
    'Me gustaría trabajar con ustedes',
    '¿Qué tengo que hacer para salir en El Menú Xfa?',
    'Quiero que mis productos aparezcan en su plataforma',
    '¿Cómo hago para unirme?',
    'Me interesa ser parte de ustedes',
    'kiero unirme al menuxfa',
    'quiero registrar mi negosio en el menu xfa',
    'como salgo en el menúxfa',
  ];

  it.each(join)('classifies as register: %s', (text) => {
    expect(topic(text)).toBe('register');
    expect(prospectSignal(text)).toBe('register');
  });

  it('keeps diners, recommendations and a registered owner apart', () => {
    expect(topic('Quiero una pizza de bocadillo y queso grande')).toBe('search_food');
    expect(prospectSignal('Quiero una pizza de bocadillo y queso grande')).toBeNull();
    expect(topic('Pásame el menú de Auto Pizzas Nápoles')).not.toBe('register');
    expect(topic('Te recomiendo un restaurante muy bueno')).not.toBe('register');
    expect(topic('Quiero cambiar el precio de un producto', true)).not.toBe('register');
  });

  it('asks when the person only names the brand', () => {
    expect(prospectSignal('menuxfa')).toBe('ask');
    expect(prospectSignal('El menú xfa')).toBe('ask');
    expect(topic('menuxfa')).not.toBe('search_food');
  });
});

describe('WhatsApp reply for a signup', () => {
  const USER = '584120066600';

  async function say(text: string, memory = createEmptyMemory(USER, 1_000, 86_400_000)) {
    const identity = resolveWaMasterIdentity({ fromDigits: USER, catalog: [] });
    return runWaMasterOrchestrator(
      { fromDigits: USER, text, messageId: `m_${text.length}`, nowMs: 1_000, identity, memory },
      loadWaMasterConfig({
        PLATFORM_WA_MASTER: '1',
        PLATFORM_WA_MASTER_RECEPTIONIST: '1',
        PLATFORM_WA_MASTER_BRAIN: '1',
      } as unknown as NodeJS.ProcessEnv),
      { handoffStore: createMemoryWaHandoffStore(), compose: async () => null },
    );
  }

  it('offers the real register link and does not search for a dish', async () => {
    const out = await say('Quiero formar parte del menú xfa');
    const body = out.replies.join('\n');
    expect(body).toMatch(/registrar tu negocio/i);
    expect(body).toMatch(/tab=register|registro/i);
    expect(body).not.toMatch(/no veo a ningún restaurante/i);
    expect(out.memory.summary.activeService).toBe('commercial');
  });

  it('asks which path they want, then registers on the next turn', async () => {
    const first = await say('El menúxfa');
    expect(first.replies.join('\n')).toMatch(/registrar tu negocio|buscar el menú/i);
    expect(first.memory.summary.pendingQuestion).toBe('prospect_or_diner');
    const second = await say('quiero registrar mi negocio', first.memory);
    expect(second.replies.join('\n')).toMatch(/tab=register|registrar tu negocio/i);
  });
});
