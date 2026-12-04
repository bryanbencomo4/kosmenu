import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';
import { parseBusinessIntent } from '../app/api/asistente-negocio/_lib/intents';

type Row = Record<string, unknown>;
const db: { metodos_pago: Row[] } = { metodos_pago: [] };

function builder(table: string) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  for (const m of ['select', 'eq', 'order', 'limit', 'in']) chain[m] = self;
  const rows = () => (db as unknown as Record<string, Row[]>)[table] ?? [];
  chain.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null });
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null });
  return chain;
}

vi.mock('../app/api/_lib/supabase-server', () => ({
  getServiceSupabaseClient: () => ({ from: (t: string) => builder(t) }),
}));

const { proposePaymentExamples, buildPaymentExampleRows, PAYMENT_EXAMPLE_NOTE } = await import(
  '../app/api/asistente-negocio/_lib/propose-extended'
);

const owner = { comercioId: 'c-test', nombre: 'Qrolls', slug: 'qrolls', role: 'owner', moneda: 'USD' } as BusinessShop;

beforeEach(() => {
  db.metodos_pago = [];
});

describe('example payment methods (USD and Bs)', () => {
  it('is recognised as its own intent, not as adding one real method', () => {
    for (const text of [
      'agrega algunos métodos de pago de ejemplo para USD y Bs',
      'pon métodos de pago de prueba',
      'quiero formas de pago demo',
    ]) {
      expect(parseBusinessIntent(text)).toEqual({ kind: 'payment_examples' });
    }
    expect(parseBusinessIntent('agrega pago móvil')?.kind).toBe('upsert_payment');
    expect(parseBusinessIntent('métodos de pago')?.kind).toBe('list_payments');
  });

  it('example rows cover both currencies and never carry real-looking data without the note', () => {
    const rows = buildPaymentExampleRows();
    const tipos = rows.map((r) => r.tipo);
    expect(tipos).toEqual(['efectivo__usd', 'transferencia__usd__1', 'efectivo__ves', 'transferencia__ves__1']);
    for (const row of rows.filter((r) => r.detalles)) {
      const fields = (JSON.parse(String(row.detalles)) as { fields: Array<{ value: string }> }).fields;
      expect(fields.some((f) => f.value === PAYMENT_EXAMPLE_NOTE)).toBe(true);
    }
  });

  it('proposes the four missing methods and writes nothing before confirming', async () => {
    const res = await proposePaymentExamples('u1', owner);
    expect(res.proposal?.action).toBe('sync_payment_methods');
    expect(res.text).toMatch(/ficticios/);
    expect(res.text).toMatch(/\*Zelle\* \(USD\)/);
    expect(res.text).toMatch(/\*Pago móvil\* \(Bs\)/);
  });

  it('keeps what the shop already configured and only adds the missing examples', async () => {
    db.metodos_pago = [
      { id: '1', tipo: 'transferencia__usd__1', nombre: 'Pago digital: Zelle', descripcion: 'x', detalles: '{"name":"Zelle","fields":[{"type":"correo","label":"Correo","value":"real@negocio.com"}]}' },
      { id: '2', tipo: 'binance__usd', nombre: 'Binance', descripcion: null, detalles: null },
    ];
    const res = await proposePaymentExamples('u1', owner);
    expect(res.text).not.toMatch(/\*Zelle\*/); // already there: not offered again
    const rows = res.proposal?.details?.rows as Array<Record<string, unknown>>;
    expect(rows).toBeTruthy();
    // The real Zelle row stays untouched (and unmanaged tipos are left out of the sync).
    expect(rows.find((r) => r.tipo === 'transferencia__usd__1')?.detalles).toContain('real@negocio.com');
    expect(rows.some((r) => r.tipo === 'binance__usd')).toBe(false);
    expect(rows.map((r) => r.tipo)).toEqual(
      expect.arrayContaining(['efectivo__usd', 'efectivo__ves', 'transferencia__ves__1']),
    );
  });

  it('does nothing when all four examples already exist', async () => {
    db.metodos_pago = buildPaymentExampleRows().map((r, i) => ({ id: String(i), ...r }));
    const res = await proposePaymentExamples('u1', owner);
    expect(res.proposal).toBeUndefined();
  });

  it('roles without settings permission cannot propose', async () => {
    const cook = { ...owner, role: 'cocina' } as BusinessShop;
    expect((await proposePaymentExamples('u1', cook)).proposal).toBeUndefined();
  });
});
