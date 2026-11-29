# Auditoría Preview — datos Trueno / PII / aislamiento (solo lectura)

**Fecha:** 2026-11-28  
**Proyecto:** Supabase Preview `gsfxqzvmyzjjgpigrste`  
**Modo:** **READ-ONLY** (sin escrituras, borrados, anonimización ejecutada ni deploy)  
**Regla 11:** intacta  

Artefactos (sin valores personales):
- `docs/QA/informe-preview-trueno-pii-audit.json`
- `docs/QA/informe-preview-pii-tables-audit.json`
- `docs/QA/informe-preview-chat-body-audit.json`

---

## Veredicto

# NO-GO

Hay **datos personales en reposo** en Preview (cuentas Auth con proveedores de correo personales) que pueden quedar visibles si alguien abre el panel de Auth de Supabase o si un flujo futuro lista usuarios.  
No es seguro declarar el entorno “listo para pruebas” sin corregir eso.

Los **pedidos de Pizzas El Trueno no exponen PII** en esta copia (0 pedidos) y las sondas de app/RLS para `pedidos` están bien. Eso **no** basta para un GO global.

---

## 1. ¿Trueno: real, sintético o mezcla?

| Entidad | Hallazgo |
|---|---|
| Comercio Trueno (`0aa8c53b-…`, slug `pizzas-el-trueno`) | Presente en el **clone** Preview · nombre de negocio real · **sin `owner_id`** |
| Pedidos Trueno | **0** filas |
| Productos / categorías Trueno | Catálogo presente (menú) · típico de clone |
| Shop QA (`09fb6dd4-…`, `qa-chatbot-2026-trueno`) | Marca QA en nombre · 1 pedido clasificado **likely_synthetic** (patrón de nombre; sin teléfono/email/dirección en campos de contacto) |
| Otros comercios | **20** comercios totales · muestra de slugs **no** QA → clone amplio, no lab mínimo |

**Conclusión Trueno clientes/pedidos/teléfonos:** no hay pedidos/clientes Trueno con contactos en esta DB. El riesgo Trueno aquí es **catálogo/metadatos públicos de negocio**, no agenda de clientes.

**Naturaleza global Preview:** **mezcla** — shop QA sintético + clone de comercios/menús + Auth con cuentas personales.

---

## 2. ¿Datos personales visibles en pruebas?

| Superficie | ¿PII? | ¿Visible en prueba app? |
|---|---|---|
| Pedidos Trueno | No (0) | N/A |
| Pedido QA | Nombre con patrón sintético; sin phone/email/address | Solo dueño QA (esperado) |
| `chat_messages` (8) | `body` **sin** forma email/teléfono | Solo conversación del shop **QA** (RLS) |
| Auth users (12) | **6** con proveedor de correo **personal** · **4** sintéticos · **2** otro dominio · QA `.test` presente | **Sí si se abre Auth en dashboard** / listados admin de usuarios · **No** en flujos normales menú/chat QA sondados |
| Metadatos comercio Trueno + productos | Datos de negocio públicos | Sí (directorio/menú) — no es PII de cliente |
| `kit_shipments` / `bdv_*` / `clientes` | Tablas no expuestas a anon (PGRST205 / deny) | No vía anon |

**Respuesta:** sí existen datos personales (Auth). Pueden quedar visibles fuera del happy-path de la app.

---

## 3. RLS / rutas API — ¿impiden leer lo ajeno?

Sondas (anon + usuario QA autenticado), sin imprimir filas:

| Recurso | Anon | Usuario QA |
|---|---|---|
| `pedidos` Trueno | **Denegado** (`42501`) | **0 filas** (no member/owner Trueno) |
| `pedidos` QA | Denegado anon | **1 fila** (owner QA) |
| `chat_messages` / conversaciones | Deny anon | Solo alcance **QA** (1 conversación) |
| `comercios` / `productos` Trueno | Legible (menú público) | Legible (metadatos) |

Código relevante:
- `pedidos_member_select` → `is_comercio_member(comercio_id)`
- Business assistant `resolveMembership` por `owner_id` → QA solo ve su shop; Trueno **sin owner**
- `QA_ISOLATION_MODE` bloquea **escrituras** a Trueno (no sustituye RLS de lectura)

**Conclusión:** para **pedidos/chat**, el aislamiento entre comercios en las sondas **sí** sostiene. No hay evidencia de que el usuario QA lea pedidos Trueno.

---

## 4. ¿El usuario QA ve información sensible?

| Pregunta | Respuesta |
|---|---|
| ¿Pedidos/clientes Trueno? | **No** (0 pedidos + sin membership Trueno) |
| ¿Chat de otros comercios? | **No** (solo QA) |
| ¿Menú Trueno / directorio? | **Sí** (público por diseño del clone) |
| ¿Auth de terceros? | **No por la app** en sondas; **sí** si usa dashboard Supabase |

Password/creds: no reimpresos (siguen en `.qa-preview-user.local` gitignored).

---

## 5. ¿Anonimizar o fixtures antes de abrir acceso?

**Sí — obligatorio para pasar a GO.**

### Corrección mínima (recomendada)

1. **Auth Preview:** anonimizar o eliminar usuarios cuyo email sea de proveedor personal; conservar solo identidades sintéticas (`*.test` / `example.com` / QA).  
   - No tocar Production.  
   - Preferible script **Preview-only** con confirmación de `project ref = gsfxqzvmyzjjgpigrste`.
2. **Alcance de prueba:** documentar y respetar **solo** `/v/qa-chatbot-2026-trueno` + `/asistente-negocio` con usuario QA · **no** panel Trueno · **no** dashboard Auth hasta limpiar.
3. **Fixtures:** el shop QA ya sirve de fixture; no hace falta clonar más datos reales.
4. **Opcional endurecimiento:** ocultar/despublicar comercios no-QA en Preview (`en_linea=false` / flag) para reducir confusión — no estrictamente PII de clientes.

### No hacer ahora (esta auditoría)

- No writes / deletes ejecutados.  
- No deploy.  
- No cambios Production.

---

## Resumen ejecutivo

| Ítem | Estado |
|---|---|
| Pedidos/teléfonos clientes Trueno | Ausentes (seguro en ese eje) |
| RLS pedidos/chat frente a QA | OK en sondas |
| Clone menú/directorio | Presente (negocio, no clientes) |
| Auth con correos personales | **Bloqueante** |
| **Veredicto** | **NO-GO** hasta anonimizar/limpiar Auth Preview (y confirmar de nuevo con auditoría read-only) |

---

## Esperando autorización

Tras tu OK para **corregir Auth en Preview** (y solo Preview), puedo:

1. Preparar/ejecutar anonimización read-checked.  
2. Re-auditar (histograma Auth sin PII).  
3. Actualizar este veredicto a **GO** si queda limpio.  

Sin esa corrección, **no** autorizo el acceso manual amplio al Preview.
