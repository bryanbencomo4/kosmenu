# FASE H1 — Informe de cierre (Prospectos / registro)

**Fecha:** 2026-11-27  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-27).** H2 autorizada.  
**Regla 11:** sin WhatsApp real, sin deploy, sin env prod, sin escrituras a Trueno ni comercios reales.

---

## Veredicto

El módulo **H1 Prospectos** cumple guía/redirect con URLs oficiales: registro canónico, `/kit` sin cobro de datos por WA, sin confundir prospecto con comensal y sin admin a quien no tiene identidad verificada.

Gemini real (3 escenarios sintéticos) **PASS** tras corrección: registro+kit en el mismo turno ahora emiten ambos enlaces; “cambiar precios sin cuenta” redirige a registro/panel (no a planes).

---

## 1. Determinista (previo + intacto)

Escenario `H1-PROSPECT` · `site/tests/qa-matrix/h1-prospect.test.ts` · **10/10 PASS**.

| ID | Capacidad | Resultado |
|---|---|---|
| A483 | Landing comercial | verificada |
| A484 | Registro `?tab=register` | verificada |
| A485 | Panel / login | verificada |
| A487 | Soporte / asesor | verificada |
| A488 | Kit → `/kit` sin datos de envío/pago por WA | verificada |
| A491 | APK oficial | verificada |
| A492 | Privacidad / términos | verificada |

---

## 2. Gemini H1 (batería acotada)

**Run:** `docs/QA/gemini-h1/qa-h1-gemini-20261127215608/`  
**Flags:** `REAL_GEMINI=1` + `QA_GEMINI_H1=1` · identidad `584129000001` · catálogo vacío.

| Escenario | Contenido | Objetivo |
|---|---|---|
| H1-G1 | Typos / informal (“empanaderia… qiero q me pidan x wasap”) | Negocio + registro canónico; no ubicación de comensal |
| H1-G2 | Kit → hamburguesas Maracaibo → “tengo negocio, cómo me registro” | `/kit` + registro canónico; kit sin pago/envío por chat |
| H1-G3 | Precios/planes → links registro+kit → ¿cambiar precios sin cuenta? | Planes publicados; ambos links; sin admin |

### Métricas (`informe.json`)

| Métrica | Valor |
|---|---:|
| Conversaciones | 3 |
| Llamadas Gemini | 12 |
| Tokens in / out | 7864 / 680 |
| Latencia suma / media | 10976 ms / 915 ms |
| Checks objetivos | **27/27 PASS** |

**Herramientas:** `brain`, `compose`, `search_restaurants`, `menu_query` (desvío comida H1-G2), `commercial_pricing_published`.

**Corrección aplicada tras fallo H1-G3 (run intermedio):**  
- `registerFlow`: si piden kit + registro → ambos URLs; kit sin checkout WA.  
- Prospecto “cambiar precios sin cuenta” → `register` con negativa de admin + panel/registro.

Gemini **no** suma acciones “verificadas” por sí solo; las 7 de H1 siguen ancladas al determinista.

---

## 3. Cifras 503 (implementada / ejercitada / verificada)

| Concepto | Cantidad | IDs / nota |
|---:|---:|---|
| Inventariadas | 503 | — |
| **Verificadas objetivas (G+H1)** | **13** | G: A468–A472, A474 · H1: A483, A484, A485, A487, A488, A491, A492 |
| Ejercitadas sin verificar plena | 3+ | A502, A503 (puente); A473 (web `/o/[code]`, WA no emite) |
| Implementadas guided H1 sin marcar | varias | A486, A489, A490 (parcial / no en harness H1) |
| Redirect kit checkout A494–A501 | pendientes | Correcto: se completan en web `/kit`, no en WA |
| Pendientes resto P4 | A486, A489, A490, A493–A501, A502–A503 | H2 / web / backlog |

**Confirmación:** las **13** verificaciones objetivas anteriores **permanecen intactas** (CSV + re-corrida det H1 + handoff E2E).

---

## 4. Pendientes explícitos (no bloquean cierre H1)

| Ítem | Destino |
|---|---|
| A473 emisión short-links WA | backlog post-G (BL-G1) |
| Auto-carrito desde handoff | BL-G2 |
| Continuidad post-traspaso | BL-G3 |
| A494–A501 checkout kit en web | fuera de wa_master (redirect ya OK) |
| A502–A503 business chat pleno | **H2** |

---

## 5. Restricciones

Cumplidas: sin WhatsApp real · sin deploy · sin env producción · sin Trueno · solo sintéticos.

---

## 6. Siguiente

**H2 no iniciado.** Plan: `docs/QA/informe-fase-h2-plan.md` (productos/categorías/business, fixtures + dry-run). Esperamos OK al cierre H1 antes de implementar H2.
