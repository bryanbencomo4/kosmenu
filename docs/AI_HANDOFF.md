# AI Handoff — EL MENÚ XFA (kosmenu)

Documento permanente para quien entra a un desarrollo ya avanzado. No es un plan de producto nuevo y no autoriza cambios.

**Auditoría:** 28 de noviembre de 2026, tarde, hora de Venezuela (UTC−4).  
**Punta leída:** `fix/wa-orchestrator-intent-priority` @ `f1c9cc82cf28b31bc2bf1030c36940ea908b6f4d` (27 nov 2026, 11:16 VET).  
**`main` en ese momento:** `be6b387` (22 nov 2026). `main` es ancestro de la punta y está **127 commits atrás**. El árbol de trabajo de esta auditoría no reconsultó Vercel ni Supabase en vivo: el estado de producción es el de los informes del repo, con fecha.

## Cómo leer las etiquetas

| Etiqueta | Significado |
| --- | --- |
| Implementado | Hay código en la punta `f1c9cc8`. |
| Probado | Hay prueba automatizada o informe de corrida en el repo. No implica producción. |
| Desplegado | Un informe nombra un deployment de producción. No se revalidó el 28 nov. |
| Pendiente | El código o el informe lo dejan abierto. |
| No autorizado | Una decisión escrita prohíbe activarlo sin un GO posterior. |
| Ausente | Se buscó en toda la punta y no existe. No darlo por hecho. |

El README de la raíz sigue siendo el texto inicial de Flutter. No describe este producto. La fuente útil está en `docs/`, `site/app/api/` y `supabase/migrations/`.

---

## 1. Qué es el proyecto

EL MENÚ XFA es la plataforma de kosmenu: menú público, pedidos, panel del comercio, app Flutter del negocio y asistentes de conversación. Superficies que los informes tratan como producción:

- Sitio Next: `elmenuxfa.com` (proyecto Vercel `kosmenu`).
- App Flutter web: `app.elmenuxfa.com`.
- Supabase de producción referenciado en código: `qqhberaayhohxlbbhdyi`.
- Supabase de Preview referenciado en código: `gsfxqzvmyzjjgpigrste`.

`main` no contiene el ecosistema de asistentes de WhatsApp. Ese trabajo vive en la punta y en ramas intermedias (`feature/discovery-assistant`, `release/wa-handoff-prod-00367a9`, `feature/conversational-ecosystem-unify`). La unificación conversacional está contenida en la punta. No mezclar un checkout de `main` con conclusiones de esta auditoría.

## 2. Arquitectura actual

Cuatro asistentes, más un adaptador de entrada de WhatsApp. El núcleo de handoff es compartido.

| Pieza | Dónde | Qué hace |
| --- | --- | --- |
| Tipos y URLs | `site/app/api/_lib/wa-handoff.ts` | Destinos `consumer_discovery`, `business_assistant`, `commerce_chatbot`. TTL 5 min; comercio 15 min. |
| Contexto | `site/app/api/_lib/conversation-context.ts` | Solo contexto no sensible. |
| Store | `site/app/api/_lib/wa-handoff-store.ts` | Memoria o Supabase `wa_handoff_codes` + RPC `wa_handoff_redeem`. |
| Canje | `POST /api/wa-handoff/redeem` | Peek o consume. `GET` responde 405. |
| Cliente | `site/app/_lib/conversation-handoff-client.ts` | sessionStorage tras el canje. |

Flujo implementado en la punta:

1. WaSender llega a `POST /api/wa-entry/webhook` → `processWaEntryEvent` (`site/app/api/wa-entry/_lib/process.ts`).
2. Si `PLATFORM_WA_MASTER` está activo y el número pasa `isMasterPilotAllowlisted`, corre `runWaMasterOrchestrator`.
3. Si no, corre el router clásico (`routeWaEntryEvent`): menús y enlaces, no el cerebro.
4. Master puede emitir un handoff opaco. El navegador o Flutter canjean el código y abren Discovery, Business o el chatbot del comercio.
5. El panel también puede emitir handoff al chatbot (`issueCommerceChatbotHandoff`).

Flags de entrada, todos **default apagados** en `site/app/api/wa-entry/_lib/config.ts`: `PLATFORM_WA_INBOUND`, `PLATFORM_WA_ROUTER`, `PLATFORM_WA_MASTER`, `PLATFORM_WA_MASTER_PUBLIC`, `PLATFORM_WA_ALLOW_REAL_WASENDER`. El adaptador por defecto es `sim` y el store por defecto es `file`. El adaptador `wasender` con router exige `PLATFORM_WA_ALLOW_REAL_WASENDER=1`.

## 3. Estado de cada asistente

### 3.1 wa_master

**Implementado.** Librería en `site/app/api/wa-master/_lib/`. No hay una ruta HTTP propia: lo invoca wa-entry. Orquesta identidad, memoria, intents y tres especialistas (consumer, commercial, admin). El cerebro (`PLATFORM_WA_MASTER_BRAIN`) y Gemini (`PLATFORM_WA_MASTER_ALLOW_GEMINI`) son opt-in.

**Default en código:** apagado. `PLATFORM_WA_MASTER_SIMULATE` default **true** (simula NLU sin HTTP a Google). `PLATFORM_WA_MASTER_PUBLIC` default false: sin allowlist no atiende a nadie, salvo apertura explícita.

**Escrituras:** no escribe catálogo, precios ni tasas. El especialista admin propone y, ante `confirmo`, exige `authGate`. Aunque la sesión figurara autorizada, responde que la API segura de escritura por WhatsApp aún no está armada (`write_api_pending` en `specialists/admin.ts`). `WaMasterAuthGate` de producción es in-memory: no hay un grant real por OTP o magic link cableado en `process.ts`.

**Identidad:** coincidencia de teléfono contra el catálogo. El propio código marca que el teléfono no es titularidad ni rol.

**Probado:** 13 archivos `site/tests/wa-master-*.test.ts`. `npm run test:wa-master` corre tres de ellos (orchestrator, closure, e2e). Desviaciones abiertas y codificadas como `it.fails` en `wa-master-memory-load.test.ts`: D1 (bebidas del restaurante activo caen a búsqueda de zona) y D2 (“Dime las papas” cae a “no te entendí”).

**Desplegado (informe, no revalidado):** piloto limitado el 24 nov 2026. Ver sección 4.

**No autorizado:** Master público, Master sobre el emisor `+584220451906`, y mutaciones administrativas por WhatsApp. `docs/wa-entry-env.example` dice no encender Master en ELMENUXFA1 sin GO.

### 3.2 Discovery

**Implementado.** UI `site/app/asistente/`. API `POST /api/asistente`. Desde WhatsApp: herramientas in-channel (`discovery-bridge`) y handoff a `/asistente?ref=wa#h={code}`.

**Responsabilidad:** buscar restaurantes en el directorio. No escribe pedidos, precios ni catálogo. No exige usuario. Hay cupo e IP rate limit. Si está apagado o sin cupo, la API responde `ok: true` con fallback: la UX no falla cerrada.

**Default:** `DISCOVERY_ASSISTANT_ENABLED` false. Gemini de producción queda bloqueado por `isDiscoveryGeminiLiveAllowed` hasta flags y ledger persistente.

**Desplegado (informe):** Paso B en `elmenuxfa.com` con el asistente encendido y `liveGemini: false` (`docs/discovery-paso-b-deploy-report.md`). Gemini en producción figura como no autorizado en el cierre.

### 3.3 Commerce Chatbot

**Implementado.** UI en `/v/{slug}?chatbot=1` (`ChatAssistantView`). API `POST /api/chat/{comercioId}`. Lo alcanzan el handoff de Master, el del panel y el query `?chatbot=1`. El WhatsApp del restaurante no entra a `/api/chat`: el inbox manda un enlace.

**Responsabilidad:** conversación de pedido de un comercio (catálogo, carrito, checkout, supervisión humana). No edita precios ni tasas del negocio.

**Autorización:** fail-closed en `commerce-auth.ts`. En producción, allowlist vacía niega a todos. También exige `comercios.chatbot_enabled` cuando el flag de comercio está activo. Flags: `CHATBOT_ENABLED` (default false), `CHATBOT_ALLOW_PRODUCTION`, `CHATBOT_ALLOWED_COMMERCE_IDS`.

**Desplegado (informe del 26 nov):** cutover de unificación con supervisión de chat **solo Trueno** (`0aa8c53b-07f1-446e-8b88-66c2b7ae89ea`, slug `pizzas-el-trueno`). No es una apertura pública del chatbot.

### 3.4 Business

**Implementado.** Superficie canónica: Flutter `lib/screens/business_assistant_screen.dart` llama `POST /api/asistente-negocio` con Bearer de Supabase. Fallback Next en `/asistente-negocio` (uso interno). URL canónica de los informes: `https://app.elmenuxfa.com/asistente`. El handoff de WhatsApp usa `?h=` porque el fragmento se pierde en Flutter.

**Autorización de sesión:** fail-closed. API apagada → 403. Sin Bearer, la charla pide login y no escribe. El token de confirmación va atado a `userId` + `comercioId` (HMAC, TTL corto, nonce anti-replay). El secreto dedicado es `BUSINESS_ASSISTANT_CONFIRM_SECRET`; si falta, el código cae al service role. Eso es un riesgo si el secreto dedicado no está puesto en el entorno.

**Roles:** `permissions.ts` distingue owner/administrador, caja, cocina, marketing. Crear o borrar productos, tasa, pagos, delivery y perfil pasan por `canManageCatalog` o `canManageSettings`. **Precio, disponibilidad, horario y en línea no pasan por ese chequeo** ni al proponer (`tools.ts`) ni al aplicar (`applyConfirm`). Cualquier miembro activo con sesión puede confirmar esos cambios. La tasa sí está protegida en la propuesta.

**Default:** `BUSINESS_ASSISTANT_ENABLED` false.

**Probado:** corpus de 250 ítems (`asistente-negocio-corpus-250`) y QA de aceptación en Preview (`docs/audit/`, `docs/AUDITORIA_CIERRE_BUSINESS_ADMIN_ASSISTANT.md`). Varias operaciones siguen marcadas “no disponible” en esa auditoría (alta real de producto, promos, staff). No tratar el corpus como paridad total con el panel.

**No autorizado:** tratar el enlace de handoff como permiso de escritura. El enlace no sustituye la sesión.

## 4. WhatsApp y Wasender

### Hechos de código e informes

| Dato | Dónde está | Lectura |
| --- | --- | --- |
| Sesión ELMENUXFA1 | Informes, no el código de la app | Los informes de piloto y de apertura dicen que la sesión, el webhook de esa sesión y la cola no se modificaron en esas activaciones. |
| Emisor `+584220451906` | Comentario en `wa-entry` config y pantallas de soporte Flutter | Número de plataforma. Master sobre ese número está marcado no autorizado. |
| Piloto `+584140821633` | Default de `PLATFORM_WA_MASTER_OWNER_DIGITS` y ejemplo de allowlist | Trueno / número de prueba. También aparece en tests de teléfono; no asumir que todo uso del número es el piloto de Master. |
| Adaptador | `PLATFORM_WA_ADAPTER=wasender` en informes de health | La cola de salida de pedidos es `wasender_message_queue` → Edge `process-wasender-queue`, con `WASENDER_API_KEY` como primario. |
| Store | `PLATFORM_WA_STORE=supabase` en informes | Tablas `wa_entry_threads`, `wa_entry_seen_messages`, `wa_entry_outbound`, `wa_entry_send_locks`. Migración `20261124013000_wa_entry_router.sql`. |
| Master | Tablas `wa_master_profiles`, `wa_master_threads`, `wa_master_turns` | Migración `20261124040000_wa_master_assistant.sql`. El informe de piloto dice que en prod ya había filas. `DRAFT_20261125000000_wa_master_memory.sql` sigue en borrador. |
| Secundaria | `docs/whatsapp-universal-entry-secondary-session.md` | Sesión `ELMENUXFA-WA-ENTRY-TEST` documentada como no creada. `WASENDER_API_KEY_SECONDARY` se retiró tras fallos de clave inválida. |

### Línea de tiempo documentada (no reconsultar estos flags como si fueran el 28 nov)

1. **23 nov, deploy controlado.** Código de wa-entry en prod con inbound y router en 0. Webhook ELMENUXFA1 sin cambio. Informe: `docs/whatsapp-universal-entry-prod-controlled-deploy-report.md`.
2. **23 nov 21:48 VET, prueba de recepción.** Allowlist funcional `584140821633`, envío real `sent` por la cola primaria. Apertura pública en ese informe: NO-GO. Informe: `docs/whatsapp-universal-entry-reception-verify-report.md`.
3. **23 nov 23:22 VET, apertura del router clásico.** Informe `docs/whatsapp-universal-entry-public-open-ready-report.md`: veredicto “GO — bot público activo”, `ENFORCE_ALLOWLIST=0`, allowlist vacía, deployment `dpl_7z5ijsGjxc4yAXmoVS22S6A8mqFH`. Esto es el router clásico, no Master.
4. **24 nov, piloto Master.** `docs/whatsapp-master-assistant-pilot-final-report.md`. Deployment `dpl_BSrmD1jNVcBniTvQdAVShiVTyMbE`. Master solo para `584140821633`, Gemini real, memoria en prod. Un número outsider (`584120019888`) recibió el router clásico. GO del piloto. NO-GO de Master público. ELMENUXFA1 “no tocado” en ese informe.
5. **24 nov, control humano.** `docs/wa-public-bot-control-final-report.md` sobre `release/wa-handoff-prod-00367a9`: activación pública NO, migraciones de ese corte no aplicadas, Master público NO-GO. Pruebas de simulación 8/8. No es una medición contra el número principal.
6. **26 nov, cutover de unificación.** `docs/audit/PROD_CUTOVER_UNIFICACION_ROLLBACK_2026-11-26.md`. Next `dpl_HhHhyxdbQ1LnksqMKkDZeCTAckjK`, Flutter `dpl_BcSEFeDVt4N7mWwgLNNWjPTHvv9w`, git `7e08233`. Supervisión Trueno con `CHAT_SUPERVISION_*=1`. Rollback documentado a `dpl_2ir7HPWbMgHV6Q6oLU9dh6owa5MQ` (Next) y `dpl_4AA3TTJeYvHzYP1rV8rd4kiJehQg` (Flutter), más kill suave de supervisión y de `CHATBOT_ENABLED`.

La punta `f1c9cc8` (27 nov) es posterior a ese cutover. **No hay informe de que `f1c9cc8` esté en producción.** Los arreglos de continuidad, de “Sin respuesta” y de claim/send-lock pueden estar solo en la rama.

### Mensajes inyectados y mensajes realmente recibidos

No existe `docs/QA/informe-primera-prueba-real-whatsapp.md`. No hay un volcado de webhook en el repo que separe fixtures de tráfico entrante.

Lo más cercano es la tabla de 10 turnos del informe de piloto del 24 nov. Ese informe los presenta como webhook firmado hacia `+584140821633` (saludos, zona Caracas, menú, alta “Pizza Nova Pilot”, cambio de precio rechazado, escalada a humano). Esta auditoría no releyó logs de Wasender ni filas de `wa_master_turns`. Hay que tratar esa tabla como afirmación del informe, no como tráfico reverificado el 28 nov. Las pruebas Vitest y los smoke de Preview son inyectados por definición.

### Estabilidad del adaptador

En la punta están los commits `9d6ef75` (claim que se libera si hay error, lock de envío que responde error y no traga el mensaje en silencio, dedupe por respuesta) y `66ee33a` (notas de voz que Wasender rechazaba como webm). La cola global, el fallback de sesión secundaria y el arreglo de intentos están en migraciones de septiembre 2026. Siguen riesgos de código: envío de encuestas rechazado si `PLATFORM_WA_POLL_SEND` no tiene el Edge de polls; contención del lease en `claim_wasender_message`; la sesión secundaria solo actúa si el worker recibe `p_has_secondary`.

Notificaciones de pedido (implementadas en la punta y ya en `main`, sin diff en los archivos de notify): `dispatch-order-notification.ts` → Edge `notify-order`, y `send-order-whatsapp.ts` → `enqueue_wasender_message`. El kill switch del bot de plataforma no debe tocar esa cola; el informe de control humano lo afirma así.

## 5. Promptfoo y el laboratorio descrito

**Ausente en toda la punta**, búsqueda por nombre y por contenido:

- `docs/QA/`
- matriz `coverage.json`
- informes H1, H2, H3, H4, H5, H6, H6-C
- Promptfoo (`promptfoo`, `promptfooconfig`, visor, evaluación offline, captura anonimizada)
- `informe-primera-prueba-real-whatsapp.md`
- las cifras 503 capacidades, 54 verificaciones objetivas y 110 pruebas deterministas de regresión H1–H6C

No inventar ese laboratorio ni marcar esas fases como cerradas. Lo que sí existe, y no debe duplicarse:

- 172 archivos `site/tests/*.test.ts` (Vitest; CI `npm test`).
- 51 archivos `test/*_test.dart`.
- 4 pruebas bajo `supabase/functions/`.
- Corpus de 250 del asistente de negocio y guía de 250 del cerebro (`guia250.json`, `wa-master-brain-guide250.test.ts`).
- Matrices de handoff y de RLS en `docs/audit/` y `site/tests/security/`.
- Scripts selectivos: `test:wa-entry`, `test:wa-master`, `test:supervision-e2e`. No hay script de Promptfoo ni de chatbot o discovery por separado.

Conteo aproximado de casos `it`/`test` en la punta, solo como orden de magnitud, no como “110 de H1–H6C”: wa-master ~158, wa-entry y afines ~118, discovery ~39, chatbot ~301, business ~121, security ~91.

## 6. Decisiones ya escritas que siguen vigentes

- No abrir Master al público (`PLATFORM_WA_MASTER_PUBLIC` permanece no autorizado).
- No encender Master en `+584220451906` / ELMENUXFA1 sin GO explícito.
- El piloto Master, si sigue armado, es solo `584140821633`.
- El chatbot de producción que el cutover describe es Trueno, no un allowlist global.
- Teléfono de WhatsApp no autoriza escritura administrativa.
- El handoff no otorga sesión de panel.
- Gemini de Discovery en producción no quedó autorizado en su cierre.
- No dropear tablas `chat_*` ni de handoff al hacer rollback: son aditivas.
- Kill suave documentado: `PLATFORM_WA_MASTER=0`, `CHAT_SUPERVISION_ENABLED=0`, `CHAT_SUPERVISION_WASENDER=0`, `CHAT_SUPERVISION_HUMAN_TAKEOVER=0`, `CHATBOT_ENABLED=0`.

Estas decisiones están en informes. No se releyeron las variables vivas de Vercel el 28 nov. Un informe del 23 nov dejó el router clásico público; uno del 24 nov dejó Master en allowlist. Pueden coexistir. Confirmarlo es lectura de `/api/wa-entry/webhook` health, no un cambio de flags.

## 7. Problemas detectados

1. **RBAC incompleto en Business para precio, disponibilidad, horario y en línea.** Cualquier miembro activo con Bearer puede proponer y confirmar. La tasa y el alta/baja de catálogo sí miran rol. WhatsApp no aplica estos writes.
2. **Auth administrativa de WhatsApp es un stub.** `confirmo` no escribe, y el gate de sesión no se otorga en producción.
3. **Identidad de comercio por teléfono.** Sirve para contexto y para no fingir escritura. No es dueño ni rol.
4. **Continuidad D1 y D2** siguen rotas a propósito (`it.fails`). El commit `f1c9cc8` ataca “Sin respuesta” y una ubicación mal resuelta en Business; no cierra D1/D2.
5. **Handoff silencioso.** `issueMasterHandoff` puede devolver null y el usuario se queda sin enlace. En Preview, sin credenciales de Preview, el store de handoff es memoria de proceso.
6. **Informes de producción se pisan por fecha.** Router público el 23 nov por la noche, Master solo piloto el 24, unificación Trueno el 26, y la punta del 27 sin informe de deploy. No hay una sola frase “así está prod ahora”.
7. **`main` no es el producto conversacional.** Trabajar o desplegar desde `main` pierde wa_master, Discovery integrado y el asistente de negocio de la punta.
8. **Secreto de confirmación.** Si `BUSINESS_ASSISTANT_CONFIRM_SECRET` no está definido, el HMAC usa material de service role.
9. **Simulación por defecto.** Con Master encendido y sin tocar el flag, `PLATFORM_WA_MASTER_SIMULATE` queda true. El piloto documentado lo puso en 0 a propósito.
10. **El laboratorio Promptfoo / H1–H6C no está en el repo.** Tratarlo como cerrado contradice el árbol.

## 8. Pendientes reales

- Cerrar el rol en `proposePrice`, `proposeAvailability`, `proposeHours`, `proposeEnLinea` y en `applyConfirm` para esas ops. Hoy es parcial.
- API de escritura por WhatsApp: ausente a propósito. No construirla sin autorización.
- Grant real del `WaMasterAuthGate`: ausente.
- D1/D2 de menú del restaurante activo: pendiente, con prueba que falla mientras existan.
- Visibilidad cuando el handoff no se emite, y store durable también en Preview.
- Tickets de soporte humano del bot de plataforma: en memoria. El informe de control dice que la persistencia durable necesita migración y autorización.
- `DRAFT_20261125000000_wa_master_memory.sql`: no aplicado; es borrador.
- Saber si el router clásico sigue público y si el piloto Master sigue armado: pendiente de lectura, no de cambio.
- La punta `f1c9cc8` respecto del deployment del 26 nov (`7e08233`): pendiente de decidir si se despliega. No está autorizado por esta auditoría.
- Promptfoo, `docs/QA/`, matriz de 503 y las 54 verificaciones: ausentes. Crearlos sería trabajo nuevo, no una continuación.

## 9. Próximos cinco trabajos

En este orden, y sin tocar producción ni secretos hasta un GO aparte:

1. Leer el health vivo de `/api/wa-entry/webhook` y anotar flags efectivos (inbound, router, allowlist, Master, simulate, adapter). Solo lectura. Reconciliar el router público del 23 nov con el piloto del 24 nov.
2. Corregir en rama el RBAC de precio, disponibilidad, horario y en línea para que usen las mismas reglas que la tasa y el catálogo. Cubrirlo con prueba. No desplegar.
3. Arreglar D1 y D2 hasta que `it.fails` pase a `it`, sin relajar la prueba.
4. Hacer explícito el fallo de handoff (no tragar el null) y comprobar que Preview no depende de un store solo en memoria cuando se canjea de verdad.
5. Decidir, por escrito, si el laboratorio Promptfoo se construye desde cero. No hay uno que extender. Hasta esa decisión, no añadir otro dashboard ni otra suite paralela a Vitest.

## 10. Reglas de trabajo para el siguiente cambio

- No reconstruir lo que ya está en `site/app/api/wa-master`, `wa-entry`, `asistente`, `chat` o `asistente-negocio`.
- No duplicar el conjunto de pruebas Vitest ni inventar un segundo laboratorio.
- No crear otro dashboard. El control de operador existente es `/admin/wa-control`.
- No instalar dependencias para “completar” Promptfoo: Promptfoo no está.
- No modificar Production, credenciales, ni la allowlist.
- No habilitar el chatbot fuera de Trueno ni Master fuera de `584140821633`.
- No aplicar migraciones draft ni dropear tablas de chat, handoff, wa_entry o wa_master.
- El rollback de código del 26 nov está en la sección 4. No sustituirlo por un redeploy a `main`.

## 11. Mapa corto de ramas

| Rama | Relación con la punta | Nota |
| --- | --- | --- |
| `main` (`be6b387`) | 127 commits atrás | Supervisión de chat mergeada el 22 nov. Sin wa_master. |
| `feature/discovery-assistant` | Contenida en la punta | Cierre de Discovery y ledger. |
| `release/wa-handoff-prod-00367a9` | Contenida en la punta | Handoff y control humano. Informe del 24 nov: sin migraciones de ese corte. |
| `feature/conversational-ecosystem-unify` | Contenida en la punta | Cutover documentado en `7e08233`, no en la punta actual. |
| `fix/wa-orchestrator-intent-priority` | Esta punta | Intent, continuidad, D1/D2 aún abiertos, fix de “Sin respuesta”. |
| `perf/prod-safe` | Atrás y divergente | No usarla como base del trabajo conversacional. |
| `security/phase-2a-preview` | Atrás (oct 2026) | No es el estado de los asistentes. |
