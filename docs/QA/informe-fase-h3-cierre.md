# FASE H3 — Informe de cierre (Pedidos · Horarios · Delivery)

**Fecha:** 2026-11-27  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-27).** Plan H4 autorizado (solo plan; sin código hasta OK al alcance).  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin deploy · sin env prod · sin Trueno ni comercios reales.

---

## Veredicto

El asistente **business** consulta y propone (con confirmación HMAC) cambios de **pedidos**, **horarios / en_linea** y **delivery (tarifa + zonas)** sobre fixtures sintéticos.  
Consultas no mutan; escrituras exigen confirmación; tokens no se reutilizan (replay bloqueado); aislamiento entre comercios y roles respetados.

**wa_master** no administra estas operaciones. **commerce_chatbot** sigue siendo el canal del comensal.

---

## 1. Capacidades

| Módulo | Consulta | Propuesta → confirm |
|---|---|---|
| **M1 Pedidos** | `recent_orders`, `order_detail` | `set_order_status` (transiciones validadas) |
| **M2 Horarios** | `read_hours` | `set_hours`, `set_en_linea` |
| **M3 Delivery** | `read_delivery` | `set_delivery_config` (on/off, tarifa fija, zonas) |

Motor: `site/app/api/asistente-negocio/_lib/h3-ops-dry-run.ts`  
Intents endurecidos: `confirm*` / `despach*` para estados; `order_detail` no roba verbos de cambio.

---

## 2. Determinista

**Runner:** `tests/qa-matrix/h3-ops.test.ts`  
**Run:** `docs/QA/runs/qa-h3-det-20261127224842/`  
**Resultado:** **16/16 PASS** (H3-ORDERS · H3-HOURS · H3-DELIVERY · H3-PERMS).

### Acciones nuevas verificadas — **7** (+ evidencia de lectura delivery / zonas bajo A272)

| ID | Acción | Evidencia |
|---|---|---|
| A245 | Ver horarios | consulta fixture |
| A246 | Ver pedidos / detalle | list + #1002 |
| A251 | Confirmar / reject (replay) | apply + replay fail |
| A256 | set_hours | Lun-Vie 11–21 en fixture |
| A257 | set_en_linea | cerrar local post-confirm |
| A268 | set_order_status | 1001 → confirmado; transición inválida bloqueada |
| A272 | set_delivery_config | tarifa 2.5 + zona Norte=4 + off |

Meta orientativa 8–12: **7 ancla bot_capability** verificadas con det. Lectura delivery y zonas quedan ejercitadas dentro de A272 (sin inflar IDs inventados).

---

## 3. Gemini H3

**Run:** `docs/QA/runs/qa-h3-gemini-20261127224920/`  
**Flags:** `REAL_GEMINI=1` + `QA_GEMINI_H3=1`  
**Modelo:** `gemini-3.1-flash-lite` · 1 llamada NLU (typos) · ~1392/86 tokens.

| Escenario | Outcome (transcript) |
|---|---|
| H3-G1 | “serra el lokal…” → `set_en_linea` → confirm → cerrado |
| H3-G2 | “pásalo a entregado” pide #; luego horario; sin inventar |
| H3-G3 | listar → despacha 1002 → en_camino + delivery a 3 |
| H3-G4 | marketing deny + comercio ajeno deny |

Gemini **no** suma verificadas.

---

## 4. Seguridad

| Control | OK |
|---|---|
| `canManageOrders` (caja sí / marketing no) | sí |
| `canManageSettings` (delivery/horario/en_linea) | sí |
| Aislamiento `claimedComercioId` | sí |
| Token de A no aplica en B | sí |
| Replay de nonce | sí |
| Writes Trueno/prod | **0** |

---

## 5. Regresión de las 23 anteriores

Re-corrida conjunta: H3 (16) + H2 (16) + H1 (10) + handoff E2E (9) = **51/51 PASS**.  
Las **23** verificaciones G+H1+H2 permanecen.

---

## 6. Cifras 503

| Concepto | Cantidad |
|---|---:|
| Inventariadas | 503 |
| Verificadas antes H3 | 23 |
| **Verificadas nuevas H3** | **7** |
| **Total verificadas objetivas** | **30** |
| WhatsApp real / deploy / router | **0** |

CSV: `docs/QA/plan-cobertura-503.csv` (rebuild con gaps `ok_h3_*`).

Backlog conservado: A473, auto-carrito, continuidad; H4 (pagos/staff/tasas/promos) no iniciado.

---

## 7. Reproducir

```bash
cd site
npx vitest run tests/qa-matrix/h3-ops.test.ts

$env:REAL_GEMINI='1'; $env:QA_GEMINI_H3='1'; $env:QA_RECORD='1'
npx vitest run tests/real-gemini/h3-ops-real.test.ts
```

---

## 8. Pedido a Bitech

Se solicita **aprobación formal del cierre H3** antes de H4 o cualquier activación.  
Si hay hallazgos en transcripts Gemini, indícalos.
