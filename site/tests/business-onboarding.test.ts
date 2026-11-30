import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildNewShopRow,
  menuAiFailureText,
  normalizeShopSlug,
  readMenuAiResponse,
  normalizeWhatsappE164,
} from '../app/api/asistente-negocio/onboarding/_lib/onboarding';
import { translateAuthError } from '../app/asistente-negocio/onboarding/auth-errors';

(globalThis as unknown as { React: typeof React }).React = React;

const user = { id: 'user-1' };
const authMock = vi.fn(async () => user as { id: string } | null);
const membershipMock = vi.fn();

type Row = Record<string, unknown>;
const db: { comercios: Row[]; catalogos: Row[]; inserts: Row[]; uploads: string[] } = {
  comercios: [],
  catalogos: [],
  inserts: [],
  uploads: [],
};

function fakeClient() {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      const rows = () => ((db as unknown as Record<string, Row[]>)[table] || []).filter((r) => filters.every(([k, v]) => r[k] === v));
      const builder = {
        select: () => builder,
        eq: (k: string, v: unknown) => {
          filters.push([k, v]);
          return builder;
        },
        order: () => builder,
        then: (resolve: (v: unknown) => unknown) => resolve({ data: rows(), count: rows().length, error: null }),
        limit: () =>
          Object.assign(Promise.resolve({ data: rows(), error: null }), {
            maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
          }),
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        insert: (row: Row) => ({
          select: () => ({
            single: () => {
              db.inserts.push(row);
              const created = { id: `shop-${db.inserts.length}`, nombre: row.nombre, slug: row.slug };
              db.comercios.push({ ...row, ...created });
              return Promise.resolve({ data: created, error: null });
            },
          }),
        }),
      };
      return builder;
    },
    storage: {
      from: () => ({
        upload: (path: string) => {
          db.uploads.push(path);
          return Promise.resolve({ error: null });
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/menu-scans/${path}` } }),
      }),
    },
  };
}

vi.mock('../app/api/_lib/supabase-user-auth', () => ({
  getUserFromBearerRequest: () => authMock(),
}));
vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => fakeClient(),
}));
vi.mock('../app/api/asistente-negocio/_lib/auth', () => ({
  resolveMembership: (...args: unknown[]) => membershipMock(...args),
}));
vi.mock('../app/_lib/business-assistant', () => ({
  isBusinessAssistantApiEnabled: () => true,
  BUSINESS_ASSISTANT_APP_HOME: 'https://app.elmenuxfa.com/',
  BUSINESS_ASSISTANT_LOGIN_URL: 'https://app.elmenuxfa.com/?next=/asistente',
  BUSINESS_ASSISTANT_CANONICAL_APP_PATH: 'https://app.elmenuxfa.com/asistente',
  BUSINESS_ASSISTANT_NEXT_PATH: '/asistente-negocio',
}));

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request('http://localhost/api/asistente-negocio/onboarding', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer user-jwt', ...headers },
    body: JSON.stringify(body),
  });
}

const shop = (over: Partial<Record<string, unknown>> = {}) => ({
  comercioId: 'shop-9',
  nombre: 'Arepera Luna',
  slug: 'arepera-luna',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: false,
  horarios: null,
  ...over,
});

describe('onboarding helpers', () => {
  it('builds the same slug format as the app', () => {
    expect(normalizeShopSlug('Arepera La Ñapa & Café ')).toBe('arepera-la-napa-y-cafe');
    expect(normalizeShopSlug('  --Pizzería   #1!! ')).toBe('pizzeria-1');
    expect(normalizeShopSlug('🍔🍔')).toBe('');
  });

  it('normalizes the WhatsApp people actually type', () => {
    expect(normalizeWhatsappE164('0412-1234567')).toBe('+584121234567');
    expect(normalizeWhatsappE164('412 123 4567')).toBe('+584121234567');
    expect(normalizeWhatsappE164('+58 412 123 4567')).toBe('+584121234567');
    expect(normalizeWhatsappE164('+57 300 123 4567')).toBe('+573001234567');
    expect(normalizeWhatsappE164('12345')).toBeNull();
    expect(normalizeWhatsappE164('')).toBeNull();
  });

  it('new shop stays unpublished until a plan is active and is never billing-exempt', () => {
    const row = buildNewShopRow({
      ownerId: 'u',
      nombre: ' Arepera Luna ',
      slug: 'arepera-luna',
      categoria: 'Restaurante',
      whatsapp: '+584121234567',
      direccion: '',
    });
    expect(row).toMatchObject({
      owner_id: 'u',
      nombre: 'Arepera Luna',
      en_linea: false,
      billing_exempt: false,
      onboarding_completed: true,
      recibe_pedidos_whatsapp: true,
      moneda: 'USD',
      metodos_pago: ['Efectivo'],
    });
  });

  it('AI failure text is always Spanish and never echoes the function error', () => {
    expect(menuAiFailureText(503, null)).toMatch(/ocupada/);
    expect(menuAiFailureText(401, null)).toMatch(/sesión/);
    expect(menuAiFailureText(402, { error: 'You need more credits to use AI' })).toMatch(/créditos/);
    expect(menuAiFailureText(429, { error: 'You have reached your monthly AI usage limit' })).toMatch(/límite/);
    expect(menuAiFailureText(504, null)).toMatch(/Ver menú/);
    for (const error of ['GEMINI_API_KEY missing', 'Error inserting productos: null value in column', 'Unknown error']) {
      const text = menuAiFailureText(500, { error });
      expect(text).not.toMatch(/KEY|insert|column|Unknown/i);
      expect(text).toMatch(/foto|platos/);
    }
  });

  it('reads the AI function answer like the app', () => {
    expect(readMenuAiResponse(200, { created_categories: 3, created_products: 12, catalog_name: 'Menú Principal' }, 'x')).toEqual({
      ok: true,
      createdCategories: 3,
      createdProducts: 12,
      catalogName: 'Menú Principal',
    });
    expect(readMenuAiResponse(503, { error: 'busy', retryable: true }, 'x')).toMatchObject({ ok: false });
    expect(readMenuAiResponse(200, null, 'x')).toMatchObject({ ok: false });
  });

  it('auth errors read like the app', () => {
    expect(translateAuthError('Invalid login credentials')).toMatch(/incorrectos/);
    expect(translateAuthError('Email not confirmed')).toMatch(/confirm/);
    expect(translateAuthError('User already registered')).toMatch(/Ya tengo cuenta/);
    expect(translateAuthError('email rate limit exceeded')).toMatch(/minuto/);
    expect(translateAuthError('weird')).not.toMatch(/weird/);
  });
});

describe('POST /api/asistente-negocio/onboarding', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    db.comercios = [];
    db.catalogos = [];
    db.inserts = [];
    db.uploads = [];
    authMock.mockImplementation(async () => user);
    membershipMock.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('requires a signed-in owner', async () => {
    authMock.mockImplementation(async () => null);
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(post({ action: 'create_business', nombre: 'X', categoria: 'Bar', whatsapp: '04121234567' }));
    expect(res.status).toBe(401);
  });

  it('creates the business with a free slug, unpublished', async () => {
    membershipMock.mockResolvedValue({ list: [], selected: null });
    db.comercios.push({ id: 'other', slug: 'arepera-luna' });
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(
      post({ action: 'create_business', nombre: 'Arepera Luna', categoria: 'Restaurante', whatsapp: '0412 1234567', ciudad: 'Maracaibo' }),
    );
    const json = (await res.json()) as { ok: boolean; slug: string; comercioId: string };
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.slug).toBe('arepera-luna-2');
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0]).toMatchObject({
      owner_id: 'user-1',
      whatsapp: '+584121234567',
      direccion: 'Maracaibo',
      en_linea: false,
      billing_exempt: false,
    });
  });

  it('a double tap never creates a second business', async () => {
    membershipMock.mockResolvedValue({ list: [shop()], selected: shop() });
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(post({ action: 'create_business', nombre: 'Otra', categoria: 'Bar', whatsapp: '04121234567' }));
    const json = (await res.json()) as { existing: boolean; comercioId: string };
    expect(json.existing).toBe(true);
    expect(json.comercioId).toBe('shop-9');
    expect(db.inserts).toHaveLength(0);
  });

  it('another menu in the same account is created only when asked for, never twice for the same name', async () => {
    membershipMock.mockResolvedValue({ list: [shop()], selected: shop() });
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const body = { action: 'create_business', nombre: 'Sushi Luna', categoria: 'Restaurante', whatsapp: '0414 7654321', additional: true };
    const res = await POST(post(body));
    const json = (await res.json()) as { ok: boolean; existing: boolean; slug: string };
    expect(json.ok).toBe(true);
    expect(json.existing).toBe(false);
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0]).toMatchObject({ owner_id: 'user-1', whatsapp: '+584147654321', en_linea: false, billing_exempt: false });

    // The same name again (a double tap) returns the one that exists.
    membershipMock.mockResolvedValue({ list: [shop(), shop({ comercioId: 'shop-10', nombre: 'Sushi Luna', slug: 'sushi-luna' })], selected: null });
    const again = await POST(post(body));
    const j2 = (await again.json()) as { existing: boolean; comercioId: string };
    expect(j2.existing).toBe(true);
    expect(j2.comercioId).toBe('shop-10');
    expect(db.inserts).toHaveLength(1);
  });

  it('only staff-owned shops count: a collaborator cannot be blocked by, or edit, a shop that is not theirs', async () => {
    membershipMock.mockResolvedValue({ list: [shop({ role: 'staff' })], selected: null });
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(post({ action: 'create_business', nombre: 'Mi Propio Local', categoria: 'Bar', whatsapp: '04121234567' }));
    expect(((await res.json()) as { existing: boolean }).existing).toBe(false);
    expect(db.inserts).toHaveLength(1);
  });

  it('rejects an incomplete WhatsApp with a friendly hint', async () => {
    membershipMock.mockResolvedValue({ list: [], selected: null });
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(post({ action: 'create_business', nombre: 'Arepera', categoria: 'Bar', whatsapp: '0412-12' }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { text: string }).text).toMatch(/WhatsApp/);
  });

  it('cannot prepare the menu of a shop the user does not own', async () => {
    membershipMock.mockResolvedValue({ list: [], selected: null });
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(post({ action: 'menu_prepare', comercioId: 'someone-else' }));
    expect(res.status).toBe(403);
  });

  it('prepares a typed menu: ownership checked, catalog name returned', async () => {
    membershipMock.mockResolvedValue({ list: [shop()], selected: shop() });
    db.catalogos.push({ comercio_id: 'shop-9', nombre: 'Carta' });
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(post({ action: 'menu_prepare', comercioId: 'shop-9' }));
    expect(await res.json()).toEqual({ ok: true, catalogName: 'Carta', categoryIds: [] });
  });

  it('uploads the menu photo to menu-scans under the shop folder', async () => {
    membershipMock.mockResolvedValue({ list: [shop()], selected: shop() });
    const fd = new FormData();
    fd.append('comercioId', 'shop-9');
    fd.append('file', new File([new Uint8Array(2048)], 'carta.jpg', { type: 'image/jpeg' }));
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(
      new Request('http://localhost/api/asistente-negocio/onboarding', {
        method: 'POST',
        headers: { authorization: 'Bearer user-jwt' },
        body: fd,
      }),
    );
    const json = (await res.json()) as { ok: boolean; imageUrl: string; catalogName: string };
    expect(json.ok).toBe(true);
    expect(db.uploads[0]).toMatch(/^shop-9\/\d+_[0-9a-f]{6}\.jpg$/);
    expect(json.imageUrl).toContain('/menu-scans/shop-9/');
    expect(json.catalogName).toBe('Menu principal');
  });

  it('refuses a photo for a shop the user does not own', async () => {
    membershipMock.mockResolvedValue({ list: [], selected: null });
    const fd = new FormData();
    fd.append('comercioId', 'someone-else');
    fd.append('file', new File([new Uint8Array(2048)], 'carta.jpg', { type: 'image/jpeg' }));
    const { POST } = await import('../app/api/asistente-negocio/onboarding/route');
    const res = await POST(
      new Request('http://localhost/api/asistente-negocio/onboarding', {
        method: 'POST',
        headers: { authorization: 'Bearer user-jwt' },
        body: fd,
      }),
    );
    expect(res.status).toBe(403);
    expect(db.uploads).toHaveLength(0);
  });
});

describe('menu AI from the device (same call as the app)', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('sends the owner session and the app body for a typed menu', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ created_categories: 2, created_products: 5, catalog_name: 'Menu principal' }), { status: 200 }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const { runMenuAi } = await import('../app/asistente-negocio/onboarding/menu-ai-client');
    const out = await runMenuAi({ token: 'user-jwt', comercioId: 'shop-9', catalogName: 'Menu principal', text: 'Arepa reina $3.5' });
    expect(out).toEqual({ ok: true, createdCategories: 2, createdProducts: 5, catalogName: 'Menu principal' });
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://proj.supabase.co/functions/v1/process-menu-gemini');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer user-jwt');
    expect((init.headers as Record<string, string>).apikey).toBe('anon-test');
    expect(JSON.parse(String(init.body))).toEqual({ comercio_id: 'shop-9', catalog_name: 'Menu principal', prompt_text: 'Arepa reina $3.5' });
  });

  it('sends file_url and image_url for a photo', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ created_categories: 1, created_products: 3 }), { status: 200 }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    const { runMenuAi } = await import('../app/asistente-negocio/onboarding/menu-ai-client');
    await runMenuAi({ token: 't', comercioId: 'shop-9', catalogName: 'M', imageUrl: 'https://cdn/x.jpg' });
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toEqual({ comercio_id: 'shop-9', catalog_name: 'M', file_url: 'https://cdn/x.jpg', image_url: 'https://cdn/x.jpg' });
  });

  it('a busy model or a dropped connection answers in friendly Spanish', async () => {
    const { runMenuAi } = await import('../app/asistente-negocio/onboarding/menu-ai-client');
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'busy', retryable: true }), { status: 503 })) as unknown as typeof fetch;
    expect(await runMenuAi({ token: 't', comercioId: 's', catalogName: 'M', text: 'x' })).toMatchObject({ ok: false, text: expect.stringMatching(/ocupada/) });
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await runMenuAi({ token: 't', comercioId: 's', catalogName: 'M', text: 'x' })).toMatchObject({ ok: false, text: expect.stringMatching(/Ver menú/) });
  });
});
describe('business chat boot for a brand-new account', () => {
  it('signed in without a business → welcome + business card, no login card', async () => {
    authMock.mockImplementation(async () => user);
    membershipMock.mockResolvedValue({ list: [], selected: null });
    const { POST } = await import('../app/api/asistente-negocio/route');
    const res = await POST(
      new Request('http://localhost/api/asistente-negocio', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer user-jwt' },
        body: JSON.stringify({}),
      }),
    );
    const json = (await res.json()) as { text: string; showBusinessSetup?: boolean; showAuthCard?: boolean };
    expect(json.showBusinessSetup).toBe(true);
    expect(json.showAuthCard).toBe(false);
    expect(json.text).toMatch(/tarjetita/);
  });

  it('a shop without dishes resumes at the menu step after a reload', async () => {
    authMock.mockImplementation(async () => user);
    membershipMock.mockResolvedValue({ list: [shop()], selected: shop() });
    (db as unknown as Record<string, Row[]>).productos = [];
    const { POST } = await import('../app/api/asistente-negocio/route');
    const res = await POST(
      new Request('http://localhost/api/asistente-negocio', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer user-jwt' },
        body: JSON.stringify({ comercioId: 'shop-9' }),
      }),
    );
    const json = (await res.json()) as { text: string; showMenuStarter?: { comercioId: string } | null };
    expect(json.showMenuStarter).toMatchObject({ comercioId: 'shop-9', nombre: 'Arepera Luna' });
    expect(json.text).toMatch(/Solo falta tu menú/);
  });

  it('a shop with dishes gets its normal home (no menu card)', async () => {
    authMock.mockImplementation(async () => user);
    membershipMock.mockResolvedValue({ list: [shop()], selected: shop() });
    (db as unknown as Record<string, Row[]>).productos = [{ comercio_id: 'shop-9', id: 'p1' }];
    const { POST } = await import('../app/api/asistente-negocio/route');
    const res = await POST(
      new Request('http://localhost/api/asistente-negocio', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer user-jwt' },
        body: JSON.stringify({ comercioId: 'shop-9' }),
      }),
    );
    const json = (await res.json()) as { text: string; showMenuStarter?: unknown };
    expect(json.showMenuStarter).toBeNull();
    expect(json.text).not.toMatch(/Solo falta tu menú/);
  });

  it('signed out → login card, no business card', async () => {
    authMock.mockImplementation(async () => null);
    const { POST } = await import('../app/api/asistente-negocio/route');
    const res = await POST(
      new Request('http://localhost/api/asistente-negocio', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
    );
    const json = (await res.json()) as { showBusinessSetup?: boolean; showAuthCard?: boolean };
    expect(json.showAuthCard).toBe(true);
    expect(json.showBusinessSetup).toBe(false);
  });
});

describe('onboarding cards (WhatsApp style, in the chat)', () => {
  it('auth card offers signup with terms, inside the chat', async () => {
    const { BusinessAuthCard } = await import('../app/asistente-negocio/BusinessAuthCard');
    const html = renderToStaticMarkup(React.createElement(BusinessAuthCard, { onAuthed: () => {} }));
    expect(html).toContain('Crea tu cuenta gratis');
    expect(html).toContain('Paso 1 de 4');
    expect(html).toContain('type="password"');
    expect(html).toContain('/terminos');
    expect(html).toContain('/privacidad');
    expect(html).not.toContain('app.elmenuxfa.com/?next');
  });

  it('setup card lists the business types', async () => {
    const { BusinessSetupCard } = await import('../app/asistente-negocio/onboarding/BusinessSetupCard');
    const html = renderToStaticMarkup(React.createElement(BusinessSetupCard, { getToken: () => 't', onCreated: () => {} }));
    expect(html).toContain('Paso 2 de 4');
    expect(html).toContain('Pizzería');
    expect(html).toContain('WhatsApp para pedidos');
  });

  it('menu card offers photo and typed list', async () => {
    const { MenuStarterCard } = await import('../app/asistente-negocio/onboarding/MenuStarterCard');
    const html = renderToStaticMarkup(
      React.createElement(MenuStarterCard, {
        shop: { comercioId: 's', nombre: 'Luna', slug: 'luna' },
        getToken: () => 't',
        onDone: () => {},
        onLater: () => {},
      }),
    );
    expect(html).toContain('Paso 3 de 4');
    expect(html).toContain('Fotos de la carta');
    expect(html).toContain('Galería (varias)');
    expect(html).toContain('multiple');
    expect(html).toContain('Escribir platos');
    expect(html).toContain('capture="environment"');
  });

  it('ready card shows the public link and how to go live', async () => {
    const { MenuReadyCard, activatePlanHref } = await import('../app/asistente-negocio/onboarding/MenuReadyCard');
    const created = { comercioId: 's', nombre: 'Luna', slug: 'arepera-luna' };
    const html = renderToStaticMarkup(
      React.createElement(MenuReadyCard, {
        shop: created,
        result: { createdCategories: 2, createdProducts: 5, catalogName: 'Menu principal' },
        onSeeMenu: () => {},
        onAddProduct: () => {},
        onActivatePlan: () => {},
      }),
    );
    expect(html).toContain('Activar mi plan aquí');
    expect(html).toContain('Paso 4 de 4');
    expect(html).toContain('/v/arepera-luna');
    expect(html).toContain('5 productos');
    expect(html).toMatch(/\$10\/mes/);
    expect(activatePlanHref(created)).toMatch(/^https:\/\/wa\.me\/\d+\?text=/);
    expect(decodeURIComponent(activatePlanHref(created))).toContain('arepera-luna');
  });
});
