# Informe — Redeploy Preview (autorizado)

**Fecha:** 2026-11-28  
**Autorización:** Redeploy Preview únicamente · WA/captura apagados · sin Production · sin Wasender · sin token export  
**Rama:** `fix/wa-orchestrator-intent-priority`  
**Supabase autorizado:** `gsfxqzvmyzjjgpigrste`

---

## Veredicto del redeploy

**Preview READY** con laboratorio QA desplegado y WhatsApp/captura desactivados.

| Criterio | Resultado |
|---|---|
| Deploy Preview | **READY** |
| Production | **Sin cambios** (`target=preview`) |
| WA inbound / master / router / Wasender | **0 / off** |
| `QA_WA_CAPTURE` | **ausente (= off)** · no activada |
| Export token | **MISSING** · ruta responde `export_token_unset` |
| Vercel Authentication | **ON** (SSO; smoke vía `vercel curl`) |
| Persistencia QA | Audit RLS **PASS** (anon denegado; 0 filas `__qa_cap__:`) |

---

## Deployment

| Campo | Valor |
|---|---|
| URL Preview | https://kosmenu-fb8iraw7s-bryanbencomo4s-projects.vercel.app |
| Deployment ID | `dpl_9i7uTQU6ToWkPHrAGW8rQd7Zwhv4` |
| Inspect | https://vercel.com/bryanbencomo4s-projects/kosmenu/9i7uTQU6ToWkPHrAGW8rQd7Zwhv4 |
| `readyState` / target | Ready · **preview** |
| Git HEAD al desplegar | `f1c9cc82cf28b31bc2bf1030c36940ea908b6f4d` |
| Contenido real subido | Working tree local sobre ese HEAD (cambios QA/lab + fixes de build **sin commit**) |
| `/api/health` version field | reporta `f1c9cc82…` (metadata git); rutas nuevas presentes (`/api/wa-entry/qa-captures`) |

Comando usado: `vercel deploy` (sin `--prod`). Log: `docs/_preview-redeploy-20261128.log`.

---

## Prechecks

| Check | Resultado |
|---|---|
| Rama autorizada | `fix/wa-orchestrator-intent-priority` |
| Lint prefer-const | OK (warnings unused-vars preexistentes) |
| `npm run build` local | **PASS** (tras fixes narrowing dry-run + tsconfig exclude tests/promptfoo/scripts) |
| Upload secrets | `secretsInUploadSet: []` |
| Supabase Preview env | `gsfxqzvmyzjjgpigrste` |
| WA flags env | inbound/master/router/wasender = `0` |
| Production | No tocada |

Fixes de build incluidos en el upload (necesarios para Ready): narrowing `H5GateResult` / intents dry-run, `handoff-cart-seed`, exclude typecheck de `tests/` (alineado con `.vercelignore`).

---

## Smoke tests

Ejecutados con `vercel curl --deployment <url>` (bypass SSO). Artefactos: `docs/QA/runs/preview-redeploy-smoke-20261128/`.

| # | Comprobación | Resultado |
|---|---|---|
| 1 | App accesible `/` | **200** |
| 2 | Login QA (UI) | Página asistentes **200**; login interactivo requiere SSO browser (Auth ON) |
| 3 | Comercio QA menú `/v/qa-chatbot-2026-trueno` | **200** |
| 4 | Menú/productos | Página menú QA responde 200 |
| 5 | Business `/asistente-negocio` | **200** (`data-business-assistant`) |
| 6 | Discovery `/asistente` | **200** (`data-discovery-assistant`) |
| 7 | Commerce chatbot | Cubierto vía menú QA + APIs chat en build; sin mensajes externos |
| 8 | Aislamiento comercios | Env: allow `09fb6dd4-…` · block Trueno `0aa8c53b-…` · `QA_ISOLATION_MODE=1` |
| 9 | Writes no autorizadas | Isolation gates en código; no se activó captura ni WA |
| 10 | WA / router / captura off | Ver webhook + env abajo |

### Respuestas clave

**`/api/health` → 200**
```json
{"ok":true,"supabase":"healthy","latencyMs":78,...,"version":"f1c9cc82…"}
```

**`/api/wa-entry/webhook` → 200**
```json
{
  "ok": true,
  "inboundEnabled": false,
  "routerEnabled": false,
  "adapter": "sim",
  "realWasenderEnabled": false,
  "allowlistCount": 0,
  "webhookSecretConfigured": false
}
```

**`/api/wa-entry/qa-captures` → 503**
```json
{"ok":false,"error":"export_token_unset"}
```
(esperado: captura/export no activados)

**`/business` → 308** (redirect; normal)

**Público sin SSO:** 302 → Vercel Authentication (confirmado).

---

## Variables verificadas (Preview)

| Variable | Valor |
|---|---|
| `PLATFORM_WA_INBOUND` | `0` |
| `PLATFORM_WA_MASTER` | `0` |
| `PLATFORM_WA_MASTER_ROUTER` | `0` |
| `PLATFORM_WA_ALLOW_REAL_WASENDER` | `0` |
| `QA_WA_CAPTURE` | MISSING (= off) |
| `QA_CAPTURE_EXPORT_TOKEN` | MISSING |
| `QA_ISOLATION_MODE` | `1` |
| `CHATBOT_STAGING_MODE` | `1` |
| `NEXT_PUBLIC_SUPABASE_URL` | `gsfxqzvmyzjjgpigrste` |
| `QA_ALLOWED_COMMERCE_IDS` | `09fb6dd4-e72f-4be7-822a-0972cc4e01e9` |
| `QA_BLOCKED_COMMERCE_IDS` | `0aa8c53b-07f1-446e-8b88-66c2b7ae89ea` |
| `PLATFORM_WA_AUTO_REPLY_DIGITS` | MISSING (fail-closed: nadie) |

No se generó ni activó token de export. No se setearon credenciales Wasender.

---

## Estado de los cuatro asistentes (en este Preview)

| Asistente | Superficie | Smoke |
|---|---|---|
| Discovery | `/asistente` | 200 |
| Business | `/asistente-negocio` | 200 |
| Commerce chatbot | menú QA `/v/qa-chatbot-2026-trueno` | 200 |
| wa_master | webhook reporta inbound/master off | desactivado (correcto) |

Promptfoo offline (local) no depende de este deploy; fixtures 4/4 siguen en lab local.

---

## Auditoría de persistencia QA (readonly)

Archivo: `docs/QA/runs/preview-redeploy-smoke-20261128/persist-audit.json`

| Ítem | Resultado |
|---|---|
| Proyecto | `gsfxqzvmyzjjgpigrste` (Preview) |
| RLS `wa_master_threads` | **anon → permission denied** (fail-closed; sin policies públicas) |
| Namespace `__qa_cap__:` | service_role list **0 filas** (captura off) |
| Namespace `__qa_cap_idx__:` | **0** |
| Retención | código **14 días** (`QA_CAP_TTL_MS`); enforced vía `expires_at_ms` cuando se active |
| Export | ruta desplegada; sin token → **503** `export_token_unset`; timing-safe compare cuando exista token |
| Migración dedicada | **NO aplicada** (DRAFT sigue pendiente de OK) |
| Datos | **sin writes** en esta auditoría |

---

## Riesgos pendientes

1. Working tree **no commiteado** — el deployment no corresponde 1:1 a un commit git limpio; conviene commit + redeploy cuando autorices.  
2. Login QA interactivo no ejercitado en browser (SSO); smoke HTTP con `vercel curl` sí.  
3. `PLATFORM_WA_AUTO_REPLY_DIGITS` vacío: correcto para fail-closed; al activar WA habrá que setear allowlist **explícita** en Preview.  
4. Persistencia real de capturas aún no ejercida (flag off a propósito).  
5. Draft migration `qa_wa_captures` opcional sigue sin aplicar.

---

## Próxima etapa (requiere tu autorización)

No ejecutar hasta OK explícito:

1. (Opcional) Commit del working tree + redeploy limpio.  
2. Setear solo Preview: `QA_WA_CAPTURE=1` + `QA_CAPTURE_EXPORT_TOKEN` (sin Wasender).  
3. Probar persistencia 1 captura → export → `qa:pf:lab`.  
4. Más adelante: Wasender de prueba + allowlist + inbound (otro OK).

**WhatsApp real, router, Wasender y captura permanecen apagados.**

---

*Esperando tu autorización para la siguiente etapa.*
