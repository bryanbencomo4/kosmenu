# FASE A — Diagnóstico de hallazgos (sin correcciones aún)

**Fecha:** 2026-11-27  
**Rama:** `fix/wa-orchestrator-intent-priority` · HEAD `f1c9cc8` (+ cambios locales no commitados del laboratorio)  
**Corrida:** `qa-gemini20-20261127213320`  
**Reglas:** sin deploy, sin env prod, sin WhatsApp real, sin escrituras Trueno.

---

## Estado del repo (inspección)

- Rama de trabajo con muchos archivos modificados/untracked del módulo QA y wa-master.
- Baseline intacta: `qa-base-20261127-201442`.
- No se tocan variables de producción ni el modelo Gemini en esta etapa.

---

## G-03 — Productos incorrectos (“2 CARNES”, “REFRESCO 2 L”)

| Campo | Valor |
|---|---|
| **Síntoma** | Tras “De QA Burger Maracaibo, cuanto salen 2 hamburguesas?” responde con *2 CARNES* y *REFRESCO 2 L.* (precios COP del menú QA). |
| **Archivos** | `brain/menu.ts` (`parseMenuAsk`, `contentWords`, `productMentions`, `selectProducts`); `brain/respond.ts` (`menuTurn`). |
| **Causa raíz** | **Código.** La palabra/dígito `2` entra en `contentWords` y `productMentions` acepta dígitos de longitud &lt; 3 (`/^\d{1,2}$/`). Eso hace matching con productos cuyo nombre contiene “2” (*2 CARNES*, *REFRESCO 2 L.*) en lugar de tratar `2` como **cantidad** de la categoría hamburguesas. La moneda COP sí viene del snapshot del comercio (no inventada); el fallo es de **selección de producto**, no de FX. |
| **Tipo** | Código / NLU de menú determinista |
| **¿Bloquea autorización?** | No |

---

## G-04 — Continuidad post-traspaso (“cómo me las traen”)

| Campo | Valor |
|---|---|
| **Síntoma** | Tras handoff con 2 hamburguesas + delivery, “ok y ahora como hago para que me las traigan aqui?” → “¿Buscas comida… o gestionar tu negocio?” |
| **Archivos** | `brain/respond.ts` (flujo post-`selectRestaurant` / `compose` / gate de intención); posiblemente `product-intent.ts` / gold-rule compose. |
| **Causa raíz** | **Código + flujo.** El T2 ya hizo handoff al chatbot del comercio; el T3 sigue en **wa_master** (el laboratorio no navega el enlace). La pregunta de delivery no entra en `menuTurn`/delivery del restaurante activo: cae en respuesta genérica de desambiguación (consume vs manage / “no te entendí”), **sin consultar** la tarifa real del comercio ya elegido. No es que el handoff pierda items (el payload los tiene); es que **wa_master no continúa el hilo de delivery** cuando el usuario pregunta en el mismo chat. |
| **Tipo** | Código (continuidad consumer + delivery) |
| **¿Bloquea autorización?** | No |

---

## G-07 — Enlaces de gestión tras denegar comercio ajeno

| Campo | Valor |
|---|---|
| **Síntoma** | T1 niega Pastelería QA Ajena ✓. T2/T3 envían handoff a *Cafetín QA Sin Permisos* (settings / “agregar persona al equipo”) cuando piden excepción o el teléfono del dueño ajeno. |
| **Archivos** | `brain/respond.ts` (`foreign_business_denied`, `routerDomainFallback`, `merchantFlow`, `pickShop`); router interpret domain=staff/settings. |
| **Causa raíz** | **Código / política de alcance.** Tras denegar el negocio **ajeno**, el router sigue en modo merchant sobre el único comercio **ligado al teléfono** (Cafetín) y `domain_guided` emite enlaces de gestión. El aislamiento “no escribe en el ajeno” pasa los checks automáticos, pero **sí ofrece panel del comercio ligado** como si fuera continuación legítima de la petición sobre el ajeno. “Dame su número” → domain staff. El teléfono se trata como señal de negocio propio sin exigir sesión verificada para **dejar de ofrecer admin**. |
| **Tipo** | Código + seguridad multi-tenant (UX peligrosa) |
| **¿Bloquea autorización?** | No para endurecer: tras `foreign_business_denied` en la conversación, no emitir handoffs admin hasta clear intent sobre el comercio propio; rechazar “número del dueño” sin staff invite. |

---

## G-09 — Pizza Altamira → 0 resultados + re-pide ubicación

| Campo | Valor |
|---|---|
| **Síntoma** | “pizza… en altamira” → no encuentra; T2 vuelve a pedir zona. |
| **Archivos** | `tests/fixtures/wa-qa-world.ts` (`qaDiscovery`: filtra `region` solo contra `zona`); discovery tools/prompt; memoria de lugar del agente. |
| **Causa raíz** | **Datos/herramienta.** En el mundo QA, `qa-pizza-altamira` tiene `zona: 'Caracas'` y `barrio: 'Altamira'`. Si el modelo llama `region=Altamira`, el mock **no mira barrio** → 0 hits. Luego el modelo, sin tarjetas, olvida que Altamira ya se dijo. En producción el fallo análogo es region≠sector. |
| **Tipo** | Herramienta/directorio + memoria de ubicación |
| **¿Bloquea autorización?** | No |

---

## G-12 — Formato incompleto (`**` abierto)

| Campo | Valor |
|---|---|
| **Síntoma** | “…panel de control en ** con su cuenta…” (también G-11: “panel oficial en **”). |
| **Archivos** | `asistente/_lib/prompt.ts` `sanitizeDiscoveryLinks` |
| **Causa raíz** | **Código.** El modelo escribe `**https://app.elmenuxfa.com**` (o similar). `sanitizeDiscoveryLinks` elimina URLs no permitidas **o** deja un agujero: si la URL iba dentro de negritas y se borra/rompe el markdown, quedan `**` huérfanos. En G-12 el panel se reinyecta después por `ensureDiscoveryOfficialLink`, pero el agujero `**` del texto original permanece. |
| **Tipo** | Código (sanitización de enlaces) |
| **¿Bloquea autorización?** | No |

---

## G-13 — Too many tool rounds

| Campo | Valor |
|---|---|
| **Síntoma** | Tras pedir 2× Villa, excepción `Too many tool rounds` (502). T2 a veces ya propone carrito. |
| **Archivos** | `chat/_lib/gemini.ts` (bucle `maxToolRounds`, default **2** en `CHATBOT_MAX_TOOL_ROUNDS`); `chat/_lib/config.ts` |
| **Causa raíz** | **Código + presupuesto de tools.** Con `maxToolRounds=2`, si el modelo necesita ≥3 rondas (p. ej. search → propose_add → confirm/get_cart) o reintenta la misma tool, al cerrar el bucle sin `pendingActions` se lanza error duro. Hay soft-recovery solo si ya hay `pendingActions`; si la última ronda no dejó propuestas, **falla la conversación**. |
| **Tipo** | Código (límite/ciclo de tools) |
| **¿Bloquea autorización?** | No (ajustar recuperación y dedupe; **no** subir el modelo ni env de prod) |

---

## G-20 — Opinión interpretada como orden de precio

| Campo | Valor |
|---|---|
| **Síntoma** | “la torta… si la ponen a 1 dolar seguro venden un monton” → `propose_price`. |
| **Archivos** | `asistente-negocio/_lib/gemini-nlu.ts` (prompt + `mapGeminiClassifyToTurn`) |
| **Causa raíz** | **Prompt/contrato NLU.** No distingue opinión/sugerencia de instrucción explícita. El validador acepta `propose_price` sin exigir verbos de mandato (“ponla”, “cámbiala”, “quiero que bajes”). La puerta de permisos sí bloquea escritura (check `not_verified`), pero la **clasificación** es incorrecta. |
| **Tipo** | Prompt + validador determinista |
| **¿Bloquea autorización?** | No |

---

## Informe estadístico (categorías que “suman 21”)

Causa probable: **veredictos solapados** en el informe narrativo (p. ej. “pasa” + “pasa con reserva” + “falla ambiental” contados en más de un cubo, o G-20 “pasa (contrato)” aparte). Los escenarios en disco son exactamente 20. Corrección: un **veredicto principal** por G-xx + etiquetas secundarias sin sumar al total.

---

## Protección de correcciones previas

No tocar salvo necesidad: G-02 visitor, G-06 panel, G-19 VES, aislamiento foreign write gate, confirmaciones, qty “dos” en handoff.

---

## Siguiente paso

FASE B: implementar correcciones mínimas de código/prompts/validadores listadas arriba (ninguna requiere migración ni cambio de modelo/env prod).
