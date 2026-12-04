# Discovery — prueba final Gemini en PRODUCCIÓN (cerrada)

**Fecha:** 2026-11-23  
**Autorización:** ventana controlada + apagado obligatorio  
**Commit:** `20c4e9b`  
**Deploy activación:** `dpl_ZXTfHzE8YBdvoXMEpJjGxfxuy6rY` (`liveGemini=true`, budget=15)  
**Deploy kill:** `dpl_9cjGdvNfoR1NmTJVvwPGFBjRXQ78` (`liveGemini=false`)  
**Sesión:** `prod-gemini-final-1795460091559`  
**Migraciones / código / WaSender:** **sin cambios**

Artefactos:
- `docs/discovery-gemini-prod-final-live-checks.json`
- `docs/discovery-gemini-prod-final-validation.json`
- `docs/discovery-gemini-prod-final-baseline.json`

---

## 1. Gate presupuesto HTTP (pre-activación)

| Requisito | Evidencia |
| --- | --- |
| Descuento **antes** de cada `fetch` | `agent.ts`: `consumeDiscoveryGeminiHttpSlot` → luego `callDiscoveryGemini` |
| Incluye reintentos / model fallback | `continue` tras error vuelve al loop → nuevo slot antes del siguiente fetch |
| Incluye rounds de tools | Cada round del `for` consume slot antes del HTTP |
| Atómico en Postgres | `reserve_ai_discovery_quota` periodo sintético `2099-12` / sesión `discovery-gemini-http-budget-v1` |

**Gate: GO → se activó la ventana.**

---

## 2. Suite (5 consultas)

| # | Prompt | HTTP | Tokens in/out | Cost est. | ms | Cards | Notas |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Pizza cerca (+ geo) | 1 | 608/44 | ~0.000078 | 1329 | 0 | Pidió ciudad (no inventó). Geo no usada por el modelo. |
| 2 | Hamburguesas | 2 | 4602/311 | ~0.000585 | 4194 | **11** | Edw Burguer, Bladi Jaiper, NelsonBurger, etc. |
| 3 | Económico | 1 | 606/59 | ~0.000084 | 1201 | 0 | Pidió ciudad/preferencia; **no inventó precios** |
| 4 | Auto Pizzas Nápoles | 2 | 2788/107 | ~0.000322 | 3015 | **5** | Incluye `auto-pizzas-napoles` + link menú real |
| 5 | `xyznoexiste999discovery` | 1 | 608/50 | ~0.000081 | 2199 | **0** | Sin resultados claros |

**Totales:** HTTP **7/15** · tokens **9212 / 571** · costo est. **~$0.00115** · errores Gemini **0**

---

## 3. Metering / ledger / aislamiento

| Check | Resultado |
| --- | --- |
| `ai_discovery_usage` 2026-11 | requests=**5**, tokens 9212/571, cost≈0.00115 |
| Ledger sesión | **5** filas `r_…` con `tokens_recorded_at` |
| HTTP budget `2099-12` | **7** (= suite HTTP) |
| `ai_chatbot_usage` | **inalterado** 111 / 725390 / 6457 |
| `pedidos` | **376 → 376** |
| Correspondencia directorio | hamburguesas reales · Nápoles en Q4 · Q5 vacío |

---

## 4. Apagado confirmado

| Paso | Resultado |
| --- | --- |
| `ALLOW_GEMINI=0` | seteado |
| `GEMINI_HTTP_BUDGET=0` | seteado (GET → `null`) |
| Redeploy kill | `dpl_9cjGdvNfoR1NmTJVvwPGFBjRXQ78` Ready |
| GET `/api/asistente` | `liveGemini=false`, `gemini_not_opted_in` |
| POST pizza | directory-fallback · Nápoles · sin LLM |
| Menús / `/` / `/asistente` | 200 |
| Trueno chatbot | `authorized=true` |
| WaSender queue | intacta (count 18; sin send) |

**Gemini permanece OFF. No habilitado permanentemente.**

---

## 5. GO / NO-GO — activación pública

### **GO condicional** para habilitar Gemini Discovery públicamente

Evidencia a favor:
- 5/5 consultas OK; cards alineadas al directorio real  
- Ledger + cuotas discovery operativos; chatbot aislado  
- Sin pedidos ni mutaciones de comercios  
- Kill switch verificado en prod  
- Costo de la ventana ~\$0.001  

Condiciones obligatorias si se habilita:

1. `DISCOVERY_ASSISTANT_ALLOW_GEMINI=1` **con autorización aparte**  
2. Mantener caps 15/sesión · 200/mes · 500k tokens · 2 tool rounds  
3. **No** dejar `GEMINI_HTTP_BUDGET=15` (eso era solo prueba); para público usar `0`/ausente o un techo operativo mayor acordado  
4. Monitoreo de `ai_discovery_usage` + alertas de burn  
5. Aceptar riesgo: **sin allowlist** — cualquier visitante de `/asistente` consume el cupo global  

Mejora no bloqueante observada: con `lat/lng` el modelo a veces pide ciudad (Q1) en lugar de filtrar por geo.

### NO-GO ahora
| Acción | Veredicto |
| --- | --- |
| Dejar Gemini ON tras esta prueba | **NO** (ya apagado) |
| WaSender inbound / otros asistentes | **NO** |
| Migraciones / cambios de código en esta op | **NO** |

---

**Cierre:** prueba controlada completada y Gemini apagado. Detenerse aquí.
