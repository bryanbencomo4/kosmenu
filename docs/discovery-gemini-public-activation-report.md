# Discovery — activación pública Gemini en producción

**Fecha:** 2026-11-23  
**Commit:** `20c4e9b`  
**Deployment ID:** `dpl_Cf2vLEdj3pMqdC7WDPWDmcuKPtdZ`  
**Alias:** https://elmenuxfa.com  
**Estado Vercel:** Ready  
**Gemini:** **ON** (piloto público controlado)

Artefacto: `docs/discovery-gemini-public-activation-checks.json`

---

## Flags efectivos (GET `/api/asistente`)

| Flag / campo | Valor |
| --- | --- |
| `liveGemini` | **true** |
| `requestLedgerReady` | **true** |
| `quotaBackend` | **postgres** |
| `simulate` | **false** |
| `geminiHttpBudget` | **null** (presupuesto temporal de prueba retirado) |
| `maxToolRounds` | 2 |
| `maxOutputTokens` | 512 |
| Caps | 15/sesión · 200/mes · 500 000 tokens · rate limit existente |

Env Production alineado: `ENABLED=1`, `ALLOW_PRODUCTION=1`, `QUOTA_BACKEND=postgres`, `POSTGRES_QUOTA_READY=1`, `REQUEST_LEDGER_READY=1`, `ALLOW_GEMINI=1`, `SIMULATE=0`.  
`DISCOVERY_ASSISTANT_GEMINI_HTTP_BUDGET` **eliminado** (no se reutiliza periodo sintético `2099-12`).

---

## Conversación real de comprobación

| Campo | Valor |
| --- | --- |
| Prompt | ¿Qué restaurantes tienen hamburguesas? |
| Modelo | `gemini-3.1-flash-lite` |
| HTTP Gemini | 2 |
| Tools | 1 |
| Tokens | 4602 / 310 |
| Costo est. | ~\$0.00058 |
| Latencia | ~3.2 s |
| Cards | **11** reales (Edw Burguer, Bladi Jaiper, NelsonBurger, …) |
| Menú link | `/v/paquekomais` → 200 |

---

## Consumo (mes 2026-11)

| Métrica | Antes | Después |
| --- | --- | --- |
| Discovery requests | 5 | **6** (+1 comprobación) |
| Discovery tokens | 9212 / 571 | actualizado con la conversación |
| Chatbot restaurantes | 111 / 725390 / 6457 | **igual** |
| Pedidos | 376 | **376** |

---

## Resto de producción

| Módulo | Estado |
| --- | --- |
| `/asistente` | 200 · Gemini live |
| Directorio `/` | 200 |
| Menú Trueno | 200 |
| Chatbot Trueno | `authorized=true` |
| WaSender queue | intacta (sin send) |
| Pedidos / checkout | sin pedidos de prueba; count estable |
| Migraciones | ninguna |
| Flutter / otros comercios | sin cambios |

---

## Errores detectados

Ninguno en la activación ni en la conversación de comprobación.

**Kill switch disponible:** `DISCOVERY_ASSISTANT_ALLOW_GEMINI=0` → redeploy → verificar `liveGemini=false`.

---

## GO / NO-GO

### **GO** — Gemini Discovery permanece **ON** para el piloto público en https://elmenuxfa.com/asistente

Límites permanentes de cuota/ledger activos. Sin WaSender inbound ni otros asistentes en esta operación.

---

**Cierre definitivo de esta fase.** Detenerse aquí. No refactorizar ni ampliar Discovery en esta sesión.
