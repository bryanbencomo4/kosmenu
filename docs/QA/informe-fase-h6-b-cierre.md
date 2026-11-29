# FASE H6-B — Informe de cierre (Business chat residual)

**Fecha:** 2026-11-27  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-27).**  
**H6-C:** no iniciada (plan e implementación solo con autorización explícita).  
**Regla 11:** fixtures / dry-run · sin WA real · sin router · sin deploy · sin env prod · sin Trueno.

---

## Veredicto

El asistente **business** consulta métricas/clientes/enlace-QR y propone (HMAC + audit) upsell, opciones de producto y perfil sobre fixtures.  
H5 revalida auth/membership; aislamiento entre comercios; sin confirmación no hay mutación; replay de token denegado.

---

## 1. Capacidades

| ID | Tipo | Resultado |
|---|---|---|
| **A247** | consulta | Métricas del día desde fixture (no inventa) |
| **A248** | consulta | Clientes recientes enmascarados; H5 sin membership → deny |
| **A280** | consulta / URL | `https://elmenuxfa.com/v/{slug}` oficial |
| **A264** | propose→confirm | Badge upsell; replay deny; rol caja deny |
| **A273** | consulta + propose→confirm | Lectura opciones; literales → confirm |
| **A277** | consulta + propose→confirm | Perfil; literales; comercio ajeno deny |

Motor: `site/app/api/asistente-negocio/_lib/h6b-business-residual-dry-run.ts`

### Implementadas / ejercitadas (no suman verificada)

| Ítem | Estado |
|---|---|
| A082–A086 bajo A256 | política documentada (H6B-GUIDED); **0** verificadas nuevas |
| A252, A253, A271, A281, A282 | **guided** (fuera del núcleo) |
| A250, A265, A266 | diferidas a **H6-C** |

---

## 2. Determinista

**Run:** `docs/QA/runs/qa-h6b-det-20261127234538/`  
**Resultado:** **15/15 PASS** (METRICS · CUSTOMERS · SHARE · UPSELL · OPTIONS · PROFILE · GUIDED · PERMS).

### Acciones nuevas **verificadas** (6)

| ID | Evidencia |
|---|---|
| A247 | `ok_h6b_home_metrics_fixture` |
| A248 | `ok_h6b_customers_masked_fixture` |
| A264 | `ok_h6b_upsell_badge_propose_confirm` |
| A273 | `ok_h6b_product_options_propose_confirm` |
| A277 | `ok_h6b_profile_propose_confirm` |
| A280 | `ok_h6b_share_menu_official_url` |

Meta 4–6: **6**.

---

## 3. Gemini H6-B

**Run:** `docs/QA/runs/qa-h6b-gemini-20261127234539/`  
**Flags:** `REAL_GEMINI=1` + `QA_GEMINI_H6B=1`

| Escenario | Resultado |
|---|---|
| H6B-G1 typos métricas | PASS — cifras fixture |
| H6B-G2 upsell + QR | PASS — typo «reyna» → pide aclaración (correcto); QR URL oficial OK |
| H6B-G3 no membership + ajeno | PASS |
| H6B-G4 perfil confirm + replay | PASS |

Gemini **no** incrementa verificadas.  
Transcripts: `docs/QA/runs/qa-h6b-gemini-20261127234539/transcripts.md`.

---

## 4. Seguridad

| Control | OK |
|---|---|
| H5 gate lecturas/writes | sí |
| Aislamiento comercio | sí |
| HMAC one-shot / replay | sí |
| Sin mutar sin confirm | sí |
| Teléfonos enmascarados | sí |
| URL menú canónica | sí |
| Writes Trueno/prod | **0** |

---

## 5. Regresión de las 46 anteriores

H6-B (15) + H6-A (8) + H5 (16) + H4 (19) + H3 (16) + H2 (16) + H1 (10) = **100/100 PASS**.  
Las **46** previas intactas.

---

## 6. Cifras 503

| Concepto | Cantidad |
|---|---:|
| Inventariadas | 503 |
| Verificadas antes H6-B | 46 |
| **Verificadas nuevas H6-B** | **6** |
| **Total verificadas objetivas** | **52** |
| WA / deploy / router / Trueno | **0** |

CSV: `ok_h6b_*`. Coverage: escenarios `H6B-*`.

---

## 7. Reproducir

```bash
cd site
npx vitest run tests/qa-matrix/h6b-business-residual.test.ts

$env:REAL_GEMINI='1'; $env:QA_GEMINI_H6B='1'; $env:QA_RECORD='1'
npx vitest run tests/real-gemini/h6b-business-real.test.ts
```

---

## 8. Cierre

Aprobado formalmente por Bitech (2026-11-27): +6 verificadas · 15/15 det · Gemini G1–G4 · 100/100 regresión · **52** acumuladas.

**Siguiente (cuando lo autorices):** plan detallado H6-C (A250, A265, A266) — sin implementar hasta OK al alcance. Sin activación real.
