# Informe de integración Promptfoo — laboratorio QA único

**Fecha:** 2026-11-28  
**Alcance entregado:** **Etapa A (piloto business)** + andamiaje Stage B (stubs) + bridge de informes.  
**Etapa B/C completa:** pendiente de tu OK tras este piloto.  
**Regla 11 / seguridad:** SAFE_MODE obligatorio · sin WA · sin router · sin prod · sin Trueno writes · sin incrementar verificadas.

---

## Veredicto del piloto

| Criterio | Resultado |
|---|---|
| Promptfoo evalúa **business** con implementación real | **Sí** — `classifyBusinessTurnWithGemini` / `mapGeminiClassifyToTurn` |
| Reutiliza escenarios originales | **Sí** — adapter G-17…G-20, H6B-G1, H6C-G1 → `coverage.json` |
| No duplica el laboratorio | **Sí** — un solo árbol `docs/QA/runs` + coverage entry sin `actions` |
| 4 asistentes con providers independientes | **Arquitectura lista** (business vivo; wa/discovery/commerce stubs Stage B) |
| Seguridad | **SAFE_MODE=1** + flags WA off + bundle local |
| Deterministas / 110 regresiones | **110/110 PASS** |
| 54 verificadas | **Conservadas** (`incrementsVerificadas: false`) |
| Informes en sistema existente | **Sí** — `docs/QA/promptfoo/<runId>/` + bridge `docs/QA/runs/<runId>/` |
| Ejecutar/detener sin afectar app | **Sí** — solo `devDependency` + scripts opt-in |

**Corrida piloto:** `qa-promptfoo-business-pilot-20261128165755` → **10/10 pass**  
**Corrida A/B:** `qa-promptfoo-business-ab-20261128165834` → **7/8** (falla esperada: variant-b confunde tasa→`propose_price` en G-19)

---

## 1. Qué se reutilizó

- `coverage.json` (IDs G-17…G-20, H6B-G1, H6C-G1)
- `gemini-nlu.ts` (bundle esbuild → `promptfoo/.cache/`)
- Escenarios de `qa-20-conversations.test.ts` / fases H6B/H6C (textos e intents esperados)
- Patrón de cupo/`--again` de `qa-gemini-run.mjs`
- Clave Gemini de `site/.env.gemini-test.local` (nunca impresa)
- Árbol `docs/QA/runs/` como registro central

## 2. Qué se desarrolló

| Pieza | Ruta |
|---|---|
| Adapter de escenarios (no segunda matriz) | `site/promptfoo/scenarios/business-pilot.json` |
| Provider custom business | `site/promptfoo/providers/business-nlu.mjs` |
| Stubs Stage B | `site/promptfoo/providers/stubs/{wa-master,discovery,commerce}.mjs` |
| Asserts intent / no-inventar / no-secretos | `site/promptfoo/asserts/business-checks.mjs` |
| Prompts A/B | `site/promptfoo/prompts/business-nlu-{current,variant-b}.txt` |
| Safe mode + meter | `site/promptfoo/lib/{safe-mode,consume-meter}.mjs` |
| Runner + bridge | `site/scripts/qa-promptfoo-run.mjs` |
| Configs | `promptfooconfig.business.yaml`, `…-ab.yaml` |
| Coverage (exercises only) | `PROMPTFOO-BUSINESS` en `coverage.json` |
| Dep | `promptfoo@0.119.5` **devDependency** fijada |

## 3. Qué se simplificó

- Un solo comando: `npm run qa:pf` / `qa:pf:ab`
- Escenarios como **punteros** a IDs existentes (no copiar conversaciones enteras)
- A/B solo 4 casos × 2 prompts (≈8 llamadas), no matriz 10×2×N
- Vitest det intacto; Promptfoo no entra en hooks de cada edición

## 4. Duplicaciones evitadas

- No hay segunda matriz 503
- No hay segundo inventario de verificadas
- No hay proveedor Gemini genérico ajeno al código
- No se reescribieron dry-runs H2–H6C

## 5. Pruebas ejecutadas

| Suite | Resultado |
|---|---|
| Promptfoo business pilot (10) | **10/10** |
| Promptfoo A/B (4×2) | **7/8** — current gana en G-19 (currency) |
| Vitest H1–H6C | **110/110** |
| Verificadas CSV | **54** |

### Beneficio concreto del A/B

`variant-b` (prompt corto que “prefiere propose_price si hay número”) falló G-19: interpretó “peso a 5000” como precio de producto. El prompt **current** clasificó `currency`. Eso es exactamente la señal que faltaba sin leer transcripts a mano.

## 6. Beneficios obtenidos

1. Evaluación conversacional **automatizable** sobre el NLU real.  
2. Comparación de prompts con evidencia numérica.  
3. Detección de intents incorrectos / invención “ya apliqué” / secretos en reply.  
4. Cupos, SAFE_MODE, `--again`, bridge al lab existente.  
5. Retirable: borrar `site/promptfoo` + scripts + devDependency sin tocar asistentes.

## 7. Limitaciones que permanecen

- Stage B (wa/discovery/commerce) **no** cableado aún (solo stubs).  
- Continuidad cross-asistente sigue mejor en Vitest handoff.  
- Promptfoo no sustituye propose→confirm HMAC ni guards de escritura.  
- Calidad “humana” fina sigue pudiendo requerir lectura (nivel 2).  
- A/B exit code ≠ 0 cuando la variante débil falla (esperado).  
- Bundle esbuild del NLU debe regenerarse en cada `qa:pf` (el runner ya lo hace).

## 8. Costo de mantenimiento

| Ítem | Esfuerzo |
|---|---|
| Actualizar `promptfoo` pin | bajo (lockfile) |
| Añadir escenario | 1 entrada en `business-pilot.json` (ID coverage) |
| Cambiar prompt A/B | editar `prompts/*.txt` |
| Retirar Promptfoo | quitar carpeta + 2 scripts npm + dep (~15 min) |
| Cuota Gemini piloto | ~10 llamadas / ~14k tokens in por corrida |

## 9. Cómo ejecutar

```bash
cd site
# Requiere site/.env.gemini-test.local
$env:PROMPTFOO_SAFE_MODE='1'
npm run qa:pf          # piloto business (10)
npm run qa:pf:ab       # A/B prompts (subset)
npm run qa:pf -- --again   # repetir tras revisión
npm run qa:pf:view     # visor oficial local (sin nuevas evals)
```

Evidencias: `docs/QA/promptfoo/<runId>/` y `docs/QA/runs/<runId>/PROMPTFOO-BUSINESS.json`.  
Visor: `docs/QA/informe-promptfoo-visor-web.md`.

## 10. Cómo retirar Promptfoo sin afectar el lab

1. Eliminar `site/promptfoo/`  
2. Eliminar `site/scripts/qa-promptfoo-run.mjs`  
3. Quitar scripts `qa:pf*` y dep `promptfoo` de `package.json`  
4. Opcional: quitar entrada `PROMPTFOO-BUSINESS` de `coverage.json`  
5. Vitest / `qa:det` / `qa:gemini` / 54 verificadas **siguen igual**

## 11. Arquitectura (lab único)

```
Vitest (nivel 1)     → contratos, permisos, dry-run, 54 verificadas
Promptfoo (nivel 2.5)→ calidad NLU / prompts / regresiones LLM  [este informe]
qa:gemini (nivel 2)  → 20 conversaciones + lectura humana
Playwright           → UI (futuro / existente aparte)
```

## 12. Siguiente paso (requiere tu OK)

- **Etapa B:** cablear providers wa_master / discovery / commerce_chatbot reutilizando runners reales.  
- **Etapa C:** enriquecer `qa:report` para citar runs Promptfoo en el informe matriz consolidado.

**No se implementó H6-D. No hubo deploy. No se activó WA/router.**
