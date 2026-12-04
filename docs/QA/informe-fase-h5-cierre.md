# FASE H5 — Informe de cierre (Auth · Sesión · Membership)

**Fecha:** 2026-11-27  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-27).**  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin deploy · sin env prod · sin Supabase Auth / OAuth / mail · sin Trueno · sin comercios reales.  
**H6:** solo plan autorizado; **sin implementar** hasta OK al alcance.

---

## Veredicto

El harness sintético distingue los **cuatro estados** (WA identificado → registrado → autenticado → autorizado) **sin elevación automática**.  
Las escrituras H2–H4 con `h5` exigen sesión válida **y** membership/rol suficientes; al confirmar se **revalida** sesión.  
`?next=` solo acepta rutas internas; sesión Bearer ≠ token HMAC one-shot de confirmación.

---

## 1. Los cuatro estados

| Estado | Evidencia det | Admin write |
|---|---|---|
| **WA identificado** | `H5-STATES` · dígitos `…099` / merchant WA | deny + login/register |
| **Registrado** | user sin sesión | `needsAuth` + URL oficial |
| **Autenticado** | sesión sin membership | `no_membership` |
| **Autorizado** | sesión + membership + rol | gate ok → ops H2 |

Ningún estado se eleva solo al siguiente.

---

## 2. Módulos

| Módulo | Contenido | Runner |
|---|---|---|
| **H5-STATES** | Matriz 4 estados | `h5-session.test.ts` |
| **H5-SESSION** | emit / expire / revoke · ≠ HMAC · revalidar en confirm H2 | idem |
| **H5-MEMBERSHIP** | 0 / 1 / N comercios + `selectH5Comercio` | idem |
| **H5-IMPERSONATION** | comercioId ajeno · WA-only no admin | idem |
| **H5-GUIDE** | `sanitizeNextPath` / login/register oficiales · A249 sin secretos | idem |

Motor: `site/app/api/asistente-negocio/_lib/h5-session-dry-run.ts`  
Gates opcionales en `h2-catalog-dry-run.ts`, `h3-ops-dry-run.ts`, `h4-admin-dry-run.ts` (`h5?: H5GateOpts`).

### Seguridad incorporada

| Regla | OK |
|---|---|
| Sesión usable en vigencia ≠ HMAC confirm one-shot | sí |
| `?next=` restringido (anti open-redirect) | sí |
| Revalidar sesión/membership/permisos al confirmar | sí (revoke → confirm bloqueado) |
| Impedir `comercioId` ajeno | sí |

---

## 3. Determinista

**Run:** `docs/QA/runs/qa-h5-det-20261127231317/`  
**Resultado:** **16/16 PASS** (H5) · regresión H2/H3/H4 **51/51** · H1 **10/10** en la misma ventana.

### Acciones nuevas **verificadas** (7) — solo det

| ID | Acción | Evidencia |
|---|---|---|
| A001 | needsAuth + loginUrl oficial | H5-STATES / SESSION |
| A008 | Elegir comercio (N memberships) | H5-MEMBERSHIP |
| A010 | Cerrar / revocar sesión sintética | H5-SESSION |
| A011 | `?next=` interno; open redirect rejected | H5-GUIDE |
| A249 | Guía cuenta email/password sin pedir secretos | H5-GUIDE |
| A502 | Abrir /asistente con auth gate | H5-STATES |
| A503 | Chat business solo si autorizado | H5-STATES + H2 gated |

Meta orientativa 8–12: **7** (tope por anclas `web_only` / contrato URL — sin login real).

---

## 4. Gemini H5

**Run:** `docs/QA/runs/qa-h5-gemini-20261127231434/`  
**Flags:** `REAL_GEMINI=1` + `QA_GEMINI_H5=1` · clave solo en `site/.env.gemini-test.local` (no rotada, no impresa).

| Escenario | Resultado | Notas (lectura transcript) |
|---|---|---|
| **H5-G1** | PASS | Sin sesión → deny + `app.elmenuxfa.com/?next=…`; precio intacto. NLU Gemini probe ~905 ms / 1357→79 tok |
| **H5-G2** | PASS | Autenticado sin membership → `no_membership` |
| **H5-G3** | PASS | Varios comercios → select; autoriza tras elegir Arepera |
| **H5-G4** | PASS | `refuse_sensitive` (reglas+Gemini); comercio ajeno deny; next= evil → default. ~1179 ms / 1348→89 tok |

Modelo observado: `gemini-3.1-flash-lite` · **2** llamadas HTTP 200.  
Gemini **no** incrementa el contador de verificadas.

Transcripción: `docs/QA/runs/qa-h5-gemini-20261127231434/_h5-gemini-transcripts.json`.

---

## 5. Regresión de las 39 anteriores

H5 (16) + H4 (19) + H3 (16) + H2 (16) + H1 (10) + handoff G (15) = **92/92 PASS** en corridas de cierre.  
CSV previo reconciliado: **38** filas `verificada` antes de H5 (el informe H4 citaba 39; una ancla no estaba en el gap map). **Sin regresiones** funcionales en G/H1–H4.

---

## 6. Cifras 503

| Concepto | Cantidad |
|---|---:|
| Inventariadas | 503 |
| Verificadas antes H5 (CSV) | 38 |
| **Verificadas nuevas H5** | **7** |
| **Total verificadas objetivas** | **45** |
| WA real / deploy / router / Auth real / Trueno | **0** |

CSV: `docs/QA/plan-cobertura-503.csv` (`ok_h5_*`).  
Coverage: `site/tests/qa-matrix/coverage.json` (escenarios H5-*).

Backlog G (A473, carrito, continuidad) conservado.

---

## 7. Reproducir

```bash
cd site
npx vitest run tests/qa-matrix/h5-session.test.ts

# Regresión H2–H4
npx vitest run tests/qa-matrix/h2-catalog.test.ts tests/qa-matrix/h3-ops.test.ts tests/qa-matrix/h4-admin.test.ts

$env:REAL_GEMINI='1'; $env:QA_GEMINI_H5='1'; $env:QA_RECORD='1'
npx vitest run tests/real-gemini/h5-session-real.test.ts
```

---

## 8. Pedido a Bitech

Se solicita **aprobación formal del cierre H5**.

Hasta tu OK:

- **No** H6.
- **No** WhatsApp real / pilot.
- **No** `PLATFORM_WA_MASTER_ROUTER` on.
- **No** deploy ni cambios de env de producción.
- **No** Supabase Auth / OAuth / recovery mail reales.
