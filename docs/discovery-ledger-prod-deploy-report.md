# Discovery — deploy prod del código ledger (Gemini OFF)

**Fecha:** 2026-11-23  
**Autorización:** desplegar ledger code; Gemini permanece desactivado  
**Commit:** `20c4e9b`  
**Deployment ID:** `dpl_5Fag29wspN79hHUrnQzz6UYDcAkt`  
**URL deploy:** https://kosmenu-k85etyrb7-bryanbencomo4s-projects.vercel.app  
**Alias prod:** https://elmenuxfa.com  
**Estado Vercel:** **Ready** · target `production`  
**Migraciones en esta op:** **ninguna**  
**Gemini HTTP / WaSender send / pedidos:** **0**

Artefactos: `docs/discovery-ledger-prod-deploy-checks.json` · `docs/_ledger-prod-deploy-log.txt`

---

## 1. Preflight

| Check | Resultado |
| --- | --- |
| HEAD = `20c4e9b` | **OK** |
| Ancestry prod fixes (supervision `d31e085`, WaSender `cdd82dc`, Trueno `350bcc7`, base `ced6869`) | **OK** |
| Working tree tracked limpio | **OK** (solo untracked docs/scripts auxiliares) |
| Vitest | **128 files / 881 passed / 1 skipped** |
| TypeScript `tsc --noEmit` | **OK** |
| RPC 7-arg + `p_request_id` | **OK** (`quota.ts`) |
| Sin fallback no idempotente | **OK** (fail-closed `request_ledger_unavailable`) |
| Scope deploy | Código ledger / discovery; sin migraciones |

---

## 2. Flags de producción (efectivos post-deploy)

Configurado / forzado en esta op:

| Variable | Valor |
| --- | --- |
| `DISCOVERY_ASSISTANT_REQUEST_LEDGER_READY` | **1** (añadida) |
| `DISCOVERY_ASSISTANT_ALLOW_GEMINI` | **0** (re-seteada Sensitive) |
| `DISCOVERY_ASSISTANT_SIMULATE` | **0** (re-seteada Sensitive) |

Conservados (sin tocar `CHATBOT_*` / `CHAT_SUPERVISION_*`):

| Evidencia GET `/api/asistente` | Valor |
| --- | --- |
| `enabled` | `true` |
| `simulate` | `false` |
| `liveGemini` | **`false`** |
| `liveReason` | `gemini_not_opted_in` |
| `quotaBackend` | `postgres` |
| `requestLedgerReady` | **`true`** |
| `maxToolRounds` | **2** |
| Presupuesto código/defaults | 15 / sesión · 200 / mes · 500 000 tokens |

---

## 3. Despliegue

| Ítem | Valor |
| --- | --- |
| Deployment ID | `dpl_5Fag29wspN79hHUrnQzz6UYDcAkt` |
| Commit publicado | `20c4e9b` |
| Alias | `elmenuxfa.com` |
| Ready | **sí** |

---

## 4. Estado del ledger

| Ítem | Estado |
| --- | --- |
| Tabla `ai_discovery_request_ledger` | existe / operativa |
| App reconoce ledger | `requestLedgerReady=true` |
| Consumo Gemini / reservas reales mes `2026-11` | **0** filas discovery usage |
| Smoke idempotencia previo | aprobado (migración) |

---

## 5. Pruebas post-deploy aprobadas

| # | Check | Resultado |
| --- | --- | --- |
| 1 | Vercel Ready + commit | **OK** |
| 2 | `/asistente` 200 | **OK** |
| 3 | `liveGemini=false` | **OK** |
| 4 | POST pizza → directory-fallback · Nápoles | **OK** |
| 5 | Directorio `/` + `?q=pizza` 200 | **OK** |
| 6 | Backend postgres | **OK** |
| 7 | Ledger reconocido | **OK** |
| 8 | Menús Trueno / Nápoles 200 | **OK** |
| 9 | Chatbot Trueno `authorized=true` | **OK** |
| 10 | `ai_chatbot_usage` inalterado (111 / 725390 / 6457) | **OK** |
| 11 | Sin Gemini / sin pedidos | **OK** |
| — | WaSender queue table intacta (sin send) | **OK** |

---

## 6. Estado de producción

Discovery assistant con **cuota postgres + ledger ready**, Gemini **apagado**, fallback de directorio operativo. Chatbots de restaurantes, menús, supervisión Trueno y WaSender (schema) intactos.

---

## 7. GO / NO-GO — prueba final Gemini real

### **GO condicional** — listo para autorizar prueba Gemini real **en operación separada**

Prerrequisitos ya cumplidos:

- Ledger SQL en prod  
- Código `20c4e9b` en prod con fail-closed  
- `REQUEST_LEDGER_READY=1`  
- Gemini aún OFF  

Para la prueba real (requiere **nueva autorización explícita**):

1. `DISCOVERY_ASSISTANT_ALLOW_GEMINI=1` (y presupuesto HTTP si aplica)  
2. Límites de llamadas / kill switch acordados  
3. Sin WaSender inbound / sin asistentes comercial-admin  
4. Monitoreo de `ai_discovery_usage` + ledger  

### NO-GO ahora

| Acción | Veredicto |
| --- | --- |
| Activar Gemini en esta op | **NO** (detenido) |
| WaSender inbound / otros asistentes | **NO** |

---

**Cierre:** deploy ledger completado. Gemini permanece OFF. Detenerse aquí.
