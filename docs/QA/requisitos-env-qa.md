# Requisitos de `site/.env.qa.local` (identidad real de 1633 y verificación de El Trueno)

Estado: **autorizada la consulta de solo lectura** al host `qqhberaayhohxlbbhdyi.supabase.co` (Bitech, 2026-11-27). El archivo `site/.env.qa.local` se crea en local (ignorado por git) con la clave **anon** sujeta a RLS — **no** `service_role`. Escrituras siguen prohibidas hasta nueva autorización.

El archivo lo creas tú, en tu equipo. **No pegues su contenido ni ninguna clave en el chat.** Está ignorado por git (`.env*.local`).

## Variables

| Variable | Obligatoria | Qué es |
|---|---|---|
| `QA_SUPABASE_URL` | sí | URL `https://…supabase.co` del proyecto Supabase **autorizado para QA** |
| `QA_SUPABASE_ALLOWED_HOST` | sí | Host exacto autorizado (el de la URL anterior, p. ej. `abcd1234.supabase.co`). El módulo rechaza cualquier otro host y exige que coincida con `QA_SUPABASE_URL` |
| `QA_SUPABASE_READ_KEY` | sí | Credencial de **solo lectura** (ver permisos mínimos) |
| `QA_TRUENO_COMERCIO_ID` | no | ID esperado de Pizzas El Trueno. Si falta se usa `0aa8c53b-07f1-446e-8b88-66c2b7ae89ea` |
| `QA_SUPABASE_WRITE_KEY` | **fase posterior** | Credencial acotada de escritura. **No se usa en esta etapa** y no hay que crearla todavía |

Plantilla (sin valores):

```
QA_SUPABASE_URL=
QA_SUPABASE_ALLOWED_HOST=
QA_SUPABASE_READ_KEY=
# QA_TRUENO_COMERCIO_ID=0aa8c53b-07f1-446e-8b88-66c2b7ae89ea
```

## Qué decisión necesito de ti (antes de crear el archivo)

**¿Cuál es el host autorizado para QA?** Los archivos de auditoría existentes de El Trueno apuntan al host `qqhberaayhohxlbbhdyi.supabase.co`, que es el mismo host de la aplicación real. No tengo constancia de que exista un proyecto Supabase separado solo para QA. Opciones:

1. Usar ese mismo host real, **solo con la credencial de solo lectura** descrita abajo (lo mínimo para verificar identidad).
2. Crear/usar un proyecto Supabase de QA aparte y poner su host en el archivo.

Hasta que lo decidas el módulo no se conecta a ninguno.

## Permisos mínimos de la credencial de solo lectura

No uses la clave de servicio (`service_role`): salta toda la seguridad por filas. Lo recomendado es un **rol de Postgres dedicado** (p. ej. `qa_reader`) con un JWT propio, o una vista de solo lectura, con:

| Tabla | Columnas | Para qué |
|---|---|---|
| `comercios` | `id, nombre, slug, whatsapp, telefonos, branding_ia, en_linea, moneda, owner_id, created_at, direccion` | Resolver la identidad real de 1633 (qué negocios le pertenecen) y verificar El Trueno |
| `pedidos` | `telefono_cliente`, `comercio_id`, `id` | Señal "este número ha pedido" y conteo de pedidos de El Trueno |
| `productos` | `id, comercio_id` | Conteo de productos de El Trueno (solo verificación) |
| `categorias` | `id, comercio_id` | Conteo de categorías (solo verificación) |

- Solo `SELECT`. Ningún `INSERT`, `UPDATE`, `DELETE`, ni permisos sobre `storage`, ni `EXECUTE` de funciones.
- Sin acceso a `auth.users`, tokens, contraseñas, claves ni datos de pago.
- Revocable de inmediato (rotando únicamente esa credencial, no la de producción).

## Cómo se usa (cuando el archivo exista)

1. `npm run qa:trueno` → consulta de **solo lectura** (solo `GET`) al host autorizado y muestra nombre, ID, slug, WhatsApp (enmascarado), dueño, moneda, estado en línea, fecha de alta, conteos. Guarda la evidencia en `docs/QA/trueno-verificacion.json`. No imprime credenciales.
2. Tú confirmas que es El Trueno. **Antes de esa confirmación no se escribe nada**, y después las escrituras seguirán limitadas técnicamente a ese ID (guardia de escritura ya implementada en `tests/qa-matrix/guards/write-guard.ts`), con WhatsApp, notificaciones y cobros bloqueados por la guardia de red.
3. La guardia de red solo permitirá, además de Gemini y loopback, el **único** host `QA_SUPABASE_ALLOWED_HOST`.

## Qué NO se pide

- No se piden contraseñas, OTP, tokens de usuario ni la clave de Gemini (ya está en `site/.env.gemini-test.local`).
- No se tocan variables de entorno de Vercel ni de ningún entorno desplegado.
