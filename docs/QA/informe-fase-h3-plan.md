# FASE H3 — Plan detallado (Pedidos · Horarios · Delivery)

**Estado:** **implementado** — ver `informe-fase-h3-cierre.md` (pendiente aprobación Bitech).  
**Prerrequisito:** H2 cerrada y aprobada (2026-11-27).  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin deploy · sin env prod · sin Trueno ni comercios reales.

---

## Objetivo funcional

Que el **asistente de negocio (`business`)** permita al comerciante, en lenguaje natural:

1. **Consultar** pedidos, horarios y configuración de delivery (sin side-effects).  
2. **Proponer** cambios de estado de pedido, horarios, apertura/cierre del local, delivery on/off, tarifas y zonas sintéticas.  
3. **Aplicar solo tras confirmación explícita**, en fixture/dry-run (mismo contrato HMAC + audit que H2).

**wa_master** no gestiona pedidos/horarios/delivery del comercio: solo puede transferir contexto al business.  
**commerce_chatbot** sigue siendo el canal del comensal (pedido del cliente), no el admin del local.

---

## Fronteras de asistentes

| Rol | Hace en H3 | No hace |
|---|---|---|
| **business** | Lectura + propose/confirm de pedidos, horarios, en_linea, delivery | Writes a Trueno/prod; admin de catálogo (ya H2) |
| **wa_master** | Guía / handoff con contexto si aplica | Cambiar estados, horarios o tarifas |
| **commerce_chatbot** | Pedido del cliente en el menú | Admin de operación del local |
| **discovery** | Búsqueda | Operación merchant |

---

## Diferencia: consulta vs propuesta vs confirmación

| Tipo | Ejemplos de utterance | ¿Mutación? | ¿Confirm? |
|---|---|---|---|
| **Consulta (read)** | “pedidos de hoy”, “ver horario”, “¿hacemos delivery?”, “detalle del #1234” | No | No |
| **Propuesta (write intent)** | “marca el pedido como entregado”, “horario Lun-Vie 10-22”, “cerrar el local”, “delivery a 2 USD”, “zona Norte a 3” | Solo card + token | Sí (antes de apply) |
| **Confirmación** | UI Confirmar / “sí, confirma” con token válido | Apply en fixture | Token HMAC + rol + mismo `comercioId` |
| **Cancelación** | Cancelar / token expirado / replay | No | — |

Reglas de negocio (igual que H2):

- Faltan datos → preguntar **antes** de armar proposal.  
- Pedido / zona / día ambiguo → pedir identificación.  
- Nunca inventar pedidos, montos, horarios, zonas ni tarifas.  
- Valores literales del usuario (o del fixture) en `proposal.details`.  
- Sin confirm → store intacto.

---

## Capacidades H3 (módulos)

### M1 — Pedidos (consulta + estado)

| Capacidad | Intent / op | Tipo |
|---|---|---|
| Listar pedidos (todos / pendientes / hoy) | `recent_orders` | consulta |
| Detalle de un pedido | `order_detail` | consulta |
| Cambiar estado (confirmado / en camino / entregado / cancelado) | `set_order_status` → op `set_order_status` | propuesta → confirm |

Validadores: pedido pertenece al comercio del fixture; transición de estado permitida (`order-status`); rol `canManageOrders` (owner/admin/caja/cocina según matriz de permisos actual).

### M2 — Horarios y apertura/cierre

| Capacidad | Intent / op | Tipo |
|---|---|---|
| Ver horario semanal | `read_hours` | consulta |
| Proponer horario (texto tipado) | `propose_hours` → `set_hours` | propuesta → confirm |
| Abrir / cerrar local (visible al público) | `propose_en_linea` → `set_en_linea` | propuesta → confirm |
| Día abierto/cerrado dentro del horario semanal | parte de `set_hours` (día cerrado = vacío / flag) | propuesta → confirm |

**No confundir** (regresión G-17 / H2): agotar un *producto* ≠ cerrar el *local*. H3 refuerza esa frontera en tests.

### M3 — Delivery, zonas y tarifas

| Capacidad | Intent / op | Tipo |
|---|---|---|
| Consultar config delivery | `read_delivery` | consulta |
| Activar / desactivar delivery | `set_delivery` enabled | propuesta → confirm |
| Tarifa fija | `set_delivery` `pricingType=fixed` + precio | propuesta → confirm |
| Zonas / cobertura (fixture) | `set_delivery` `pricingType=zones` \| `area_zones` con lista sintética | propuesta → confirm |
| Delivery gratis / mínimo (si el texto lo trae y el contrato actual lo soporta) | campos en `set_delivery_config` | propuesta → confirm |

Fuera de H3 (queda H4 / web_only): editor de polígonos en mapa, CSV de zonas, sync de pagos, staff, tasas, promos.

---

## Inventario 503 — acciones objetivo H3

### Ancla bot_capability (asistente chat) — candidatas a **verificada**

| ID | Acción | Rol H3 |
|---|---|---|
| **A245** | Ver horarios | consulta |
| **A246** | Ver pedidos recientes / detalle | consulta |
| **A251** | Confirmar o rechazar propuesta | confirmación (transversal) |
| **A256** | Proponer/aplicar horarios (`set_hours`) | propuesta+confirm |
| **A257** | Proponer/aplicar en línea (`set_en_linea`) | propuesta+confirm |
| **A268** | Proponer/aplicar estado de pedido | propuesta+confirm |
| **A272** | Proponer/aplicar delivery on/off + tarifa | propuesta+confirm |

Meta orientativa: **8–12** verificadas nuevas (las 7 de arriba + lecturas/delivery detalle/zonas fixture si se desglosan en cobertura, p. ej. ejercicios de `read_delivery` y zonas bajo A272 / A174–A177).

### Ejercitadas / puente (no marcar verificada solo por chat)

| ID | Nota |
|---|---|
| A082, A086 | Horarios panel → ejercitados vía `set_hours` dry-run |
| A153, A157, A160 | Detalle / confirmar / cancelar pedido → vía `order_detail` + `set_order_status` |
| A174–A177 | Delivery panel → vía `set_delivery_config` dry-run (sin mapa/CSV) |
| A247, A248 | Métricas/clientes → **fuera** de H3 (opcional H4) |

### Explícitamente fuera de H3

Pagos (A269–A271), staff (A278–A279), promos (A274–A276), tasa (A267), imagen producto, catálogo (cerrado en H2), A473 / carrito / continuidad (backlog G), WhatsApp real, Trueno.

---

## Diseño técnico (sin implementar aún)

1. Extender el patrón H2: `h3-ops-dry-run.ts` (o ampliar el dry-run) con store sintético:
   - `orders[]` (id, código, estado, cliente, total, comercioId)
   - `horarios` (estructura semanal)
   - `enLinea: boolean`
   - `delivery: { enabled, pricingType, fixedPrice, zones[] }`
2. Reutilizar: `parseBusinessIntent`, `issueConfirmToken` / `verifyConfirmToken`, `canManageOrders` / `canManageSettings`, `parseBusinessHoursText`, `order-status`, audit.
3. Apply solo en memoria; registrar proposal + confirm en audit log de test.
4. Ruta producción ya tiene parte de propose/apply vía Supabase: H3 **no** la activa contra BD real; tests y dry-run son la entrega verificable bajo regla 11. Mejoras de NLU/validators sí pueden tocar código *después* de tu OK al plan.

---

## Seguridad y permisos

| Control | Esperado |
|---|---|
| Identidad / rol | Sin owner/admin (settings) o sin rol de pedidos → deny en writes |
| `canManageOrders` | caja/cocina pueden estado de pedido; no horarios/delivery |
| `canManageSettings` | horarios / en_linea / delivery |
| Aislamiento | pedido o token de comercio A no muta fixture B |
| Confirm cruzado | fail closed |
| Datos | solo fixture; 0 writes Trueno/prod |

---

## Pruebas previstas

### Deterministas

| Escenario | Contenido |
|---|---|
| `H3-ORDERS` | listar / detalle / set_order_status propose→confirm; ambiguo; sin inventar IDs |
| `H3-HOURS` | read_hours; set_hours; set_en_linea abrir/cerrar; no confundir con agotar producto |
| `H3-DELIVERY` | read_delivery; on/off; tarifa fija; zonas fixture; faltan datos → pregunta |
| `H3-PERMS` | caja puede pedido / no delivery; no_permission deny; foreign comercio deny |
| Regresión | H2 catálogo 16 + G/H1 13 (subset runners ya usados) |

### Gemini (`QA_GEMINI_H3=1`, acotado ≤4 conversaciones)

| ID | Enfoque |
|---|---|
| H3-G1 | Typos: “serra el local” / “pedio #…” → en_linea o order_status + confirm dry-run |
| H3-G2 | Ambiguo + cambio de tema (pedido pendiente retenido) |
| H3-G3 | Secuencia: ver pedidos → cambiar estado → ver horario → proponer tarifa |
| H3-G4 | Sin permisos + intento otro comercio |

Veredicto Gemini = lectura de transcripts; **verificadas** solo con evidencia determinista en fixture.

---

## Criterios de entrega H3

- Capacidades M1–M3 en dry-run + intents/validators alineados.  
- Evidencia de proposals, confirms y resultado simulado por op.  
- Acciones 503 marcadas `verificada` solo con det.  
- Gemini acotado documentado.  
- Regresión de las **23** verificaciones previas (13 G+H1 + 10 H2).  
- Informe `informe-fase-h3-cierre.md`.  
- Meta: **8–12** acciones nuevas verificadas.  
- **No** H4 / activación / deploy hasta tu OK post-informe.

---

## Restricciones (permanentes en esta fase)

- Nada de WhatsApp real.  
- Nada de despliegues ni variables de producción.  
- Nada de escrituras en Pizzas El Trueno ni comercios reales.  
- Router `PLATFORM_WA_MASTER_ROUTER` off.  
- Backlog G (A473, auto-carrito, continuidad) se conserva sin consumir el foco de H3.

---

## Pedido a Bitech

Este documento es **solo el plan**.  
¿Apruebas el alcance H3 (M1 pedidos, M2 horarios/en_linea, M3 delivery/zonas/tarifas) para comenzar la implementación?
