# FASE H6-C — Informe de cierre (Media producto)

**Fecha:** 2026-11-28  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-28).**  
**Verificadas acumuladas:** **54** (A250 guided).  
**H6-D:** solo plan (`informe-fase-h6-d-plan.md`) — sin implementar hasta nueva autorización.  
**Regla 11:** fixtures / dry-run · sin WA real · sin router · sin deploy prod · sin env prod · sin Trueno.

---

## Veredicto

El asistente **business** propone (HMAC + audit) `set_product_image` / `clear_product_image` sobre fixtures, con allowlist HTTPS y gates H5.  
A250 queda como **picker guided** (mock storage en memoria; sin cámara/blob real).  
**+2 verificadas** (A265, A266) · total objetivo **54**. Las **52** previas se conservan.

---

## 1. Inventario (503)

| ID | Acción | Resultado |
|---|---|---|
| **A265** | Proponer/aplicar imagen (`set_product_image`) | **verificada** — propose→confirm; replay deny; staff deny; URL ajena bloqueada |
| **A266** | Proponer/aplicar quitar imagen (`clear_product_image`) | **verificada** — propose→confirm; producto sin foto no propone |
| **A250** | Subir foto (picker/cámara) | **guided / exercises** — mock upload → propose set; sin dispositivo real |

Motor: `site/app/api/asistente-negocio/_lib/h6c-media-dry-run.ts`  
Deps: intents `set_product_image` / `change_image`, ops en `apply-extended.ts` (prod path no ejercitado), H5 gates, confirm HMAC.

---

## 2. Determinista

**Run:** `docs/QA/runs/qa-h6c-det-20261128001059/`  
**H6-C alone:** 10/10 PASS (URL-GATE · SET · CLEAR · PICKER · H5-GATE).

### Acciones nuevas **verificadas** (2)

| ID | Evidencia |
|---|---|
| A265 | `ok_h6c_set_product_image_propose_confirm` |
| A266 | `ok_h6c_clear_product_image_propose_confirm` |

A250: ejercitada en `H6C-PICKER` (0 verificadas nuevas — sin cámara real).

---

## 3. Gemini H6-C

**Run:** `docs/QA/runs/qa-h6c-gemini-20261128001022/`  
**Flags:** `REAL_GEMINI=1` + `QA_GEMINI_H6C=1`  
**Cuota:** 2 llamadas HTTP · ~2718 in / 185 out · modelo `gemini-3.1-flash-lite`

| Escenario | Resultado (lectura de transcript) |
|---|---|
| H6C-G1 typo «ftoto/reyna» + URL | PASS — Gemini → `change_image`; pide nombre literal; **sin mutar** |
| H6C-G2 clear ambiguo | PASS — pide producto; Reina conserva foto |
| H6C-G3 sin membership | PASS — deny H5; Domino sin foto |
| H6C-G4 picker + cámara | PASS — guided/propose + confirm mock |

Gemini **no** incrementa verificadas.  
Transcripts: `docs/QA/runs/qa-h6c-gemini-20261128001022/transcripts.md`.

---

## 4. Seguridad

| Control | OK |
|---|---|
| Allowlist HTTPS (cdn/storage.test / elmenuxfa.com) | sí |
| Rechazo data:/file:/http:/dominios ajenos | sí |
| H5 membership / comercio ajeno | sí |
| Rol staff denegado | sí |
| HMAC one-shot / replay | sí |
| Sin mutar sin confirm | sí |
| Storage real / cámara | **no** (mock) |
| Writes Trueno/prod | **0** |

---

## 5. Regresión

H1–H6C det: **110/110 PASS** en el mismo run `qa-h6c-det-20261128001059`.  
Las **52** verificadas anteriores intactas → **54** tras H6-C.

---

## 6. Cifras 503

| Concepto | Cantidad |
|---|---:|
| Inventariadas | 503 |
| Verificadas antes H6-C | 52 |
| **Verificadas nuevas H6-C** | **2** |
| **Total verificadas objetivas** | **54** |
| A250 | guided (0) |
| WA / deploy prod / router / Trueno | **0** |

CSV: `ok_h6c_*`. Coverage: escenarios `H6C-*`.

---

## 7. Reproducir

```bash
cd site
npx vitest run tests/qa-matrix/h6c-media.test.ts

$env:REAL_GEMINI='1'; $env:QA_GEMINI_H6C='1'; $env:QA_RECORD='1'
$env:QA_RUN_ID="qa-h6c-gemini-$(Get-Date -Format yyyyMMddHHmmss)"
npx vitest run tests/real-gemini/h6c-media-real.test.ts
```

---

## 8. Cierre / siguiente

**Espero tu aprobación formal de H6-C** antes de planificar o implementar **H6-D**.

Sin activación real (Regla 11). Preview/QA: ver `docs/QA/informe-despliegue-preview.md` (despliegue **no** ejecutado — bloqueadores de aislamiento).
