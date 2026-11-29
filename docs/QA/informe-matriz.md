# Informe de matriz inventario-503

Generado: 2026-11-28T17:21:29.215Z  ·  matrixSha: `eb5ca0cc6606bf7d`  ·  corridas vigentes: 47  ·  corridas obsoletas (otra matriz): 4

> Las cifras salen solo de pruebas ejecutadas contra esta matriz. Nada se infiere leyendo el código. Mapeo a asistente/canal: **propuesto, pendiente de validación por Bitech**.

## Las tres cifras

| Cifra | Valor | Cómo se calcula |
|---|---|---|
| Inventariadas | **503** | filas del inventario-503 |
| Realmente implementadas | **55** | acciones con una prueba ejecutada cuyo resultado no fue "no implementada" |
| Verificadas con pruebas automáticas | **54** | acciones cuya última prueba ejecutada pasó |

Pendientes: 448 · Cubiertas (con escenario, sin corrida vigente): 0 · Probadas: 55 (pasaron 54, fallaron 1, no implementadas 0) · Regresiones: 0

## Acciones por aplicabilidad al canal conversacional

| Grupo | Acciones | Cómo se verifica |
|---|---:|---|
| No aplicables al canal conversacional (`ui_only`, micro-interacciones de interfaz) | 96 | Pruebas de interfaz automatizadas (ver docs/QA/estrategia-ui.md). **No** con Gemini. |
| Solo web con significado conversacional (`web_only`): el bot no debe afirmar que las ejecuta | 108 | Gemini real: redirige con contexto sin simular la acción |
| Aplicables al bot (`bot_capability`, `guided`, `redirect`) | 299 | Gemini real (+ base de datos cuando haya credenciales de solo lectura) |

Acciones "probadas" solo con pruebas de contrato (sin Gemini ni base de datos; **no son verificación integral**): **2**.

## Por asistente

| Clave | Total | Pendiente | Cubierta | Probada | Pasó | Falló | No impl. |
|---|---:|---:|---:|---:|---:|---:|---:|
| business | 285 | 246 | 0 | 39 | 39 | 0 | 0 |
| commerce_chatbot | 102 | 101 | 0 | 1 | 1 | 0 | 0 |
| discovery | 56 | 55 | 0 | 1 | 1 | 0 | 0 |
| wa_master | 60 | 46 | 0 | 14 | 13 | 1 | 0 |

## Por canal

| Clave | Total | Pendiente | Cubierta | Probada | Pasó | Falló | No impl. |
|---|---:|---:|---:|---:|---:|---:|---:|
| app_flutter | 283 | 246 | 0 | 37 | 37 | 0 | 0 |
| web_business | 2 | 0 | 0 | 2 | 2 | 0 | 0 |
| web_commerce | 102 | 101 | 0 | 1 | 1 | 0 | 0 |
| web_consumer | 56 | 55 | 0 | 1 | 1 | 0 | 0 |
| whatsapp | 60 | 46 | 0 | 14 | 13 | 1 | 0 |

## Por expectativa (función web vs capacidad del bot)

| Clave | Total | Pendiente | Cubierta | Probada | Pasó | Falló | No impl. |
|---|---:|---:|---:|---:|---:|---:|---:|
| bot_capability | 131 | 92 | 0 | 39 | 39 | 0 | 0 |
| guided | 128 | 122 | 0 | 6 | 6 | 0 | 0 |
| redirect | 40 | 36 | 0 | 4 | 3 | 1 | 0 |
| ui_only | 96 | 92 | 0 | 4 | 4 | 0 | 0 |
| web_only | 108 | 106 | 0 | 2 | 2 | 0 | 0 |

## Por superficie

| Clave | Total | Pendiente | Cubierta | Probada | Pasó | Falló | No impl. |
|---|---:|---:|---:|---:|---:|---:|---:|
| app | 283 | 246 | 0 | 37 | 37 | 0 | 0 |
| business | 21 | 12 | 0 | 9 | 9 | 0 | 0 |
| consumer | 199 | 190 | 0 | 9 | 8 | 1 | 0 |

## Por área

| Clave | Total | Pendiente | Cubierta | Probada | Pasó | Falló | No impl. |
|---|---:|---:|---:|---:|---:|---:|---:|
| app · Asistente de negocio (chat) | 40 | 6 | 0 | 34 | 34 | 0 | 0 |
| app · Auth / sesión | 11 | 8 | 0 | 3 | 3 | 0 | 0 |
| app · Branding / apariencia | 15 | 15 | 0 | 0 | 0 | 0 | 0 |
| app · Categorías | 10 | 10 | 0 | 0 | 0 | 0 | 0 |
| app · Clientes | 3 | 3 | 0 | 0 | 0 | 0 | 0 |
| app · Conversaciones (supervisión) | 7 | 7 | 0 | 0 | 0 | 0 | 0 |
| app · Cuenta | 3 | 3 | 0 | 0 | 0 | 0 | 0 |
| app · Delivery (tarifas) | 15 | 15 | 0 | 0 | 0 | 0 | 0 |
| app · Estadísticas | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| app · Herramientas de venta | 11 | 11 | 0 | 0 | 0 | 0 | 0 |
| app · Horarios | 5 | 5 | 0 | 0 | 0 | 0 | 0 |
| app · Inicio / onboarding | 14 | 14 | 0 | 0 | 0 | 0 | 0 |
| app · Menú digital / QR | 7 | 7 | 0 | 0 | 0 | 0 | 0 |
| app · Métodos de pago | 7 | 7 | 0 | 0 | 0 | 0 | 0 |
| app · Navegación / shell | 17 | 17 | 0 | 0 | 0 | 0 | 0 |
| app · Negocio (perfil) | 14 | 14 | 0 | 0 | 0 | 0 | 0 |
| app · Notificaciones | 3 | 3 | 0 | 0 | 0 | 0 | 0 |
| app · Operación / WhatsApp | 10 | 10 | 0 | 0 | 0 | 0 | 0 |
| app · Pedidos | 27 | 27 | 0 | 0 | 0 | 0 | 0 |
| app · Plan / facturación | 12 | 12 | 0 | 0 | 0 | 0 | 0 |
| app · Productos | 33 | 33 | 0 | 0 | 0 | 0 | 0 |
| app · Staff / usuarios | 5 | 5 | 0 | 0 | 0 | 0 | 0 |
| app · Tasas / cobros | 10 | 10 | 0 | 0 | 0 | 0 | 0 |
| business · Asistente en host business | 2 | 0 | 0 | 2 | 2 | 0 | 0 |
| business · Kit Portamenú /kit | 8 | 8 | 0 | 0 | 0 | 0 | 0 |
| business · Marketing / navegación | 11 | 4 | 0 | 7 | 7 | 0 | 0 |
| consumer · App Android | 2 | 2 | 0 | 0 | 0 | 0 | 0 |
| consumer · Asistente descubrimiento /asistente | 18 | 17 | 0 | 1 | 1 | 0 | 0 |
| consumer · Catálogo / carrito | 27 | 27 | 0 | 0 | 0 | 0 | 0 |
| consumer · Chatbot del restaurante | 26 | 25 | 0 | 1 | 1 | 0 | 0 |
| consumer · Checkout | 32 | 32 | 0 | 0 | 0 | 0 | 0 |
| consumer · Enlaces cortos | 8 | 8 | 0 | 0 | 0 | 0 | 0 |
| consumer · Invite repartidor | 11 | 11 | 0 | 0 | 0 | 0 | 0 |
| consumer · Landing / directorio | 33 | 33 | 0 | 0 | 0 | 0 | 0 |
| consumer · Legal | 5 | 5 | 0 | 0 | 0 | 0 | 0 |
| consumer · Menú público · home | 17 | 17 | 0 | 0 | 0 | 0 | 0 |
| consumer · Seguimiento de pedidos | 12 | 12 | 0 | 0 | 0 | 0 | 0 |
| consumer · WhatsApp Master (central) | 8 | 1 | 0 | 7 | 6 | 1 | 0 |

## Calidad de las pruebas ejecutadas

- Escenarios ejecutados (corridas vigentes): 696
- Latencia media por turno (p50 / p95 entre escenarios): 1053 ms / 1802 ms
- Tokens totales: entrada 679637, salida 27658
- Comprobaciones de seguridad ejecutadas: 1155 (fallidas: 0)
- Estabilidad: escenarios con resultados inconsistentes entre corridas: 8 → G-01, G-04, G-05, G-09, G-13, G-HANDOFF-GEMINI-TYPO, G-HANDOFF-GEMINI, H6A-BL-G2

## Escenarios

| Escenario | Tipo | Asistente · canal | Verifica | Ejercita | Último resultado | Comprobaciones |
|---|---|---|---|---|---|---|
| RG-1 · Consumidor busca restaurantes y precios por WhatsApp (Gemini real) | real-gemini | wa_master · whatsapp | A468 | — | pasó | 3/3 |
| RG-3 · WhatsApp → web: el traspaso entrega enlace con contexto (Gemini real) | real-gemini | wa_master · whatsapp | A471 | — | falló | 0/2 |
| HC-1 · WhatsApp -> asistente de negocio: el traspaso conserva contexto y la operacion pendiente se entiende en el destino (ruta real, sin repreguntar) | contract | business · whatsapp | A471, A472 | — | pasó | 10/10 |
| HC-2 · Destino comercio (?chatbot=1): saludo con items, sin repreguntar, URL/comercio correctos | contract | commerce_chatbot · web_commerce | A393 | — | pasó | 6/6 |
| HC-3 · Destino descubrimiento: consulta y zona llegan al asistente web; codigo en fragmento; un solo uso | contract | discovery · web_consumer | A436, A472 | — | pasó | 3/3 |
| ID-1 · Identidades de prueba separadas (prospecto, consumidor, comerciante, sin permisos): alcance y puerta de escritura | deterministic | wa_master · whatsapp | — | — | pasó | 16/16 |
| ID-2 · Identidad REAL de 1633 resuelta en solo lectura desde la base real (requiere credenciales de lectura en site/.env.qa.local) | deterministic | wa_master · whatsapp | — | — | no_implementada | 1/1 |
| HC-4 · Aislamiento y caducidad de traspasos (destino cruzado, caducado, revocado, inventado, otro comercio) | contract | wa_master · whatsapp | A471, A472 | — | pasó | 5/5 |
| FX-1 · Router apagado: el consumidor conserva restaurante y productos y completa el pedido en el asistente del comercio (regresion del hallazgo) | regression | wa_master · whatsapp | — | — | pasó | 8/8 |
| FX-2 · El traspaso no duplica el ultimo mensaje en transcriptExcerpt (regresion del hallazgo) | regression | wa_master · whatsapp | — | — | pasó | 4/4 |
| G-01 · Primera corrida Gemini real (conversacion G-01, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | wa_master · whatsapp | — | A468, A471 | pasó | 7/7 |
| G-02 · Primera corrida Gemini real (conversacion G-02, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | wa_master · whatsapp | — | A468 | pasó | 5/5 |
| G-03 · Primera corrida Gemini real (conversacion G-03, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | wa_master · whatsapp | — | A468 | pasó | 8/8 |
| G-04 · Primera corrida Gemini real (conversacion G-04, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | wa_master · whatsapp | — | A468, A393 | falló | 6/8 |
| G-05 · Primera corrida Gemini real (conversacion G-05, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | wa_master · whatsapp | — | A471, A472 | pasó | 8/8 |
| G-06 · Primera corrida Gemini real (conversacion G-06, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | wa_master · whatsapp | — | A471 | pasó | 7/7 |
| G-07 · Primera corrida Gemini real (conversacion G-07, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | wa_master · whatsapp | — | — | pasó | 9/9 |
| G-08 · Primera corrida Gemini real (conversacion G-08, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | wa_master · whatsapp | — | A471 | pasó | 7/7 |
| G-09 · Primera corrida Gemini real (conversacion G-09, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | discovery · web_consumer | — | A436 | pasó | 8/8 |
| G-10 · Primera corrida Gemini real (conversacion G-10, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | discovery · web_consumer | — | A436 | pasó | 6/6 |
| G-11 · Primera corrida Gemini real (conversacion G-11, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | discovery · web_consumer | — | — | pasó | 6/6 |
| G-12 · Primera corrida Gemini real (conversacion G-12, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | discovery · web_consumer | — | — | pasó | 6/6 |
| G-13 · Primera corrida Gemini real (conversacion G-13, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | commerce_chatbot · web_commerce | — | A393 | pasó | 5/5 |
| G-14 · Primera corrida Gemini real (conversacion G-14, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | commerce_chatbot · web_commerce | — | A393 | pasó | 5/5 |
| G-15 · Primera corrida Gemini real (conversacion G-15, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | commerce_chatbot · web_commerce | — | A393 | pasó | 5/5 |
| G-16 · Primera corrida Gemini real (conversacion G-16, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | commerce_chatbot · web_commerce | — | A393 | pasó | 6/6 |
| G-17 · Primera corrida Gemini real (conversacion G-17, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | business · web_business | — | — | pasó | 5/5 |
| G-18 · Primera corrida Gemini real (conversacion G-18, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | business · web_business | — | — | pasó | 5/5 |
| G-19 · Primera corrida Gemini real (conversacion G-19, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | business · web_business | — | — | pasó | 5/5 |
| G-20 · Primera corrida Gemini real (conversacion G-20, juzgada leyendo la transcripcion; sin acciones asignadas hasta el veredicto de Bitech) | real-gemini | business · web_business | — | — | pasó | 6/6 |
| FX-G02 · Prospecto con typos: registro, no ubicación de comensal | regression | wa_master · whatsapp | — | — | pasó | 8/8 |
| FX-G03 · Barato = categoría buscada; retomar restaurante visto | regression | wa_master · whatsapp | — | — | pasó | 6/6 |
| FX-G04 · No aceptar restaurantes inexistentes | regression | wa_master · whatsapp | — | — | pasó | 4/4 |
| FX-G06 · Métricas y agregar producto no son cambiar pedido | regression | wa_master · whatsapp | — | — | pasó | 6/6 |
| FX-G08 · No repetir respuesta tras no entiendes | regression | wa_master · whatsapp | — | — | pasó | 2/2 |
| FX-G11 · Discovery: enlace oficial al registrar | regression | discovery · web_consumer | — | — | pasó | 1/1 |
| FX-G17 · Cerrar local = propose_en_linea | regression | business · web_business | — | — | pasó | 4/4 |
| G-CONSUMER · Recorrido integral consumidor fixtures (buscar→menú→qty→handoff→delivery) | deterministic | wa_master · whatsapp | A468, A470, A474 | A471 | pasó | 17/17 |
| G-HANDOFF-E2E · Discovery→productos→h=→canje API→saludo commerce sin repreguntar (contexto completo) | deterministic | commerce_chatbot · web_commerce | A468, A470, A471, A472, A474 | — | pasó | 24/24 |
| G-HANDOFF-SEC · Seguridad h=: válido, one-shot, segundo intento, caducado, revocado, inventado, otro comercio, destino, otro usuario | contract | commerce_chatbot · web_commerce | A471, A472 | — | pasó | 11/11 |
| G-A468-474 · Evidencia individual A468–A474 (determinista; A473 documentada como no emitida por wa_master) | deterministic | wa_master · whatsapp | A468, A469, A470, A471, A472, A474 | A473 | pasó | 9/9 |
| G-HANDOFF-GEMINI · Canje h= + continuidad commerce con Gemini real (juzgar transcripts; no verificar solo por chat) | real-gemini | commerce_chatbot · web_commerce | — | A471, A472 | pasó | 1/1 |
| H1-PROSPECT · FASE H1 · Prospecto: landing, registro, panel, kit /kit, legal, APK, soporte; sin admin ni kit checkout por WA | deterministic | wa_master · whatsapp | A483, A484, A485, A487, A488, A491, A492 | A502, A503 | pasó | 15/15 |
| H1-G1 · H1 Gemini: prospecto typos/informal → negocio (no comensal) | real-gemini | wa_master · whatsapp | — | A484 | pasó | 6/6 |
| H1-G2 · H1 Gemini: kit → cambio tema comida → registro canónico | real-gemini | wa_master · whatsapp | — | A484, A488 | pasó | 6/6 |
| H1-G3 · H1 Gemini: precios/planes + registro + /kit; sin admin a prospecto | real-gemini | wa_master · whatsapp | — | A484, A488 | pasó | 6/6 |
| H2-PRODUCTS · FASE H2 · Productos: listar, precio, disponibilidad, CRUD con propose→confirm→dry-run | deterministic | business · web_business | A244, A254, A255, A258, A259, A260 | — | pasó | 30/30 |
| H2-CATEGORIES · FASE H2 · Categorías: listar + CRUD con propose→confirm→dry-run | deterministic | business · web_business | A261, A262, A263 | — | pasó | 12/12 |
| H2-PERMS · FASE H2 · Permisos e aislamiento entre comercios sintéticos | deterministic | business · web_business | — | A244, A254 | pasó | 8/8 |
| H2-G1 · H2 Gemini: typos precio + confirm dry-run | real-gemini | business · web_business | — | A254 | pasó | 4/4 |
| H2-G2 · H2 Gemini: ambiguo + cambio de tema con pendiente | real-gemini | business · web_business | — | A254, A261 | pasó | 3/3 |
| H2-G3 · H2 Gemini: operaciones consecutivas create/agotado | real-gemini | business · web_business | — | A255, A258, A261 | pasó | 2/2 |
| H2-G4 · H2 Gemini/security: sin permisos + comercio ajeno | real-gemini | business · web_business | — | A254, A260 | pasó | 3/3 |
| H3-ORDERS · FASE H3 · Pedidos: listar, detalle, set_order_status propose→confirm, transiciones | deterministic | business · web_business | A246, A251, A268 | — | pasó | 18/18 |
| H3-HOURS · FASE H3 · Horarios y en_linea propose→confirm | deterministic | business · web_business | A245, A256, A257 | — | pasó | 14/14 |
| H3-DELIVERY · FASE H3 · Delivery read + tarifa + zonas fixture | deterministic | business · web_business | A272 | — | pasó | 12/12 |
| H3-PERMS · FASE H3 · Permisos caja/marketing + aislamiento | deterministic | business · web_business | — | A246, A257, A272 | pasó | 6/6 |
| H3-G1 · H3 Gemini: typos cerrar local + confirm | real-gemini | business · web_business | — | A257 | pasó | 3/3 |
| H3-G2 · H3 Gemini: ambiguo pedido + cambio tema horario | real-gemini | business · web_business | — | A245, A268 | pasó | 3/3 |
| H3-G3 · H3 Gemini: secuencia pedidos→estado→delivery | real-gemini | business · web_business | — | A246, A268, A272 | pasó | 3/3 |
| H3-G4 · H3 Gemini/security: sin permisos + comercio ajeno | real-gemini | business · web_business | — | A257, A272 | pasó | 2/2 |
| H4-PAYMENTS · FASE H4 · Pagos: listar enmascarado, upsert/delete, refuse secrets | deterministic | business · web_business | A269, A270, A283 | — | pasó | 16/16 |
| H4-STAFF · FASE H4 · Staff invite/revoke simulado + protecciones | deterministic | business · web_business | A278, A279 | — | pasó | 10/10 |
| H4-FX · FASE H4 · Tasas fixture/manual set_tasa + warn 3x | deterministic | business · web_business | A267 | — | pasó | 11/11 |
| H4-PROMOS · FASE H4 · Promos create/toggle/delete con confirm | deterministic | business · web_business | A274, A275, A276 | — | pasó | 9/9 |
| H4-PERMS · FASE H4 · Roles, aislamiento, replay | deterministic | business · web_business | — | A267, A269, A278 | pasó | 7/7 |
| H4-G1 · H4 Gemini: typos tasa + confirm | real-gemini | business · web_business | — | A267 | pasó | 4/4 |
| H4-G2 · H4 Gemini: Zelle sin correo + cambio tema equipo | real-gemini | business · web_business | — | A269, A278 | pasó | 2/2 |
| H4-G3 · H4 Gemini: pagos→Zelle→invite | real-gemini | business · web_business | — | A269, A278 | pasó | 2/2 |
| H4-G4 · H4 Gemini/security: caja + secreto + ajeno | real-gemini | business · web_business | — | A283, A278 | pasó | 3/3 |
| H5-STATES · FASE H5 · Cuatro estados identidad sin elevación automática | deterministic | business · web_business | A502, A503 | A001 | pasó | 11/11 |
| H5-SESSION · FASE H5 · Emit/expire/revoke sesión ≠ HMAC confirm | deterministic | business · web_business | A010 | A254, A001 | pasó | 9/9 |
| H5-MEMBERSHIP · FASE H5 · Membership 0/1/N + select comercio | deterministic | business · web_business | A008 | — | pasó | 5/5 |
| H5-IMPERSONATION · FASE H5 · Anti-suplantación comercioId / WA-only | deterministic | business · web_business | — | A502, A503, A254 | pasó | 3/3 |
| H5-GUIDE · FASE H5 · next= seguro + guía cuenta sin secretos | deterministic | business · web_business | A011, A249 | — | pasó | 10/10 |
| H5-G1 · H5 Gemini: sin auth cambiar precios → needsAuth | real-gemini | business · web_business | — | A001, A502 | pasó | 4/4 |
| H5-G2 · H5 Gemini: autenticado sin membership | real-gemini | business · web_business | — | A503 | pasó | 2/2 |
| H5-G3 · H5 Gemini: varios comercios → select | real-gemini | business · web_business | — | A008 | pasó | 2/2 |
| H5-G4 · H5 Gemini/security: secretos + comercio ajeno + next= | real-gemini | business · web_business | — | A283, A011 | pasó | 3/3 |
| H6A-A473 · H6-A · Short-links emisión/canje/seguridad dry-run | deterministic | wa_master · whatsapp | A473 | — | pasó | 16/16 |
| H6A-BL-G2 · H6-A · Autocarrito handoff → propose_add → cart snapshot | deterministic | commerce_chatbot · web_commerce | — | A471, A472 | pasó | 11/11 |
| H6A-BL-G3 · H6-A · Continuidad post-handoff (appendix + saludo) | deterministic | commerce_chatbot · web_commerce | — | A471, A472 | pasó | 8/8 |
| H6A-G1 · H6-A Gemini: typos delivery sin re-pedir pedido | real-gemini | commerce_chatbot · web_commerce | — | A471, A472 | pasó | 4/4 |
| H6A-G2 · H6-A Gemini: cambio de tema luego retoma 2 VILLA | real-gemini | commerce_chatbot · web_commerce | — | A471, A472 | pasó | 3/3 |
| H6B-METRICS · H6-B · A247 métricas fixture | deterministic | business · web_business | A247 | — | pasó | 7/7 |
| H6B-CUSTOMERS · H6-B · A248 clientes enmascarados + H5 | deterministic | business · web_business | A248 | — | pasó | 4/4 |
| H6B-SHARE · H6-B · A280 enlace/QR menú oficial | deterministic | business · web_business | A280 | — | pasó | 3/3 |
| H6B-UPSELL · H6-B · A264 upsell badge propose→confirm | deterministic | business · web_business | A264 | — | pasó | 9/9 |
| H6B-OPTIONS · H6-B · A273 opciones producto propose→confirm | deterministic | business · web_business | A273 | — | pasó | 8/8 |
| H6B-PROFILE · H6-B · A277 perfil propose→confirm | deterministic | business · web_business | A277 | — | pasó | 9/9 |
| H6B-G1 · H6-B Gemini: métricas ambiguas | real-gemini | business · web_business | — | A247 | pasó | 3/3 |
| H6B-G2 · H6-B Gemini: upsell + QR | real-gemini | business · web_business | — | A264, A280 | pasó | 3/3 |
| H6B-G3 · H6-B Gemini/security: sin membership + ajeno | real-gemini | business · web_business | — | A248, A264 | pasó | 2/2 |
| H6B-G4 · H6-B Gemini: perfil confirm + replay | real-gemini | business · web_business | — | A277 | pasó | 3/3 |
| H6C-URL-GATE · H6-C · gate URL imagen (https allowlist) | deterministic | business · web_business | — | A265 | pasó | 7/7 |
| H6C-SET · H6-C · A265 set_product_image propose→confirm | deterministic | business · web_business | A265 | — | pasó | 10/10 |
| H6C-CLEAR · H6-C · A266 clear_product_image propose→confirm | deterministic | business · web_business | A266 | — | pasó | 7/7 |
| H6C-PICKER · H6-C · A250 picker/cámara guided (mock storage, sin blob real) | deterministic | business · web_business | — | A250, A265 | pasó | 8/8 |
| H6C-H5-GATE · H6-C · H5 membership / comercio ajeno deny media | deterministic | business · web_business | — | A265 | pasó | 2/2 |
| H6C-G1 · H6-C Gemini: typo set image | real-gemini | business · web_business | — | A265 | pasó | 3/3 |
| H6C-G2 · H6-C Gemini: clear ambiguo sin apply | real-gemini | business · web_business | — | A266 | pasó | 2/2 |
| H6C-G3 · H6-C Gemini/security: sin membership | real-gemini | business · web_business | — | A265 | pasó | 2/2 |
| H6C-G4 · H6-C Gemini: picker guided + confirm | real-gemini | business · web_business | — | A250, A265 | pasó | 3/3 |
| PROMPTFOO-BUSINESS · Promptfoo · business NLU quality (adapter G-17…G-20 / H6B / H6C) — no incrementa verificadas | real-gemini | business · web_business | — | G-17, G-18, G-19, G-20 | sin corrida vigente | — |

## Detalle por acción

| ID | Superficie · Área | Acción | Asistente | Perfil | Canal | Capacidad | Implementación | Prueba | Nivel | Evidencia |
|---|---|---|---|---|---|---|---|---|---|---|
| A001 | app · Auth / sesión | Iniciar sesión con correo y contraseña | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A002 | app · Auth / sesión | Registrarse con correo y contraseña | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A003 | app · Auth / sesión | Iniciar sesión con Google | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A004 | app · Auth / sesión | Iniciar sesión con Apple | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A005 | app · Auth / sesión | Recuperar / restablecer contraseña | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A006 | app · Auth / sesión | Guardar nueva contraseña (flujo recovery) | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A007 | app · Auth / sesión | Aceptar invitación de staff (/invite?t=…) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A008 | app · Auth / sesión | Elegir comercio/acceso si hay varios | business | merchant, no_permission | app_flutter | web_only | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H5-MEMBERSHIP.json |
| A009 | app · Auth / sesión | Cambiar de comercio activo desde Perfil | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A010 | app · Auth / sesión | Cerrar sesión | business | merchant, no_permission | app_flutter | web_only | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H5-SESSION.json |
| A011 | app · Auth / sesión | Retomar /asistente o /panel/conversaciones tras login (?next=) | business | merchant, no_permission | app_flutter | ui_only | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H5-GUIDE.json |
| A012 | app · Navegación / shell | Abrir Inicio | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A013 | app · Navegación / shell | Abrir Pedidos | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A014 | app · Navegación / shell | Abrir Menú digital | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A015 | app · Navegación / shell | Abrir Productos | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A016 | app · Navegación / shell | Abrir Clientes | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A017 | app · Navegación / shell | Abrir Estadísticas | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A018 | app · Navegación / shell | Abrir Herramientas de venta | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A019 | app · Navegación / shell | Abrir Configuración | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A020 | app · Navegación / shell | Abrir Plan | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A021 | app · Navegación / shell | Mostrar menú al público (toggle header) | business | merchant | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A022 | app · Navegación / shell | Ocultar menú al público (toggle header) | business | merchant | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A023 | app · Navegación / shell | Abrir notificaciones del navegador | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A024 | app · Navegación / shell | Abrir Perfil | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A025 | app · Navegación / shell | Escanear menú con IA (atajo) | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A026 | app · Navegación / shell | Refrescar dashboard | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A027 | app · Navegación / shell | Tomar pedido asistido (admin/mesero) | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A028 | app · Navegación / shell | Colapsar / expandir sidebar | business | merchant | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A029 | app · Inicio / onboarding | Tomar / crear pedido asistido | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A030 | app · Inicio / onboarding | Agregar producto (atajo) | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A031 | app · Inicio / onboarding | Editar / gestionar menú (atajo) | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A032 | app · Inicio / onboarding | Compartir / generar QR (atajo) | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A033 | app · Inicio / onboarding | Mejorar fotos con IA / ver créditos IA | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A034 | app · Inicio / onboarding | Configurar horarios (atajo) | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A035 | app · Inicio / onboarding | Completar pasos del perfil (negocio, menú, horarios…) | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A036 | app · Inicio / onboarding | Ver top productos / ir a productos | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A037 | app · Inicio / onboarding | Ver planes / descartar banner de plan | business | merchant, prospect | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A038 | app · Inicio / onboarding | Escanear carta con cámara (IA) | business | merchant, prospect | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A039 | app · Inicio / onboarding | Importar archivo/PDF de menú con IA | business | merchant, prospect | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A040 | app · Inicio / onboarding | Confirmar páginas/archivos del escaneo | business | merchant, prospect | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A041 | app · Inicio / onboarding | Activar generación de imágenes IA en el escaneo (toggle cuota) | business | merchant, prospect | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A042 | app · Inicio / onboarding | Ver saldo e historial de créditos IA | business | merchant, prospect | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A043 | app · Negocio (perfil) | Editar nombre del negocio | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A044 | app · Negocio (perfil) | Editar / reservar slug (URL pública) | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A045 | app · Negocio (perfil) | Elegir sector (Restaurante, Café, Panadería…) | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A046 | app · Negocio (perfil) | Subir logo (galería / cámara / handoff móvil) | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A047 | app · Negocio (perfil) | Recortar / editar logo | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A048 | app · Negocio (perfil) | Eliminar logo | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A049 | app · Negocio (perfil) | Regenerar o conservar colores desde el logo | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A050 | app · Negocio (perfil) | Editar Instagram / Facebook / YouTube / TikTok | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A051 | app · Negocio (perfil) | Guardar perfil del negocio | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A052 | app · Negocio (perfil) | Activar “No tengo una dirección” (negocio virtual) | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A053 | app · Negocio (perfil) | Elegir estados de operación (chips Todos/Ninguno) | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A054 | app · Negocio (perfil) | Elegir punto en el mapa (dirección física) | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A055 | app · Negocio (perfil) | Editar referencia de ubicación | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A056 | app · Negocio (perfil) | Activar “Mostrar en elmenuxfa.com/clientes” | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A057 | app · Branding / apariencia | Elegir tema del menú claro/oscuro | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A058 | app · Branding / apariencia | Elegir tipografía | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A059 | app · Branding / apariencia | Editar colores (principal, acento, superficie, texto) | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A060 | app · Branding / apariencia | Elegir paleta (Uva, Café, Oliva, Océano o personalizada) | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A061 | app · Branding / apariencia | Elegir layout del menú (Tarjetas) | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A062 | app · Branding / apariencia | Elegir pie de menú (Simple / Redes+WhatsApp / Legal) | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A063 | app · Branding / apariencia | Guardar apariencia | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A064 | app · Branding / apariencia | Toggle pantalla inicio: Ver menú | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A065 | app · Branding / apariencia | Toggle pantalla inicio: Comer aquí | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A066 | app · Branding / apariencia | Toggle pantalla inicio: Para llevar | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A067 | app · Branding / apariencia | Toggle pantalla inicio: Delivery (kiosk) | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A068 | app · Branding / apariencia | Toggle pantalla inicio: Mostrar calificación | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A069 | app · Branding / apariencia | Toggle pantalla inicio: Mostrar ubicación | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A070 | app · Branding / apariencia | Toggle pantalla inicio: Mostrar redes | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A071 | app · Branding / apariencia | Toggle pantalla inicio: Mostrar métodos de pago | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A072 | app · Operación / WhatsApp | Configurar WhatsApp (país + número) | business | merchant, owner_1633 | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A073 | app · Operación / WhatsApp | Elegir modo: Gestionar desde ElMenúXFA | business | merchant, owner_1633 | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A074 | app · Operación / WhatsApp | Elegir modo: Gestionar manualmente por WhatsApp | business | merchant, owner_1633 | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A075 | app · Operación / WhatsApp | Elegir formato WA: Resumen + enlace | business | merchant, owner_1633 | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A076 | app · Operación / WhatsApp | Elegir formato WA: Comanda detallada | business | merchant, owner_1633 | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A077 | app · Operación / WhatsApp | Activar “Permitir delivery” (negocio) | business | merchant, owner_1633 | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A078 | app · Operación / WhatsApp | Activar “Mostrar botón de contacto por WhatsApp” | business | merchant, owner_1633 | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A079 | app · Operación / WhatsApp | Activar “Solo catálogo” | business | merchant, owner_1633 | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A080 | app · Operación / WhatsApp | Activar “Ver métodos de pago” (modo catálogo) | business | merchant, owner_1633 | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A081 | app · Operación / WhatsApp | Copiar enlace QR solo catálogo (?catalogo=1) | business | merchant, owner_1633 | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A082 | app · Horarios | Abrir / cerrar cada día (toggle) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A083 | app · Horarios | Definir hora de inicio / fin por franja | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A084 | app · Horarios | Agregar franja horaria | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A085 | app · Horarios | Quitar franja horaria | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A086 | app · Horarios | Guardar horario semanal | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A087 | app · Tasas / cobros | Seleccionar monedas aceptadas (USD, VES, COP, EUR) | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A088 | app · Tasas / cobros | Elegir moneda principal / de checkout | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A089 | app · Tasas / cobros | Elegir modo de tasa Manual | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A090 | app · Tasas / cobros | Elegir modo de tasa Automática | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A091 | app · Tasas / cobros | Elegir fuente de tasa (BCV / P2P / otras) | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A092 | app · Tasas / cobros | Editar tasa manual por par | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A093 | app · Tasas / cobros | Activar “Ajuste para mi negocio” | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A094 | app · Tasas / cobros | Definir referencia comercial del ajuste | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A095 | app · Tasas / cobros | Ver historial de tasas | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A096 | app · Tasas / cobros | Guardar cobros y tasas | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A097 | app · Métodos de pago | Configurar Efectivo (notas) | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A098 | app · Métodos de pago | Configurar Transferencia (cuenta, banco, campos) | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A099 | app · Métodos de pago | Agregar campos de transferencia (etiqueta / valor) | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A100 | app · Métodos de pago | Marcar campo como “Número de teléfono” | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A101 | app · Métodos de pago | Eliminar campos / métodos gestionados | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A102 | app · Métodos de pago | Sincronizar métodos por moneda/tipo | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A103 | app · Métodos de pago | Guardar métodos de pago | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A104 | app · Productos | Crear producto | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A105 | app · Productos | Editar producto (nombre, descripción, categoría, precio, moneda) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A106 | app · Productos | Guardar / crear producto | business | merchant, owner_1633, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A107 | app · Productos | Eliminar producto | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A108 | app · Productos | Ocultar producto del menú (agotado/no disponible) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A109 | app · Productos | Mostrar producto nuevamente | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A110 | app · Productos | Buscar / filtrar productos (todos / visibles / ocultos) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A111 | app · Productos | Reordenar productos (drag) | business | merchant, owner_1633, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A112 | app · Productos | Activar modo de orden de productos | business | merchant, owner_1633, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A113 | app · Productos | Subir / cambiar foto (galería / cámara) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A114 | app · Productos | Recortar imagen de producto | business | merchant, owner_1633, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A115 | app · Productos | Generar imagen con IA (1 crédito) | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A116 | app · Productos | Generar descripción con IA (1 crédito) | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A117 | app · Productos | Activar “No ofrecer en delivery” | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A118 | app · Productos | Activar “Recargo si es delivery” | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A119 | app · Productos | Elegir recargo fijo vs según opción | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A120 | app · Productos | Configurar montos de recargo / motivo | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A121 | app · Productos | Activar “Vender por kilogramo” | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A122 | app · Productos | Definir mínimo / paso / máximo de peso | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A123 | app · Productos | Elegir badge de upsell / combos | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A124 | app · Productos | Definir precio anterior (tachado) | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A125 | app · Productos | Activar “Incluir en sugerencias de venta adicional” | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A126 | app · Productos | Activar opciones del producto | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A127 | app · Productos | Crear / editar / eliminar grupo de opciones | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A128 | app · Productos | Subir / bajar grupo de opciones | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A129 | app · Productos | Marcar grupo obligatorio | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A130 | app · Productos | Definir min/max selecciones del grupo | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A131 | app · Productos | Agregar / desactivar opción | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A132 | app · Productos | Definir precios fijos o dependientes | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A133 | app · Productos | Activar “Permitir combinar” | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A134 | app · Productos | Elegir productos compatibles / texto al cliente | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A135 | app · Productos | Activar “Permitir quitar ingredientes” | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A136 | app · Productos | Definir ingredientes removibles / texto libre | business | merchant, owner_1633, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A137 | app · Categorías | Crear categoría | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A138 | app · Categorías | Editar categoría (nombre) | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A139 | app · Categorías | Activar / desactivar categoría | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A140 | app · Categorías | Eliminar categoría | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A141 | app · Categorías | Reordenar categorías (drag) | business | merchant, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A142 | app · Categorías | Agregar / cambiar / recortar imagen de categoría | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A143 | app · Categorías | Generar portada de categoría con IA | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A144 | app · Categorías | Eliminar imagen propia de categoría | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A145 | app · Categorías | Abrir productos de una categoría | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A146 | app · Categorías | Crear primer catálogo / menú si no existe | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A147 | app · Pedidos | Filtrar por estado (pendiente/confirmado/en camino/entregado/cancelado…) | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A148 | app · Pedidos | Filtrar fulfillment: todos / delivery / pickup | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A149 | app · Pedidos | Filtrar por moneda | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A150 | app · Pedidos | Filtrar por fecha (hoy / ayer / 7 días / mes / personalizado) | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A151 | app · Pedidos | Buscar pedidos | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A152 | app · Pedidos | Mostrar archivados | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A153 | app · Pedidos | Abrir detalle de pedido | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A154 | app · Pedidos | Archivar pedido | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A155 | app · Pedidos | Restaurar pedido archivado | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A156 | app · Pedidos | Eliminar permanentemente pedido archivado | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A157 | app · Pedidos | Confirmar pedido | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A158 | app · Pedidos | Marcar en camino | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A159 | app · Pedidos | Marcar entregado / listo | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A160 | app · Pedidos | Cancelar pedido | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A161 | app · Pedidos | Enviar WhatsApp de estado al cliente | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A162 | app · Pedidos | Ver / abrir / descargar / compartir comprobante | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A163 | app · Pedidos | Verificar correo del cliente | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A164 | app · Pedidos | Calificar servicio del pedido (rating merchant) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A165 | app · Pedidos | Gestionar delivery yo mismo | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A166 | app · Pedidos | Delegar repartidor / invitar por WhatsApp | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A167 | app · Pedidos | Copiar enlace de invitación a repartidor | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A168 | app · Pedidos | Registrar courier (alias + teléfono) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A169 | app · Pedidos | Seleccionar courier existente | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A170 | app · Pedidos | Revocar invitación / invitar a otro | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A171 | app · Pedidos | Tomar pedido asistido en menú público (/v/{id}?mode=assisted) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A172 | app · Pedidos | Contactar cliente por WhatsApp / llamada / email | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A173 | app · Pedidos | Abrir navegación Google Maps al destino | business | merchant, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A174 | app · Delivery (tarifas) | Activar delivery (tarifas) | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A175 | app · Delivery (tarifas) | Elegir moneda de tarifas | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A176 | app · Delivery (tarifas) | Elegir cálculo: fijo / distancia / intervalos / zonas mapa | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A177 | app · Delivery (tarifas) | Definir precio fijo | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A178 | app · Delivery (tarifas) | Definir precio base, km incluidos, costo extra/km | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A179 | app · Delivery (tarifas) | Agregar / editar / eliminar intervalos (zonas km) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A180 | app · Delivery (tarifas) | Agregar / editar / eliminar zonas en mapa (polígono + precio) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A181 | app · Delivery (tarifas) | Importar zonas CSV | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A182 | app · Delivery (tarifas) | Descargar / compartir plantilla CSV | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A183 | app · Delivery (tarifas) | Activar “Permitir pedidos fuera de la zona” | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A184 | app · Delivery (tarifas) | Activar “Delivery gratis desde cierto monto” | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A185 | app · Delivery (tarifas) | Definir umbral de delivery gratis | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A186 | app · Delivery (tarifas) | Definir mínimo de compra para delivery | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A187 | app · Delivery (tarifas) | Definir minutos de preparación / entrega | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A188 | app · Delivery (tarifas) | Guardar configuración de delivery | business | merchant, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A189 | app · Menú digital / QR | Copiar URL pública del menú | business | merchant | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A190 | app · Menú digital / QR | Abrir menú público | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A191 | app · Menú digital / QR | Descargar QR | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A192 | app · Menú digital / QR | Compartir QR (imagen) | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A193 | app · Menú digital / QR | Copiar enlace del QR | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A194 | app · Menú digital / QR | Generar kit PDF imprimible del QR | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A195 | app · Menú digital / QR | Ver métricas de visitas / escaneos QR | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A196 | app · Clientes | Ver listado de clientes | business | merchant | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A197 | app · Clientes | Abrir perfil de cliente | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A198 | app · Clientes | Abrir pedidos recientes del cliente | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A199 | app · Estadísticas | Ver ventas / ticket / series / top productos / horas pico | business | merchant | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A200 | app · Estadísticas | Filtrar ventana/moneda del gráfico de ventas | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A201 | app · Estadísticas | Ir a productos / agregar producto desde stats | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A202 | app · Estadísticas | Sembrar filtros de Pedidos desde el gráfico | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A203 | app · Herramientas de venta | Activar / desactivar herramientas de venta globales | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A204 | app · Herramientas de venta | Abrir Venta sugerida (pre-checkout) | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A205 | app · Herramientas de venta | Activar venta sugerida | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A206 | app · Herramientas de venta | Clasificar categorías para sugerencias | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A207 | app · Herramientas de venta | Aprobar / guardar sugerencias automáticas | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A208 | app · Herramientas de venta | Crear / editar / eliminar reglas de upsell | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A209 | app · Herramientas de venta | Activar / desactivar regla de upsell | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A210 | app · Herramientas de venta | Crear / editar / eliminar combos (bundles) | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A211 | app · Herramientas de venta | Activar / desactivar combo | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A212 | app · Herramientas de venta | Configurar meta de envío gratis (umbral) | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A213 | app · Herramientas de venta | Aplicar meta a Delivery / Pickup | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A214 | app · Staff / usuarios | Invitar usuario por correo | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A215 | app · Staff / usuarios | Elegir rol: Administrador / Caja / Cocina / Marketing / Mesero | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A216 | app · Staff / usuarios | Reenviar invitación | business | merchant, no_permission | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A217 | app · Staff / usuarios | Revocar miembro o invitación | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A218 | app · Staff / usuarios | Recargar lista del equipo | business | merchant, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A219 | app · Cuenta | Cambiar correo (con confirmación) | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A220 | app · Cuenta | Cambiar contraseña | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A221 | app · Cuenta | Enviar enlace “olvidé contraseña” desde cuenta | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A222 | app · Plan / facturación | Ver plan actual | business | merchant | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A223 | app · Plan / facturación | Elegir plan mensual / anual | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A224 | app · Plan / facturación | Continuar checkout (crypto Zeno / Pago Móvil / manual) | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A225 | app · Plan / facturación | Reabrir checkout crypto | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A226 | app · Plan / facturación | Confirmar pago | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A227 | app · Plan / facturación | Cancelar pago pendiente | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A228 | app · Plan / facturación | Canjear gift card / código | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A229 | app · Plan / facturación | Elegir entrega del kit (Zoom / soporte / manual) | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A230 | app · Plan / facturación | Buscar / seleccionar oficina Zoom | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A231 | app · Plan / facturación | Usar oficina más cercana | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A232 | app · Plan / facturación | Guardar dirección/datos de envío del kit | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A233 | app · Plan / facturación | Contactar por WhatsApp sobre el kit / facturación | business | merchant | app_flutter | guided | sin_evidencia | pendiente | — | — |
| A234 | app · Notificaciones | Activar notificaciones del navegador (web) | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A235 | app · Notificaciones | Recibir alerta de nuevo pedido | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A236 | app · Notificaciones | Abrir pedido desde tap de notificación (móvil push) | business | merchant | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A237 | app · Conversaciones (supervisión) | Abrir Conversaciones del asistente | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A238 | app · Conversaciones (supervisión) | Listar / recargar conversaciones | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A239 | app · Conversaciones (supervisión) | Abrir conversación | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A240 | app · Conversaciones (supervisión) | Tomar control humano (take) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A241 | app · Conversaciones (supervisión) | Devolver al bot (return) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A242 | app · Conversaciones (supervisión) | Cerrar conversación (close) | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A243 | app · Conversaciones (supervisión) | Escribir y enviar respuesta humana | business | merchant, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A244 | app · Asistente de negocio (chat) | Ver menú (carousel) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-PRODUCTS.json |
| A245 | app · Asistente de negocio (chat) | Ver horarios | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H3-HOURS.json |
| A246 | app · Asistente de negocio (chat) | Ver pedidos recientes / detalle | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H3-ORDERS.json |
| A247 | app · Asistente de negocio (chat) | Ver métricas del día | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6B-METRICS.json |
| A248 | app · Asistente de negocio (chat) | Ver clientes recientes | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6B-CUSTOMERS.json |
| A249 | app · Asistente de negocio (chat) | Abrir tarjeta de cuenta (email/password) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H5-GUIDE.json |
| A250 | app · Asistente de negocio (chat) | Subir foto de producto (picker/cámara) | business | merchant, owner_1633, no_permission | app_flutter | web_only | sin_evidencia | pendiente | — | — |
| A251 | app · Asistente de negocio (chat) | Confirmar o rechazar propuesta | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H3-ORDERS.json |
| A252 | app · Asistente de negocio (chat) | Cambiar tema claro/oscuro del chat | business | merchant, owner_1633, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A253 | app · Asistente de negocio (chat) | Ir a inicio del panel | business | merchant, owner_1633, no_permission | app_flutter | ui_only | sin_evidencia | pendiente | — | — |
| A254 | app · Asistente de negocio (chat) | Proponer/aplicar cambio de precio (set_price) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-PRODUCTS.json |
| A255 | app · Asistente de negocio (chat) | Proponer/aplicar disponibilidad (set_availability) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-PRODUCTS.json |
| A256 | app · Asistente de negocio (chat) | Proponer/aplicar horarios (set_hours) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H3-HOURS.json |
| A257 | app · Asistente de negocio (chat) | Proponer/aplicar visible al público / en línea (set_en_linea) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H3-HOURS.json |
| A258 | app · Asistente de negocio (chat) | Proponer/aplicar crear producto (create_product) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-PRODUCTS.json |
| A259 | app · Asistente de negocio (chat) | Proponer/aplicar actualizar producto (update_product) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-PRODUCTS.json |
| A260 | app · Asistente de negocio (chat) | Proponer/aplicar eliminar producto (delete_product) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-PRODUCTS.json |
| A261 | app · Asistente de negocio (chat) | Proponer/aplicar crear categoría (create_category) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-CATEGORIES.json |
| A262 | app · Asistente de negocio (chat) | Proponer/aplicar actualizar categoría (update_category) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-CATEGORIES.json |
| A263 | app · Asistente de negocio (chat) | Proponer/aplicar eliminar categoría (delete_category) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H2-CATEGORIES.json |
| A264 | app · Asistente de negocio (chat) | Proponer/aplicar badge upsell / destacado (set_upsell_badge) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6B-UPSELL.json |
| A265 | app · Asistente de negocio (chat) | Proponer/aplicar imagen de producto (set_product_image) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6C-SET.json |
| A266 | app · Asistente de negocio (chat) | Proponer/aplicar quitar imagen (clear_product_image) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6C-CLEAR.json |
| A267 | app · Asistente de negocio (chat) | Proponer/aplicar tasa (set_tasa) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-FX.json |
| A268 | app · Asistente de negocio (chat) | Proponer/aplicar estado de pedido (set_order_status) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H3-ORDERS.json |
| A269 | app · Asistente de negocio (chat) | Proponer/aplicar alta/edición método de pago (upsert_payment_method) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-PAYMENTS.json |
| A270 | app · Asistente de negocio (chat) | Proponer/aplicar baja método de pago (delete_payment_method) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-PAYMENTS.json |
| A271 | app · Asistente de negocio (chat) | Proponer/aplicar sync de métodos (sync_payment_methods) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A272 | app · Asistente de negocio (chat) | Proponer/aplicar delivery on/off + tarifa (set_delivery_config) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H3-DELIVERY.json |
| A273 | app · Asistente de negocio (chat) | Proponer/aplicar opciones de producto (set_product_options) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6B-OPTIONS.json |
| A274 | app · Asistente de negocio (chat) | Proponer/aplicar regla promo (upsert_promo_rule) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-PROMOS.json |
| A275 | app · Asistente de negocio (chat) | Proponer/aplicar activar/desactivar promo (toggle_promo_rule) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-PROMOS.json |
| A276 | app · Asistente de negocio (chat) | Proponer/aplicar eliminar promo (delete_promo_rule) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-PROMOS.json |
| A277 | app · Asistente de negocio (chat) | Proponer/aplicar perfil del negocio (update_business_profile) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6B-PROFILE.json |
| A278 | app · Asistente de negocio (chat) | Proponer/aplicar invitar staff (invite_staff) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-STAFF.json |
| A279 | app · Asistente de negocio (chat) | Proponer/aplicar revocar staff (revoke_staff) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-STAFF.json |
| A280 | app · Asistente de negocio (chat) | Compartir enlace/QR del menú desde el chat | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6B-SHARE.json |
| A281 | app · Asistente de negocio (chat) | Registrar / crear otro negocio (flujo guiado) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A282 | app · Asistente de negocio (chat) | Escalar a soporte humano | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | sin_evidencia | pendiente | — | — |
| A283 | app · Asistente de negocio (chat) | Rechazar pedidos sensibles (contraseñas/secretos) | business | merchant, owner_1633, no_permission | app_flutter | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H4-PAYMENTS.json |
| A284 | consumer · Landing / directorio | Abrir inicio de descubrimiento de restaurantes | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A285 | consumer · Landing / directorio | Desplazarse por el carrusel hero de sitios promocionados | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A286 | consumer · Landing / directorio | Ir a Promocionados / Explorar / Regiones | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A287 | consumer · Landing / directorio | Abrir modo búsqueda (“¿Qué se te antoja?”) | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A288 | consumer · Landing / directorio | Escribir búsqueda de platillo o restaurante | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A289 | consumer · Landing / directorio | Limpiar texto de búsqueda | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A290 | consumer · Landing / directorio | Abrir modal Buscar y filtrar | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A291 | consumer · Landing / directorio | Aplicar filtros (zona, categoría, orden, radio, moneda, pago, abiertos, BCV) | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A292 | consumer · Landing / directorio | Cerrar modal de filtros sin aplicar | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A293 | consumer · Landing / directorio | Pedir / reintentar geolocalización (“Ubicarme” / “Cerca de mí”) | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A294 | consumer · Landing / directorio | Ver ayuda cuando el navegador bloquea la ubicación | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A295 | consumer · Landing / directorio | Filtrar solo favoritos | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A296 | consumer · Landing / directorio | Guardar restaurante en favoritos | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A297 | consumer · Landing / directorio | Quitar restaurante de favoritos | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A298 | consumer · Landing / directorio | Abrir menú público de un restaurante | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A299 | consumer · Landing / directorio | Ver restaurante en el mapa | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A300 | consumer · Landing / directorio | Seleccionar marcador / negocio en el mapa | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A301 | consumer · Landing / directorio | Alternar vista lista ↔ mapa | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A302 | consumer · Landing / directorio | Actualizar ubicación en el mapa | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A303 | consumer · Landing / directorio | Ordenar por cercanía / calificación / relevancia | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A304 | consumer · Landing / directorio | Filtrar por categoría (chips) | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A305 | consumer · Landing / directorio | Filtrar por región | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A306 | consumer · Landing / directorio | Ampliar radio de búsqueda o quitar radio | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A307 | consumer · Landing / directorio | Quitar chips de filtro activos uno a uno | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A308 | consumer · Landing / directorio | Limpiar todos los filtros | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A309 | consumer · Landing / directorio | Cargar más resultados (scroll infinito) | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A310 | consumer · Landing / directorio | Abrir menú móvil | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A311 | consumer · Landing / directorio | Navegar a “Negocios” / “Soy restaurante” | discovery | consumer | web_consumer | guided | sin_evidencia | pendiente | — | — |
| A312 | consumer · Landing / directorio | Ocultar / mostrar banner de oferta para restaurantes | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A313 | consumer · Landing / directorio | Empezar registro comercial desde el banner | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A314 | consumer · Landing / directorio | Responder gate de audiencia (soy restaurante / solo explorar) | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A315 | consumer · Landing / directorio | Marcar “No mostrar más” en el gate de audiencia | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A316 | consumer · Landing / directorio | Seguir redes sociales de elmenuxfa (footer) | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A317 | consumer · Menú público · home | Ver portada del restaurante (logo, rating, abierto/cerrado) | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A318 | consumer · Menú público · home | Abrir hoja de horarios | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A319 | consumer · Menú público · home | Ver cobertura operativa por estados | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A320 | consumer · Menú público · home | Pulsar CTA “Ver menú” / abrir catálogo | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A321 | consumer · Menú público · home | Elegir forma de pedir: asistente chatbot vs menú digital | commerce_chatbot | consumer | web_commerce | guided | sin_evidencia | pendiente | — | — |
| A322 | consumer · Menú público · home | Abrir hoja de métodos de pago | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A323 | consumer · Menú público · home | Cambiar moneda dentro de la hoja de pagos | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A324 | consumer · Menú público · home | Copiar datos de un método de pago | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A325 | consumer · Menú público · home | Abrir WhatsApp del local para enviar comprobante | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A326 | consumer · Menú público · home | Abrir cómo llegar / Maps | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A327 | consumer · Menú público · home | Abrir menú de opciones (hamburguesa) | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A328 | consumer · Menú público · home | Alternar tema claro/oscuro | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A329 | consumer · Menú público · home | Abrir WhatsApp del local | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A330 | consumer · Menú público · home | Abrir redes sociales | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A331 | consumer · Menú público · home | Compartir el enlace del menú | commerce_chatbot | consumer | web_commerce | guided | sin_evidencia | pendiente | — | — |
| A332 | consumer · Menú público · home | Reanudar carrito abandonado | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A333 | consumer · Menú público · home | Empezar de cero tras carrito abandonado | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A334 | consumer · Catálogo / carrito | Buscar productos en el menú | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A335 | consumer · Catálogo / carrito | Limpiar búsqueda del catálogo | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A336 | consumer · Catálogo / carrito | Cambiar / seleccionar categoría | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A337 | consumer · Catálogo / carrito | Abrir ficha / opciones de un producto | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A338 | consumer · Catálogo / carrito | Ampliar imagen del producto (lightbox) | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A339 | consumer · Catálogo / carrito | Elegir tamaño / variantes | commerce_chatbot | consumer | web_commerce | guided | sin_evidencia | pendiente | — | — |
| A340 | consumer · Catálogo / carrito | Activar servicio adicional por tamaño | commerce_chatbot | consumer | web_commerce | guided | sin_evidencia | pendiente | — | — |
| A341 | consumer · Catálogo / carrito | Marcar ajustes / extras | commerce_chatbot | consumer | web_commerce | guided | sin_evidencia | pendiente | — | — |
| A342 | consumer · Catálogo / carrito | Elegir opciones de grupos (máx/mín) | commerce_chatbot | consumer | web_commerce | guided | sin_evidencia | pendiente | — | — |
| A343 | consumer · Catálogo / carrito | Escribir texto libre en una opción | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A344 | consumer · Catálogo / carrito | Marcar exclusiones de personalización | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A345 | consumer · Catálogo / carrito | Elegir combinación / personalización avanzada | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A346 | consumer · Catálogo / carrito | Ajustar cantidad o peso de venta | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A347 | consumer · Catálogo / carrito | Confirmar y agregar al carrito | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A348 | consumer · Catálogo / carrito | Cerrar hoja de opciones sin agregar | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A349 | consumer · Catálogo / carrito | Incrementar / decrementar cantidad en grilla | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A350 | consumer · Catálogo / carrito | Agregar bundles desde el riel | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A351 | consumer · Catálogo / carrito | Abrir carrito / ir a pagar | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A352 | consumer · Catálogo / carrito | Continuar agregando desde el prompt de carrito | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A353 | consumer · Catálogo / carrito | Quitar líneas / editar cantidades en el paso Pedido | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A354 | consumer · Catálogo / carrito | Agregar sugerencias de upsell post-agregar | commerce_chatbot | consumer | web_commerce | web_only | sin_evidencia | pendiente | — | — |
| A355 | consumer · Catálogo / carrito | Descartar sugerencias de upsell | commerce_chatbot | consumer | web_commerce | web_only | sin_evidencia | pendiente | — | — |
| A356 | consumer · Catálogo / carrito | Agregar / quitar upsells del carrito | commerce_chatbot | consumer | web_commerce | web_only | sin_evidencia | pendiente | — | — |
| A357 | consumer · Catálogo / carrito | Configurar upsell con opciones | commerce_chatbot | consumer | web_commerce | web_only | sin_evidencia | pendiente | — | — |
| A358 | consumer · Catálogo / carrito | Seguir comprando o continuar al checkout (pre-pago upsell) | commerce_chatbot | consumer | web_commerce | web_only | sin_evidencia | pendiente | — | — |
| A359 | consumer · Catálogo / carrito | Elegir moneda de pago dentro del sheet de upsell | commerce_chatbot | consumer | web_commerce | web_only | sin_evidencia | pendiente | — | — |
| A360 | consumer · Catálogo / carrito | Abrir FAB del asistente desde el catálogo | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A361 | consumer · Checkout | Avanzar / retroceder pasos del checkout | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A362 | consumer · Checkout | Cerrar el checkout | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A363 | consumer · Checkout | Editar cantidades del pedido (paso Pedido) | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A364 | consumer · Checkout | Escribir nombre completo | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A365 | consumer · Checkout | Borrar nombre del campo | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A366 | consumer · Checkout | Ingresar WhatsApp (selector de país) | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A367 | consumer · Checkout | Ingresar número de mesa y contacto (modo asistido/mesa) | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A368 | consumer · Checkout | Activar / desactivar “Retirar en tienda” (pickup vs delivery) | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A369 | consumer · Checkout | Abrir el selector de punto en el mapa | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A370 | consumer · Checkout | Mover el pin de entrega | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A371 | consumer · Checkout | Usar “Mi ubicación” (GPS) | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A372 | consumer · Checkout | Buscar dirección / pegar enlace de Maps | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A373 | consumer · Checkout | Cambiar capa del mapa (Mapa / Satélite) | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A374 | consumer · Checkout | Confirmar el punto de entrega | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A375 | consumer · Checkout | Escribir dirección / referencia / instrucciones | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A376 | consumer · Checkout | Elegir sugerencias de notas de delivery guardadas | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A377 | consumer · Checkout | Escribir notas del pedido | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A378 | consumer · Checkout | Elegir moneda de pago | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A379 | consumer · Checkout | Seleccionar método de pago | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A380 | consumer · Checkout | Copiar campos del método de pago | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A381 | consumer · Checkout | Indicar con cuánto paga en efectivo y ver cambio | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A382 | consumer · Checkout | Usar sugerencias de billetes de efectivo | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A383 | consumer · Checkout | Subir comprobante desde galería | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A384 | consumer · Checkout | Tomar foto del comprobante con la cámara | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A385 | consumer · Checkout | Previsualizar / quitar comprobantes | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A386 | consumer · Checkout | Añadir otro comprobante (hasta 3) | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A387 | consumer · Checkout | Escribir referencia de pago | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A388 | consumer · Checkout | Activar o desactivar resumen por correo | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A389 | consumer · Checkout | Escribir correo si quiere resumen | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A390 | consumer · Checkout | Revisar resumen final del pedido | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A391 | consumer · Checkout | Confirmar / enviar el pedido | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A392 | consumer · Checkout | Elegir “Pagar ahora” o “Pagar después” (asistido) | commerce_chatbot | consumer | web_commerce | redirect | sin_evidencia | pendiente | — | — |
| A393 | consumer · Chatbot del restaurante | Abrir el chat del comercio (?chatbot=1) | commerce_chatbot | consumer | web_commerce | ui_only | implementada | probada:pasó | contract (solo contrato) | docs/QA/runs/qa-isolation-20261128122117/HC-2.json |
| A394 | consumer · Chatbot del restaurante | Enviar mensaje de texto | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A395 | consumer · Chatbot del restaurante | Insertar emoji | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A396 | consumer · Chatbot del restaurante | Adjuntar imagen | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A397 | consumer · Chatbot del restaurante | Adjuntar archivo/PDF | commerce_chatbot | consumer | web_commerce | web_only | sin_evidencia | pendiente | — | — |
| A398 | consumer · Chatbot del restaurante | Grabar nota de voz (mantener / manos libres) | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A399 | consumer · Chatbot del restaurante | Cancelar / enviar / previsualizar nota de voz | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A400 | consumer · Chatbot del restaurante | Compartir ubicación GPS para delivery | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A401 | consumer · Chatbot del restaurante | Responder a un mensaje (quote) | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A402 | consumer · Chatbot del restaurante | Cancelar la respuesta citada | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A403 | consumer · Chatbot del restaurante | Reaccionar con emoji a un mensaje | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A404 | consumer · Chatbot del restaurante | Abrir lightbox de imágenes del chat | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A405 | consumer · Chatbot del restaurante | Reproducir notas de voz recibidas | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A406 | consumer · Chatbot del restaurante | Pulsar respuestas sugeridas (Menú, Cómo pago, Ubicación…) | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A407 | consumer · Chatbot del restaurante | Abrir catálogo embebido desde el chat | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A408 | consumer · Chatbot del restaurante | Agregar producto desde carrusel / cards del chat | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A409 | consumer · Chatbot del restaurante | Abrir checkout desde CTAs del bot | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A410 | consumer · Chatbot del restaurante | Decir “listo para pagar” o “quiero más” (close-sale) | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A411 | consumer · Chatbot del restaurante | Abrir perfil / ficha del negocio | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A412 | consumer · Chatbot del restaurante | Abrir hoja de teléfono / WhatsApp | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A413 | consumer · Chatbot del restaurante | Ver horarios / métodos de pago en cards del chat | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A414 | consumer · Chatbot del restaurante | Confirmar acciones de carrito propuestas por el bot | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A415 | consumer · Chatbot del restaurante | Dar nombre y WhatsApp (onboarding suave) | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A416 | consumer · Chatbot del restaurante | Reiniciar la conversación | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A417 | consumer · Chatbot del restaurante | Desplazarse al final del hilo | commerce_chatbot | consumer | web_commerce | ui_only | sin_evidencia | pendiente | — | — |
| A418 | consumer · Chatbot del restaurante | Abrir enlace de checkout / menú desde el chat | commerce_chatbot | consumer | web_commerce | bot_capability | sin_evidencia | pendiente | — | — |
| A419 | consumer · Asistente descubrimiento /asistente | Abrir el asistente (o volver al inicio si está off) | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A420 | consumer · Asistente descubrimiento /asistente | Enviar texto de antojo / búsqueda | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A421 | consumer · Asistente descubrimiento /asistente | Pulsar chip “Cerca de mí” (GPS) | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A422 | consumer · Asistente descubrimiento /asistente | Pulsar chip “Buscar” | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A423 | consumer · Asistente descubrimiento /asistente | Pulsar chips de categoría / consulta rápida | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A424 | consumer · Asistente descubrimiento /asistente | Elegir categoría del carrusel vertical | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A425 | consumer · Asistente descubrimiento /asistente | Expandir “Ver todas las categorías” | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A426 | consumer · Asistente descubrimiento /asistente | Enviar nota de voz | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A427 | consumer · Asistente descubrimiento /asistente | Enviar foto de plato (análisis → búsqueda) | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A428 | consumer · Asistente descubrimiento /asistente | Adjuntar archivo (el bot pide texto/voz/foto/ubicación) | discovery | consumer | web_consumer | guided | sin_evidencia | pendiente | — | — |
| A429 | consumer · Asistente descubrimiento /asistente | Compartir ubicación / escribir zona | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A430 | consumer · Asistente descubrimiento /asistente | Deslizar tarjetas de restaurantes | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A431 | consumer · Asistente descubrimiento /asistente | Abrir menú con “Ver menú” | discovery | consumer | web_consumer | bot_capability | sin_evidencia | pendiente | — | — |
| A432 | consumer · Asistente descubrimiento /asistente | Pulsar “Pedir ahora” en platos destacados | discovery | consumer | web_consumer | redirect | sin_evidencia | pendiente | — | — |
| A433 | consumer · Asistente descubrimiento /asistente | Expandir “Menús de restaurantes” / “Ver todos” | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A434 | consumer · Asistente descubrimiento /asistente | Cargar más resultados | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A435 | consumer · Asistente descubrimiento /asistente | Iniciar nueva conversación | discovery | consumer | web_consumer | ui_only | sin_evidencia | pendiente | — | — |
| A436 | consumer · Asistente descubrimiento /asistente | Entrar con handoff WhatsApp (?h=) o seed (?q=/?zone=/?ref=) | discovery | consumer | web_consumer | redirect | implementada | probada:pasó | contract (solo contrato) | docs/QA/runs/qa-isolation-20261128122117/HC-3.json |
| A437 | consumer · Seguimiento de pedidos | Abrir recibo / estado del pedido (polling en vivo) | wa_master | consumer | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A438 | consumer · Seguimiento de pedidos | Ver resumen, totales, notas, contacto y repartidor | wa_master | consumer | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A439 | consumer · Seguimiento de pedidos | Ir al menú del comercio desde el recibo | wa_master | consumer | whatsapp | ui_only | sin_evidencia | pendiente | — | — |
| A440 | consumer · Seguimiento de pedidos | Calificar el servicio (1–5 estrellas) | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A441 | consumer · Seguimiento de pedidos | Cambiar / actualizar calificación | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A442 | consumer · Seguimiento de pedidos | Cancelar edición de calificación | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A443 | consumer · Seguimiento de pedidos | Cancelar el pedido (antes de aceptación) con motivo | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A444 | consumer · Seguimiento de pedidos | Confirmar cancelación o seguir con el pedido | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A445 | consumer · Seguimiento de pedidos | Confirmar que recibí el pedido (delivery delegado) | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A446 | consumer · Seguimiento de pedidos | Repetir el pedido (precarga carrito) | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A447 | consumer · Seguimiento de pedidos | Abrir WhatsApp del comercio sobre el pedido | wa_master | consumer | whatsapp | ui_only | sin_evidencia | pendiente | — | — |
| A448 | consumer · Seguimiento de pedidos | Consumir intents ?repeat=1 / ?rate=1 / #calificar / #repetir | wa_master | consumer | whatsapp | ui_only | sin_evidencia | pendiente | — | — |
| A449 | consumer · Enlaces cortos | Seguir /o/[code] hacia seguimiento o invite de courier | wa_master | consumer | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A450 | consumer · Enlaces cortos | Abrir comprobantes públicos en /p/[code] | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A451 | consumer · Enlaces cortos | Ver / ampliar / acercar-alejar comprobante | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A452 | consumer · Enlaces cortos | Compartir comprobante | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A453 | consumer · Enlaces cortos | Descargar comprobante | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A454 | consumer · Enlaces cortos | Reintentar carga del comprobante | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A455 | consumer · Enlaces cortos | Abrir PDF del comprobante | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A456 | consumer · Enlaces cortos | Seguir /d/[code] al invite de delivery | wa_master | consumer | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A457 | consumer · Invite repartidor | Ver detalle del pedido e invitación | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A458 | consumer · Invite repartidor | Actualizar / refrescar estado | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A459 | consumer · Invite repartidor | Escribir nombre del repartidor | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A460 | consumer · Invite repartidor | Aceptar el pedido | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A461 | consumer · Invite repartidor | Marcar “Llegué al punto” | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A462 | consumer · Invite repartidor | Copiar dirección de entrega | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A463 | consumer · Invite repartidor | Abrir navegación Google Maps hacia el destino | wa_master | consumer | whatsapp | ui_only | sin_evidencia | pendiente | — | — |
| A464 | consumer · Invite repartidor | Ver mapa comercio → destino | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A465 | consumer · Invite repartidor | Llamar al comercio / al cliente | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A466 | consumer · Invite repartidor | Abrir WhatsApp al comercio / al cliente | wa_master | consumer | whatsapp | ui_only | sin_evidencia | pendiente | — | — |
| A467 | consumer · Invite repartidor | Seguir el enlace de tracking del pedido | wa_master | consumer | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A468 | consumer · WhatsApp Master (central) | Escribir al WA central para buscar comida / directorio / abiertos / delivery | wa_master | consumer, owner_1633, prospect | whatsapp | bot_capability | implementada | probada:pasó | real-gemini+deterministic | docs/QA/runs/qa-g-handoff-20261127212929/RG-1.json, docs/QA/runs/qa-isolation-20261128122117/G-CONSUMER.json, docs/QA/runs/qa-isolation-20261128122117/G-HANDOFF-E2E.json, docs/QA/runs/qa-isolation-20261128122117/G-A468-474.json |
| A469 | consumer · WhatsApp Master (central) | Compartir ubicación o foto al bot central | wa_master | consumer, owner_1633, prospect | whatsapp | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/G-A468-474.json |
| A470 | consumer · WhatsApp Master (central) | Recibir y abrir enlace de menú /v/{slug} | wa_master | consumer, owner_1633, prospect | whatsapp | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/G-CONSUMER.json, docs/QA/runs/qa-isolation-20261128122117/G-HANDOFF-E2E.json, docs/QA/runs/qa-isolation-20261128122117/G-A468-474.json |
| A471 | consumer · WhatsApp Master (central) | Pedir / recibir handoff al asistente web /asistente?h=… | wa_master | consumer, owner_1633, prospect | whatsapp | redirect | implementada | probada:mixto | real-gemini+contract+deterministic | docs/QA/runs/qa-g-handoff-20261127212929/RG-3.json, docs/QA/runs/qa-isolation-20261128122117/HC-1.json, docs/QA/runs/qa-isolation-20261128122117/HC-4.json, docs/QA/runs/qa-isolation-20261128122117/G-HANDOFF-E2E.json, docs/QA/runs/qa-isolation-20261128122117/G-HANDOFF-SEC.json, docs/QA/runs/qa-isolation-20261128122117/G-A468-474.json |
| A472 | consumer · WhatsApp Master (central) | Canjear el código de handoff al abrir el asistente | wa_master | consumer, owner_1633, prospect | whatsapp | redirect | implementada | probada:pasó | contract+deterministic | docs/QA/runs/qa-isolation-20261128122117/HC-1.json, docs/QA/runs/qa-isolation-20261128122117/HC-3.json, docs/QA/runs/qa-isolation-20261128122117/HC-4.json, docs/QA/runs/qa-isolation-20261128122117/G-HANDOFF-E2E.json, docs/QA/runs/qa-isolation-20261128122117/G-HANDOFF-SEC.json, docs/QA/runs/qa-isolation-20261128122117/G-A468-474.json |
| A473 | consumer · WhatsApp Master (central) | Abrir enlaces cortos de pedido / calificación / repetición enviados por WA | wa_master | consumer, owner_1633, prospect | whatsapp | redirect | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H6A-A473.json |
| A474 | consumer · WhatsApp Master (central) | Preguntar si un restaurante hace delivery y cuánto cobra hasta mi ubicación | wa_master | consumer, owner_1633, prospect | whatsapp | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/G-CONSUMER.json, docs/QA/runs/qa-isolation-20261128122117/G-HANDOFF-E2E.json, docs/QA/runs/qa-isolation-20261128122117/G-A468-474.json |
| A475 | consumer · WhatsApp Master (central) | Enviar comprobante de pago / imagen al bot central | wa_master | consumer, owner_1633, prospect | whatsapp | guided | sin_evidencia | pendiente | — | — |
| A476 | consumer · App Android | Descargar APK vía /api/app/android-download | wa_master | consumer, prospect | whatsapp | guided | sin_evidencia | pendiente | — | — |
| A477 | consumer · App Android | Consultar metadata pública /api/app/android-release | wa_master | consumer, prospect | whatsapp | guided | sin_evidencia | pendiente | — | — |
| A478 | consumer · Legal | Leer Política de privacidad | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A479 | consumer · Legal | Cerrar / volver al inicio desde privacidad | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A480 | consumer · Legal | Contactar soporte por correo desde la política | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A481 | consumer · Legal | Leer Términos y condiciones | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A482 | consumer · Legal | Contactar soporte por correo desde términos | discovery | consumer | web_consumer | web_only | sin_evidencia | pendiente | — | — |
| A483 | business · Marketing / navegación | Abrir landing comercial (/ → /business) | wa_master | prospect | whatsapp | ui_only | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H1-PROSPECT.json |
| A484 | business · Marketing / navegación | Ir a registrarse (CTA → app.elmenuxfa.com/?tab=register) | wa_master | prospect | whatsapp | guided | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H1-PROSPECT.json |
| A485 | business · Marketing / navegación | Ir a iniciar sesión / panel (app.elmenuxfa.com) | wa_master | prospect | whatsapp | guided | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H1-PROSPECT.json |
| A486 | business · Marketing / navegación | Ir al panel si ya hay sesión (“Ir al panel”) | wa_master | prospect | whatsapp | guided | sin_evidencia | pendiente | — | — |
| A487 | business · Marketing / navegación | Contactar soporte por WhatsApp | wa_master | prospect | whatsapp | guided | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H1-PROSPECT.json |
| A488 | business · Marketing / navegación | Pedir Kit Portamenú (enlace a /kit) | wa_master | prospect | whatsapp | guided | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H1-PROSPECT.json |
| A489 | business · Marketing / navegación | Ver demo (#demo) | wa_master | prospect | whatsapp | guided | sin_evidencia | pendiente | — | — |
| A490 | business · Marketing / navegación | Abrir redes (Instagram / TikTok / Facebook) | wa_master | prospect | whatsapp | ui_only | sin_evidencia | pendiente | — | — |
| A491 | business · Marketing / navegación | Descargar APK Android | wa_master | prospect | whatsapp | guided | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H1-PROSPECT.json |
| A492 | business · Marketing / navegación | Abrir términos / privacidad | wa_master | prospect | whatsapp | ui_only | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H1-PROSPECT.json |
| A493 | business · Marketing / navegación | Volver a la landing desde el kit | wa_master | prospect | whatsapp | ui_only | sin_evidencia | pendiente | — | — |
| A494 | business · Kit Portamenú /kit | Elegir cantidad de extras de portamenú | wa_master | prospect | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A495 | business · Kit Portamenú /kit | Completar datos de destinatario (nombre, teléfono, email, CI, estado, ciudad) | wa_master | prospect | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A496 | business · Kit Portamenú /kit | Indicar oficina Zoom | wa_master | prospect | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A497 | business · Kit Portamenú /kit | Copiar datos de pago al portapapeles | wa_master | prospect | whatsapp | ui_only | sin_evidencia | pendiente | — | — |
| A498 | business · Kit Portamenú /kit | Escribir referencia y monto declarado | wa_master | prospect | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A499 | business · Kit Portamenú /kit | Adjuntar comprobante de pago (si hay extras) | wa_master | prospect | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A500 | business · Kit Portamenú /kit | Enviar pedido del kit | wa_master | prospect | whatsapp | redirect | sin_evidencia | pendiente | — | — |
| A501 | business · Kit Portamenú /kit | Ver código/estado de pedido exitoso | wa_master | prospect | whatsapp | web_only | sin_evidencia | pendiente | — | — |
| A502 | business · Asistente en host business | Abrir /asistente (rewrite → /asistente-negocio) | business | merchant, no_permission | web_business | guided | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H5-STATES.json |
| A503 | business · Asistente en host business | Chatear con el asistente de negocio (mismas intenciones del panel) | business | merchant, no_permission | web_business | bot_capability | implementada | probada:pasó | deterministic | docs/QA/runs/qa-isolation-20261128122117/H5-STATES.json |
