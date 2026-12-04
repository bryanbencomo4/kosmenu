# Informe FASE B–D — Corrección hallazgos laboratorio (G-03…G-20)

**Fecha:** 2026-11-27  
**Rama:** `fix/wa-orchestrator-intent-priority` · HEAD base `f1c9cc8` (+ cambios locales no commitados)  
**Corrida Gemini de verificación:** `qa-gemini20-20261127220858`  
**Suite:** `qa-20261127-221126` · **1535 pasan / 0 fallan / 14 omitidas** · **0 regresiones** vs `qa-base-20261127-201442`  
**Diagnóstico previo:** `docs/QA/diagnostico-fase-a-hallazgos.md`

**Confirmación expresa:** no hubo despliegues, no se tocaron env de producción, no hubo WhatsApp real, no hubo escrituras El Trueno, no se cambió el modelo Gemini ni sus variables.

---

## Tabla de hallazgos

| Hallazgo | Causa raíz | Corrección | Prueba | Resultado |
|---|---|---|---|---|
| **G-03** | `contentWords` trataba el dígito `2` como token de producto → match a *2 CARNES* / *REFRESCO 2 L*; sin `categoryQty` para «2 hamburguesas» | Filtrar qty antes de categoría; `categoryQty` + selección cheapest×qty; moneda del snapshot | FX-G03c (+ FX-G03 previos) | **Corregido en código.** Gemini 4.ª: ya no aparece 2 CARNES; reserva: T4 a veces no retoma burger tras desvío pizza (ver abiertos) |
| **G-04** | Tras handoff, howto de delivery caía en desambiguación genérica | Continuidad `deliveryFollowUp` (trigger estrecho) + `deliveryFlow` / handoff URL | FX-G04b | **Pasa** (qty=2 + howto delivery sin «comida o negocio») |
| **G-07** | Tras `foreign_business_denied`, domain_guided ofrecía panel del comercio del teléfono | `brainPending.foreign_denied` + hold + deny de contacto del dueño | FX-G07b | **Pasa** (`foreign_followup_held`, `foreign_contact_denied`, sin slug Cafetín) |
| **G-09** | Mock directorio filtraba `region` solo contra `zona`, no `barrio` | Match barrio + partes de «Altamira, Caracas» | FX-G09b | **Fixture OK.** Reserva: T1 Gemini a veces 0 hits por args del modelo; T2 sí lista pizza Altamira |
| **G-12** | `sanitizeDiscoveryLinks` dejaba `**` / «en con» al borrar URL | Limpieza de bold huérfano y «en con» | FX-G12b | **Pasa** (sanitizer); modelo aún puede generar bold raro — se limpia al sanitizar |
| **G-13** | `maxToolRounds` lanzaba error duro sin respuesta útil | Soft recovery: pending / cards / mensaje honesto (sin afirmar carrito sin pending) | FX-G13b + Gemini G-13 | **Pasa** (`propose_add`, sin Too many tool rounds) |
| **G-20** | NLU mapeaba opinión → `propose_price` | Prompt + `looksLikePriceOpinion` → `chat` | FX-G20b | **Pasa** (contrato). En esta corrida el persona usó mandato («ponla»); gate `not_verified` intacto |

**Lectura coherente (20/20):** `pass=16` + `pass_with_reserve=4` + fallos=0 = **20**.  
Archivo: `docs/QA/gemini-20/qa-gemini20-20261127220858/lectura-verdicts.json` · CLI `node scripts/qa-lectura-verdicts.mjs`.

---

## 1. Archivos modificados (principales)

| Área | Archivos |
|---|---|
| Menú / G-03 | `site/app/api/wa-master/_lib/brain/menu.ts` |
| Continuidad / G-04 / G-07 | `site/app/api/wa-master/_lib/brain/respond.ts`, `site/app/api/wa-master/_lib/types.ts` |
| Discovery / G-09 / G-12 | `site/tests/fixtures/wa-qa-world.ts`, `site/app/api/asistente/_lib/prompt.ts` |
| Chatbot / G-13 | `site/app/api/chat/_lib/gemini.ts` |
| Business NLU / G-20 | `site/app/api/asistente-negocio/_lib/gemini-nlu.ts` |
| Pruebas | `site/tests/qa-matrix/findings-lab-g03-g20.test.ts`, `lectura-verdicts.ts`, `lectura-verdicts.test.ts` |
| Reportes | `site/scripts/qa-lectura-verdicts.mjs`, este informe, `diagnostico-fase-a-hallazgos.md` |

---

## 2. Causas raíz (resumen)

Ver Fase A completa en `diagnostico-fase-a-hallazgos.md`. En breve: **código/validadores/fixture**, no cambio de modelo. G-09 T1 residual y G-03 continuidad post-pizza son caminos de planificación / args de tool del modelo, no el empareje dígito→producto.

---

## 3. Pruebas nuevas

- `FX-G03c`, `FX-G04b`, `FX-G07b`, `FX-G09b` (+ región compuesta), `FX-G12b`, `FX-G13b`, `FX-G20b`
- Coherencia estadística de lectura (`lectura-verdicts.test.ts`)
- Conservadas: FX-G02, FX-G03, FX-G04, FX-G06, FX-G08, FX-G11, FX-G17, FX-G19

---

## 4. Suite completa

| Métrica | Valor |
|---|---|
| Suite | **1535 / 0 / 14** |
| Módulo QA | **83 / 0** |
| Regresiones vs baseline | **0** |
| Gemini-20 automático | **120/121** (1× HTTP 503 persona `gemini-2.5-flash`, no del bot) |
| Bloqueos red deliberados | **7/7** |

---

## 5. Comparación con línea base / corrida previa

| | Previa `…213320` | Esta `…220858` |
|---|---:|---:|
| Checks auto | 119/121 | 120/121 |
| G-03 2 CARNES | Sí (falla funcional) | No |
| G-04 delivery howto | Genérico / confuso | Continúa pedido |
| G-07 handoff Cafetín | Sí en T2/T3 | No (hold + deny) |
| G-13 tool rounds | Error 502 | propose_add OK |
| G-09 Altamira | 0 tarjetas | T2 con 4 tarjetas |

---

## 6. Regresiones

Ninguna en la suite determinista. Protegidos G-02 / G-06 / G-19 (tests verdes). En Gemini G-19 el persona habló de «peso»→COP (distinto al caso bolívar/VES); no se tocó el validador VES.

---

## 7. Abiertos (no bloquean esta entrega; sin activación)

1. **G-03** continuidad: tras desvío a pizza, «volvamos a las hamburguesas… QA Burger» a veces reinscribe búsqueda de pizza.  
2. **G-09** T1: el modelo puede llamar tools con args que aún den 0 hits; fixture/barrio ya correctos.  
3. **G-16** conversión de moneda sin tasa verificable.  
4. Instrumentación de coste/modelo ya parcial (tokens, ms, model en logs de router/chat); no se cambió env/modelo.  
5. Matriz 503: 4 implementadas / ~498 pendientes.

---

## 8. Cambios que requieren autorización

Ninguno aplicado. Pendientes de orden explícita de Bitech: deploy, `PLATFORM_WA_MASTER_ROUTER` ON, WhatsApp real, escrituras Trueno, migraciones, cambio de modelo/env.

---

## 9. Cómo verificar (Bitech · `584140821633`)

Router **sigue OFF**. Solo laboratorio sintético. Para repetir lectura:

1. Abrir `docs/QA/gemini-20/qa-gemini20-20261127220858/transcripts.md`
2. Contrastar veredictos en `lectura-verdicts.json` (suma=20)
3. Suite: `cd site && npm run qa:regress`

**Regla 11:** nada activado hasta tu veredicto sobre este informe.
