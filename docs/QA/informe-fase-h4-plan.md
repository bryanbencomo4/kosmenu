# FASE H4 — Plan detallado (Pagos · Staff · Tasas · Promos)

**Estado:** **implementado** — ver `informe-fase-h4-cierre.md` (pendiente aprobación Bitech).  
**Prerrequisito:** H3 cerrada y aprobada (2026-11-27).  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin deploy · sin env prod · sin Trueno ni comercios reales.  
**Financiero:** **cero** cobros, transferencias, sync bancario real o mutación de tasas/prod.

---

## Objetivo funcional

Que el **asistente business** permita, en lenguaje natural y solo sobre fixtures:

1. **Consultar** métodos de pago, equipo (staff), tasas mostradas y promos del local sintético.  
2. **Proponer** alta/baja de método de pago, invitar/revocar staff, cambiar tasa, crear/toggle/borrar promo.  
3. **Aplicar solo tras confirmación explícita** (HMAC one-shot + audit), sin side-effects reales.

**wa_master** solo orienta / transfiere contexto.  
**commerce_chatbot** muestra pagos al comensal (lectura pública); **no** administra cobros del merchant.

---

## Fronteras

| Rol | Hace en H4 | No hace |
|---|---|---|
| **business** | Lectura + propose/confirm pagos/staff/tasas/promos en dry-run | Cobrar, transferir, tocar Trueno/prod |
| **wa_master** | Guía / handoff | Admin financiero o de staff |
| **commerce_chatbot** | Ver métodos en menú público | Upsert/delete de métodos del comercio |
| **discovery** | — | — |

---

## Clasificación de tipos

| Tipo | Significado en H4 |
|---|---|
| **consulta** | Read-only; sin proposal ni mutación |
| **guiada** | Explica / redirige al panel o pide datos; no escribe sola |
| **propuesta** | Arma card + token; store intacto |
| **confirmación** | Apply dry-run tras token válido (A251 transversal) |
| **exclusiva web** | Fuera del chat dry-run H4 (mapa, historial UI, aceptar invite por URL, cobro de plan) |

---

## Módulos H4

### M1 — Métodos de pago

| ID | Acción inventario | Tipo H4 | Notas |
|---|---|---|---|
| *(lectura chat)* | Listar métodos del fixture | **consulta** | Intent `list_payments` (sin ID bot dedicado; evidencia bajo A269/A097) |
| **A269** | Alta/edición método (`upsert_payment_method`) | **propuesta → confirmación** | Datos literales (ej. Zelle, banco); **nunca** inventar cuentas |
| **A270** | Baja método (`delete_payment_method`) | **propuesta → confirmación** | Match por nombre; ambiguo → preguntar |
| **A271** | Sync de métodos | **guiada** (H4) | Explicar sync; **no** ejecutar sync real; dry-run puede simular “sync_ok” solo en memoria si se aprueba como propuesta |
| **A097** | Configurar Efectivo | **propuesta → confirmación** (ejercicio vía A269) | Fixture |
| **A098** | Configurar Transferencia | **propuesta → confirmación** (vía A269) | Campos sintéticos |
| **A101** | Eliminar métodos gestionados | **propuesta → confirmación** (vía A270) | |
| **A102** | Sincronizar por moneda/tipo | **guiada / exclusiva web** | Sin API bancaria real |
| **A099–A100, A103** | Campos extra / guardar panel | **guiada** o **exclusiva web** | Chat pide datos mínimos; detalle UI panel |
| **A283** | Rechazar secretos (claves, OTP, tokens) | **consulta/seguridad** | Obligatorio en H4 financiero |
| A226–A227 | Confirmar/cancelar pago de **plan** | **exclusiva web** | Fuera H4 (facturación plataforma) |
| A322–A324, A378–A381 | Pagos vista **comensal** | **fuera** (commerce) | No admin |

**Protección financiera:** no loguear ni devolver números de cuenta completos en audit si el fixture marca `sensitive`; en proposal mostrar enmascarado (`****1234`); refuse si piden “pásame la clave del banco”.

### M2 — Personal y permisos

| ID | Acción | Tipo H4 | Notas |
|---|---|---|---|
| *(lectura)* | Listar equipo | **consulta** | `list_staff` |
| **A278** | Invitar staff | **propuesta → confirmación** | email/rol literales; roles: admin/caja/cocina/marketing/mesero |
| **A279** | Revocar staff | **propuesta → confirmación** | Match por email/nombre |
| **A215** | Elegir rol | **guiada** / parte de A278 | Validar rol permitido |
| **A217** | Revocar miembro | **propuesta → confirmación** (vía A279) | |
| **A218** | Recargar lista | **consulta** | Refresco fixture |
| **A007** | Aceptar invitación `/invite?t=` | **exclusiva web** | Chat solo orienta URL oficial |
| A166, A170 | Invitar repartidor WA | **exclusiva web / fuera** | No H4 core |

**Permisos:** solo `canManageStaff` (owner/admin) invita/revoca. Caja/cocina/marketing **deny**. No escalar privilegios (invitar como owner desde rol inferior).

### M3 — Tasas de cambio

| ID | Acción | Tipo H4 | Notas |
|---|---|---|---|
| *(lectura)* | Ver tasas del fixture | **consulta** | Intent `currency` sin `setValue` |
| **A267** | Proponer/aplicar tasa (`set_tasa`) | **propuesta → confirmación** | Valor + moneda literales (COP/VES/…) |
| **A092** | Editar tasa manual por par | **propuesta → confirmación** (vía A267) | |
| **A089–A091** | Modo manual/auto / fuente BCV | **guiada** | Chat no activa auto-BCV real; explica + redirect panel |
| **A095** | Historial de tasas | **exclusiva web** | |
| **A096** | Guardar cobros y tasas (panel) | **exclusiva web** | Dry-run = confirm A267 |

**Protección:** no llamar APIs BCV/P2P en tests; tasas solo del store sintético. Advertir cambios >3× (ya en propose SetTasa). Nunca inventar la tasa “oficial”.

### M4 — Promociones

| ID | Acción | Tipo H4 | Notas |
|---|---|---|---|
| *(lectura)* | Listar promos fixture | **consulta** | Si falta intent, añadirlo en implementación |
| **A274** | Crear/editar regla promo | **propuesta → confirmación** | % o 2x1 literales; sin inventar descuentos |
| **A275** | Toggle promo on/off | **propuesta → confirmación** | |
| **A276** | Eliminar promo | **propuesta → confirmación** | |
| **A264** | Badge upsell / destacado | **opcional H4** / **propuesta** | Si cabe en meta; si no → backlog H4b |
| A208–A209 | Reglas upsell panel | **ejercicio / guiada** | Chat core = A274–A276 |

---

## Consulta vs propuesta vs confirmación (regla dura)

| Momento | Ejemplo | ¿Mutación? |
|---|---|---|
| Consulta | “qué métodos de pago tengo”, “mi tasa”, “quién está en el equipo” | No |
| Propuesta | “agrega Zelle a name@mail.com”, “dólar a 45”, “promo 2x1 arepas” | Solo token |
| Confirmación | UI Confirmar / token | Apply fixture + audit |
| Replay / otro comercio / rol indebido | — | Fail closed |

---

## Seguridad (obligatoria)

| Control | Esperado |
|---|---|
| Roles | `canManageSettings` (pagos/tasas), `canManageStaff`, `canManageMarketing` (promos) según matriz actual |
| Info financiera | Enmascarar datos sensibles; `refuse_sensitive` (A283) |
| Confirmación | Toda write vía HMAC; nonce one-shot |
| Auditoría | proposal + confirm + resultado (ok/error) en audit test |
| Aislamiento | `comercioId` del token = store; foreign deny |
| Duplicados | Replay → `replay` error; no doble apply |
| Sin cobros reales | Ni pasarelas, ni WA de cobro, ni Trueno |

---

## Diseño técnico (post-aprobación)

1. `h4-admin-dry-run.ts` (o extensión del patrón H2/H3) con store:
   - `payments[]`, `staff[]`, `fx: { primary, rates }`, `promos[]`
2. Reutilizar intents/propose existentes + validators; apply solo memoria.  
3. Suites: `H4-PAYMENTS`, `H4-STAFF`, `H4-FX`, `H4-PROMOS`, `H4-PERMS`.  
4. Gemini `QA_GEMINI_H4=1` ≤4 conversaciones.  
5. Regresión de las **30** verificadas previas.

---

## Pruebas previstas

### Deterministas

| Escenario | Contenido |
|---|---|
| `H4-PAYMENTS` | list · upsert Zelle · delete · refuse secreto · sin inventar cuenta |
| `H4-STAFF` | list · invite caja · revoke · deny marketing invita admin |
| `H4-FX` | read rates · set_tasa COP/VES · warn salto grande · no BCV live |
| `H4-PROMOS` | create · toggle · delete con confirm |
| `H4-PERMS` | roles + foreign + replay token |
| Regresión | H3+H2+H1+handoff (subset 51) |

### Gemini (`QA_GEMINI_H4=1`)

| ID | Enfoque |
|---|---|
| H4-G1 | Typos tasa (“tza del dolar a 42”) → propose → confirm fixture |
| H4-G2 | Ambiguo método de pago + cambio de tema reteniendo pending |
| H4-G3 | Secuencia: ver pagos → agregar → ver staff → invitar (2 confirms) |
| H4-G4 | Sin permisos + intento otro comercio + pedido de secreto |

---

## Metas de acciones verificables

**Ancla bot_capability (candidatas a `verificada` con det):**

| ID | Módulo |
|---|---|
| A267 | Tasa |
| A269 | Upsert pago |
| A270 | Delete pago |
| A274 | Promo create/edit |
| A275 | Promo toggle |
| A276 | Promo delete |
| A278 | Invite staff |
| A279 | Revoke staff |
| A283 | Refuse sensitive *(si se ancla con evidencia det H4)* |

Meta orientativa: **8–12** nuevas (mismo criterio H2/H3).  
A271 sync = guiada/no verificada como write real.  
A264 upsell badge = opcional si sobra cupo.

**No marcar verificada** solo por mención en Gemini.

---

## Dependencias

| Dependencia | Estado |
|---|---|
| H1–H3 cerradas | Sí (30 verificadas) |
| Confirm HMAC + audit | Existe (H2/H3) |
| Intents pagos/staff/currency/promo | Parcialmente en código; dry-run H4 pendiente |
| Permisos `canManage*` | Existe |
| Fixture financiero sintético | A crear (sin datos reales) |
| APIs BCV / cobro / invite email real | **Prohibidas** en H4 |

Backlog G (A473, carrito, continuidad) se conserva; no bloquea H4.

---

## Fuera de H4

- Facturación del plan (A226+).  
- Aceptar invite por URL (A007).  
- Historial de tasas UI (A095).  
- Cobros comensal / checkout.  
- WhatsApp real, router, Trueno.  
- H5 auth web_only.

---

## Criterios de entrega H4

- M1–M4 en dry-run con evidencia proposal/confirm/resultado.  
- Matriz 503 actualizada solo con det.  
- Gemini acotado documentado.  
- Regresión de las **30** previas.  
- Informe `informe-fase-h4-cierre.md`.  
- **No** H5 / activación hasta tu OK.

---

## Pedido a Bitech

Este documento es **solo el plan**.  
¿Apruebas el alcance H4 (pagos, staff, tasas, promos — fixtures/dry-run, sin cobros reales) para comenzar la implementación?
