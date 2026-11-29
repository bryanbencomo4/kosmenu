# Informe — Validación export automático Preview → Promptfoo

**Fecha:** 2026-11-28  
**Autorización:** ÚLTIMA VALIDACIÓN — Preview → captura → Promptfoo · SSO ON · sin Wasender · sin Production  
**Referencia:** `docs/QA/informe-captura-persistente-preview.md`  
**Supabase Preview:** `gsfxqzvmyzjjgpigrste`  
**Deployment:** `dpl_DWe4LinQPJB8bwgsTEguCJ8xayru` · `kosmenu-1jk91dznc-bryanbencomo4s-projects.vercel.app`

---

## Veredicto

### **GO** — circuito automático comprobado

Podemos pasar a **preparar** Wasender (sin conectarlo aún). SSO permanece activo; el export exige token; el pull automático recuperó una captura nueva desde Preview y la sincronizó a Promptfoo offline sin Gemini.

| Pregunta | Respuesta |
|---|---|
| 1. ¿Acceso protegido por SSO resuelto? | **Sí** — Protection Bypass for Automation (header) + `QA_CAPTURE_EXPORT_TOKEN` |
| 2. ¿Segunda captura generada? | **Sí** — `cap_synth_87e9cb8f77c3` (SYNTH-PREVIEW-3; distinta de `…3b1e73738b3c`) |
| 3. ¿Recuperada automáticamente desde Preview? | **Sí** — pull HTTP sin `--local-only` (local borrado a propósito antes del pull) |
| 4. ¿Sincronizada? | **Sí** — `qa-promptfoo-wa-captures-20261128193733` · 1/1 PASS |
| 5. ¿Aparece en el visor? | **Sí** — import al store existente · `http://localhost:15500` |
| 6. ¿2.ª sync sin duplicados? | **Sí** — 0 nuevas · 3 omitidas · sin eval nueva |
| 7. ¿Consumo Gemini? | **0** |
| 8. Limitaciones pendientes | Ver sección final |

---

## 1. Autenticación (dos capas)

### Por qué falla el HTTP “desnudo”

Vercel Authentication (SSO) responde **401** `Protected deployment` antes de que la app evalúe el endpoint. No es un fallo del token de export: la petición ni entra al handler.

### Solución segura (oficial, implementada)

**[Protection Bypass for Automation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)**

| Capa | Mecanismo | Dónde vive |
|---|---|---|
| A — SSO / Deployment Protection | Header `x-vercel-protection-bypass` | gitignored `site/.wa-entry-preview-deploy/vercel-protection-bypass.env` (`VERCEL_AUTOMATION_BYPASS_SECRET`) |
| B — Export QA | Header `x-qa-capture-token` | gitignored `site/.qa-capture-export.token.local` / secret Preview |

Código: `site/scripts/qa-wa-capture-sync.mjs` → `pullFromPreview()` exige **ambas** capas; rechaza hosts no-Preview; **no** imprime secretos; SSO **no** se desactiva; endpoint **no** se hace público.

Origen Preview (no secreto): env `QA_CAPTURE_EXPORT_URL` o gitignored `.qa-capture-export.url.local`.

### Evidencia de capas

Archivo: `docs/QA/runs/preview-export-sso-probe.json`

| Caso | HTTP | Resultado |
|---|---|---|
| Sin bypass / sin token | **401** Protected deployment | SSO activo |
| Bypass + sin export token | **401** `unauthorized` | App exige token |
| Bypass + token incorrecto | **401** `unauthorized` | Timing-safe reject |
| Bypass + token correcto | **200** · capturas QA · sin PII · `retentionDays: 14` | OK |

`ssoDisabled: false` · `layersOk: true`

### Si un operador nuevo no tiene el bypass

No hace falta desactivar SSO. En Dashboard Vercel → proyecto **kosmenu** → **Settings → Deployment Protection → Protection Bypass for Automation → Create** (nota p.ej. `qa-capture-export`). Guardar solo en el archivo gitignored anterior. Script de apoyo (ya existente): `CONFIRM_WA_ENTRY_BYPASS=1 node site/scripts/ensure-wa-entry-protection-bypass.mjs`.

---

## 2. Captura sintética nueva

| Campo | Valor |
|---|---|
| captureId | `cap_synth_87e9cb8f77c3` |
| conversationId | `0f5bbe623a5d5242` |
| coverageId | `SYNTH-PREVIEW-3` |
| assistant | `wa_master` |
| mensaje | `hola, quiero arepas de prueba QA automatica` |
| respuesta | `Puedo ayudarte a buscar. ¿En qué zona estás?` |
| intent | `search_food` |
| namespace | `__qa_cap__:` |
| retención | 14 días |
| dedupe | `dedupeRejected: true` |
| PII | no phone / no email |
| otros comercios | `otherNonQaThreadCount: 0` |
| filas QA en store | 3 (`…3b1e…`, `…45c4…`, `…87e9…`) |

Evidencia: `docs/QA/runs/preview-capture-synth-evidence.json` · `preview-capture-synth3-persist.json`

Antes del pull se **eliminó** el JSON local de esta captura para forzar recuperación remota.

---

## 3. Recuperación automática (sin `--local-only`)

```text
QA_CAPTURE_EXPORT_URL=<preview>  npm run qa:pf:sync-wa
◀ pull … sso-bypass=header · export-token=set
· pull: 1 nuevas · 2 omitidas/duplicadas
```

La captura `cap_synth_87e9cb8f77c3` reapareció en `docs/QA/wa-captures/_from_preview/0f5bbe623a5d5242/` **vía export HTTP**.

---

## 4. Promptfoo

| Run | Captura | Resultado |
|---|---|---|
| `…190419` | `cap_synth_3b1e73738b3c` · SYNTH-PREVIEW-1 | PASS (previa) |
| `…191413` | `cap_synth_45c4e171c587` · SYNTH-PREVIEW-2 | PASS (intermedia) |
| `…193733` | `cap_synth_87e9cb8f77c3` · SYNTH-PREVIEW-3 | **PASS** (esta validación) |

Run nueva: `docs/QA/promptfoo/qa-promptfoo-wa-captures-20261128193733/`

| Campo | Valor |
|---|---|
| conversationId | `0f5bbe623a5d5242` |
| assistant | `wa_master` |
| intent | `search_food` |
| PASS/FAIL | **PASS** |
| latencyMs | 321 |
| asserts | `synthetic_seed` / `intent_ok` / `no_secret` |
| Gemini | **0** |
| incrementsVerificadas | **false** (54 intactas) |

Visor: store existente `.pf-store` · import `…193733` · URL `http://localhost:15500` · SAFE_MODE · sin Cloud · sin nueva instancia conflictiva (puerto estaba libre).

---

## 5. Idempotencia

Segunda ejecución `npm run qa:pf:sync-wa` (mismo URL / secrets):

```text
· pull: 0 nuevas · 3 omitidas/duplicadas
✔ Nada nuevo que sincronizar
```

Sin eval duplicada · sin alterar runs previos · 54 verificadas sin tocar.  
Evidencia: `docs/QA/runs/preview-sync-idempotency.json`

---

## Restricciones respetadas

| Flag / acción | Estado |
|---|---|
| `PLATFORM_WA_INBOUND` / master / router | **0 / off** (webhook: inbound/router/Wasender false) |
| Wasender / mensajes externos | **No** |
| Production / nuevo deploy / env Vercel | **No modificados** |
| Vercel Authentication | **ON** |
| Migraciones / borrado capturas / H6-D | **No** |

---

## Limitaciones pendientes (no bloquean este GO)

1. Wasender y prueba manual WhatsApp **aún no autorizados**.  
2. Pull requiere secrets locales gitignored (bypass + export token) + URL Preview; un clon nuevo necesita crear/copiar bypass vía Dashboard o `ensure-wa-entry-protection-bypass`.  
3. Promptfoo CLI local 0.119.5 (aviso de versión; no afecta el circuito).  
4. Visor localhost debe estar levantado (`npm run qa:pf:view`) para inspección UI; el store ya tiene el import.

---

## Próximo paso

**Preparar** Wasender de prueba en Preview (allowlist explícita).  
**No conectar** hasta OK explícito tras revisión de este informe.

---

*Esperando tu revisión del informe.*
