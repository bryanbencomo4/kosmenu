# Discovery — procedimiento prueba final Gemini en PRODUCCIÓN

**Fecha:** 2026-11-23  
**Deploy base:** `dpl_5Fag29wspN79hHUrnQzz6UYDcAkt` · commit `20c4e9b` · `elmenuxfa.com`  
**Estado ahora:** `liveGemini=false` · `requestLedgerReady=true` · `quotaBackend=postgres`  
**Gemini:** **NO activado** en este documento. Esperando autorización explícita.

Baseline: `docs/discovery-gemini-prod-final-baseline.json`

---

## 0. Preflight ya verificado (sin llamadas facturables)

| Check | Resultado |
| --- | --- |
| GET `/api/asistente` | `liveGemini=false`, `gemini_not_opted_in`, `requestLedgerReady=true`, `maxToolRounds=2` |
| Ledger smoke prod | **OK** (idempotencia + anon deny) |
| `ai_discovery_usage` 2026-11 | **0** filas |
| `ai_chatbot_usage` 2026-11 | **111 / 725390 / 6457** (baseline) |
| HTTP budget `2099-12` | vacío (0/15 al activar) |
| `pedidos` count | **376** (solo lectura; no se crearán) |
| Código / esquema / WaSender | **sin cambios** en esta prueba |

---

## 1. Riesgo de exposición pública

**No hay allowlist de operador.** Con `ALLOW_GEMINI=1`, **cualquier visitante** de `/asistente` puede consumir Gemini bajo las cuotas globales.

| Riesgo | Mitigación en esta prueba |
| --- | --- |
| Terceros queman cupo durante la ventana | Ventana corta (minutos) + `GEMINI_HTTP_BUDGET=15` durable (periodo sintético `2099-12`) |
| Más de 5 consultas nuestras | Suite fija de 5; script aborta si HTTP acumulado ≥ 15 |
| Peor caso tool-loop | ≤3 HTTP/turno × 5 = 15 (tope duro del budget) |
| Contaminación chatbot / pedidos | Tools solo lectura directorio; metering en `ai_discovery_*` |
| Olvidar apagar | Kill obligatorio al terminar (§4) antes de cualquier informe GO |

**Preview ya pasó** (13/15 HTTP, cards reales). Esta prueba confirma el mismo comportamiento **sobre datos y keys de producción**.

---

## 2. Presupuesto operativo (hard)

| Control | Valor | Cómo |
| --- | --- | --- |
| Consultas | **5** | Suite fija §5 |
| HTTP Gemini total | **≤ 15** | `DISCOVERY_ASSISTANT_GEMINI_HTTP_BUDGET=15` |
| HTTP / turno | ≤ 3 | `maxToolRounds=2` → `maxGeminiHttpCallsPerRequest=3` |
| Sesión | 15 | ya en prod |
| Mes requests / tokens | 200 / 500 000 | ya en prod |
| Output tokens | 512 | ya en prod |
| Pedidos / WaSender / otros asistentes | **0** | no se ejecutan |

---

## 3. Procedimiento exacto de activación (solo tras tu OK)

**No ejecutar hasta mensaje explícito** del tipo: *“autorizo la prueba Gemini en producción”*.

### 3.1 Env Production (únicos cambios permitidos)

```text
# AÑADIR o ACTUALIZAR (Sensitive → rm+add si hace falta)
DISCOVERY_ASSISTANT_ALLOW_GEMINI=1
DISCOVERY_ASSISTANT_GEMINI_HTTP_BUDGET=15

# CONFIRMAR sin tocar (ya deben estar)
DISCOVERY_ASSISTANT_ENABLED=1
DISCOVERY_ASSISTANT_ALLOW_PRODUCTION=1
DISCOVERY_ASSISTANT_QUOTA_BACKEND=postgres
DISCOVERY_ASSISTANT_POSTGRES_QUOTA_READY=1
DISCOVERY_ASSISTANT_REQUEST_LEDGER_READY=1
DISCOVERY_ASSISTANT_SIMULATE=0
# cuotas 15 / 200 / 500000 / 2 rounds

# NO TOCAR
CHATBOT_*
CHAT_SUPERVISION_*
```

Comandos previstos (PowerShell / site o root según `.vercel`):

```powershell
npx vercel env rm DISCOVERY_ASSISTANT_ALLOW_GEMINI production -y
npx vercel env add DISCOVERY_ASSISTANT_ALLOW_GEMINI production --value 1 --yes --sensitive
npx vercel env add DISCOVERY_ASSISTANT_GEMINI_HTTP_BUDGET production --value 15 --yes --sensitive
# si ya existe BUDGET: rm + add 15
npx vercel --prod --yes --cwd <repo-root>   # redeploy MISMO commit 20c4e9b; sin migraciones
```

### 3.2 Gate de arranque

1. GET `https://elmenuxfa.com/api/asistente` → `liveGemini=true` y `geminiHttpBudget=15`.  
2. Si `liveGemini` sigue `false` → **detenerse** (no forzar).  
3. Re-leer baseline chatbot + discovery + `pedidos` count.

### 3.3 Ejecución (≤5 POST)

Misma sesión `prod-gemini-final-<ts>`:

| # | Prompt |
| --- | --- |
| 1 | Quiero comer pizza cerca de mí (+ lat/lng Táriba) |
| 2 | ¿Qué restaurantes tienen hamburguesas? |
| 3 | Busco un restaurante económico |
| 4 | Muéstrame el menú de Auto Pizzas Nápoles |
| 5 | `xyznoexiste999discovery` |

Por cada respuesta registrar: status, `model`, texto, cards/slugs, `geminiHttpCalls`, tokens in/out, `estimatedCost`, latencia ms, errores/tools.

Abortar si: HTTP acumulado ≥ 15, error de ledger, o mutación inesperada.

### 3.4 Validaciones post-suite (antes del kill)

- `ai_discovery_usage` 2026-11: requests ≤ 5 (+ holgura 0)  
- Ledger filas de la sesión presentes / idempotentes  
- `ai_chatbot_usage` **idéntico** al baseline (111 / …)  
- `pedidos` count **sin incremento** atribuible  
- Menús `/v/...` y Trueno `authorized=true` siguen OK  

---

## 4. Apagado (obligatorio) — procedimiento probado

Orden preferido (cualquiera corta Gemini; hacer **1 + redeploy**):

1. **Primario:** `DISCOVERY_ASSISTANT_ALLOW_GEMINI=0` (rm+add Sensitive)  
2. **Quitar presupuesto de prueba:** `DISCOVERY_ASSISTANT_GEMINI_HTTP_BUDGET` → `0` o remove  
3. Redeploy prod **mismo** `20c4e9b` (sin migraciones, sin otros módulos)  
4. **Verificar:** GET → `liveGemini=false` (`gemini_not_opted_in` u otra razón no-live)  
5. POST pizza control → `directory-fallback` / `skippedLlm` **sin** nueva reserva Gemini del mes (o solo el delta ya medido de la suite)  
6. Secundarios si el primario falla: `POSTGRES_QUOTA_READY=0` → `ALLOW_PRODUCTION=0` → `ENABLED=0`

Este patrón rm+add Sensitive + redeploy **ya se usó** en el deploy ledger (`ALLOW_GEMINI=0` / `SIMULATE=0`).

---

## 5. Qué NO se hará

- No migraciones SQL  
- No cambios de código  
- No WaSender inbound / send  
- No asistentes comercial/admin  
- No pedidos de prueba  
- No dejar `ALLOW_GEMINI=1` al cerrar  

---

## 6. Entregables tras la prueba (cuando autorices)

- Log JSON por consulta + totales HTTP/tokens/costo  
- Diff metering discovery vs baseline  
- Diff chatbot / pedidos  
- Confirmación kill `liveGemini=false`  
- **GO / NO-GO** para habilitación pública permanente  

---

## 7. Criterio previo GO/NO-GO (ahora)

| Pregunta | Veredicto |
| --- | --- |
| ¿Listo técnicamente para ventana controlada? | **GO** (ledger + deploy + budget env disponibles) |
| ¿Activar Gemini ahora? | **NO** — esperando tu autorización explícita |
| ¿Habilitar públicamente de forma permanente? | **NO-GO** hasta cerrar la prueba y el kill |

---

**Esperando tu autorización explícita para ejecutar §3 (activar Gemini, 5 consultas, apagar).**
