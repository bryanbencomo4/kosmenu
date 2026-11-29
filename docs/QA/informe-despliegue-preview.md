# Informe de despliegue Preview / QA — El Menú Xfa

**Fecha:** 2026-11-28  
**Autorización:** Preview/QA únicamente (no Production, no merge a prod, Regla 11).  
**Veredicto (2026-11-28 mañana):** **NO DESPLEGADO** — fallaban comprobaciones de aislamiento.  
**Actualización:** ver `docs/QA/informe-aislamiento-preview-predeploy.md` (bloqueadores resueltos en config; deploy sigue pendiente de tu OK).

---

## Resumen ejecutivo

Se auditó el proyecto Vercel `kosmenu` (Production URL `https://elmenuxfa.com`) y las credenciales locales de Preview.  
**No se ejecutó** `vercel deploy` ni se modificaron variables de Production.

Motivo principal: **no se pudo demostrar de forma fiable** que el entorno Preview de Vercel resuelve `NEXT_PUBLIC_SUPABASE_*` / `SUPABASE_SERVICE_ROLE_KEY` hacia la base aislada `gsfxqzvmyzjjgpigrste` (el CLI redacta secretos en `env pull`), y faltan flags de seguridad QA en el target Preview. Desplegar bajo incertidumbre violaría la condición «si alguna comprobación falla, NO despliegues».

---

## URL / identificador / commit

| Campo | Valor |
|---|---|
| URL del entorno | **N/A — no desplegado** |
| Identificador despliegue | **N/A** |
| Rama | `fix/wa-orchestrator-intent-priority` (working tree con cambios H6 no commiteados) |
| Commit | `f1c9cc8` (rama `fix/wa-orchestrator-intent-priority`; working tree con H6-C sin commit) |
| Preview histórico existente | `kosmenu-3oijairdt-bryanbencomo4s-projects.vercel.app` (`dpl_FXJeWWdKu9mMRd4DcEeyDd5VLdXm`, target `preview`, READY) — **protegido por Vercel Authentication** (HTML «Protected by Vercel Authentication»); no usable para QA manual abierta sin acceso de equipo |

---

## Auditoría Vercel

### Proyectos

| Proyecto | Production URL | Nota |
|---|---|---|
| `kosmenu` | `https://elmenuxfa.com` | Project link local `.vercel/project.json` |
| `web` | `https://app.elmenuxfa.com` | Flutter/web app (fuera de este deploy) |
| `kosmenu_app` | `https://kosmenuapp.vercel.app` | Distinto |

### Variables — Production vs Preview (nombres únicamente; sin valores)

**Production** incluye (entre otras): `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_*`, `GEMINI_API_KEY`, `WASENDER_API_KEY`, `BDV_SHARED_SECRET`, `RESEND_API_KEY`, familia `PLATFORM_WA_*`, `CHATBOT_*`, `BUSINESS_ASSISTANT_*`.  
Flags WA en Production (valores no secretos leídos vía listado/heurística de pull): router/inbound/allow-real aparecen **vacíos/off** en el pull sanitizado; el código default de `PLATFORM_WA_MASTER_ROUTER` es **off** si unset.

**Preview** lista (entre otras): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, Discovery assistant, `SITE_URL` / `NEXT_PUBLIC_SITE_URL`.  
**Ausentes en Preview (lista):** `PLATFORM_WA_MASTER_ROUTER`, `PLATFORM_WA_ROUTER`, `PLATFORM_WA_INBOUND`, `PLATFORM_WA_ALLOW_REAL_WASENDER`, `WASENDER_API_KEY`, `BUSINESS_ASSISTANT_ENABLED`, `CHATBOT_ENABLED`, `CHATBOT_BLOCK_ORDERS`, `CHATBOT_STAGING_MODE`, `CHATBOT_ALLOW_PRODUCTION`, `BDV_SHARED_SECRET`, `RESEND_API_KEY`.

`vercel env pull --environment preview|production` **no devolvió secretos utilizables** (valores vacíos / solo vars de sistema + Maps). Por tanto **no se pudo fingerprints-comparar** service_role Preview vs Production en Vercel.

Además, `vercel env ls preview` muestra **entradas duplicadas** de `NEXT_PUBLIC_SUPABASE_*` / `SUPABASE_SERVICE_ROLE_KEY` asociadas a ramas distintas (`feature/discovery-assistant` hace 4d y `security/phase-2a-preview` hace 131d). Sin saber cuál gana en runtime, el riesgo de apuntar al proyecto equivocado es inaceptable.

### Credenciales locales (fingerprints; no secretos)

| Fuente | Supabase ref | Service role fp (sha256×12) |
|---|---|---|
| `site/.env.local` | **qqhberaayhohxlbbhdyi (PROD)** | `df217d60c6c4` |
| `site/.env.staging.local` | **qqhberaayhohxlbbhdyi (PROD)** | `df217d60c6c4` |
| `.env.preview.local` | **gsfxqzvmyzjjgpigrste (PREVIEW)** | — (solo URL) |
| `.env.preview.keys` | — | `7c2d51b6764c` (**≠ prod**) |

Conclusión local: existen claves Preview **distintas** de Production.  
`site/.env.staging.local` **apunta a Production** → no usar como base de un deploy QA.

Histórico `docs/audit/qa-preview-connectivity.json`: Preview DB `gsfxqzvmyzjjgpigrste` aislada; **incluye** un comercio «pizzas el trueno» en el clone → riesgo de escritura si el admin assistant vive contra esa DB sin denylist.

---

## Variables QA requeridas (nombres; nunca valores)

### Obligatorias para un Preview aislado

- `NEXT_PUBLIC_SUPABASE_URL` → host `gsfxqzvmyzjjgpigrste.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` → anon **Preview**
- `SUPABASE_SERVICE_ROLE_KEY` → service_role **Preview** (fp distinto de prod)
- `SITE_URL` / `NEXT_PUBLIC_SITE_URL` → hostname del Preview (no `elmenuxfa.com` prod)
- `GEMINI_API_KEY` → permitido compartir clave Bitech; cuota acotada
- `PLATFORM_WA_MASTER_ROUTER=0`
- `PLATFORM_WA_ROUTER=0`
- `PLATFORM_WA_INBOUND=0`
- `PLATFORM_WA_ALLOW_REAL_WASENDER=0`
- `PLATFORM_WA_MASTER_PUBLIC=0`
- Sin `WASENDER_API_KEY` / sin `BDV_SHARED_SECRET` en Preview
- `CHATBOT_BLOCK_ORDERS=1` (o equivalente que impida cobros/pedidos reales)
- `CHATBOT_ALLOW_PRODUCTION=0`
- `CHATBOT_STAGING_MODE=1` (o política explícita de solo fixtures/QA shop)
- `BUSINESS_ASSISTANT_ENABLED` solo si el alcance QA lo requiere **y** con denylist de comercios reales / Trueno
- `DISCOVERY_ASSISTANT_ALLOW_PRODUCTION=0`
- `RESEND_API_KEY` ausente o mock (bloquear notificaciones)

### Credenciales que faltan / no verificadas en Vercel Preview

1. **Prueba criptográfica** de que `SUPABASE_SERVICE_ROLE_KEY` (Preview Vercel) ≠ Production (CLI no entrega el valor).  
2. Confirmación de que `NEXT_PUBLIC_SUPABASE_URL` en Preview Vercel = `gsfxqzvmyzjjgpigrste`.  
3. Flags WA/Chatbot/Business listados arriba **explicitados** en target Preview.  
4. Usuario QA / membership en Preview para login manual (email/password **no** reutilizar prod; el archivo `docs/audit/manual-qa-access.json` es legado local — no reimprimir secretos aquí).  
5. Desactivar o bypass documentado de **Vercel Authentication** en el Preview de QA, o invitación al equipo de prueba.

**No se inventaron ni se copiaron credenciales de Production.**

---

## Base de datos

| Entorno | Ref esperada | Estado auditoría |
|---|---|---|
| Production | `qqhberaayhohxlbbhdyi` | Confirmada en `site/.env.local` |
| Preview aislada (local keys) | `gsfxqzvmyzjjgpigrste` | Confirmada en `.env.preview.local` + keys distintas |
| Preview Vercel runtime | ¿? | **NO verificado** (secretos redactados) |

Dry-run H1–H6C: **fixtures en memoria** (sin DB). La app web Preview, si se desplegara mal configurada, sí hablaría con Supabase real.

---

## Integraciones

| Integración | Preview deseado | Estado actual (lista env) |
|---|---|---|
| Gemini NLU (web assistants) | ON acotado | `GEMINI_API_KEY` presente en lista Preview |
| WhatsApp inbound / Wasender | OFF | Vars WA ausentes (default código = off) — OK si no se añaden |
| `PLATFORM_WA_MASTER_ROUTER` | **0** | Ausente → default **false** en código |
| Cobros BDV | OFF | `BDV_SHARED_SECRET` ausente en Preview |
| Resend / email | OFF | Ausente en Preview |
| Business assistant writes | Solo QA shop / fixtures | Flag ausente; Trueno existe en clone Preview |

---

## Resultado de pruebas de seguridad (pre-deploy)

| Check | Resultado |
|---|---|
| No modificar env Production | **PASS** (no tocado) |
| No usar service_role Production en deploy | **FAIL / no demostrable** en Vercel |
| Preview DB ≠ prod (local keys) | **PASS** (fps distintos) |
| Preview Vercel DB aislada | **FAIL / no demostrable** |
| WA real / router off | **PASS condicional** (defaults off; flags no explícitos) |
| Sin Wasender / BDV en Preview lista | **PASS** |
| Trueno no escribible | **FAIL / gap** — Trueno existe en Preview clone; sin denylist de admin |
| Vercel Auth no bloquea QA manual | **FAIL** — deployment histórico autenticado |
| Secretos no expuestos en informe / logs | **PASS** |
| Dry-run modules usan fixtures | **PASS** (H2–H6C) |

**Veredicto seguridad: BLOCK_DEPLOY**

---

## Resultado de pruebas funcionales (sin URL nueva)

No hay smoke HTTP de un deploy nuevo.  
H6-C dry-run + regresión H1–H6C: **110/110** (`docs/QA/informe-fase-h6-c-cierre.md`).  
Gemini H6-C: 4/4 PASS por lectura de transcripts (2 llamadas).

---

## Limitaciones conocidas

- No se puede QA manual “abre la URL” hasta: (1) env Preview verificado contra `gsfxqzvmyzjjgpigrste`, (2) flags de bloqueo escritos en target Preview, (3) Auth de Vercel resuelta, (4) comercio QA (no Trueno) allowlisted.  
- `site/.env.staging.local` es un pie falso (apunta a prod).  
- A250 sin cámara real (mock).  
- Regla 11: nada de WhatsApp real, router, escrituras Trueno, ni promote a Production.

---

## Qué corregir antes de reintentar el deploy

1. **Verificar** (con método que Bitech autorice: UI Vercel, token con decrypt, o script que imprima solo refs/fps) que Preview Vercel usa `gsfxqzvmyzjjgpigrste` y service_role fp ≠ prod.  
2. **Añadir solo en target Preview** (sin tocar Production) los flags de la sección «Variables QA requeridas».  
3. **Denylist** de comercios reales / Trueno para escrituras del business assistant en Preview.  
4. Definir acceso al Preview (quitar Vercel Authentication para ese deployment, o invitar al tester).  
5. Confirmar usuario QA en la base Preview (credenciales nuevas; no prod).  
6. Tras 1–5 en verde: autorizar de nuevo un `vercel deploy` **sin** `--prod`.

---

## Procedimiento para apagar / revertir Preview (cuando exista)

1. Vercel → Project `kosmenu` → Deployments → Preview → **Remove** / unpublish.  
2. Opcional: `vercel alias rm <alias>` si hubiera alias QA.  
3. No tocar Production.  
4. Router/WA: mantener `PLATFORM_WA_MASTER_ROUTER=0` (y no armar inbound).  
5. Rollback: borrar el deployment Preview; las env Preview se pueden dejar o limpiar sin afectar Production.

---

## Decisión

**Despliegue Preview/QA: NO ejecutado.**  
H6-C sigue disponible en dry-run local. Esperamos correcciones de aislamiento + tu OK para reintentar el Preview.
