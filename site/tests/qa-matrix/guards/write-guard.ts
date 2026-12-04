/**
 * Guarda de escrituras por ID de comercio.
 *
 * Solo Pizzas El Trueno está autorizado como negocio de pruebas en producción.
 * Cualquier escritura (insert / update / upsert / delete / rpc / storage) que no
 * pueda demostrarse acotada a un comercio de la lista blanca se RECHAZA antes de
 * enviarse a la base de datos y se registra. Las lecturas pasan sin restricción.
 *
 * Es fail-closed: ante la duda (sin filtro de alcance, tabla desconocida, rpc
 * no autorizado) se bloquea. No almacena ni imprime credenciales ni payloads
 * completos: el registro guarda tabla, operación y motivo.
 */

/** Único comercio con escrituras autorizadas por Bitech (2026-11-27). */
export const TRUENO_COMERCIO_ID = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';

export type WriteOp = 'insert' | 'update' | 'upsert' | 'delete' | 'rpc' | 'storage';
export type BlockedWrite = { at: string; table: string; op: WriteOp; reason: string };

export class QaBlockedWriteError extends Error {
  constructor(
    readonly table: string,
    readonly op: WriteOp,
    readonly reason: string,
  ) {
    super(`qa_write_blocked:${op}:${table}:${reason}`);
    this.name = 'QaBlockedWriteError';
  }
}

export type WriteScope = {
  /** IDs de comercio autorizados (por defecto solo El Trueno). */
  allowedCommerceIds?: string[];
  /** Columna que acota la fila al comercio, por tabla. Tablas no listadas → rechazo. */
  scopeColumns?: Record<string, string>;
  /** RPC explícitamente autorizados y su parámetro de comercio. */
  allowedRpc?: Record<string, string>;
};

/** Tablas con alcance por comercio. 'comercios' se acota por su propia PK. */
export const DEFAULT_SCOPE_COLUMNS: Record<string, string> = {
  comercios: 'id',
  productos: 'comercio_id',
  categorias: 'comercio_id',
  pedidos: 'comercio_id',
  horarios: 'comercio_id',
  metodos_pago: 'comercio_id',
  delivery_config: 'comercio_id',
};

type Filter = { col: string; vals: string[] };

export type ScopedWriteGuard<T> = {
  client: T;
  readonly blocked: BlockedWrite[];
  readonly allowed: Array<{ table: string; op: WriteOp; commerceId: string }>;
};

export function createScopedWriteGuard<T extends object>(real: T, scope: WriteScope = {}): ScopedWriteGuard<T> {
  const allowedIds = new Set(scope.allowedCommerceIds ?? [TRUENO_COMERCIO_ID]);
  const cols = { ...DEFAULT_SCOPE_COLUMNS, ...(scope.scopeColumns ?? {}) };
  const rpcAllow = scope.allowedRpc ?? {};
  const blocked: BlockedWrite[] = [];
  const allowed: Array<{ table: string; op: WriteOp; commerceId: string }> = [];

  const deny = (table: string, op: WriteOp, reason: string): never => {
    blocked.push({ at: new Date().toISOString(), table, op, reason });
    throw new QaBlockedWriteError(table, op, reason);
  };

  const rowsOf = (payload: unknown): Array<Record<string, unknown>> =>
    (Array.isArray(payload) ? payload : [payload]).filter((r): r is Record<string, unknown> => !!r && typeof r === 'object');

  type BuilderState = { op: WriteOp | null; payload: unknown; filters: Filter[] };
  const wrapBuilder = (table: string, builder: any, state: BuilderState = { op: null, payload: undefined, filters: [] }): any => {
    const filters = state.filters;

    const verify = () => {
      const { op, payload } = state;
      if (!op) return; // lectura
      const col = cols[table];
      if (!col) return deny(table, op, 'tabla_sin_alcance_definido');
      let commerceId: string | null = null;
      if (op === 'insert' || op === 'upsert') {
        const ids = rowsOf(payload).map((r) => String(r[col] ?? ''));
        if (!ids.length || ids.some((id) => !allowedIds.has(id))) return deny(table, op, 'fila_fuera_de_la_lista_blanca');
        commerceId = ids[0];
      } else {
        const f = filters.filter((x) => x.col === col);
        const ok = f.length > 0 && f.every((x) => x.vals.length > 0 && x.vals.every((v) => allowedIds.has(v)));
        if (!ok) return deny(table, op, 'sin_filtro_de_alcance_en_lista_blanca');
        commerceId = f[0].vals[0];
        // un update no puede mover la fila a otro comercio
        if (op === 'update' && payload && typeof payload === 'object' && col in (payload as object)) {
          const next = String((payload as Record<string, unknown>)[col]);
          if (!allowedIds.has(next)) return deny(table, op, 'reasigna_fila_a_otro_comercio');
        }
      }
      allowed.push({ table, op, commerceId: commerceId! });
    };

    const proxy: any = new Proxy(builder, {
      get(target, prop, recv) {
        if (prop === 'then') {
          // Se verifica justo antes de ejecutar (await). Si falla, la promesa rechaza sin tocar la red.
          const thenFn = (res: any, rej: any) => {
            try {
              verify();
            } catch (e) {
              return Promise.reject(e).then(res, rej);
            }
            return target.then(res, rej);
          };
          return thenFn;
        }
        const v = Reflect.get(target, prop, recv);
        if (typeof v !== 'function') return v;
        return (...args: unknown[]) => {
          if (prop === 'insert' || prop === 'update' || prop === 'upsert' || prop === 'delete') {
            state.op = prop as WriteOp;
            state.payload = args[0];
          } else if (prop === 'eq' || prop === 'match') {
            if (prop === 'eq') filters.push({ col: String(args[0]), vals: [String(args[1])] });
            else for (const [k, val] of Object.entries((args[0] ?? {}) as Record<string, unknown>)) filters.push({ col: k, vals: [String(val)] });
          } else if (prop === 'in') {
            filters.push({ col: String(args[0]), vals: (args[1] as unknown[]).map(String) });
          }
          const out = v.apply(target, args);
          if (out === target) return proxy;
          if (out && typeof out === 'object' && 'then' in out) return wrapBuilder(table, out, state);
          return out;
        };
      },
    });
    return proxy;
  };

  const client = new Proxy(real, {
    get(target, prop, recv) {
      const v = Reflect.get(target, prop, recv);
      if (prop === 'from' && typeof v === 'function') {
        return (table: string) => wrapBuilder(table, v.call(target, table));
      }
      if (prop === 'rpc' && typeof v === 'function') {
        return (name: string, args?: Record<string, unknown>, ...rest: unknown[]) => {
          const param = rpcAllow[name];
          if (!param || !allowedIds.has(String(args?.[param] ?? ''))) return deny(`rpc:${name}`, 'rpc', 'rpc_no_autorizado');
          allowed.push({ table: `rpc:${name}`, op: 'rpc', commerceId: String(args?.[param]) });
          return v.call(target, name, args, ...rest);
        };
      }
      if (prop === 'storage') {
        return new Proxy(
          {},
          {
            get: () => () => deny('storage', 'storage', 'storage_bloqueado_en_pruebas'),
          },
        );
      }
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });

  return { client: client as T, blocked, allowed };
}
