# Visor web Promptfoo — laboratorio QA local

**Fecha:** 2026-11-28  
**Decisión:** usar el **visor oficial** (`promptfoo view`). **No** se construyó dashboard ni base de datos propia.  
**Alcance:** Etapa A (business) lista para consultar; wa_master / discovery / commerce cuando existan exports en `docs/QA/promptfoo/`.

---

## Cómo abrir el panel

Desde `site/`:

```bash
cd site
$env:PROMPTFOO_SAFE_MODE='1'   # opcional: el script ya fuerza 1
npm run qa:pf:view
```

- URL local: **http://localhost:15500** (puerto `PROMPTFOO_VIEW_PORT` si quieres otro)
- Sin abrir el navegador: `node scripts/qa-promptfoo-view.mjs --no-open`
- Detener: `Ctrl+C` en la terminal

El script:

1. Apunta el store a `docs/QA/promptfoo/.pf-store/` (lab, no Cloud).
2. Importa (una vez por digest) cada `docs/QA/promptfoo/<runId>/promptfoo-raw.json`.
3. Arranca `promptfoo view` **solo en localhost**.
4. **No** ejecuta nuevas evaluaciones.
5. **No** carga `GEMINI_API_KEY` en el proceso del visor.

---

## Dónde viven los datos

| Capa | Ruta | Rol |
|---|---|---|
| Export canónico por corrida | `docs/QA/promptfoo/<runId>/` (`promptfoo-raw.json`, `summary.json`, `informe.md`) | Fuente de verdad del lab |
| Bridge matriz | `docs/QA/runs/<runId>/PROMPTFOO-BUSINESS.json` | Informe consolidado QA |
| Store UI local | `docs/QA/promptfoo/.pf-store/` (gitignored) | SQLite del visor oficial |

IDs de escenario (`G-17`, `H6B-G1`, …) y `runId` (`qa-promptfoo-business-…`) se conservan en exports y en el bridge; no hay segunda matriz 503.

Corridas actuales importables (business):

- `qa-promptfoo-business-pilot-20261128165755` (10/10)
- `qa-promptfoo-business-ab-20261128165834` (7/8 A/B)
- (exports parciales anteriores también se importan si tienen `promptfoo-raw.json`)

---

## Qué permite consultar el visor oficial

En la UI local de Promptfoo (según lo que ya exportamos en Etapa A):

- Lista de evaluaciones / descriptions (business production NLU, A/B)
- Por caso: variables (`coverageId`, `userText`, shop context, …)
- Output del provider (JSON NLU business)
- **PASS / FAIL** y detalle de asserts
- Errores / razones de fallo
- Métricas de prompt (tokens, latencia cuando el export las trae)
- Comparación A/B entre prompts `current` vs `variant-b` (corrida ab)

Para informes narrativos del lab: seguir usando `docs/QA/promptfoo/<runId>/informe.md` y `docs/QA/runs/<runId>/`.

---

## Seguridad

| Control | Estado |
|---|---|
| Promptfoo Cloud / share | No se usa; evals con `--no-share`; `shareableUrl` en exports = `null` |
| API keys en el visor | Eliminadas del env del proceso view |
| `PROMPTFOO_SAFE_MODE=1` | Forzado en view y en runner |
| PII | No se imprime en consola del script; no subir resultados |
| Prod / Preview / WA | Sin cambios; view es solo local |

**No pulses “Share” en la UI** aunque el botón exista: la política del lab es 100 % local.

---

## Limitaciones

1. El visor es el de Promptfoo: no es un panel “El Menú Xfa” custom (a propósito).
2. Etapa B (wa_master / discovery / commerce): el mismo comando mostrará sus evals **cuando** existan `promptfoo-raw.json` bajo `docs/QA/promptfoo/`; hoy solo hay business.
3. Re-import evita duplicar por digest de archivo; si regeneras el mismo `runId` con contenido distinto, reimporta.
4. Telemetría CLI de Promptfoo puede emitir eventos de uso del comando `view` (comportamiento upstream); no sube el contenido de las evals a Cloud salvo que uses Share.
5. No lanza evals nuevas ni altera las 54 verificadas.

---

## Comandos relacionados

| Comando | Efecto |
|---|---|
| `npm run qa:pf` | Eval business (opt-in, cupos, `--again`) |
| `npm run qa:pf:ab` | Eval A/B |
| `npm run qa:pf:view` | **Solo** visor local |

Futuras corridas (`qa:pf`) escriben también en `.pf-store` vía `PROMPTFOO_CONFIG_DIR`, además del export JSON en `docs/QA/promptfoo/<runId>/`.
