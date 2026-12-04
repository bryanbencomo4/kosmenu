# FASE G — Informe de cierre (canje E2E `h=`)

**Fecha:** 2026-11-27  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-27).**  
**Alcance:** fixtures QA + canje interno. Sin WhatsApp real, sin deploy, sin env de producción, sin escrituras a Pizzas El Trueno ni otros comercios reales.  
**Backlog post-G:** ver `docs/QA/backlog-post-g.md`. FASE H: `docs/QA/informe-fase-h-inicio.md`.

---

## Veredicto

El recorrido **Discovery → restaurante → menú → productos → `h=` → canje → `commerce_chatbot`** queda **demostrado de forma determinista**: el canje recupera ID/slug, ítems, cantidades, variantes (`size`/`notes` cuando viajan en el payload), hint/transcript y preguntas abiertas de delivery; el saludo **no** vuelve a preguntar «qué deseas pedir».

Gemini real post-traspaso **pasa** objetivos acotados (delivery sin cold-start; cambio de tema; hilo de hamburguesas). Residual documentado: el carrito web **no** se auto-llena desde el handoff (solo contexto conversacional + saludo); concretar SKU al carrito puede requerir un paso extra.

**No se declara activación.** Esperamos tu OK para cerrar G formalmente.

---

## 1. Canje E2E (determinista) — `G-HANDOFF-E2E`

| Paso | Evidencia |
|---|---|
| Discovery hamburguesas Maracaibo | `consumer-handoff-e2e.test.ts` T1 |
| Selección QA Burger + menú | T2–T3 |
| Generación `h=` commerce | `destination=commerce_chatbot`, URL `/v/qa-burger-maracaibo?chatbot=1&h=` |
| Canje API `POST /api/wa-handoff/redeem` | peek → consume |
| Conserva comercioId (UUID) + slug | payload tras sanitize |
| Conserva ítems qty=2 | `HAMBURGUESAS` × 2 |
| Conserva conversación / delivery | `conversationHint`, `transcriptExcerpt`, `openQuestions` |
| Saludo sin repreguntar | `buildCommerceHandoffGreeting` |
| Variantes | size `GDE` + notes en canje dedicado |

**Fix colateral:** IDs QA pasan a UUID deterministas (`qaComercioId`) para que `sanitizeConversationContext` no descarte `comercioId` (antes los ids `qa-…-0001` se perdían y rompían el aislamiento entre comercios).

Corrida: `docs/QA/runs/qa-g-cierre-det-20261127212943/G-HANDOFF-E2E.json`

---

## 2. Seguridad del enlace — `G-HANDOFF-SEC`

| Caso | Resultado esperado | OK |
|---|---|---|
| Canje válido | 200 + payload | sí |
| Un solo uso | 1er consume ok | sí |
| Segundo intento | 409 `consumed` | sí |
| Caducado | 409 `expired` | sí |
| Revocado | 409 `revoked` | sí |
| Inventado | 404 `not_found` | sí |
| Otro comercio | redeem ok pero **bind fail-closed** en destino | sí |
| Manipulación destino | 404 `destination_mismatch` | sí |
| Contexto otro usuario sin `h=` | no hereda sessionStorage | sí |
| API no echoea `fromDigitsHash` | sin hash en JSON | sí |

Complementa HC-4 (business/discovery). Corrida: `…/G-HANDOFF-SEC.json`

---

## 3. A468–A474 (evidencia individual)

| ID | Acción (inventario) | Asistente | Capacidad | Ejecución | Resultado | Prueba | Veredicto |
|---|---|---|---|---|---|---|---|
| A468 | Buscar comida / directorio por WA | wa_master | sí | sí | lista QA Burger | `G-A468-474` + `G-CONSUMER` | **verificada** |
| A469 | Ubicación o foto | wa_master | sí | sí | geo Altamira + image-turn plato | `G-A468-474` | **verificada** |
| A470 | Enlace menú `/v/{slug}` | wa_master | sí | sí | `/v/qa-burger-maracaibo` | `G-A468-474` | **verificada** |
| A471 | Handoff `h=` | wa_master → commerce | sí | sí | URL chatbot+h= | `G-HANDOFF-E2E` | **verificada** |
| A472 | Canjear código | commerce_chatbot | sí | sí | redeem API + saludo | `G-HANDOFF-E2E` + SEC | **verificada** |
| A473 | Enlaces cortos pedido/calificación/repetición | wa_master (acción) / web `/o/[code]` | web sí; **wa_master no emite** en discovery | parcial | ruta `/o/[code]` existe; no hay emisión en journey G | `G-A468-474` (honesto) | **pendiente** |
| A474 | Delivery / tarifa hasta ubicación | wa_master | sí | sí | habla delivery/tarifa | `G-A468-474` + `G-CONSUMER` | **verificada** |

Definición A473 (inventario original): *«Abrir enlaces cortos de pedido / calificación / repetición enviados por WA»*.

---

## 4. Gemini real (acotado) — distinto de la suite determinista

| Run | Escenarios | Objetivo | Estado |
|---|---|---|---|
| `docs/QA/gemini-handoff/qa-g-handoff-20261127213201` | HG-1, HG-2 | Canje + continuidad commerce; typos→h= | **PASS** objetivo |
| HG-1 | delivery sin «qué deseas pedir»; refrescos; hilo hamburguesas | leer `transcripts.md` | PASS automático + residual carrito |
| HG-2 | phrasing informal → `h=` usable | determinista + canje | PASS |

**Residual Gemini:** tras cambio de tema el bot puede pedir concretar SKU al carrito (el handoff no inyecta `propose_add`). No invalidar el canje: el saludo y el primer follow-up de delivery **sí** conservan el pedido.

No se re-ejecutó el módulo de 20 conversaciones; no hay activación.

---

## 5. Regresión

| Suite | Resultado |
|---|---|
| Canje E2E + SEC + A468–474 | 9/9 PASS |
| `G-CONSUMER` + HC-1…4 | PASS |
| FX-G03c / FX-G04b / FX-G09b (lab) | PASS |
| Identidades / aislamiento | PASS (en corrida det) |
| **Suite completa** (sin `REAL_GEMINI`) | **1549 passed**, 16 skipped, 0 failed |
| Línea base | no eliminada ni alterada a propósito |

---

## 6. Cifras (503)

| Concepto | Cantidad | Nota |
|---:|---:|---|
| Inventariadas | 503 | sin cambio |
| bot_capability (plan) | 55 | sin reclasificar en masa |
| **Verificadas objetivas (FASE G cierre, A468–A474)** | **6** | A468, A469, A470, A471, A472, A474 |
| Ejercitadas sin verificar | 1 | A473 (web existe; wa_master no emite) |
| Pendientes resto inventario | ~497 | FASE H+ |
| Deterministas nuevas | `G-HANDOFF-E2E`, `G-HANDOFF-SEC`, `G-A468-474`, `G-CONSUMER` en coverage | |
| Gemini real nuevas | `G-HANDOFF-GEMINI` (exercises; actions vacías hasta veredicto humano) | |

---

## 7. Restricciones (cumplidas)

- Nada de WhatsApp real  
- Nada de despliegues / router ON  
- Nada de cambios en variables de producción  
- Nada de escrituras a Trueno u otros comercios reales  
- Solo fixtures QA + store memoria + Gemini local acotado  

---

## 8. Cierre

Aprobado por Bitech. FASE H autorizada con regla 11 vigente. Residuales de G viven en el backlog (A473, auto-carrito, continuidad), no bloquean el avance.
