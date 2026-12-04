# FASE H2 — Informe de cierre (Productos y categorías)

**Fecha:** 2026-11-27  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-27).** Plan H3 autorizado (solo plan; sin código hasta OK al alcance).  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin deploy · sin env prod · sin Trueno ni comercios reales.

---

## Veredicto

El asistente **business** interpreta solicitudes naturales de catálogo y ejecuta el flujo  
**solicitud → interpretación → identificación → propuesta (HMAC) → confirmación explícita → apply simulado en fixture → audit**.

**wa_master no administra productos ni categorías**; solo transferiría contexto (fuera del alcance de writes H2).

---

## 1. Capacidades implementadas

| Capacidad | Intent / op | Evidencia |
|---|---|---|
| Consultar productos | `list_menu` | A244 · menú fixture |
| Consultar categorías | `list_categories` | H2-CATEGORIES |
| Crear producto | `add_product` → `create_product` | A258 |
| Modificar producto | `update_product` | A259 |
| Cambiar precio | `propose_price` → `set_price` | A254 |
| Cambiar disponibilidad | `propose_availability` → `set_availability` | A255 |
| Eliminar producto | `delete_product` | A260 |
| Crear categoría | `create_category` | A261 |
| Modificar categoría | `update_category` | A262 |
| Eliminar categoría | `delete_category` | A263 |

Código clave:

- Dry-run / fixture: `site/app/api/asistente-negocio/_lib/h2-catalog-dry-run.ts`
- Propuestas reales (ruta app): `propose-extended.ts` + `tools.ts` + `route.ts`
- Intents nuevos: `list_categories`, `update_product`, `update_category`
- Match tipográfico leve: `product-match.ts` (distancia 1)
- NLU: Gemini remapea “presio/precio + número” → `propose_price` (no rename)

---

## 2. Flujo funcional (obligatorio)

1. Comerciante escribe (typos / natural).  
2. Reglas o Gemini clasifican.  
3. Match de producto/categoría en el **fixture del mismo comercio**.  
4. Si faltan datos o hay ambigüedad → pregunta (sin proposal).  
5. Proposal con token HMAC + summary + details literales.  
6. **Sin confirm → store intacto.**  
7. Confirm → mutate solo memoria + `appendBusinessAudit`.  
8. Rol no admin / comercio ajeno / token cruzado → rechazo.

---

## 3. Determinista

**Runner:** `site/tests/qa-matrix/h2-catalog.test.ts`  
**Run:** `docs/QA/runs/qa-h2-det-20261127220743/`  
**Resultado:** **16/16 PASS** (H2-PRODUCTS + H2-CATEGORIES + H2-PERMS).

### Acciones verificadas (nuevas) — 10

| ID | Acción | Resultado |
|---|---|---|
| A244 | Ver menú | verificada |
| A254 | set_price propose→confirm→fixture | verificada |
| A255 | set_availability propose→confirm→fixture | verificada |
| A258 | create_product | verificada |
| A259 | update_product | verificada |
| A260 | delete_product | verificada |
| A261 | create_category | verificada |
| A262 | update_category | verificada |
| A263 | delete_category (+ bloqueo si tiene productos) | verificada |

Meta orientativa 8–12: **10 nuevas**.

---

## 4. Gemini H2 (acotado)

**Run:** `docs/QA/runs/qa-h2-gemini-20261127220854/`  
**Flags:** `REAL_GEMINI=1` + `QA_GEMINI_H2=1` · clave solo en `.env.gemini-test.local`.  
**Modelo:** `gemini-3.1-flash-lite` · **2** llamadas NLU · ~2835 in / 146 out · ~2.1 s suma.

| Escenario | Qué cubre | Outcome (transcript) |
|---|---|---|
| H2-G1 | Typos “presio/reyna” → propose_price → confirm → fixture **5 USD** | pasó |
| H2-G2 | “jugo a 3” ambiguo → pide Melón/Patilla; luego categorías; token pendiente retenido | pasó |
| H2-G3 | Postres + arepa pabellón + agotar Domino (3 confirms aplicados) | pasó |
| H2-G4 | Rol `caja` denegado + comercio ajeno denegado; fixture intacto | pasó |

Gemini **no** suma verificadas; ancla = determinista.

---

## 5. Seguridad

| Control | Evidencia |
|---|---|
| Rol autorizado (`owner`/`administrador`) | H2-PERMS / H2-G4 |
| Rechazo `caja` | dry-run `denied` |
| Aislamiento `claimedComercioId` | rechazo texto + precio intacto |
| Token de un comercio no aplica en otro | confirm fail |
| Sin writes a Pizzas El Trueno / prod | solo fixtures |

---

## 6. Regresión de las 13 anteriores

Re-corrida: `h1-prospect.test.ts` (10) + `consumer-handoff-e2e.test.ts` (9) → **PASS**.  
Las **13** verificaciones G+H1 permanecen.

| Bloque | IDs |
|---|---|
| G | A468–A472, A474 |
| H1 | A483, A484, A485, A487, A488, A491, A492 |

---

## 7. Cifras 503

| Concepto | Cantidad |
|---|---:|
| Inventariadas | 503 |
| Verificadas objetivas **antes** H2 | 13 |
| **Verificadas nuevas H2** | **10** |
| **Total verificadas objetivas** | **23** |
| Writes reales / WhatsApp real / deploys | **0** |

Pendientes / backlog (conservados): A473, auto-carrito handoff, continuidad; H3+ (pedidos/horarios/delivery comerciante), etc. Ver `docs/QA/backlog-post-g.md`.

---

## 8. Cómo reproducir (Bitech)

Determinista:

```bash
cd site
npx vitest run tests/qa-matrix/h2-catalog.test.ts
```

Gemini (opt-in, acotado):

```bash
cd site
# clave ya en .env.gemini-test.local (no rotar)
$env:REAL_GEMINI='1'; $env:QA_GEMINI_H2='1'; $env:QA_RECORD='1'
npx vitest run tests/real-gemini/h2-business-real.test.ts
```

**No activo:** `PLATFORM_WA_MASTER_ROUTER`, WhatsApp real, pilot, env prod.

---

## 9. Pedido a Bitech

Se solicita **aprobación formal del cierre H2** antes de cualquier H3 o activación.  
Si hay hallazgos en los transcripts Gemini, indícalos; no se avanza sin tu OK.
