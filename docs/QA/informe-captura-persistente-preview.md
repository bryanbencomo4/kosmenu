# Informe — Captura QA persistente + Promptfoo (Preview)

**Fecha:** 2026-11-28  
**Autorización:** ETAPA captura persistente · Preview only · sin Production · sin Wasender · sin WA real  
**Rama:** `fix/wa-orchestrator-intent-priority`  
**Supabase autorizado:** `gsfxqzvmyzjjgpigrste`

---

## Veredicto

**GO técnico Preview** para captura persistente + export + sync Promptfoo offline.

| Criterio | Resultado |
|---|---|
| Commit limpio | **Sí** · HEAD `5714c8b` (+ higiene token/gitignore) |
| Deployment | **READY** · target **preview** |
| Captura sintética | **Creada** `cap_synth_3b1e73738b3c` |
| Persistencia `__qa_cap__:` | **PASS** (1 fila + 1 índice) |
| Espacios otros comercios | **0** filas no-QA tocadas |
| Anonimización | **PASS** (sin teléfono / email) |
| Export sin token | **401** unauthorized |
| Export token incorrecto | **401** unauthorized |
| Export token correcto | **200** · 1 captura QA · retención 14d |
| Dedupe | **PASS** (`dedupeRejected: true` en reintento) |
| Promptfoo sync | **1/1 PASS** · 0 Gemini |
| Visor | Importado en lab store · `http://localhost:15500` |
| WA / Wasender / inbound / router | **OFF** |
| Migración draft `qa_wa_captures` | **Sin aplicar** |
| 54 verificadas | **Sin cambio** (`incrementsVerificadas: false`) |
| Production | **Sin cambios** |

---

## Fase 1 — Estabilización

| Campo | Valor |
|---|---|
| Commits QA | `65bd0ce` lab captura/Promptfoo/allowlists · `eccf9ef` gitignore token · `5714c8b` gitignore Preview pull |
| HEAD | `5714c8b17ce4ef924739ef3d98ca817d39213fa4` |
| Secretos en repo | **No** (token en `site/.qa-capture-export.token.local` gitignored) |
| Deploy limpio + capture-on | `kosmenu-1jk91dznc-bryanbencomo4s-projects.vercel.app` |
| Deployment ID | `dpl_DWe4LinQPJB8bwgsTEguCJ8xayru` |
| `readyState` / target | **READY** · **preview** |
| `/api/health` version | `5714c8b…` (coincide con HEAD) |
| Comando | `vercel deploy` **sin** `--prod` · runtime `-e` capture flags |
| Log (token scrubbed) | `docs/_preview-redeploy-capture-runtime-env.log` |

Smoke post-deploy:

| Check | Resultado |
|---|---|
| `/api/health` | **200** · supabase healthy |
| `/api/wa-entry/webhook` | inbound/router/Wasender **false** · adapter `sim` · allowlistCount **0** |

---

## Fase 2 — Activación captura (solo Preview)

| Variable | Preview | Notas |
|---|---|---|
| `QA_WA_CAPTURE` | **1** (Encrypted + runtime `-e`) | Solo Preview / rama |
| `QA_CAPTURE_EXPORT_TOKEN` | **Set** (Encrypted secret) | Nunca impreso · no en repo · no en Promptfoo · no en logs |
| `PLATFORM_WA_INBOUND` | **0** | |
| `PLATFORM_WA_MASTER` | **0** | |
| `PLATFORM_WA_MASTER_ROUTER` | **0** | |
| `PLATFORM_WA_ALLOW_REAL_WASENDER` | **0** | |
| Wasender | **No configurado** | |

Production env **no tocada** en esta etapa.

---

## Fase 3 — Persistencia (conversación sintética)

Evidencia: `docs/QA/runs/preview-capture-synth-evidence.json` · `docs/QA/runs/preview-capture-persist-check.json` · `docs/QA/runs/preview-capture-export-validate/summary.json`

| # | Comprobación | Resultado |
|---|---|---|
| 1 | Se genera captura | **Sí** `cap_synth_3b1e73738b3c` |
| 2 | Store `wa_master_threads` namespace `__qa_cap__:` | **Sí** · key `__qa_cap__:cap_synth_3b1e73738b3c` · kind `qa_wa_capture` |
| 3 | Sin registros en espacios de otros comercios | **Sí** · `otherNonQaThreadCount: 0` |
| 4 | Anonimizada | **Sí** · sin phone-like / email (local + export) |
| 5 | Recuperable por export | **Sí** · GET `/api/wa-entry/qa-captures` → count 1 |
| 6 | Sin token → rechazo | **401** unauthorized |
| 7 | Token incorrecto → rechazo | **401** unauthorized |
| 8 | Token correcto → solo QA | **200** · captureIds solo synth · assistants `wa_master` |
| 9 | Retención 14 días | **Sí** · `retentionDays: 14` · `expires_at_ms` en ventana |
| 10 | Sin duplicados | **Sí** · reinsert → `dedupeRejected: true` · sigue 1 fila |

Índice día: `__qa_cap_idx__:` **1** fila.  
Migración dedicada draft: **no aplicada**.

Contenido sintético (redactado / sin PII):

| Campo | Valor |
|---|---|
| conversationId | `7acf4ec8060101d6` |
| assistant | `wa_master` |
| userMessage | `hola, busco una hamburguesa de prueba QA` |
| assistantReply | `Puedo ayudarte a buscar. ¿En qué zona estás?` |
| intent | `search_food` |
| latencyMs | 321 |
| tokens | null / 0 (sintético) |

---

## Fase 4 — Promptfoo (sin Gemini)

```text
npm run qa:pf:sync-wa -- --local-only   → qa-promptfoo-wa-captures-20261128190419 · 1/1 pass · 0 Gemini
npm run qa:pf:view -- --no-open         → import lab store · URL http://localhost:15500
```

`--local-only`: la captura ya estaba materializada en `docs/QA/wa-captures/_from_preview/` tras synth + export validado; evita pull HTTP bloqueado por SSO Vercel. **No** se re-ejecutó Gemini. **No** se duplicaron evaluaciones previas (manifest skip).

| Campo visor / summary | Valor |
|---|---|
| conversationId | `7acf4ec8060101d6` |
| assistant | `wa_master` |
| mensaje / respuesta | presentes (ver captura local) |
| intención | `search_food` |
| asserts | `synthetic_seed` PASS · `intent_ok` / `no_secret` |
| PASS/FAIL | **PASS** |
| latency | 321 ms (captura) |
| tokens | 0 en grade offline (sintético sin tokens modelo) |
| incrementsVerificadas | **false** |

Artefactos: `docs/QA/promptfoo/qa-promptfoo-wa-captures-20261128190419/`

---

## Variables de entorno (resumen)

| Ámbito | Estado |
|---|---|
| Preview capture | `QA_WA_CAPTURE=1` + export token secret |
| Preview WA flags | inbound / master / router / Wasender = **0** |
| Production | **sin cambios** en esta etapa |
| Token en informes / terminal / Promptfoo / git | **ausente** (solo secret Preview + archivo local gitignored) |

---

## Restricciones respetadas

- No WhatsApp real · no Wasender · no inbound · no router  
- No mensajes externos · no cobros · no notificaciones  
- No Production · no `--prod`  
- No borrado de registros · no migración nueva aplicada  
- 54 verificadas intactas  

---

## Próximo paso (requiere tu OK)

Conectar **Wasender de prueba** y primera prueba manual en Preview (allowlist explícita).  
**No ejecutar** hasta autorización explícita.

---

*Informe listo. Esperando autorización para Wasender / prueba manual.*
