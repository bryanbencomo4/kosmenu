#!/usr/bin/env node
/**
 * Verificación de SOLO LECTURA de la identidad de Pizzas El Trueno.
 *
 *  - Requiere site/.env.qa.local (ver docs/QA/requisitos-env-qa.md). Sin él, se detiene.
 *  - Solo realiza peticiones GET al host autorizado (QA_SUPABASE_ALLOWED_HOST). Cualquier otro
 *    host o método distinto de GET se rechaza antes de enviar nada.
 *  - No imprime ni guarda credenciales. No escribe en la base de datos.
 *  - Resultado: docs/QA/trueno-verificacion.json (evidencia) y una tabla en consola.
 *
 * Uso: node scripts/qa-verify-trueno.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadQaEnv } from '../tests/qa-matrix/qa-env.mjs';

const OUT = path.resolve('..', 'docs', 'QA', 'trueno-verificacion.json');
const env = loadQaEnv();
if (!env.ok) {
  console.error('✖ No se puede verificar: ' + (env.report.problems?.join('; ') || 'falta site/.env.qa.local'));
  console.error('  Faltan: ' + env.missing.join(', ') + '. Ver docs/QA/requisitos-env-qa.md');
  process.exitCode = 3;
} else {
  const { url, readKey, host } = env.secrets;
  const id = env.truenoId;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('ID de comercio inválido');

  /** Único punto de red: GET, host autorizado, https. */
  async function get(pathAndQuery, extraHeaders = {}) {
    const target = new URL(`${url}/rest/v1/${pathAndQuery}`);
    if (target.hostname.toLowerCase() !== host) throw new Error('host no autorizado');
    const res = await fetch(target, { method: 'GET', headers: { apikey: readKey, Authorization: `Bearer ${readKey}`, ...extraHeaders } });
    return res;
  }
  async function rows(pq) {
    const res = await get(pq);
    if (!res.ok) throw new Error(`consulta rechazada (${res.status}) en ${pq.split('?')[0]}`);
    return res.json();
  }
  async function count(table, filter) {
    const res = await get(`${table}?select=id&${filter}`, { Prefer: 'count=exact', Range: '0-0' });
    if (!res.ok) throw new Error(`conteo rechazado (${res.status}) en ${table}`);
    return Number((res.headers.get('content-range') || '').split('/')[1] ?? NaN);
  }

  try {
    const cols = 'id,nombre,slug,en_linea,moneda,whatsapp,telefonos,owner_id,created_at,direccion';
    let c = null;
    let usedCols = cols;
    try {
      c = (await rows(`comercios?select=${cols}&id=eq.${id}`))[0] ?? null;
    } catch {
      usedCols = 'id,nombre,slug,en_linea,moneda,whatsapp,telefonos,owner_id';
      c = (await rows(`comercios?select=${usedCols}&id=eq.${id}`))[0] ?? null;
    }
    if (!c) {
      console.error('✖ No existe un comercio con ese ID en el host autorizado.');
      process.exitCode = 4;
    } else {
      const tryCount = async (t, f) => {
        try {
          return await count(t, f);
        } catch (e) {
          return `no disponible (${e.message})`;
        }
      };
      const counts = {
        productos: await tryCount('productos', `comercio_id=eq.${id}`),
        categorias: await tryCount('categorias', `comercio_id=eq.${id}`),
        pedidos: await tryCount('pedidos', `comercio_id=eq.${id}`),
      };
      const mask = (w) => (w ? String(w).replace(/\d(?=\d{3})/g, '•') : null);
      const evidence = {
        verifiedAt: new Date().toISOString(),
        method: 'consulta REST de solo lectura (GET) al host autorizado',
        host,
        expectedId: id,
        found: {
          id: c.id,
          nombre: c.nombre,
          slug: c.slug,
          en_linea: c.en_linea,
          moneda: c.moneda,
          whatsapp: mask(c.whatsapp),
          owner_id: c.owner_id,
          created_at: c.created_at ?? null,
          direccion: c.direccion ?? null,
        },
        counts,
        nameLooksLikeTrueno: /trueno/i.test(String(c.nombre || '')) && /trueno/i.test(String(c.slug || '')),
      };
      fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2), 'utf8');
      console.log(JSON.stringify(evidence, null, 2));
      console.log(evidence.nameLooksLikeTrueno ? '\n✔ El ID corresponde a un comercio llamado "El Trueno". Falta TU confirmación antes de cualquier escritura.' : '\n⚠ El nombre NO parece "El Trueno". No se debe escribir.');
    }
  } catch (e) {
    console.error('✖ ' + e.message);
    process.exitCode = 5;
  }
}
