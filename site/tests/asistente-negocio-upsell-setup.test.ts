import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';
import { parseBusinessIntent } from '../app/api/asistente-negocio/_lib/intents';
import {
  buildPreCheckoutConfig,
  classifyUpsellCategories,
  mergeUpsellConfig,
  validateUpsellKinds,
  type UpsellCategory,
} from '../app/api/asistente-negocio/_lib/upsell-setup';
import { parsePreCheckoutUpsell } from '../app/_lib/pre-checkout-upsell';

type Row = Record<string, unknown>;
const db: { categorias: Row[]; productos: Row[]; comercios: Row[]; updates: Array<{ table: string; patch: Row }> } = {
  categorias: [],
  productos: [],
  comercios: [],
  updates: [],
};

function builder(table: string) {
  let patch: Row | null = null;
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  for (const m of ['select', 'eq', 'order', 'limit', 'in']) chain[m] = self;
  chain.update = (p: Row) => {
    patch = p;
    return chain;
  };
  const rows = () => (db as unknown as Record<string, Row[]>)[table] ?? [];
  chain.maybeSingle = async () => {
    if (patch) {
      db.updates.push({ table, patch });
      return { data: { id: 'c-test', nombre: 'Qrolls' }, error: null };
    }
    return { data: rows()[0] ?? null, error: null };
  };
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null });
  return chain;
}

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({ from: (t: string) => builder(t) }),
}));

const { proposeUpsellSetup } = await import('../app/api/asistente-negocio/_lib/propose-extended');
const { applyExtendedOp } = await import('../app/api/asistente-negocio/_lib/apply-extended');

const owner = {
  comercioId: 'c-test',
  nombre: 'Qrolls',
  slug: 'qrolls',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
} as BusinessShop;

const cats: UpsellCategory[] = [
  { id: 'A', nombre: 'Rolls', dishes: ['Roll clásico', 'Oreo'] },
  { id: 'B', nombre: 'Boxes', dishes: ['Box Qrolls', 'Bites'] },
];

beforeEach(() => {
  vi.stubEnv('GEMINI_API_KEY', ''); // never reach the real model from these tests
  db.updates.length = 0;
  db.productos = [
    { nombre: 'Roll clásico', categoria_id: 'A' },
    { nombre: 'Bites', categoria_id: 'B' },
  ];
  db.categorias = [
    { id: 'A', nombre: 'Rolls', rol: null },
    { id: 'B', nombre: 'Boxes', rol: 'other' },
  ];
  db.comercios = [{ id: 'c-test', upsell_config: null }];
});

describe('"ventas sugeridas" intent', () => {
  it('activate / deactivate are understood', () => {
    expect(parseBusinessIntent('activa las ventas sugeridas')).toEqual({ kind: 'set_upsell', enabled: true });
    expect(parseBusinessIntent('quiero activar ventas sugeridas')).toEqual({ kind: 'set_upsell', enabled: true });
    expect(parseBusinessIntent('desactiva las ventas sugeridas')).toEqual({ kind: 'set_upsell', enabled: false });
  });
});

describe('the model classifies categories, the code validates', () => {
  it('keeps only known ids and known kinds; "principal" means not suggested', () => {
    const m = validateUpsellKinds(
      { categories: [{ id: 'A', tipo: 'principal' }, { id: 'B', tipo: 'otro' }, { id: 'ZZ', tipo: 'bebida' }, { id: 'A', tipo: 'inventado' }] },
      cats,
    );
    expect([...m]).toEqual([['B', 'otro']]);
  });

  it('what the shop already set wins; the model only decides the rest; failure fails closed', async () => {
    const calls: string[] = [];
    const ok = await classifyUpsellCategories(
      [{ ...cats[0]!, rol: 'drink' }, cats[1]!],
      {
        call: async (_s, user) => {
          calls.push(user);
          return JSON.stringify({ categories: [{ id: 'c1', tipo: 'otro' }] });
        },
      },
    );
    expect(ok.get('A')).toBe('bebida');
    expect(ok.get('B')).toBe('otro');
    expect(calls[0]).not.toContain('Rolls'); // already classified: not sent

    const none = await classifyUpsellCategories(cats, { call: async () => null });
    expect(none.size).toBe(0);
    const junk = await classifyUpsellCategories(cats, { call: async () => 'no es json' });
    expect(junk.size).toBe(0);
  });

  it('builds the same pre_checkout block the panel writes and keeps the rest of upsell_config', () => {
    const cfg = buildPreCheckoutConfig({ upselling: false, otra: 1 }, new Map([['B', 'otro' as const]]), true);
    expect(cfg).toMatchObject({ activo: true, tipos: ['otro'], max_productos: 4, categorias: [{ id: 'B', tipo: 'otro' }] });
    const merged = mergeUpsellConfig({ upselling: false, otra: 1 }, cfg);
    expect(merged).toMatchObject({ otra: 1, upselling: true });
    expect(parsePreCheckoutUpsell(merged).activo).toBe(true);
  });
});

describe('proposing and applying', () => {
  it('proposes with a readable list and nothing is written before confirming', async () => {
    const res = await proposeUpsellSetup('u1', owner, true);
    expect(res.proposal?.action).toBe('set_pre_checkout_upsell');
    expect(res.text).toMatch(/\*Boxes\* \(extras\)/);
    expect(db.updates).toHaveLength(0);
  });

  it('with only main dishes it does not invent anything', async () => {
    db.categorias = [{ id: 'A', nombre: 'Rolls', rol: null }];
    const res = await proposeUpsellSetup('u1', owner, true);
    expect(res.proposal).toBeUndefined();
    expect(res.text).toMatch(/platos principales/);
  });

  it('roles without marketing permission cannot propose', async () => {
    const cook = { ...owner, role: 'cocina' } as BusinessShop;
    expect((await proposeUpsellSetup('u1', cook, true)).proposal).toBeUndefined();
  });

  it('applying stores only categories of this shop', async () => {
    const sb = { from: (t: string) => builder(t) } as unknown as Parameters<typeof applyExtendedOp>[0]['sb'];
    const out = await applyExtendedOp({
      sb,
      shop: owner,
      op: 'set_pre_checkout_upsell',
      data: {
        config: {
          activo: true,
          tipos: ['otro'],
          max_productos: 4,
          reglas: [],
          categorias: [{ id: 'B', tipo: 'otro' }, { id: 'FOREIGN', tipo: 'bebida' }],
        },
      },
    });
    expect(out.text).toMatch(/Ventas sugeridas activadas/);
    const saved = db.updates.find((u) => u.table === 'comercios')!.patch.upsell_config as Record<string, unknown>;
    expect(saved.upselling).toBe(true);
    expect(parsePreCheckoutUpsell(saved).categorias).toEqual([{ id: 'B', tipo: 'otro' }]);
  });
});
