# Preparación final pre-despliegue Preview — El Menú Xfa

**Fecha:** 2026-11-28 (auditoría final)  
**Veredicto post-limpieza Auth (2026-11-28 tarde):** **GO — Preview restringido** — ver `docs/QA/informe-auditoria-final-post-cleanup.md`.  
**Estado operativo:** `vercel deploy` **NO ejecutado** · env UI Preview aún pendientes de aplicar en el OK de deploy  
**Regla 11:** sin `--prod` · sin Production · sin merge · sin WA/router/cobros/notificaciones · Authentication ON

Artefactos:
- Manifiesto de upload: `docs/QA/predeploy-upload-manifest.json` (**639** archivos · **0** secretos)
- Clasificación WT: `docs/QA/predeploy-working-tree-buckets.json`
- Ignore: `site/.vercelignore`

---

## Veredicto ejecutivo

| Pregunta | Respuesta |
|---|---|
| ¿Listo para Preview restringido (manual QA)? | **GO** tras aplicar env §5 + deploy sin `--prod` |
| ¿Discovery Gemini live en este primer Preview? | **NO** — permanece apagado (limitación documentada §2) |
| ¿`filesystem` como cuota en Vercel? | **NO válido** — rechazado (§3) |
| ¿Deploy / env aplicados ya? | **No** — esperan tu autorización |

**Alcance del GO:** business (UI+API) · commerce chatbot acotado · discovery **UI + fallback directorio** · wa_master **guía/dry-run local, canal WA OFF** · aislamiento ON · Auth Vercel ON.

---

## 1. Discovery Gemini — ¿gate Preview QA?

### Hallazgo actual

En Vercel Preview, `NODE_ENV=production`. Con `DISCOVERY_ASSISTANT_ALLOW_PRODUCTION=0`, `isDiscoveryGeminiLiveAllowed` falla en `production_blocked`. Además `filesystem` está **prohibido** cuando `NODE_ENV=production` (`filesystem_forbidden_in_production` en config + `assertFilesystemAllowed`).

### ¿Se puede un gate Preview-only sin abrir Production?

**Sí, es viable en diseño**, sin tocar Production, si y solo si se cumplen **todas** estas condiciones a la vez:

| Condición | Cómo |
|---|---|
| Nunca Production | Exigir `VERCEL_ENV === 'preview'` **y** `DISCOVERY_ASSISTANT_ALLOW_PRODUCTION=0` (Production sigue fail-closed) |
| Aislamiento | Exigir `QA_ISOLATION_MODE=1` |
| Opt-in explícito | Nuevo flag p.ej. `DISCOVERY_ASSISTANT_ALLOW_PREVIEW_QA=1` (default off) |
| Cuota durable | `DISCOVERY_ASSISTANT_QUOTA_BACKEND=postgres` contra Preview DB (ledger ya validado en `gsfxqzvmyzjjgpigrste`, ver `docs/discovery-ledger-preview-validation-report.md`) |
| Ready flags | `POSTGRES_QUOTA_READY=1` + `REQUEST_LEDGER_READY=1` **solo Preview** |
| Gemini | `ALLOW_GEMINI=1` + `GEMINI_API_KEY` + cupos bajos |
| Comercios reales (prod) | Conexión solo a Supabase Preview (no prod URL); writes business siguen allowlist QA |

Eso **requiere un cambio de código** en `isDiscoveryGeminiLiveAllowed` (+ tests) y **no** se implementó en esta pasada (sin autorización de cambio de módulo + para no dilatar el acceso manual).

### Decisión para el primer Preview

**Discovery Gemini permanece APAGADO.**  
UI `/asistente` + búsqueda/fallback de directorio: **sí** (tras flags UI).  
Conversación Gemini Discovery: **no** en este deploy.

Business / Commerce Gemini **no** dependen de `ALLOW_PRODUCTION` de Discovery.

---

## 2. Backend de cuotas — auditoría `filesystem`

| Criterio | Resultado |
|---|---|
| Persistencia en Vercel serverless | **No** — FS efímero por instancia |
| Entre instancias / regiones | **No compartido** — cada lambda ve su disco |
| Reinicios / redeploys / cold start | Contadores **se pierden** → límites se reinician |
| Cuotas mensuales / sesión | En código local sí; en Vercel **no confiables** |
| Evasión | **Sí** — tráfico paralelo a varias instancias bypasea el techo |
| Gate actual | `assertFilesystemAllowed` **lanza** en `NODE_ENV=production` |

**Conclusión:** `DISCOVERY_ASSISTANT_QUOTA_BACKEND=filesystem` **no** se usará en Preview Vercel.

**Alternativa aislada (sin infra nueva):** Postgres + request ledger **ya existentes** en Preview DB (`reserve_ai_discovery_quota` / ledger). Solo cuando se autorice el gate §1.  
**Para este GO:** no setear backend filesystem; Discovery live off → cuota Discovery no se ejercita.

Cupos que **sí** aplican ya a Commerce/Business vía sus propios gates + `GEMINI_API_KEY` compartida (consumo acotado por flags existentes; sin WA).

---

## 3. Auditoría del paquete de despliegue (639)

| Check | Resultado |
|---|---|
| Archivos incluidos | **639** |
| Secretos en upload | **0** |
| `.env*`, `.qa-preview-user.local`, `.env.gemini-test.local` | Excluidos (gitignore + `.vercelignore`) |
| `promptfoo/`, `tests/`, `scripts/` | Excluidos |
| `.tmp*`, `.next/`, `node_modules/`, `.data/` | Excluidos |
| `qa-isolation.ts` | **Incluido** |
| Dry-run libs bajo `app/api/**` | Incluidos (runtime-safe; no ejecutan solos) |

### ¿El build de Next necesita lo excluido?

| Excluido | ¿Necesario en `next build`? |
|---|---|
| `scripts/` | **No** — ninguna import desde `app/` |
| `tests/` | **No** |
| `promptfoo/` | **No** (devDep se resuelve desde npm registry si Vercel instala devDeps; el código no se sube) |
| Secretos locales | **No** — env viene de Vercel |

Dependencias de build (`next`, `typescript`, `tailwind`, `eslint`, …) viven en `package.json` / lockfile (**sí se suben**).

---

## 4. Verificación final ejecutada (hoy)

| Prueba | Resultado |
|---|---|
| `qa-isolation.test.ts` | **2/2 PASS** |
| H1–H6C (`h1`…`h6c` vitest) | **110/110 PASS** |
| `npm run qa:regress` (suite completa) | **1668 passed**, 0 failed · **54 verificadas** |
| Módulo `tests/qa-matrix` | **208/208 PASS** |
| Preview flags @ `fix/wa-…` | WA/router `0` · orders blocked · `QA_ISOLATION_MODE=1` · Supabase ref `gsfxqzvmyzjjgpigrste` · anon fp `8fbab8c3081a` |
| Auth Vercel | SSO ON (`all_except_custom_domains`) |

### Rutas de los cuatro asistentes (código presente)

| Asistente | Ruta UI / API | Estado en Preview restringido |
|---|---|---|
| business | `/asistente-negocio` · `/api/asistente-negocio` | **Live** tras `NEXT_PUBLIC_BUSINESS_ASSISTANT=1` |
| discovery | `/asistente` · `/api/asistente` | **UI + fallback**; Gemini **OFF** |
| commerce | `/v/qa-chatbot-2026-trueno?chatbot=1` · `/api/chat` | **Live acotado** (pedidos bloqueados) |
| wa_master | canal WA / router | **OFF** (`PLATFORM_WA_MASTER*=0`); guía = lab local |

### Costos / límites Gemini (este Preview)

| Control | Valor |
|---|---|
| Discovery live | **0 llamadas** (apagado) |
| Commerce / Business | Keys en Vercel; cupos de producto existentes; `CHATBOT_BLOCK_ORDERS=1` |
| WA master Gemini | OFF con master/router |
| Promptfoo | No corre en deploy; solo lab local opt-in |

---

## 5. Variables Preview a aplicar (solo con tu OK)

**Alcance:** Environment = **Preview** · branch = **`fix/wa-orchestrator-intent-priority`** · **nunca** Production.

### 5.1 Obligatorias para UI manual

| Variable | Valor |
|---|---|
| `NEXT_PUBLIC_BUSINESS_ASSISTANT` | `1` |
| `DISCOVERY_ASSISTANT_ENABLED` | `1` |
| `NEXT_PUBLIC_DISCOVERY_ASSISTANT` | `1` |
| `DISCOVERY_ASSISTANT_ALLOW_PRODUCTION` | `0` (ya presente; re-confirmar) |
| `DISCOVERY_ASSISTANT_ALLOW_GEMINI` | `0` **para este primer deploy** (Gemini Discovery off) |
| `DISCOVERY_ASSISTANT_SIMULATE` | `0` |

**No** añadir `DISCOVERY_ASSISTANT_QUOTA_BACKEND=filesystem`.  
**No** añadir `ALLOW_PREVIEW_QA` / postgres Discovery hasta autorización aparte del gate §1.

### 5.2 Tras conocer URL

| Variable | Valor |
|---|---|
| `SITE_URL` | `https://<deployment-host>` |
| `NEXT_PUBLIC_SITE_URL` | `https://<deployment-host>` |

→ segundo `vercel deploy` sin `--prod`.

---

## 6. Procedimiento de despliegue (sin `--prod`)

1. Auth ON.  
2. Aplicar §5.1 (Preview + rama fix).  
3. `cd site` → `vercel deploy` (**nunca** `--prod`).  
4. Anotar URL + `dpl_*`.  
5. Verificar Supabase ref Preview.  
6. Setear SITE_URL / NEXT_PUBLIC_SITE_URL.  
7. Segundo `vercel deploy`.  
8. Smokes S1–S10 (informe listo-para-pruebas).  
9. Invitar email Vercel si el tester no es miembro.

---

## 7. Riesgos residuales (aceptados en el GO restringido)

1. Discovery Gemini off hasta gate Preview+postgres autorizado.  
2. Manifiesto ≈ Vercel (no dry-run API).  
3. WT sin commit → deploy CLI local obligatorio.  
4. Clone Preview puede **listar** datos tipo Trueno; **writes** bloqueados por UUID.  
5. wa_master real OFF.  
6. Código router dormido en el bundle (flags `0`).

---

## 8. Condiciones del GO

Se mantiene **GO — Preview restringido** si autorizas:

1. Env §5.1 (sin filesystem, sin Discovery Gemini).  
2. `vercel deploy` ×1–2 sin `--prod`.  
3. (Opcional) email team Vercel.

**NO-GO** solo si exiges Discovery Gemini live **antes** del primer acceso: faltaría implementar + testear el gate §1 y activar postgres Preview (cambio de código + OK aparte).

---

## 9. Fuera de alcance (intactos)

H6-D · Promptfoo B/C · WA/router · cobros · notificaciones · Production · merge · desactivar Authentication.

**Esperando tu autorización final.**
