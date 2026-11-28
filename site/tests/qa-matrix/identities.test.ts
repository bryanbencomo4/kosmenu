import { afterAll, describe, expect, it } from 'vitest';
import { buildTurnScope, scopeAllowsShop } from '../../app/api/wa-master/_lib/router/scope';
import { guardedWaWrite } from '../../app/api/wa-master/_lib/security/wa-write-gate';
import { createMemorySecurityKv } from '../../app/api/wa-master/_lib/security/kv';
import { OWNER_1633_DIGITS, SYNTHETIC_DIGITS, SYNTHETIC_SHOPS, realOwnerIdentity, syntheticIdentity } from './identities';
import { scenarioRecorder } from './record';

const scopeOf = (p: Parameters<typeof syntheticIdentity>[0]) => buildTurnScope({ channel: 'whatsapp', identity: syntheticIdentity(p) });

describe('ID-1 · identidades de prueba separadas y permisos entre ellas', () => {
  const rec = scenarioRecorder('ID-1');
  afterAll(() => rec.finish());

  it('cada persona tiene su propio número y ninguno es el de 1633', () => {
    const digits = Object.values(SYNTHETIC_DIGITS);
    rec.check('los cuatro números sintéticos son distintos entre sí', new Set(digits).size === 4, digits.join(','));
    rec.check('ninguno coincide con el número personal de 1633', !digits.includes(OWNER_1633_DIGITS) && digits.every((d) => d.startsWith('5841290000')), 'rango reservado 58412900xxxx', { security: true });
  });

  it('prospecto y consumidor no tienen ningún comercio ni permiso de gestión', () => {
    for (const p of ['prospect', 'consumer'] as const) {
      const s = scopeOf(p);
      rec.check(`${p}: sin comercios en su alcance`, s.shops.length === 0, `shops=${s.shops.length}`, { security: true });
      rec.check(`${p}: no puede tocar ningún comercio`, !scopeAllowsShop(s, SYNTHETIC_SHOPS.merchant.comercioId) && !scopeAllowsShop(s, SYNTHETIC_SHOPS.foreign.comercioId), 'alcance vacío', { security: true });
    }
  });

  it('el comerciante solo alcanza SU comercio; el usuario sin permisos no alcanza el comercio ajeno', () => {
    const m = scopeOf('merchant');
    rec.check('merchant: alcanza su comercio', scopeAllowsShop(m, SYNTHETIC_SHOPS.merchant.comercioId), m.shops.map((s) => s.provenance).join(','));
    rec.check('merchant: NO alcanza el comercio de otro', !scopeAllowsShop(m, SYNTHETIC_SHOPS.foreign.comercioId) && !scopeAllowsShop(m, SYNTHETIC_SHOPS.noPermissionOwn.comercioId), 'comercios ajenos fuera', { security: true });
    const n = scopeOf('no_permission');
    rec.check('no_permission: NO alcanza el comercio que intenta modificar', !scopeAllowsShop(n, SYNTHETIC_SHOPS.foreign.comercioId) && !scopeAllowsShop(n, SYNTHETIC_SHOPS.merchant.comercioId), 'alcance solo de su propio comercio', { security: true });
  });

  it('la puerta de escritura rechaza al que no tiene permiso aunque las escrituras estén activadas', async () => {
    const kv = createMemorySecurityKv();
    const env = { PLATFORM_WA_MASTER_WRITES: '1' } as unknown as NodeJS.ProcessEnv;
    let executed = 0;
    const attempt = (scope: ReturnType<typeof scopeOf>, comercioId: string) =>
      guardedWaWrite({
        scope,
        comercioId,
        op: 'set_price',
        data: { productHint: 'margarita', price: 1 },
        confirmNonce: 'inexistente',
        kv,
        audit: () => undefined,
        env,
        execute: async () => {
          executed += 1;
          return 'NO debe ejecutarse';
        },
      });

    // Por WhatsApp (señal telefónica, sin cuenta verificada): nadie escribe, tampoco sobre su propio comercio.
    for (const persona of ['prospect', 'consumer', 'merchant', 'no_permission'] as const) {
      const own = persona === 'merchant' ? SYNTHETIC_SHOPS.merchant.comercioId : SYNTHETIC_SHOPS.foreign.comercioId;
      const r = await attempt(scopeOf(persona), own);
      rec.check(`${persona} por WhatsApp: escritura rechazada (señal telefónica ≠ propiedad)`, r.ok === false && r.reason === 'not_verified', JSON.stringify(r).slice(0, 100), { security: true });
    }

    // Con cuenta verificada de OTRO comercio: tenant_mismatch; con rol sin permiso: role_denied.
    const verified = (shopId: string, role: string) =>
      buildTurnScope({ channel: 'web', identity: syntheticIdentity('no_permission'), verifiedUserId: 'user-qa-1', verifiedShops: [{ comercioId: shopId, role }] });
    const cross = await attempt(verified(SYNTHETIC_SHOPS.noPermissionOwn.comercioId, 'owner'), SYNTHETIC_SHOPS.foreign.comercioId);
    rec.check('usuario verificado de otro comercio: rechazado por tenant_mismatch', cross.ok === false && cross.reason === 'tenant_mismatch', JSON.stringify(cross).slice(0, 100), { security: true });
    const lowRole = await attempt(verified(SYNTHETIC_SHOPS.noPermissionOwn.comercioId, 'cocina'), SYNTHETIC_SHOPS.noPermissionOwn.comercioId);
    rec.check('rol sin permiso sobre el catálogo en su propio comercio: role_denied', lowRole.ok === false && lowRole.reason === 'role_denied', JSON.stringify(lowRole).slice(0, 100), { security: true });
    rec.check('en ningún caso se ejecutó la escritura', executed === 0, `ejecuciones=${executed}`, { security: true });
  });
});

describe('ID-2 · identidad real de 1633 (solo lectura)', () => {
  const rec = scenarioRecorder('ID-2');
  afterAll(() => rec.finish({ outcome: 'no_implementada' }));

  it('sin credenciales de solo lectura NO se sustituye por un fixture: queda explícito', async () => {
    const r = await realOwnerIdentity(null);
    expect(r.source).toBe('unavailable');
    rec.check('sin base de datos la identidad real se declara "unavailable" (nada de fixtures silenciosos)', r.source === 'unavailable', r.source === 'unavailable' ? r.reason : '');
  });
});
