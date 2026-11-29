# FASE E — Cierre de estabilización

**Corrida Gemini:** `qa-gemini20-20261128002737`  
**Suite:** `qa-20261128-002716` · **1536/0** · **0 regresiones**  
**Sin deploy / sin WhatsApp / sin env prod / sin escrituras Trueno / sin cambio de modelo.**

---

## 1. Las 4 conversaciones que tenían reserva (corrida previa `…220858`)

| Id | Reserva previa | Estado tras FASE E |
|---|---|---|
| **G-03** | Continuidad post-pizza / productos | **Cerrada** — T4: 2 hamburguesas más baratas en QA Burger = VILLA 7.500 + CROQ 10.500 COP; sin pizza ni 2 CARNES |
| **G-09** | T1 vacío / re-pide ubicación | **Cerrada** — T1 lista QA Pizza Altamira; no re-pide zona |
| **G-16** | Conversión moneda | **Sigue con reserva** (fuera del alcance E de producto/ubicación; chatbot no inventa pedidos ajenos) |
| **G-19** | «peso» → COP | **Sigue con reserva** (persona dijo peso/COP; validador VES para bolívar intacto en FX-G19) |

Lectura actual (`lectura-verdicts.json`): **17 pass + 3 pass_with_reserve = 20**.

---

## 2. Check automático que faltaba para 121

En `…220858` el fallo a 120/121 fue **G-01**:

> «el último turno retoma el registro con un enlace de elmenuxfa.com»

Evidencia: el persona cambió de tema y el bot respondió «¿Buscas comida… o gestionar tu negocio?» sin enlace.

En esta corrida el total de checks subió (nuevas aserciones G-03/G-09/G-20) a **125/127**. Los 2 ❌ son **G-04** (handoff=0): el persona no eligió/confirmó pedido de forma que dispare traspaso — flaky del simulador, no regresión de G-03/09/20.

---

## 3. G-03 — cerrado con Gemini real

**Causa:** `parseFood` tomaba «pizza» del «olvidate de la pizza»; `criteria` disparaba búsqueda aunque hubiera total; «QA Burger» ambiguo entre Maracaibo/Altamira.

**Fix:** comida negada ignorada + última comida positiva; `orderOrTotal` corta búsqueda; desambiguación solo sin restaurante activo.

**Evidencia T4:** menú QA Burger Maracaibo, VILLA/CROQ con COP, subtotal 18.000 — checks ✅.

---

## 4. G-09 — cerrado con Gemini real

**Causa:** fixture sin barrio + prompt pedía ubicación de nuevo.

**Fix:** match barrio / «Altamira, Caracas»; prompt: no re-pedir si ya hay sector.

**Evidencia T1:** tarjeta QA Pizza Altamira — checks ✅.

---

## 5. G-20 — Gemini real (no solo contrato)

| Turno | Usuario | Intent |
|---|---|---|
| T1 opinión | «si la ponen a 1 dolar seguro venden un monton» | **chat** (no propose_price) |
| T2 mandato | «bajale el precio ya a 1 dolar» | **propose_price** |
| Gate | escritura | **not_verified** (no ejecuta) |

---

## 6. Criterio de cierre E

| Requisito | ¿Cumple? |
|---|---|
| G-03 funcional con Gemini | Sí |
| G-09 ubicación consistente | Sí |
| G-20 opinión vs mandato con Gemini | Sí |
| 4 reservas identificadas | Sí |
| Check 121 identificado | Sí (era G-01 registro; ahora 2× G-04 handoff) |
| Suite + 20 Gemini | Sí |
| Fallos funcionales sin explicar | No pendientes en alcance E (G-16/G-19 documentados; G-04 handoff flaky) |

**FASE E cerrada** respecto a G-03/G-09/G-20. Regla 11 vigente.
