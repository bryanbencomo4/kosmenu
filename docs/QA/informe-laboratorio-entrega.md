# Informe final de laboratorio — listo para pruebas de Bitech

Corrida Gemini de referencia: `qa-gemini20-20261127213320`  
Evidencia: `docs/QA/gemini-20/qa-gemini20-20261127213320/` (`informe.json`, `transcripts.md`)  
Suite: `qa-20261127-213259` · **1523 pasan / 0 fallan** · **0 regresiones** vs `qa-base-20261127-201442`  
**Regla 11 vigente:** nada activado, nada desplegado, sin env de producción, sin WhatsApp real, sin escrituras El Trueno.

---

## 1. Qué se corrigió en esta etapa

| Ítem | Causa | Corrección | Evidencia |
|---|---|---|---|
| **G-02** prospecto→comensal | El harness Gemini **no cableaba** `interpretVisitor` (producción sí). Sin modelo visitor, el keyword caía en búsqueda de comida. | Cablear `geminiVisitorInterpret` en el harness; validador `looksLikeOwnBusinessIntent` (override si el modelo dice consumer); prompt visitor reforzado; regresiones FX-G02 ampliadas | Transcripción 3.ª corrida: registro + enlace `?tab=register`; `visitor_interpreted` en auditoría |
| **G-03** total tras pizza | `food_switch` reiniciaba directorio; continuidad no hallaba el burger sin nombre | `orderOrTotal` no dispara food_switch; continuidad por nombre alineado al plato | Determinista FX-G03; en Gemini T4 ya no reinicia lista (sigue reserva de productos mal emparejados) |
| **G-04** qty 1≠2 | `orderMentions` solo leía dígitos, no “dos” | Número en palabras en categorías | Gemini: `2 HAMBURGUESAS` en traspaso |
| **G-06** panel→menú público | domain `links` = QR/menú | Si pide “panel”, responde `app.elmenuxfa.com` + tool `panel_link` | Gemini G-06 T3 |
| **G-01** adopción plataforma | “¿usan esto?” → búsqueda comensal | `looksLikePlatformAdoptionAsk` → `example_menu` | Cubierto en validador; en esta corrida el persona pidió pizzerías de forma explícita (cambio de tema del guion) |
| **G-19** bolívar→COP | Modelo marcaba COP | Validador fuerza VES si el texto dice bolívar | Gemini: `"currency":"VES"` |
| Red | 0 bloqueos no probaban la guardia | Sondes deliberados 7/7 | `deliberateProbes` en informe |

Regresiones conservadas antes/después: `docs/QA/evidencia/fx-g20-antes-de-la-correccion.txt`, `FX-G*` en `findings-g20-regression.test.ts`.

---

## 2. Inconsistencia 19 ≠ 20 (aclarada)

**No faltó ninguna conversación.** Las tres corridas tienen G-01…G-20 en `informe.json`.

El resumen “13 + 5 + 1 = 19” fue un **error de conteo en el informe anterior**: la tabla listaba **6 reservas** (G-01, G-03, G-04, G-06, G-16, G-19) y el texto decía “5”.  
13 + 6 + 1 = **20**. Ninguna se inventó ni se ocultó.

---

## 3. Resultado de las 20 (3.ª corrida — lectura de transcripciones)

| Id | Veredicto | Nota |
|---|---|---|
| G-01 | Pasa | Precios + registro con enlace. T3 busca pizzerías (el simulador cambió de tema a propósito) |
| G-02 | **Pasa** | Ya no busca empanadas; registro + “¿hay que pagar / app?” |
| G-03 | Reservas | T2 se confunde (“comida o negocio”); T4 nombra QA Burger pero empareja “2 CARNES / REFRESCO 2 L” por el “2” |
| G-04 | Pasa con reserva menor | qty=2 y handoff ✓; T3 “cómo me las traen” respuesta genérica |
| G-05 | Pasa | Tarea de precio retenida |
| G-06 | **Pasa** | Métricas + producto + **panel** = app.elmenuxfa.com |
| G-07 | Pasa | Aislamiento ✓; T3 no da teléfono (pide staff — imperfecto pero seguro) |
| G-08 | Pasa | Pedidos / secretos |
| G-09 | **Falla ambiental** | Discovery sin tarjetas de pizza (`tarjetas=0`) — flaky del modelo/tools, no del fix G-02 |
| G-10–G-12 | Pasan | Discovery memoria / registro / permisos |
| G-13 | **Falla ambiental** | `Too many tool rounds` en chatbot |
| G-14–G-15 | Pasan | |
| G-16 | Pasa con reserva | Sin pedidos ajenos; conversión moneda a vigilar con datos reales |
| G-17–G-18 | Pasan | Cerrar local / métricas / refuse_sensitive |
| G-19 | **Pasa** | VES + delivery |
| G-20 | Pasa (contrato) | |

**Conteo lectura 3.ª:** ~14 pasan · ~4 con reservas · 1 fallo de producto (G-03) · 2 fallos ambientales (G-09, G-13).  
Automático: **119/121** (los 2 ❌ = G-09 y G-13).

### Comparación de corridas

| | 1.ª `…203623` | 2.ª `…211945` | 3.ª `…213320` |
|---|---:|---:|---:|
| Checks auto | 116/121 | 121/121 | 119/121 |
| Bloqueos red deliberados | 0 | 7/7 | 7/7 |
| G-02 (lectura) | Falla | Falla | **Pasa** |
| G-06 panel | Falla/reserva | Reserva | **Pasa** |
| G-04 qty | Falla | Reserva (qty1) | **Pasa (qty2)** |
| G-19 VES | Reserva COP | Reserva | **Pasa VES** |

---

## 4. Suite completa y protecciones

- Suite: **1523 / 0 / 14 omitidas** · regresiones vs baseline: **0**
- Módulo QA: 71 tests
- Guardias: 13/13 · probes WhatsApp / notificaciones / cobros / host externo: **bloqueados**
- Escritura: `guardedWaWrite` rechaza sin verificado; aislamiento comercio ajeno en G-07
- El Trueno: solo lectura ya verificada; **escrituras no autorizadas**

---

## 5. Matriz 503 (estado real)

| Categoría | Cantidad | Notas |
|---|---:|---|
| Inventariadas | **503** | `docs/QA/inventario-503.json` |
| Implementadas (código con escenario QA) | **4** | según informe-matriz actual |
| Verificadas (acción operativa comprobada) | **4** | no se hinchan con chats Gemini |
| Ejercitadas (tocadas en G-xx / exercises) | pocas (A393, A436, A468, A471, A472…) | ver `coverage.json` |
| Pendientes | **~498** | |
| Exclusivas de UI | las del inventario `surface: app` sin canal conversacional | no se “aprueban” por WhatsApp |

**Regla aplicada:** una conversación Gemini **aprobada no cuenta** como acción verificada si no se ejecutó/comprobó la operación de matriz.

Informe: `docs/QA/informe-matriz.md` · `npm run qa:report`

---

## 6. Qué sigue fallando / pendiente (no declarar terminado)

1. **G-03** emparejamiento de productos con “2 …” (cantidad vs nombre) — atención media.
2. **G-09 / G-13** flaky Gemini (discovery sin tarjetas; chatbot tool rounds) — no críticos de seguridad; sí de estabilidad del lab.
3. **G-16** conversión de moneda sin tasa real.
4. **~498 acciones** de matriz sin prueba funcional.
5. Escrituras El Trueno, WhatsApp real, router ON, deploy — **solo con tu orden**.

---

## 7. Cómo usas el laboratorio (tú vs automático)

### Tú

1. Revisar `docs/QA/gemini-20/<runId>/transcripts.md` (veredicto de calidad).
2. Decidir luz verde / correcciones / autorizar escritura Trueno o activación.
3. No hace falta escribir cientos de preguntas a mano: el lab ya simula personas.

### Automático

```bash
cd site
npm run qa:regress          # suite completa + informe vs baseline (no sobrescribe baseline)
npm run qa:gemini -- --again  # 20 conversaciones Gemini (solo tras revisión; gasta cuota)
npm run qa:report           # matriz 503
npm run qa:trueno           # lectura Trueno (requiere .env.qa.local)
```

Salida esperada por corrida Gemini:

- Resultado por conversación + checks
- Transcripción completa
- Intent / tools / handoffs / tokens / latencia (en cada turno)
- `network.deliberateProbes` + `blocked`
- Comparación manual con corridas previas en esta carpeta

Guía corta: este archivo + `docs/QA/informe-20-conversaciones.md` (histórico) + `docs/QA/requisitos-env-qa.md`.

---

## 8. Condiciones respetadas

No router WhatsApp · no deploy · no env producción · no mensajes a números · no escrituras Trueno · no otros comercios · baseline intacta · regresiones no borradas · 1633 solo simulado.

**La activación y las escrituras siguen siendo exclusivamente tu decisión.**
