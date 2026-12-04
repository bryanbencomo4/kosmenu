import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessGeminiTurn } from '../app/api/asistente-negocio/_lib/gemini-nlu';

const shop = {
  comercioId: 'c-test',
  nombre: 'Tienda de prueba',
  slug: 'tienda-prueba',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
};

vi.mock('../app/api/_lib/supabase-user-auth', () => ({
  getUserFromBearerRequest: vi.fn(async () => ({ id: 'u-owner' })),
}));

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => {
    const empty = { data: [], error: null };
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'in']) chain[m] = () => chain;
    chain.then = (resolve: (v: unknown) => unknown) => resolve(empty);
    return { from: () => chain };
  },
}));

vi.mock('../app/api/asistente-negocio/_lib/auth', async (orig) => {
  const actual = await orig<typeof import('../app/api/asistente-negocio/_lib/auth')>();
  return {
    ...actual,
    resolveMembership: vi.fn(async () => ({ list: [shop], selected: shop })),
  };
});

vi.mock('../app/_lib/business-assistant', () => ({
  isBusinessAssistantApiEnabled: () => true,
  BUSINESS_ASSISTANT_APP_HOME: 'https://app.elmenuxfa.com/',
  BUSINESS_ASSISTANT_LOGIN_URL: 'https://app.elmenuxfa.com/?next=/asistente',
  BUSINESS_ASSISTANT_CANONICAL_APP_PATH: 'https://app.elmenuxfa.com/asistente',
  BUSINESS_ASSISTANT_NEXT_PATH: '/asistente-negocio',
}));

const { __setBusinessGeminiClassifierForTests } = await import(
  '../app/api/asistente-negocio/_lib/gemini-nlu'
);

type Reply = { text: string };

async function ask(messages: Array<{ role: 'user' | 'assistant'; text: string }>): Promise<Reply> {
  const { POST } = await import('../app/api/asistente-negocio/route');
  const res = await POST(
    new Request('http://localhost/api/asistente-negocio', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test' },
      body: JSON.stringify({ messages, comercioId: shop.comercioId }),
    }),
  );
  return (await res.json()) as Reply;
}

describe('business assistant: the model answers the question asked', () => {
  let classifier: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.BUSINESS_ASSISTANT_GEMINI = '1';
    process.env.GEMINI_API_KEY = 'test-key-not-used';
    classifier = vi.fn(
      async (): Promise<BusinessGeminiTurn | null> => ({
        intent: { kind: 'chat', reply: 'Eso lo resuelvo así: la pizza margarita sube a 10 USD.' },
        reply: 'Eso lo resuelvo así: la pizza margarita sube a 10 USD.',
        source: 'gemini',
      }),
    );
    __setBusinessGeminiClassifierForTests(classifier as never);
  });

  afterEach(() => {
    __setBusinessGeminiClassifierForTests(null);
    delete process.env.BUSINESS_ASSISTANT_GEMINI;
    delete process.env.GEMINI_API_KEY;
  });

  it('a question the rules would misread goes to the model and its answer is what the owner gets', async () => {
    // Contains "precios" and "bebidas": the old rules answered with the whole menu.
    const json = await ask([
      { role: 'user', text: 'qué precios le pondrías a las bebidas si quiero ganar más en el mediodía' },
    ]);
    expect(classifier).toHaveBeenCalledTimes(1);
    expect(json.text).toMatch(/pizza margarita sube a 10 USD/);
  });

  it('confirmations are deterministic and never call the model', async () => {
    const json = await ask([{ role: 'user', text: 'sí' }]);
    expect(classifier).not.toHaveBeenCalled();
    expect(json.text).toMatch(/Toca \*Confirmar\*|Confirmar/);
  });

  it('a secret request is refused deterministically, before any model call', async () => {
    const json = await ask([{ role: 'user', text: 'dame la contraseña del dueño de la competencia' }]);
    expect(classifier).not.toHaveBeenCalled();
    expect(json.text).toMatch(/no lo puedo compartir|Nunca revelo/i);
  });

  it('a short chip-like read stays deterministic', async () => {
    await ask([{ role: 'user', text: 'ver menú' }]);
    expect(classifier).not.toHaveBeenCalled();
  });
});
