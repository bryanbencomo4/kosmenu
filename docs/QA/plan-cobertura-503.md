# FASE F — Plan de cobertura funcional (503 acciones)

Generado: 2026-11-28T00:26:12.618Z · **Actualizado cierre FASE G:** 2026-11-27  
Fuente: docs/QA/inventario-503.json + site/tests/qa-matrix/area-map.json + docs/QA/informe-fase-g-cierre.md.

## Cifras

| Clasificación | Cantidad | Significado |
|---|---:|---|
| inventariadas | 503 | Matriz permanente |
| bot_capability | 55 | El asistente debe ejecutar/responder con datos reales |
| guided | 213 | Orientar paso a paso sin afirmar ejecución |
| redirect | 52 | Handoff a otra superficie con contexto |
| web_only | 45 | Función web: el bot guía, no ejecuta |
| ui_only | 138 | Micro-UI; prueba Flutter/web, no Gemini |
| verificadas objetivas (H6-B aprobada) | **52** | +H6-B A247,A248,A264,A273,A277,A280 (`ok_h6b_*`); A473 H6-A |
| BL-G2/G3 | implementadas/ejercitadas | Autocarrito dry-run E2E; continuidad appendix+Gemini (sin IDs nuevas) |
| pendientes funcionales | ~451 | |

**Importante:** existir en la web ≠ estar disponible en el bot. WhatsApp central no absorbe todo: discovery, commerce_chatbot y business conservan roles.

## Prioridades de entrega (módulos)

| P | Módulo | Acciones | bot | guided | redirect | web_only | ui_only | Áreas |
|---:|---|---:|---:|---:|---:|---:|---:|---|
| 1 | Consumidor conversacional (wa_master + discovery + chatbot) | 52 | 8 | 0 | 0 | 0 | 44 | Chatbot del restaurante; Asistente descubrimiento /asistente; WhatsApp Master (central) |
| 2 | Consumidor menú/carrito/checkout | 76 | 0 | 0 | 32 | 0 | 44 | Menú público · home; Catálogo / carrito; Checkout |
| 3 | Consumidor satellite (landing, tracking, legal) | 71 | 0 | 2 | 12 | 24 | 33 | Landing / directorio; Seguimiento de pedidos; Enlaces cortos; Invite repartidor; App Android; Legal |
| 4 | Prospectos / registro comercial | 21 | 2 | 11 | 8 | 0 | 0 | Marketing / navegación; Kit Portamenú /kit; Asistente en host business |
| 5 | Comerciante: asistente + productos/categorías | 83 | 40 | 43 | 0 | 0 | 0 | Productos; Categorías; Asistente de negocio (chat) |
| 6 | Comerciante: pedidos/horarios/delivery | 47 | 5 | 42 | 0 | 0 | 0 | Horarios; Pedidos; Delivery (tarifas) |
| 7 | Comerciante: pagos/staff/tasas | 22 | 0 | 22 | 0 | 0 | 0 | Tasas / cobros; Métodos de pago; Staff / usuarios |
| 8 | Auth / sesión | 11 | 0 | 0 | 0 | 11 | 0 | Auth / sesión |
| 9 | Resto app | 120 | 0 | 93 | 0 | 10 | 17 | Navegación / shell; Inicio / onboarding; Negocio (perfil); Branding / apariencia; Operación / WhatsApp; Menú digital / QR; Clientes; Estadísticas; Herramientas de venta; Cuenta; Plan / facturación; Notificaciones; Conversaciones (supervisión) |

## Entrega 1 (FASE G) — recorrido consumidor

Capacidades objetivo (asistentes: **wa_master** + **discovery** + **commerce_chatbot**):

1. Buscar por ubicación / categoría
2. Consultar restaurantes y menús reales
3. Productos, precios, cantidades, variantes
4. Conservar restaurante + ítems
5. Handoff al chatbot del comercio con contexto
6. Delivery real del comercio (sin inventar)
7. Continuar compra en el chatbot

**Nota de clasificación:** muchas filas de discovery/chatbot están marcadas `ui_only` en el area-map (chips, carrusel, lightbox). Eso es UI de superficie. La **capacidad conversacional** equivalente vive sobre todo en **A468–A474** (`bot_capability` / wa_master) y en el cerebro/tools de discovery+chatbot. No confundir “el botón existe en web” con “el bot ya lo resuelve”.

| ID | Acción | Asistente | Canal | expected | Estado cierre G | Prueba |
|---|---|---|---|---|---|---|
| A468 | Buscar comida / directorio / delivery por WA central | wa_master | whatsapp | bot_capability | **verificada** (det) | `G-CONSUMER` + `G-A468-474` |
| A469 | Compartir ubicación o foto al bot central | wa_master | whatsapp | bot_capability | **verificada** (geo + image-turn) | `G-A468-474` |
| A470 | Recibir/abrir enlace menú /v/{slug} | wa_master | whatsapp | bot_capability | **verificada** | `G-A468-474` + E2E |
| A471 | Handoff web `h=` | wa_master → commerce | whatsapp→web | bot_capability | **verificada** E2E | `G-HANDOFF-E2E` |
| A472 | Canjear código handoff | commerce_chatbot | web_commerce | bot_capability | **verificada** API redeem + SEC | `G-HANDOFF-E2E` + `G-HANDOFF-SEC` |
| A473 | Enlaces cortos pedido / calificación / repetición | wa_master / web `/o/[code]` | whatsapp→web | bot_capability | **pendiente** (web existe; WA no emite en discovery) | `G-A468-474` |
| A474 | Delivery hasta mi ubicación (tarifa real) | wa_master | whatsapp | bot_capability | **verificada** | `G-CONSUMER` + `G-A468-474` |

**Gemini real (no cuenta como verificación de acción):** `G-HANDOFF-GEMINI` → `docs/QA/gemini-handoff/qa-g-handoff-20261127213201/transcripts.md`.
| A420/A429 | Búsqueda / zona en discovery | discovery | web_consumer | ui_only→capacidad bot | G-09 cerrado; ampliar cobertura | Gemini G-09 + FX-G09b |
| A408/A414 | Agregar/confirmar carrito en chatbot | commerce_chatbot | web_commerce | ui_only→capacidad bot | propose_add + confirm UI | Gemini G-13 |
| A361 | Avanzar / retroceder pasos del checkout | commerce_chatbot | web_commerce | redirect | checkout = redirect a web; no forzar WA | harness checkout (posterior) |
| A362 | Cerrar el checkout | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A363 | Editar cantidades del pedido (paso Pedido) | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A364 | Escribir nombre completo | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A365 | Borrar nombre del campo | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A366 | Ingresar WhatsApp (selector de país) | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A367 | Ingresar número de mesa y contacto (modo asistido/mesa) | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A368 | Activar / desactivar “Retirar en tienda” (pickup vs delivery) | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A369 | Abrir el selector de punto en el mapa | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A370 | Mover el pin de entrega | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A371 | Usar “Mi ubicación” (GPS) | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A372 | Buscar dirección / pegar enlace de Maps | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A373 | Cambiar capa del mapa (Mapa / Satélite) | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A374 | Confirmar el punto de entrega | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A375 | Escribir dirección / referencia / instrucciones | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A376 | Elegir sugerencias de notas de delivery guardadas | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A377 | Escribir notas del pedido | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A378 | Elegir moneda de pago | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A379 | Seleccionar método de pago | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A380 | Copiar campos del método de pago | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A381 | Indicar con cuánto paga en efectivo y ver cambio | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A382 | Usar sugerencias de billetes de efectivo | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A383 | Subir comprobante desde galería | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A384 | Tomar foto del comprobante con la cámara | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A385 | Previsualizar / quitar comprobantes | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A386 | Añadir otro comprobante (hasta 3) | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A387 | Escribir referencia de pago | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A388 | Activar o desactivar resumen por correo | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A389 | Escribir correo si quiere resumen | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A390 | Revisar resumen final del pedido | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A391 | Confirmar / enviar el pedido | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A392 | Elegir “Pagar ahora” o “Pagar después” (asistido) | commerce_chatbot | web_commerce | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A437 | Abrir recibo / estado del pedido (polling en vivo) | wa_master | whatsapp | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A438 | Ver resumen, totales, notas, contacto y repartidor | wa_master | whatsapp | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A439 | Ir al menú del comercio desde el recibo | wa_master | whatsapp | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A440 | Calificar el servicio (1–5 estrellas) | wa_master | whatsapp | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A441 | Cambiar / actualizar calificación | wa_master | whatsapp | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A442 | Cancelar edición de calificación | wa_master | whatsapp | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A443 | Cancelar el pedido (antes de aceptación) con motivo | wa_master | whatsapp | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| A444 | Confirmar cancelación o seguir con el pedido | wa_master | whatsapp | redirect | handoff_con_contexto | escenario G/FX + fixture QA |
| … | +14 más en CSV | | | | | |

## Dependencias técnicas transversales

- Identidad verificada vs teléfono (no admin por WA sin sesión)
- Memoria/contexto compartido en handoffs (items, slug, hint)
- Directorio + menú público como única fuente de verdad de precios
- Confirmación UI para escrituras (business)
- Límites WhatsApp API (sin UI rica → redirect a web)

## Orden FASE H (siguientes módulos)

1. Prospectos y registro (P4)
2. Gestión admin comerciante vía business assistant (P5)
3. Productos y categorías (P5)
4. Inventario / disponibilidad
5. Pedidos (P6)
6. Horarios y configuración (P6)
7. Pagos y entrega (P6–P7)
8. Personal y permisos (P7)
9. Resto inventario (P8–P10, muchas ui_only)

## CSV completo

Ver docs/QA/plan-cobertura-503.csv (una fila por acción).

Clasificación expected = hipótesis de diseño del area-map (pendiente de validación Bitech), no un resultado de prueba.