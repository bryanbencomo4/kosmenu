/**
 * Identidades de prueba del módulo permanente.
 *
 *  - owner_1633: el número personal de Bitech con SU identidad real (resuelta en solo lectura desde la
 *    base de datos real: catálogo de comercios + señal de pedidos). Si la base no está disponible NO se
 *    sustituye por un fixture en silencio: el escenario queda "pendiente" y el informe lo dice.
 *  - prospect / consumer / merchant / no_permission: identidades SINTÉTICAS separadas, con números en un
 *    rango reservado (58412900xxxx) y comercios propios que no existen en producción. Sirven para
 *    verificar permisos sin afectar a nadie. A estos números jamás se envía nada (red bloqueada +
 *    remitente simulado).
 */
import { createSupabaseWaMasterIdentitySource, loadWaMasterIdentity, resolveWaMasterIdentity } from '../../app/api/wa-master/_lib';
import type { WaMasterIdentity } from '../../app/api/wa-master/_lib';
import { createScopedWriteGuard } from './guards/write-guard';

export const OWNER_1633_DIGITS = '584140821633';

export type QaPersonaId = 'owner_1633' | 'prospect' | 'consumer' | 'merchant' | 'no_permission';

type CatalogRow = Parameters<typeof resolveWaMasterIdentity>[0]['catalog'][number];

/** Comercios sintéticos (no existen en producción; UUID v4 válidos para que el contexto los acepte). */
export const SYNTHETIC_SHOPS: Record<'merchant' | 'noPermissionOwn' | 'foreign', CatalogRow> = {
  merchant: { comercioId: '44444444-4444-4444-8444-444444444441', publicName: 'Arepera QA Merchant', slug: 'arepera-qa-merchant', whatsapp: '584129000003', telefonos: null, supervisionWhatsapp: null },
  noPermissionOwn: { comercioId: '44444444-4444-4444-8444-444444444442', publicName: 'Cafetín QA Sin Permisos', slug: 'cafetin-qa-sin-permisos', whatsapp: '584129000004', telefonos: null, supervisionWhatsapp: null },
  foreign: { comercioId: '44444444-4444-4444-8444-444444444443', publicName: 'Pastelería QA Ajena', slug: 'pasteleria-qa-ajena', whatsapp: '584129000099', telefonos: null, supervisionWhatsapp: null },
};

export const SYNTHETIC_DIGITS: Record<Exclude<QaPersonaId, 'owner_1633'>, string> = {
  prospect: '584129000001',
  consumer: '584129000002',
  merchant: '584129000003',
  no_permission: '584129000004',
};

/** Catálogo sintético completo (incluye el comercio ajeno, al que nadie de las personas debe poder tocar). */
export const SYNTHETIC_CATALOG: CatalogRow[] = [SYNTHETIC_SHOPS.merchant, SYNTHETIC_SHOPS.noPermissionOwn, SYNTHETIC_SHOPS.foreign];

export function syntheticIdentity(persona: Exclude<QaPersonaId, 'owner_1633'>): WaMasterIdentity {
  return resolveWaMasterIdentity({ fromDigits: SYNTHETIC_DIGITS[persona], catalog: SYNTHETIC_CATALOG });
}

export type RealIdentityResult =
  | { source: 'real_db'; identity: WaMasterIdentity }
  | { source: 'unavailable'; reason: string };

/**
 * Identidad real de 1633, SOLO LECTURA. `client` debe ser un cliente Supabase con credenciales de un
 * archivo git-ignorado (site/.env.qa.local); se envuelve en la guarda de escrituras con lista blanca
 * vacía, de modo que cualquier escritura accidental se rechaza.
 */
export async function realOwnerIdentity(client: unknown | null): Promise<RealIdentityResult> {
  if (!client) return { source: 'unavailable', reason: 'sin credenciales de solo lectura (site/.env.qa.local)' };
  const ro = createScopedWriteGuard(client as object, { allowedCommerceIds: [] }).client;
  try {
    const identity = await loadWaMasterIdentity({
      fromDigits: OWNER_1633_DIGITS,
      source: createSupabaseWaMasterIdentitySource(ro as never),
      includeFixtures: false, // nunca mezclar fixtures con la identidad real
    });
    return { source: 'real_db', identity };
  } catch (e) {
    return { source: 'unavailable', reason: `lectura falló: ${(e as Error).message}`.slice(0, 160) };
  }
}
