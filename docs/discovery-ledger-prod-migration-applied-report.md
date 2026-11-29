# Discovery — migración prod del request ledger (aplicada)

**Fecha:** 2026-11-23  
**Proyecto:** `qqhberaayhohxlbbhdyi` (producción)  
**SQL autorizado:** `supabase/migrations/20261123180000_ai_discovery_request_ledger.sql`  
**SHA256:** `8F40BEA43AE4771C57F6DED75A229496EA1ACE9AB4A2D8EA14B4D408EEAF3876`  
**Git blob:** `df95c46d6c0e5d0694399c7049faa17966e4a30d` (= commit `a26293f`)  
**Código HEAD local:** `20c4e9b` (validado en Preview; **no desplegado** en esta operación)  
**Gemini / deploy / WaSender inbound:** **sin cambios**

Artefacto smoke: `docs/discovery-ledger-prod-smoke.json`

---

## 1. Preflight (antes de aplicar)

| Check | Resultado |
| --- | --- |
| SQL = Preview probado | **OK** — mismo SHA256 / blob que Preview |
| Backup utilizable | Physical backup **COMPLETED** `2026-11-23T06:57:37Z` (id `2352776443`); WAL-G on |
| Conflictos tablas/RPC | Ledger ausente pre-apply; sessions/usage ya existentes; sin choque |
| Scope | Solo `ai_discovery_*`; no toca pedidos / comercios / WaSender / `ai_chatbot_*` |
| Gemini | **OFF** (`liveGemini=false`, `gemini_not_opted_in`) |
| Idempotencia / RLS en SQL | PK `request_id`, revoke anon/auth, grant `service_role`, RLS ON, 0 policies |

**Preflight: GO → apply autorizado.**

---

## 2. Resultado de la migración

**Aplicada únicamente** la migración indicada en `qqhberaayhohxlbbhdyi`.  
No se aplicaron migraciones acumuladas ni se modificaron otros módulos.

| Objeto | Estado post-apply |
| --- | --- |
| `ai_discovery_request_ledger` | **existe** (count smoke limpio = 0) |
| `reserve_ai_discovery_quota(..., p_request_id)` | **operativo** (7 args) |
| `increment_ai_discovery_tokens(..., p_request_id)` | **operativo** |
| RLS ledger | **ON**, policies **0** (deny-by-default) |
| Grants | tabla/RPC: anon/auth denegados; `service_role` OK |

---

## 3. Pruebas de idempotencia (prod)

Script: `site/scripts/discovery-ledger-prod-smoke.mjs` — periodo sintético `2099-11`, cleanup al final.

| Prueba | Resultado |
| --- | --- |
| Primera reserva | `idempotent=false`, session.requests=1 |
| Mismo `request_id` | `idempotent=true`, mes permanece 1 |
| **20 concurrentes mismo ID** | 20 OK · session.requests=**1** |
| Tokens tras reserve | +100 / +40 |
| Tokens duplicados mismo ID | **sin** incremento |
| Tokens sin reserva previa | error `discovery request not reserved` |
| Anon RPC | `permission denied for function reserve_ai_discovery_quota` |
| Anon SELECT ledger | `permission denied for table ai_discovery_request_ledger` |
| `ai_chatbot_usage` | **inalterado** (2026-11: 111 / 725390 / 6457) |

---

## 4. Permisos y RLS

| Superficie | Estado |
| --- | --- |
| RLS `ai_discovery_request_ledger` | ON |
| Policies | 0 |
| anon / authenticated manipular cuotas | **bloqueado** |
| service_role reserve/increment | **OK** |

---

## 5. Regresión app (Gemini OFF — sin llamadas facturables)

Host: `https://elmenuxfa.com`

| Check | Resultado |
| --- | --- |
| GET `/api/asistente` | 200 · `liveGemini=false` · `liveReason=gemini_not_opted_in` · `quotaBackend=postgres` |
| POST `/api/asistente` pizza | 200 · `directory-fallback` · Nápoles · `skippedLlm=true` |
| GET `/asistente` | 200 |
| Menús `/v/pizzas-el-trueno`, `/v/auto-pizzas-napoles` | 200 |
| Directorio `/` | 200 |
| Chatbot GET `/api/chat/pizzas-el-trueno` | `authorized=true` (sin POST Gemini) |
| Tablas WaSender / supervisión | presentes (`wasender_message_queue`, `chat_supervision_events`) |
| Pedidos reales / WaSender send | **no ejecutados** |

---

## 6. Estado de producción

| Ítem | Estado |
| --- | --- |
| Ledger discovery | **operativo** en prod |
| Gemini Discovery | **sigue apagado** |
| Código `20c4e9b` en Vercel prod | **aún no desplegado** (prohibido en esta op) |
| `DISCOVERY_ASSISTANT_REQUEST_LEDGER_READY` | pendiente de setear en el próximo deploy |
| `DISCOVERY_ASSISTANT_ALLOW_GEMINI` | debe permanecer **OFF** |

---

## 7. GO / NO-GO — deploy código `20c4e9b` con Gemini apagado

### **GO** — desplegar `20c4e9b` con Gemini todavía OFF

Condiciones del deploy (siguiente operación autorizada, no esta):

1. **No** activar `DISCOVERY_ASSISTANT_ALLOW_GEMINI`.
2. Setear `DISCOVERY_ASSISTANT_REQUEST_LEDGER_READY=1` (ledger ya aplicado).
3. Confirmar post-deploy: GET `liveGemini=false` y directory-fallback intacto.
4. Sin WaSender inbound / sin pedidos de prueba reales / sin activar Gemini.

### Fuera de alcance (NO-GO ahora)

| Acción | Veredicto |
| --- | --- |
| Activar Gemini en prod | **NO-GO** |
| Deploy en esta operación | **NO hecho** (según autorización) |
| WaSender inbound / otros asistentes | **NO-GO** |

---

**Cierre:** migración ledger prod aplicada y validada. Detenerse aquí.
