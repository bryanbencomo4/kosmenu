# FASE H6-B — Plan detallado (Business chat residual)

**Estado:** **cerrada y aprobada** (2026-11-27) · `informe-fase-h6-b-cierre.md`.  
**Prerrequisito:** H6-A cerrada y aprobada (2026-11-27).  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin router · sin deploy · sin env prod · sin Trueno · sin comercios reales.

---

## Objetivo

Completar el **asistente business** con las capacidades conversacionales residuales de lectura y administración ligera que **aún no están verificadas**, reutilizando H2 (catálogo + HMAC propose→confirm) y H5 (sesión/membership/autorización), **sin duplicar** lo ya cerrado en H2–H5.

Alcance pedido:

1. Consultas de **métricas** del negocio.  
2. Consultas de **clientes**.  
3. **Perfil** del negocio.  
4. **QR / enlace** del menú.  
5. **Upsell** y **opciones** de producto.  
6. Otras capacidades **administrativas conversacionales** pendientes en el chat (con clasificación honesta).

---

## Baseline — no recontar / no duplicar

| Ya verificada | Capacidad | Fase |
|---|---|---|
| A244, A254–A255, A258–A263 | Menú / precio / disponibilidad / CRUD producto·categoría | H2 |
| A245–A246, A251, A256–A257, A268, A272 | Horarios lectura+set, pedidos, en línea, delivery | H3 |
| A267, A269–A270, A274–A276, A278–A279, A283 | Tasa, pagos, promos, staff, refuse | H4 |
| A001, A008, A010–A011, A249, A502–A503 | Auth/sesión/cuenta/asistente | H5 |
| A473 | Short-links | H6-A |

**No marcar de nuevo** lecturas de menú/horarios/pedidos/pagos ni CRUD ya cubierto.  
**A082–A086** (toggles/franjas horarias granulares): capacidad ya anclada en **A256** (`set_hours`); en H6-B solo se **ejercitan** como detalle bajo A256 o se dejan `pendiente`/`guided` — **no** +5 verificadas.

---

## Inventario 503 — candidatos H6-B

Fuente: `plan-cobertura-503.csv` (pendientes `bot_capability` business / área Asistente de negocio).

### Núcleo H6-B (candidatos a verificada)

| ID | Acción | Tipo operativo | Intent / op existente | Dependencias |
|---|---|---|---|---|
| **A247** | Ver métricas del día | **consulta** | `home_metrics` · `tools` metrics | H5 auth; fixture métricas synth |
| **A248** | Ver clientes recientes | **consulta** | `customers` | H5 auth; fixture clientes synth |
| **A280** | Compartir enlace/QR del menú | **consulta / contrato URL** | `share_menu` | Slug fixture; URL canónica `/v/{slug}` (sin generar PNG real obligatorio) |
| **A264** | Badge upsell / destacado | **propuesta → confirmación** | `set_featured` → `set_upsell_badge` | H2 fixture producto + HMAC; H5 `catalog`/`marketing` |
| **A273** | Opciones de producto | **propuesta → confirmación** | `set_product_options` | H2 fixture; H5 catalog; literales en texto usuario |
| **A277** | Perfil del negocio | **propuesta → confirmación** | `update_profile` → `update_business_profile` | H5 settings; literales; **sin** Trueno |

Meta orientativa verificadas nuevas: **4–6** (las de la tabla), no inflar con franjas/UI.

### Dentro del chat pero **fuera del núcleo** (clasificación)

| ID | Acción | Clasificación H6-B | Motivo |
|---|---|---|---|
| **A250** | Subir foto producto | defer **H6-C** / guided | Media + storage mock |
| **A265** | set_product_image | defer **H6-C** | Media |
| **A266** | clear_product_image | defer **H6-C** | Media |
| **A271** | sync_payment_methods | **guided** (panel) | Integración externa; H4 ya cubre upsert/delete |
| **A252** | Tema claro/oscuro chat | **ui_only / guided** | Preferencia local UI |
| **A253** | Ir a inicio del panel | **guided** (deep-link) | Contrato URL panel; no bot write |
| **A281** | Crear otro negocio | **guided** | Redirect registro; sin BD |
| **A282** | Escalar a soporte humano | **guided** | URL soporte / contrato; **no** tocar inbox prod |
| **A082–A086** | Franjas horarias UI | ejercitar bajo **A256** o defer | No duplicar verificación |

---

## Diferenciación operativa

| Tipo | Qué hace el bot | Confirmación | Mutación fixture |
|---|---|---|---|
| **Consulta** | Lee fixture y responde | No | No |
| **Propuesta** | Emite resumen + token HMAC | Pendiente usuario | No aún |
| **Confirmación** | `confirmar` / rechazo / replay | One-shot | Sí (solo fixture) |
| **Guiada** | URL oficial / “ábrelo en el panel” | N/A | No |

Reglas:

- Consultas (A247/A248/A280) **nunca** mutan.  
- Escrituras (A264/A273/A277) **siempre** propose→confirm + audit; H5 revalida sesión al confirmar.  
- Guiadas no pasan a `verificada` solo por mención en chat.

---

## Diseño técnico (post-aprobación)

1. **`h6b-business-residual-dry-run.ts`** (o extensión clara de H2/H4 stores):  
   - Fixture: métricas del día, lista clientes, perfil (nombre/desc/WA), flags upsell, `opciones_menu` por producto, `slug` + URL menú.  
   - Handlers: `home_metrics`, `customers`, `share_menu`, `set_featured`, `set_product_options`, `update_profile`.  
2. Reusar `issueConfirmToken` / apply confirm (mismo contrato H2–H4).  
3. Gate opcional `h5?: H5GateOpts` — writes y lecturas sensibles con sesión autorizada.  
4. Intents ya parcialmente en `intents.ts` / `gemini-nlu.ts` / `tools.ts` / `propose-extended.ts` — H6-B **conecta dry-run + tests**, no reescribe el producto en prod.  
5. QR: contrato de URL + (opcional) data-URL/SVG sintético en respuesta; **sin** servicio de impresión real.

---

## Dependencias

| Dependencia | Estado | Uso en H6-B |
|---|---|---|
| H2 catálogo + HMAC | Cerrado | Producto para upsell/opciones; confirm |
| H3/H4 | Cerrado | No reabrir pagos/staff/promos/tasa |
| H5 auth/membership | Cerrado | Gate consulta/write; deny WA-only |
| Identidades sintéticas | Sí | Owner / no_membership / foreign |
| Supabase / Trueno / WA | Prohibido | Solo fixtures |
| H6-C media | Posterior | A250/A265/A266 fuera |
| Inbox humano prod | Intacta | A282 solo guía |

---

## Pruebas previstas

### Deterministas

| Escenario | Contenido |
|---|---|
| `H6B-METRICS` | A247: ventas/pedidos/clientes del día desde fixture; sin mutación |
| `H6B-CUSTOMERS` | A248: lista nombres recientes; vacío honesto; aislamiento comercio |
| `H6B-SHARE` | A280: URL `/v/{slug}` canónica; no inventar host; mención QR sin secretos |
| `H6B-UPSELL` | A264: propose badge → confirm → fixture; reject/replay |
| `H6B-OPTIONS` | A273: propose opciones literales → confirm; deny sin permiso H5 |
| `H6B-PROFILE` | A277: propose cambio nombre/desc → confirm; literales; no Trueno |
| `H6B-GUIDED` | A253/A281/A282/A271: URLs oficiales / “panel”; sin write |
| Regresión | 46 verificadas (H1–H5 + A473) + suites H2–H5 |

### Gemini (`QA_GEMINI_H6B=1`, ≤4)

| ID | Enfoque |
|---|---|
| H6B-G1 | “cómo vamos hoy / cuántos clientes” → metrics/customers |
| H6B-G2 | “destaca la arepa” / opciones con typo → propose |
| H6B-G3 | “pásame el QR del menú” → share_menu URL |
| H6B-G4 | Sin auth o rol insuficiente → deny; refuse secretos |

Gemini **no** suma verificadas.

---

## Criterios de verificación

Una acción H6-B es **verificada** solo si:

1. Test det con fixture.  
2. Tipo (consulta / propose→confirm / guía) correcto.  
3. H5 gate ejercitado en al menos un caso write o lectura sensible.  
4. Sin side-effect real.

**No verificar** A082–A086 por separado si solo se ejercitan bajo A256.

---

## Criterios de entrega H6-B

- Dry-run residual business + tests.  
- 4–6 anclas nuevas verificadas (ideal: A247, A248, A264, A273, A277, A280).  
- Guiadas documentadas sin inflar.  
- Matriz 503 + `coverage.json` + `informe-fase-h6-b-cierre.md`.  
- Regresión de las **46**.  
- **No** H6-C / media / Auth real / WA / deploy hasta nueva orden.

---

## Fuera de H6-B

- Media producto (H6-C).  
- Sync pasarelas reales (A271).  
- OAuth / recovery mail.  
- Escrituras a comercios reales.  
- Activación router / WhatsApp.  
- Playwright panel (H6-I).

---

## Pedido a Bitech

Este documento es **solo el plan H6-B**.

¿Apruebas el alcance (núcleo A247, A248, A264, A273, A277, A280 + guiadas A253/A281/A282/A271; media diferida a H6-C; sin duplicar A256/H2–H4) para comenzar la implementación?
