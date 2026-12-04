# Estrategia de pruebas de interfaz — 96 micro-interacciones (`ui_only`)

Estado: **estrategia definida; ninguna de estas 96 acciones está probada todavía**. No se validan con Gemini: no tienen significado conversacional. En el informe aparecen como "no aplicables al canal conversacional" y se quedan **pendientes** hasta que exista una prueba de interfaz ejecutada.

## Principios

1. **Una acción de interfaz solo cuenta como verificada con una prueba de interfaz ejecutada** (Playwright o prueba de widgets Flutter) cuyo resultado se registra con el mismo formato que el resto (`docs/QA/runs/<runId>/<escenario>.json`, `kind: "ui"`).
2. **Sin Gemini, sin WhatsApp, sin cobros, sin escrituras fuera de El Trueno.** La red se bloquea por defecto (misma política que `tests/qa-matrix/guards/network-guard.ts`: solo loopback). Las APIs se simulan con interceptación de rutas; ningún clic dispara una operación real.
3. **Datos sintéticos.** Menú y comercio de prueba (los mismos de `tests/fixtures`). Las pruebas de pagos son simuladas (pasarelas bloqueadas).
4. **Un escenario por flujo, no uno por clic.** Cada escenario ejecuta varias micro-interacciones consecutivas y declara qué IDs de acción cubre en `tests/qa-matrix/coverage.json` (`kind: "ui"`). Así el informe puede decir "cubierta / probada / pendiente" por acción.
5. **Evidencia:** captura de pantalla + traza de Playwright por escenario (se guardan en `docs/QA/runs/<runId>/ui/`), solo con `QA_RECORD=1`.

## Herramientas

| Superficie | Herramienta | Notas |
|---|---|---|
| Web consumidor y landing (`/`, `/v/{slug}`, checkout, `/asistente`, seguimiento) | Playwright (ya es dependencia de desarrollo, falta `playwright.config.ts` y los specs) contra `next dev` local | Móvil (390×844) y escritorio. APIs interceptadas. |
| Web de negocio (`/business`, `/kit`, `/asistente-negocio`) | Playwright | Sesión simulada con cookie sintética; sin tocar Supabase real. |
| App Flutter (panel: navegación, productos, categorías, pedidos, delivery) | `flutter test` (widget tests) + `integration_test` | Repositorios falsos; sin red. |

## Cobertura por área (96 acciones)

| Superficie · Área | Acciones | IDs | Escenarios previstos | Herramienta |
|---|---:|---|---|---|
| app · Auth / sesión | 1 | A011 | UI-APP-1 reanudación de sesión | Flutter |
| app · Navegación / shell | 12 | A012–A028 | UI-APP-2 cada pestaña abre su pantalla | Flutter |
| app · Productos | 4 | A106–A114 | UI-APP-3 guardar/crear/reordenar (repositorio falso) | Flutter |
| app · Categorías | 1 | A141 | UI-APP-4 reordenar categorías | Flutter |
| app · Pedidos | 1 | A173 | UI-APP-5 enlace a Maps (no se abre la red) | Flutter |
| app · Delivery (tarifas) | 1 | A188 | UI-APP-6 guardar configuración (falso) | Flutter |
| app · Asistente de negocio (chat) | 2 | A252–A253 | UI-APP-7 tema y salto a inicio | Flutter |
| consumer · Landing / directorio | 19 | A284–A316 | UI-WEB-1 carruseles, filtros, tarjetas, navegación | Playwright |
| consumer · Menú público · home | 10 | A320–A333 | UI-WEB-2 CTA, hoja de pagos, cambio de moneda | Playwright |
| consumer · Catálogo / carrito | 9 | A335–A360 | UI-WEB-3 búsqueda, lightbox, carrito | Playwright |
| consumer · Checkout | 7 | A361–A389 | UI-WEB-4 pasos del checkout (pago **simulado**) | Playwright |
| consumer · Chatbot del restaurante | 12 | A393–A417 | UI-WEB-5 abrir chat, emoji, teclado, cierre | Playwright |
| consumer · Asistente descubrimiento | 7 | A419–A435 | UI-WEB-6 carruseles y apertura | Playwright |
| consumer · Seguimiento de pedidos | 3 | A439–A448 | UI-WEB-7 recibo y enlaces | Playwright |
| consumer · Invite repartidor | 2 | A463–A466 | UI-WEB-8 enlaces a Maps/WhatsApp (sin abrirlos) | Playwright |
| business · Marketing / navegación | 4 | A483–A493 | UI-WEB-9 landing y redes (enlaces, sin salir) | Playwright |
| business · Kit Portamenú | 1 | A497 | UI-WEB-10 copiar datos de pago (portapapeles simulado) | Playwright |

Nota: **A393** ("abrir el chat del comercio") ya tiene una **prueba de contrato** (HC-2: el destino del enlace y el saludo con contexto). Eso **no** verifica el clic ni la apertura del panel; la parte de interfaz sigue pendiente (UI-WEB-5).

## Qué se hace en la siguiente etapa (no se ha hecho aún)

1. `playwright.config.ts` con `baseURL` local, bloqueo de red externa y semilla sintética.
2. Un spec por escenario `UI-*` registrando resultado con `scenarioRecorder` (`kind: "ui"`).
3. Añadir los escenarios a `coverage.json`; el informe pasará las 96 acciones de "pendiente" a "cubierta" y, tras la corrida, "probada".
4. Script `npm run qa:ui` independiente (no corre en cada cambio: es más lento; corre antes de cada entrega y en la integración nocturna).
