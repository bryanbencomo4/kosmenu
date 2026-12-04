# FASE H6-A — Informe de cierre (Backlog G)

**Fecha:** 2026-11-27  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-27).**  
**Módulo:** solo H6-A (A473 · BL-G2 · BL-G3). **H6-B:** solo plan hasta OK al alcance.  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin router · sin deploy · sin env prod · sin Trueno · sin notificaciones reales.

---

## Veredicto

| Objetivo | Estado | Contabilización |
|---|---|---|
| **A473** short-links | Emisión sintética + canje + seguridad **demostrados** | **verificada** (+1) |
| **BL-G2** autocarrito | Pipeline E2E dry-run seed→propose_add→cart **demostrado** | **implementada + ejercitada**; UI attach = **guided pendiente** (sin ID nueva) |
| **BL-G3** continuidad | Appendix + det + Gemini leído | **implementada + ejercitada**; Gemini **no** suma verificadas |

**Total verificadas objetivas:** **46** (45 + A473).

---

## 1. A473 — Short-links

**Motor:** `site/app/api/_lib/h6a-order-shortlink-dry-run.ts`

| Capacidad | Evidencia |
|---|---|
| Emisión track / rate / repeat | `emitOrderLifecycleShortLinks` → mensajes con `elmenuxfa.com/o/{code}` |
| Canje → redirect | `/orders/{orderId}?s=…` + `rate=1` / `repeat=1` |
| One-shot | 2º canje → `consumed` |
| Expiración / revocación | `expired` / `revoked` |
| Aislamiento comercio / audience | `comercio_mismatch` / `audience_mismatch` |
| Sin bearer en URL | checks seguridad |

**Runner:** `H6A-A473` · `docs/QA/runs/qa-h6a-det-20261127233244/`  
**Nota:** no se envía WhatsApp; el texto es el que wa_master *emitiría*. La ruta web `/o/[code]` real ya existía (regresión `order-short-link-route.test.ts`).

---

## 2. BL-G2 — Autocarrito

**Motor:** `site/app/api/chat/_lib/handoff-cart-seed.ts`

| Paso | Resultado |
|---|---|
| Handoff items (SKU `VILLA` qty 2) | `propose_add` ready |
| Merge duplicados | qty fusionada, sin cart_key duplicado |
| Categoría `HAMBURGUESAS` | default de categoría + opciones obligatorias → cart qty 2 |
| Comercio ajeno | 0 ready (fail-closed) |
| SKU inexistente | `unresolved` → residual **guided** |

**E2E dry-run:** `materializeCartFromHandoffSeed` → `summarizeCartSnapshot` confirma líneas en carrito.

**Pendiente (honesto):** `ChatAssistantView` hoy solo saluda + draft composer; **no** adjunta aún las cards `propose_add` en UI. Clasificación: capacidad **implementada en lib** + **verificada en harness**; wire UI = **guided** hasta un endpoint/attach con menú live (sin declarar otra acción 503 verificada).

---

## 3. BL-G3 — Continuidad

| Pieza | Archivo |
|---|---|
| Appendix system prompt | `buildHandoffContinuityAppendix` + `buildChatSystemPrompt({ handoffContinuityAppendix })` |
| `runChatWithGemini` | param opcional `handoffContinuityAppendix` |
| Det | saludo retiene qty/SKU/restaurante; prompt incluye anti-otro-local |

### Gemini (lectura manual de transcripts)

**Run:** `docs/QA/runs/qa-h6a-gemini-20261127233246/`  
**Flags:** `REAL_GEMINI=1` + `QA_GEMINI_H6A=1`  
**Modelo:** `gemini-3.1-flash-lite` · 6 llamadas HTTP 200 · ~1.1–1.4 s · ~4.7–5.2k tok in

| Escenario | Lectura |
|---|---|
| **H6A-G1** | Typos “delivry” + dirección: responde fulfillment; **no** cold-start “qué deseas pedir”; menciona **2 VILLA**. (Fixture menú: delivery no habilitado en raw → ofrece retiro; coherente con tools, no inventa otro local.) |
| **H6A-G2** | Tema refrescos → luego “¿2 villa siguen?”: **confirma 2 VILLA** en el pedido; no confunde Altamira/Trueno. |

Transcripts: `docs/QA/runs/qa-h6a-gemini-20261127233246/transcripts.md`.

Gemini **no** incrementa verificadas.

---

## 4. Regresión

H6-A (8) + H5 (16) + H4 (19) + H3 (16) + H2 (16) + H1 (10) + handoff G (9) = **94/94 PASS**.

Las **45** previas intactas; +A473 → **46**.

---

## 5. Cifras 503

| Concepto | Cantidad |
|---|---:|
| Inventariadas | 503 |
| Verificadas antes H6-A | 45 |
| **Nuevas verificadas** | **1** (A473) |
| **Total verificadas** | **46** |
| BL-G2 / BL-G3 | implementadas/ejercitadas (sin IDs nuevas) |
| WA real / router / deploy / Trueno | **0** |

CSV: `ok_h6a_shortlink_emit_redeem_dryrun`.  
Coverage: escenarios `H6A-*` en `coverage.json`.

---

## 6. Errores encontrados / pendientes

| Ítem | Detalle |
|---|---|
| Categoría → needs_options | Primera pasada dejó `needs_options`; se corrigió con defaults de grupos/missing_groups + fallback categoría. |
| UI autocarrito | Wire a `ChatAssistantView` **pendiente** (guided). |
| Emisión WA discovery | El journey G discovery **sigue sin** emitir short-links (correcto bajo regla 11); A473 se verifica por harness sintético. |
| Gemini G1 delivery | Menú raw del fixture reporta delivery off → bot ofrece retiro; continuidad de pedido OK. |

---

## 7. Reproducir

```bash
cd site
npx vitest run tests/qa-matrix/h6a-backlog-g.test.ts

$env:REAL_GEMINI='1'; $env:QA_GEMINI_H6A='1'; $env:QA_RECORD='1'
npx vitest run tests/real-gemini/h6a-continuity-real.test.ts
```

---

## 8. Pedido a Bitech

Se solicita **aprobación formal del cierre H6-A**.

Hasta tu OK: **no** inicio H6-B ni ningún otro módulo H6; **nada** de activación real.
