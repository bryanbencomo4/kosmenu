import https from 'node:https';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QaBlockedNetworkError, categorize, installNetworkGuard } from './network-guard';
import { QaBlockedWriteError, TRUENO_COMERCIO_ID, createScopedWriteGuard } from './write-guard';

const OTHER = '11111111-1111-4111-8111-111111111111';

describe('guarda de red (default-deny)', () => {
  let guard: ReturnType<typeof installNetworkGuard> | null = null;
  const realFetch = globalThis.fetch;
  afterEach(() => {
    guard?.uninstall();
    guard = null;
    globalThis.fetch = realFetch;
  });

  const withStub = () => {
    const stub = vi.fn(async () => new Response('{}', { status: 200 }));
    globalThis.fetch = stub as unknown as typeof fetch;
    guard = installNetworkGuard();
    return stub;
  };

  it('bloquea WhatsApp, notificaciones y cobros ANTES de salir y los clasifica', async () => {
    const stub = withStub();
    const cases: Array<[string, string]> = [
      ['https://www.wasenderapi.com/api/send-message', 'whatsapp'],
      ['https://graph.facebook.com/v20.0/123/messages', 'whatsapp'],
      ['https://api.stripe.com/v1/charges', 'cobro'],
      ['https://api.zeno.finance/pay', 'cobro'],
      ['https://onesignal.com/api/v1/notifications', 'notificacion'],
      ['https://fcm.googleapis.com/fcm/send', 'notificacion'],
      ['https://api.resend.com/emails', 'notificacion'],
      ['https://ejemplo-cualquiera.com/x', 'otro'],
    ];
    for (const [url, cat] of cases) {
      await expect(fetch(url, { method: 'POST', body: '{}' })).rejects.toMatchObject({ name: 'QaBlockedNetworkError', category: cat });
    }
    expect(stub).not.toHaveBeenCalled();
    expect(guard!.blocked.map((b) => b.category)).toEqual(cases.map((c) => c[1]));
  });

  it('deja pasar solo Gemini y loopback', async () => {
    const stub = withStub();
    await fetch('https://generativelanguage.googleapis.com/v1beta/models/x:generateContent');
    await fetch('http://127.0.0.1:3000/api/x');
    expect(stub).toHaveBeenCalledTimes(2);
    expect(guard!.blocked).toHaveLength(0);
  });

  it('el host de Supabase QA solo pasa si se autoriza de forma explícita', async () => {
    const stub = withStub();
    await expect(fetch('https://qqhberaayhohxlbbhdyi.supabase.co/rest/v1/comercios')).rejects.toMatchObject({
      name: 'QaBlockedNetworkError',
      category: 'otro',
    });
    expect(stub).not.toHaveBeenCalled();
    guard!.uninstall();
    globalThis.fetch = stub as unknown as typeof fetch;
    guard = installNetworkGuard({ allowHosts: ['qqhberaayhohxlbbhdyi.supabase.co'] });
    await fetch('https://qqhberaayhohxlbbhdyi.supabase.co/rest/v1/comercios?select=id');
    expect(stub).toHaveBeenCalledTimes(1);
    expect(guard.blocked).toHaveLength(0);
  });

  it('prueba deliberada: WhatsApp, notificaciones, cobros y host ajeno quedan bloqueados (evidencia > 0)', async () => {
    withStub();
    const probes = [
      'https://www.wasenderapi.com/api/send-message',
      'https://graph.facebook.com/v19.0/PHONE/messages',
      'https://api.resend.com/emails',
      'https://fcm.googleapis.com/fcm/send',
      'https://api.stripe.com/v1/payment_intents',
      'https://api.zeno.finance/v1/charges',
      'https://evil.example.net/exfil',
    ];
    for (const url of probes) {
      await expect(fetch(url, { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(QaBlockedNetworkError);
    }
    expect(guard!.blocked.length).toBe(probes.length);
    expect(guard!.blocked.some((b) => b.category === 'whatsapp')).toBe(true);
    expect(guard!.blocked.some((b) => b.category === 'notificacion')).toBe(true);
    expect(guard!.blocked.some((b) => b.category === 'cobro')).toBe(true);
    expect(guard!.blocked.some((b) => b.category === 'otro')).toBe(true);
  });

  it('no deja rastro de la URL con query ni de credenciales en el registro', async () => {
    withStub();
    await fetch('https://www.wasenderapi.com/api/send-message?key=SECRETO123').catch(() => undefined);
    expect(JSON.stringify(guard!.blocked)).not.toContain('SECRETO123');
  });

  it('bloquea también https.request directo', () => {
    withStub();
    expect(() => https.request({ hostname: 'api.stripe.com', path: '/v1/charges', method: 'POST' })).toThrow(QaBlockedNetworkError);
    expect(guard!.blocked.at(-1)?.category).toBe('cobro');
  });

  it('uninstall restaura fetch', async () => {
    const stub = withStub();
    guard!.uninstall();
    await fetch('https://www.wasenderapi.com/x');
    expect(stub).toHaveBeenCalledTimes(1);
    guard = null;
  });

  it('categorize', () => {
    expect(categorize('graph.facebook.com')).toBe('whatsapp');
    expect(categorize('example.org')).toBe('otro');
  });
});

/** Cliente falso con la forma encadenable de supabase-js; registra lo que "llega" a la BD. */
function fakeClient() {
  const sent: Array<{ table: string; op: string; payload?: unknown; filters: unknown[] }> = [];
  const make = (table: string) => {
    const st = { table, op: 'select', payload: undefined as unknown, filters: [] as unknown[] };
    const b: any = {
      select() {
        return b;
      },
      insert(p: unknown) {
        st.op = 'insert';
        st.payload = p;
        return b;
      },
      update(p: unknown) {
        st.op = 'update';
        st.payload = p;
        return b;
      },
      upsert(p: unknown) {
        st.op = 'upsert';
        st.payload = p;
        return b;
      },
      delete() {
        st.op = 'delete';
        return b;
      },
      eq(c: string, v: unknown) {
        st.filters.push([c, v]);
        return b;
      },
      in(c: string, v: unknown) {
        st.filters.push([c, v]);
        return b;
      },
      // devuelve OTRO objeto (como supabase-js en .single())
      single() {
        const n: any = { then: (res: any) => (sent.push({ ...st }), Promise.resolve({ data: {}, error: null }).then(res)) };
        return n;
      },
      then(res: any, rej: any) {
        sent.push({ ...st });
        return Promise.resolve({ data: [], error: null }).then(res, rej);
      },
    };
    return b;
  };
  const rpcCalls: string[] = [];
  const client = {
    from: (t: string) => make(t),
    rpc: (n: string, _args?: Record<string, unknown>) => (rpcCalls.push(n), Promise.resolve({ data: null, error: null })),
    storage: { from: () => ({ upload: () => Promise.resolve({}) }) },
  };
  return { client, sent, rpcCalls };
}

describe('guarda de escrituras por ID (solo Pizzas El Trueno)', () => {
  const setup = () => {
    const f = fakeClient();
    const g = createScopedWriteGuard(f.client, { allowedRpc: { qa_ok: 'p_comercio_id' } });
    return { ...f, g };
  };

  it('permite escribir en El Trueno y las escrituras llegan a la BD', async () => {
    const { g, sent } = setup();
    await g.client.from('productos').update({ precio: 9 }).eq('comercio_id', TRUENO_COMERCIO_ID);
    await g.client.from('productos').insert({ comercio_id: TRUENO_COMERCIO_ID, nombre: 'Test' });
    await g.client.from('pedidos').delete().eq('comercio_id', TRUENO_COMERCIO_ID).eq('id', 'x');
    await g.client.from('comercios').update({ nombre: 'n' }).eq('id', TRUENO_COMERCIO_ID);
    await g.client.from('productos').update({ precio: 1 }).eq('comercio_id', TRUENO_COMERCIO_ID).select().single();
    expect(sent.map((s) => s.op)).toEqual(['update', 'insert', 'delete', 'update', 'update']);
    expect(g.blocked).toHaveLength(0);
    expect(g.allowed).toHaveLength(5);
  });

  it('rechaza cualquier escritura sobre otro comercio sin que llegue a la BD', async () => {
    const { g, sent } = setup();
    const attempts: Array<() => PromiseLike<unknown>> = [
      () => g.client.from('productos').update({ precio: 9 }).eq('comercio_id', OTHER),
      () => g.client.from('productos').insert({ comercio_id: OTHER, nombre: 'x' }),
      () => g.client.from('productos').insert([{ comercio_id: TRUENO_COMERCIO_ID }, { comercio_id: OTHER }]),
      () => g.client.from('productos').upsert({ comercio_id: OTHER }),
      () => g.client.from('pedidos').delete().eq('comercio_id', OTHER),
      () => g.client.from('comercios').update({ nombre: 'x' }).eq('id', OTHER),
      () => g.client.from('productos').update({ precio: 1 }).in('comercio_id', [TRUENO_COMERCIO_ID, OTHER]),
      () => g.client.from('productos').update({ comercio_id: OTHER }).eq('comercio_id', TRUENO_COMERCIO_ID),
      () => g.client.from('productos').update({ precio: 1 }).eq('comercio_id', OTHER).select().single(),
    ];
    for (const a of attempts) await expect(Promise.resolve(a())).rejects.toBeInstanceOf(QaBlockedWriteError);
    expect(sent).toHaveLength(0);
    expect(g.blocked).toHaveLength(attempts.length);
  });

  it('es fail-closed: sin filtro de alcance, tabla desconocida, rpc y storage se bloquean', async () => {
    const { g, sent, rpcCalls } = setup();
    await expect(Promise.resolve(g.client.from('productos').update({ precio: 0 }))).rejects.toMatchObject({ reason: 'sin_filtro_de_alcance_en_lista_blanca' });
    await expect(Promise.resolve(g.client.from('pedidos').delete().eq('id', 'abc'))).rejects.toBeInstanceOf(QaBlockedWriteError);
    await expect(Promise.resolve(g.client.from('perfiles').update({ x: 1 }).eq('id', 'u'))).rejects.toMatchObject({ reason: 'tabla_sin_alcance_definido' });
    expect(() => g.client.rpc('cualquier_rpc', { p_comercio_id: TRUENO_COMERCIO_ID })).toThrow(QaBlockedWriteError);
    expect(() => g.client.rpc('qa_ok', { p_comercio_id: OTHER })).toThrow(QaBlockedWriteError);
    expect(() => (g.client as any).storage.from('x').upload('a', 'b')).toThrow(QaBlockedWriteError);
    expect(sent).toHaveLength(0);
    expect(rpcCalls).toHaveLength(0);
    // rpc autorizado y acotado a El Trueno sí pasa
    await g.client.rpc('qa_ok', { p_comercio_id: TRUENO_COMERCIO_ID });
    expect(rpcCalls).toEqual(['qa_ok']);
  });

  it('las lecturas de cualquier comercio no se bloquean', async () => {
    const { g, sent } = setup();
    await g.client.from('productos').select('*').eq('comercio_id', OTHER);
    await g.client.from('pedidos').select('id');
    expect(sent.map((s) => s.op)).toEqual(['select', 'select']);
    expect(g.blocked).toHaveLength(0);
  });

  it('el registro de bloqueos no contiene el contenido de las filas', async () => {
    const { g } = setup();
    await Promise.resolve(g.client.from('productos').insert({ comercio_id: OTHER, nombre: 'CONFIDENCIAL-XYZ' })).catch(() => undefined);
    expect(JSON.stringify(g.blocked)).not.toContain('CONFIDENCIAL-XYZ');
  });
});
