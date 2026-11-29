# Informe de aislamiento Preview/QA — pre-despliegue

**Fecha:** 2026-11-28  
**Estado:** bloqueadores técnicos de aislamiento **resueltos en configuración**; **despliegue NO ejecutado** — esperando aprobación final de Bitech.  
**Actualización preflight manual:** ver `docs/QA/informe-listo-para-pruebas-manuales.md` (gaps UI Discovery/Business + `SITE_URL` antes de declarar usable).  
**Regla 11:** cero Production deploy · cero WA real · cero router · cero escrituras Trueno/reales.

---

## Veredicto

| Ítem | Resultado |
|---|---|
| Vars Supabase Preview duplicadas | **RESUELTO** — una sola terna en rama `fix/wa-orchestrator-intent-priority` |
| Preview → `gsfxqzvmyzjjgpigrste` | **DEMOSTRADO** (URL no-sensitive vía `vercel env run`) |
| service_role ≠ Production | **DEMOSTRADO** (cadena de custodia + fps locales; sensitive no re-leíble) |
| Flags QA explícitos | **RESUELTO** (Preview / rama de trabajo) |
| Bloqueo Trueno / comercios reales | **RESUELTO** en código + env (`QA_ISOLATION_MODE`) |
| Vercel Authentication | **MANTENIDA** (SSO); acceso = miembros del team |
| Usuario QA ≠ prod | **CREADO** en Auth Preview + owner del shop QA |
| `vercel deploy` | **NO ejecutado** |

---

## 1. H6-D (plan only)

Plan listo en `docs/QA/informe-fase-h6-d-plan.md` (A486/A489 anclas; A490/A493 guided).  
**No implementado.** H6-C permanece cerrada (54 verificadas; A250 guided).

---

## 2. Evidencia Supabase (refs + fingerprints; sin secretos)

### Procedimiento seguro

1. Renombrar temporalmente `site/.env.local` (evita contaminación prod).  
2. `vercel env run -e preview --git-branch fix/wa-orchestrator-intent-priority -- node scripts/_fp-env-runtime.cjs`  
3. Comparar con fps de `.env.preview.keys` / `site/.env.local` **solo en local**.  
4. Restaurar `.env.local`.

### Resultados

| Fuente | Ref URL | service_role fp (sha256×12) | anon fp |
|---|---|---|---|
| Local Preview (`.env.preview.*`) | `gsfxqzvmyzjjgpigrste` | `7c2d51b6764c` | `8fbab8c3081a` |
| Local Production (`site/.env.local`) | `qqhberaayhohxlbbhdyi` | `df217d60c6c4` | `dd46b939b58c` |
| Vercel Preview @ `fix/wa-orchestrator-intent-priority` | **`gsfxqzvmyzjjgpigrste`** | *(sensitive — no re-leíble; escrito desde local Preview `7c2d51b6764c`)* | **`8fbab8c3081a`** |
| Distintos Preview≠Prod | sí | **sí** | **sí** |

Anon Vercel Preview **coincide** con local Preview (`8fbab8c3081a`).  
Service role: añadido por stdin desde `.env.preview.keys` tras precheck `7c2d51b6764c ≠ df217d60c6c4`.

Auditoría DB Preview (script local, solo Preview keys): `docs/QA/qa-preview-user-audit.json`  
serviceFp runtime Preview DB = `7c2d51b6764c` · `distinctFromKnownProdServiceFp: true`.

### Duplicados

Antes: entradas en `feature/discovery-assistant` y `security/phase-2a-preview`.  
Ahora: **solo** `Preview (fix/wa-orchestrator-intent-priority)` para URL/anon/service_role.

---

## 3. Flags de seguridad QA (Preview / rama)

Valores verificados por `vercel env run` (no secretos):

| Variable | Valor |
|---|---|
| `PLATFORM_WA_MASTER_ROUTER` | `0` |
| `PLATFORM_WA_ROUTER` | `0` |
| `PLATFORM_WA_INBOUND` | `0` |
| `PLATFORM_WA_ALLOW_REAL_WASENDER` | `0` |
| `PLATFORM_WA_MASTER_PUBLIC` | `0` |
| `PLATFORM_WA_MASTER` | `0` |
| `CHATBOT_BLOCK_ORDERS` | `1` |
| `CHATBOT_ALLOW_PRODUCTION` | `0` |
| `CHATBOT_STAGING_MODE` | `1` |
| `QA_ISOLATION_MODE` | `1` |
| `QA_ALLOWED_COMMERCE_IDS` | shop QA `09fb6dd4-…` |
| `QA_BLOCKED_COMMERCE_IDS` | Trueno `0aa8c53b-…` |
| `DISCOVERY_ASSISTANT_ALLOW_PRODUCTION` | `0` |
| `WASENDER_API_KEY` / `BDV_*` / `RESEND_*` | ausentes en esta rama |
| `GEMINI_API_KEY` | presente (fp local `5deb4b038335`; clave compartida Bitech) |

Production **no** fue modificada.

---

## 4. Bloqueo de escrituras (código)

Nuevo: `site/app/api/_lib/qa-isolation.ts`

- `QA_ISOLATION_MODE=1` activo también con `NODE_ENV=production` (Preview).  
- Allowlist fail-closed; Trueno siempre en blocked.  
- Enganche en `applyConfirm` + `makeProposal` (business assistant).  
- Pedidos bloqueados vía `isChatbotOrdersBlocked` cuando isolation ON.  
- Tests: `tests/qa-matrix/qa-isolation.test.ts` **2/2 PASS**.

Trueno **sigue existiendo** en el clone Preview (lectura posible); **escritura denegada** por allowlist.

---

## 5. Usuario QA (Auth Preview)

| Campo | Valor |
|---|---|
| Email | `qa-preview-manual-2026@elmenuxfa.test` |
| Proyecto Auth | Preview `gsfxqzvmyzjjgpigrste` |
| Creado | sí (confirmado) |
| userId fp | `a12ea46c4ea0` |
| Shop QA | `09fb6dd4-e72f-4be7-822a-0972cc4e01e9` (`qa-chatbot-2026-trueno`) |
| `owner_id` | actualizado al usuario QA |
| Password | solo en `site/.qa-preview-user.local` (**gitignored**; no en este informe) |

Independiente de cuentas Production. Artefactos: `docs/QA/qa-preview-user-audit.json`, `docs/QA/qa-preview-membership-audit.json`.

---

## 6. Vercel Authentication (acceso manual)

Protección actual del proyecto `kosmenu`:

- **SSO protection:** `all_except_custom_domains` (**sigue ON**).  
- Git fork protection: ON.  
- Bypass automation: existentes (no tocados; no son acceso humano).

**Cómo habilitar al tester sin quitar Auth:**

1. Vercel → Team `bryanbencomo4s-projects` → **Invite** al email del tester (rol Viewer o Developer).  
2. El tester inicia sesión en Vercel y abre el Preview URL.  
3. Si el tester eres tú (`bryanbencomo4`), ya tienes acceso de owner — no hace falta invitación adicional.

No desactivé SSO ni password protection.  
**Acción pendiente humana:** confirmar qué email de Vercel debe quedar invitado (si no es el owner).

---

## 7. Integraciones

| Integración | Preview QA |
|---|---|
| Gemini | ON (sin WhatsApp) |
| WA inbound / Wasender / router | OFF |
| Cobros BDV | OFF (sin secret) |
| Resend | OFF |
| Business assistant | ON + isolation allowlist |
| Chatbot orders | BLOCKED |

Dry-run H1–H6C: fixtures (sin DB). App Preview usará Preview Supabase.

---

## 8. Limitaciones / pendientes antes del deploy

1. **Invitación Vercel** al email del tester (si ≠ owner).  
2. Deploy debe hacerse desde rama `fix/wa-orchestrator-intent-priority` (o copiar env a la rama del deploy).  
3. Working tree local tiene cambios H6-C / isolation **sin commit** — el Preview usará el commit que se despliegue.  
4. Shop QA se llama “pizzas el trueno” en el clone; el bloqueo es por **UUID**, no por nombre.  
5. Tras el primer Preview: smoke manual login con usuario QA + comprobar menú `/v/qa-chatbot-2026-trueno`.

---

## 9. Apagar / revertir (cuando exista deployment)

1. Remove Preview deployment en Vercel (no tocar Production).  
2. Opcional: `vercel env rm … preview fix/wa-orchestrator-intent-priority` de flags QA.  
3. Mantener `PLATFORM_WA_MASTER_ROUTER=0`.  
4. Usuario QA Preview puede deshabilitarse en Supabase Auth Preview.

---

## 10. Decisión solicitada

**Aislamiento: listo para tu revisión.**  
**Despliegue Preview: NO ejecutado.**

Si apruebas, el siguiente paso autorizado sería únicamente:

`vercel deploy` **sin** `--prod` desde `site/`, rama con las env de Preview ya auditadas, y entrega de URL + `dpl_*` en un informe de despliegue actualizado.
