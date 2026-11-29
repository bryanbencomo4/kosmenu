# FASE H — Inicio (alcance y entregas)

**Autorizada:** 2026-11-27 (cierre G aprobado por Bitech).  
**Regla 11:** sin WhatsApp real, sin deploy, sin env de producción, sin escrituras a Trueno ni otros comercios reales. Solo fixtures QA + pruebas internas.

## Principios (no negociables)

1. **Módulos completos** — un módulo se entrega con capacidad + pruebas det + (cuando aporte) Gemini acotado + fila(s) de la matriz 503 actualizadas. Nada de parches sueltos entre áreas.
2. **Cuatro asistentes, roles fijos**
   - **wa_master** — recepción / guía / directorio / handoff; **no** escribe datos de negocio ni absorbe checkout/admin.
   - **discovery** — búsqueda y exploración web del consumidor.
   - **commerce_chatbot** — pedido del local (menú, carrito, checkout en su superficie).
   - **business** — operación del comerciante autenticado (productos, pedidos, config).
3. **WhatsApp central ≠ especialistas** — si la acción es del panel/negocio, wa_master **guía o redirige con contexto**; no la ejecuta.
4. **Progreso = implementada + ejercitada + verificada** (evidencia objetiva). Gemini real no hincha el contador de verificadas.
5. Backlog G (`backlog-post-g.md`) se conserva; no se pierde en H.

## Módulos de entrega (orden)

| # | Módulo | Acciones plan | Asistente(s) | Entrega funcional (qué debe poder hacer el usuario) |
|---:|---|---:|---|---|
| **H1** | Prospectos / registro comercial | 21 (P4) | wa_master (guided/redirect) → web; business solo tras auth | Entender el producto, precios/plan, **enlace oficial de registro**, panel/login, kit Portamenú (enlace), soporte; **sin** completar checkout del kit por WA (redirect). Puerta a A502/A503 (abrir / chatear business) como puente a H2. |
| **H2** | Comerciante: asistente + productos/categorías | 83 (P5) | **business** (+ wa_master solo handoff con contexto) | Ver menú/horarios; proponer precio, disponibilidad, crear/editar/borrar producto y categoría **con confirmación**; NLU + validadores; **sin** writes a comercios reales (fixtures / dry-run). |
| **H3** | Pedidos / horarios / delivery (comerciante) | 47 (P6) | business | Consultar pedidos, cambiar estado (propuesta+confirm), horarios, tarifas delivery — fixtures. |
| **H4** | Pagos / staff / tasas | 22 (P7) | business (guided/propuesta) | Orientar tasas, métodos de pago, staff; writes solo con confirmación y fixture. |
| **H5** | Auth / sesión (web_only) | 11 (P8) | business host | **Cerrada y aprobada** (2026-11-27): 4 estados sintéticos, gates H2–H4, next= seguro; ver `informe-fase-h5-cierre.md`. |
| **H6** | Resto inventario (cola) | ~451 pend. | mixto | H6-A/H6-B **aprobadas** · H6-C (media A250/A265/A266) solo con plan+OK explícitos. |

**Backlog G en paralelo (cuando no rompa el módulo activo):** BL-G1 A473 · BL-G2 auto-carrito · BL-G3 continuidad.

## Entrega H1 (primera, este ciclo) — criterios de hecho

Capacidades a demostrar con fixtures (prospecto sintético `584129000001`):

| Capacidad | IDs orientativos | Resultado esperado | Asistente |
|---|---|---|---|
| Explicar qué es / para qué sirve | A483–A489 (guided) | Texto + enlaces oficiales (landing, registro, kit, panel) | wa_master |
| Registro con enlace canónico | A484 | Siempre `businessRegisterUrl` oficial; nunca URL inventada | wa_master |
| Precios / plan (lectura) | (prospect flow) | No afirma alta hecha; guía a registro | wa_master |
| Kit Portamenú | A488, A493–A501 | Enlace `/kit`; datos del kit = redirect web | wa_master → web |
| No confundir prospecto con comensal | — | Typos de “quiero vender” ≠ pedir ubicación de comida | wa_master |
| Puente al asistente de negocio | A502–A503 | Handoff `business_assistant` con contexto cuando hay identidad de dueño; prospecto sin comercios → registro, no panel admin | wa_master / business |

**Pruebas H1**

- Deterministas: escenario `H1-PROSPECT` (suite qa-matrix).
- Gemini real acotado: 2–3 conversaciones prospecto (typos, cambio de tema, pedir registro) — `QA_GEMINI_H1=1`, sin WhatsApp.
- Matriz 503: actualizar `veredicto` solo con evidencia det.

**Fuera de H1:** escrituras de productos, pedidos reales, activación router, A473 emisión WA.

## Medición

| Métrica | Al inicio H | Tras arranque H1 (2026-11-27) |
|---|---:|---:|
| Verificadas A468–A474 (G) | 6 | 6 (sin regresión) |
| Verificadas nuevas H1 | 0 | **7** — A483, A484, A485, A487, A488, A491, A492 (`H1-PROSPECT`) |
| A502–A503 | — | ejercitadas (puente sin admin); verificación plena en H2 |
| A473 / kit checkout web A494–A501 | pendiente | pendiente (redirect a `/kit` OK; checkout kit = web) |
| Total verificadas objetivas (G…H6-B) | 6 | **52** CSV (H6-B +6 aprobadas: A247,A248,A264,A273,A277,A280) |

Prueba det: `site/tests/qa-matrix/h1-prospect.test.ts`.  
Gemini H1: **PASS** · `docs/QA/gemini-h1/qa-h1-gemini-20261127215608` · cierre: `docs/QA/informe-fase-h1-cierre.md`.

## Restricciones operativas

- Fixtures / memoria / dry-run; **nunca** Trueno ni comercios reales.
- Confirmación UI / propuesta antes de cualquier write en business (H2+).
- Fallo de modelo → comportamiento anterior (fail closed).
