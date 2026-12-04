# FASE H6 — Plan integral (inventario restante 503)

**Estado:** plan aprobado · **H6-A implementado** (cierre `informe-fase-h6-a-cierre.md`, pendiente OK Bitech) · **resto de módulos sin implementar**.  
**Prerrequisito:** H5 cerrada y aprobada (2026-11-27).  
**Base objetiva tras H6-A (si se aprueba):** **46** `verificada` (CSV) · pendientes ~457.  
**Regla 11:** sin WhatsApp real · sin deploy · sin env prod · sin Supabase Auth/OAuth/mail reales · sin Trueno · sin comercios reales.

---

## Principios (no negociables)

1. **No inflar verificadas.** Conservar las 45; no recontar; no marcar `verificada` por Gemini solo.  
2. Distinguir siempre: **implementada** · **ejercitada** · **verificada** (det/E2E con fixture).  
3. Un módulo H6 = capacidad + prueba det (o Playwright acotado) + fila(s) 503 actualizadas.  
4. Roles fijos de asistentes: wa_master guía/redirige; discovery explora; commerce_chatbot pide; business administra con auth.  
5. Existir en web ≠ estar en el bot. `ui_only` / `web_only` no se “convierten” en bot para subir el contador.

---

## 0. Baseline ya verificada (no tocar)

| Bloque | IDs (resumen) | # |
|---|---|---:|
| G consumidor WA/handoff | A468–A472, A474 | 6 |
| H1 prospectos | A483–A485, A487–A488, A491–A492 | 7 |
| H2 catálogo | A244, A254–A255, A258–A263 | 9 |
| H3 ops | A245–A246, A251, A256–A257, A268, A272 | 7 |
| H4 admin | A267, A269–A270, A274–A276, A278–A279, A283 | 9 |
| H5 auth | A001, A008, A010–A011, A249, A502–A503 | 7 |
| **Total** | | **45** |

Ejercitada sin verificar (conservar): **A473** (ruta `/o/[code]` existe; wa_master no emite en discovery).

---

## 1. Clasificación del pendiente (458)

Los grupos **1–4** son **partición** del campo `expected` del CSV (suman 458).  
Los grupos **5–6** son **capas transversales** (una acción puede estar en 1–4 y también en 5 y/o 6).

| # | Grupo (pedido Bitech) | Criterio CSV / regla | Cantidad |
|---:|---|---|---:|
| 1 | Capacidades conversacionales | `bot_capability` pendiente | **21** |
| 2 | Funciones guiadas hacia la web | `guided` + `redirect` | **206 + 52 = 258** |
| 3 | Funciones exclusivas de la web | `web_only` | **41** |
| 4 | Microinteracciones de interfaz | `ui_only` | **138** |
| 5 | Integraciones externas | OAuth, mail, WA API, sync pagos, BCV, Maps/GPS, cámara/storage | **~35–45** (overlay) |
| 6 | Operaciones que requieren E2E | checkout, tracking, kit web, invite, short-links, flujos multi-superficie | **~60–80** (overlay) |

### Por asistente (pendientes)

| Asistente | Pendientes | bot | guided | redirect | web_only | ui_only |
|---|---:|---:|---:|---:|---:|---:|
| **business** | 253 | 19 | 200 | 0 | 17 | 17 |
| **commerce_chatbot** | 102 | 0 | 0 | 32 | 0 | 70 |
| **discovery** | 56 | 0 | 0 | 0 | 5 | 51 |
| **wa_master** | 47 | 2 | 6 | 20 | 19 | 0 |

---

## 2. Detalle por grupo

### G1 — Capacidades conversacionales (21)

**Asistentes:** business (19) · wa_master (2).

| Subconjunto | IDs | Implementado hoy | Falta | Auto (det) | Gemini | Playwright/móvil | Dependencias |
|---|---|---|---|---|---|---|---|
| Horarios UI-granular en chat | A082–A086 | H3 ya verifica `set_hours` (A256) a nivel franja/semanal | Toggles/franjas finos vía chat o reclasificar a guided/ui | Sí, dry-run si se modelan | Opcional typos | No | Fixture horarios H3; no duplicar A256 |
| Lecturas business | A247 métricas · A248 clientes | Parcial / gap `capacidad_bot_faltante` | Queries sintéticas + respuesta | Sí | Calidad | No | Auth H5; fixtures stats/clientes |
| Media producto | A250 · A265 · A266 | No en dry-run H2 | Upload sintético / clear image | Parcial (sin blob real) | No crítico | Móvil si cámara real | Storage mock; auth |
| Upsell / opciones | A264 · A273 | No | Propose→confirm dry-run | Sí | Ambiguo | No | Extender H2 fixture |
| Sync pagos | A271 | H4 lista/upsert; sync no | Mock sync o guided “abre panel” | Sí si mock | No | No | Integración externa (G5) |
| Perfil negocio | A277 | No dry-run | Propose→confirm perfil | Sí | Typos | No | Auth; no Trueno |
| QR/enlace menú | A280 | Parcial H1/panel | Emitir URL canónica en chat | Sí (contrato URL) | No | No | Slug fixture |
| Crear otro negocio | A281 | No | Flujo guiado + redirect registro | Guía det | Opcional | No | Auth; sin BD prod |
| Soporte humano | A282 | H1 soporte URL | Escalar inbox (sin tocar control humano prod) | Guía / contrato | No | No | Política inbox intacta |
| UX chat | A252 tema · A253 ir a inicio | UI | Preferencia local / deep link | Contrato o ui_only | No | Playwright | Superficie web |
| Backlog G | **A473** short-links · **A475** comprobante WA | Web `/o` existe; WA no emite | Emisión sintética / imagen turn | Det harness; **no WA real** | Continuidad | No | BL-G1; notificaciones |

**Meta verificación G1 (si se aprueba implementar):** pocas anclas nuevas (p. ej. 4–8), agrupando A082–A086 bajo A256 si no aportan capacidad distinta; no 21 verificadas.

---

### G2 — Guiadas hacia la web (258 = 206 guided + 52 redirect)

**Asistentes:** business (guided 200) · wa_master (guided 6 + redirect 20) · commerce_chatbot (redirect 32).

#### Guided business (200) — por área

| Área | # | Implementado | Falta | Verificable auto | Gemini | PW/móvil |
|---|---:|---|---|---|---|---|
| Productos | 33 | H2 chat cubre CRUD core | Panel Flutter pasos UI | Guía URL / no recontar H2 | No | Flutter/PW panel |
| Pedidos | 27 | H3 chat estados | Filtros/UI panel | Idem | No | PW panel |
| Branding | 15 | No en chat | Guía a panel branding | Contrato deep-link | No | PW |
| Onboarding / negocio perfil | 14+14 | H1/H5 puente | Pasos panel | Guía | No | PW |
| Delivery tarifas | 15 | H3 tarifa/zonas chat | Editor mapa/CSV | Guía o dry-run zonas | No | PW mapa |
| Plan / facturación | 12 | No | Guía plan (sin cobro) | URL oficial | No | No / PW checkout plan |
| Herramientas venta | 11 | Promos H4 parcial | Resto panel | Guía | No | PW |
| Operación WA | 10 | No | Guía config WA (sin API real) | Contrato | No | No |
| Tasas / pagos / staff / cats / QR / clientes / stats / cuenta | resto | H3/H4 parcial | Panel | No duplicar IDs H2–H4 | No | PW |
| Marketing restante | A486, A489, A490, A493 | H1 parcial | “Ir al panel con sesión”, precios, etc. | Det URLs | Opcional | No |

#### Redirect (52)

| Bloque | # | IDs orientativos | Qué es | Verificación |
|---|---:|---|---|---|
| Checkout comercio | 32 | A361–A392 | Pasos UI checkout | **E2E Playwright** (G6); no bot WA |
| Seguimiento pedido | 12 | A437–A444+ | Recibo / rating / cancel | E2E o contrato redirect + fixture |
| Kit Portamenú web | 8 | A494–A501 | Checkout kit en `/kit` | E2E web kit; H1 ya verificó enlace A488 |

**Regla anti-inflado:** un recorrido E2E puede **ejercitar** muchas filas redirect y marcar 1–3 anclas `verificada` (p. ej. “completar checkout fixture”), no 32.

---

### G3 — Exclusivas web (41 `web_only`)

**Asistentes:** business (17) · wa_master (19) · discovery (5).

| Área | # | Ejemplos | Implementado | Falta | Auto | Gemini | PW |
|---|---:|---|---|---|---|---|---|
| Auth restante | 7 | A002–A007, A009… OAuth/recovery/invite | H5 guía login/register/next | **No** Auth real | Contrato URL only | No | PW login **solo staging/fixture** si Bitech autoriza aparte |
| Conversaciones supervisión | 7 | Inbox panel | Código prod existe | Prueba UI | No | No | PW |
| Enlaces cortos | 8 | `/o/[code]` | Ruta existe | Emisión + canje det | Sí harness | No | Opcional |
| Invite repartidor | 11 | Flujo invite | Parcial | Guía + E2E | Parcial | No | PW |
| Notificaciones | 3 | Prefs | Panel | Guía | No | No | PW |
| Legal discovery | 5 | Términos etc. | H1 A492 parcial | Resto enlaces | Contrato URL | No | No |

---

### G4 — Microinteracciones UI (138 `ui_only`)

**Asistentes:** discovery (51) · commerce_chatbot (70) · business (17).

| Superficie | # | Estado | Cómo cubrir sin inflar |
|---|---:|---|---|
| Landing / directorio | 33 | UI web | Suite Playwright “smoke directorio” → ejercita N, verifica 1–2 anclas |
| Chatbot restaurante chips/carrusel | 26 | UI | PW o component tests |
| Catálogo / carrito | 27 | UI | PW carrito; BL-G2 auto-carrito = desarrollo aparte |
| Menú público home | 17 | UI | PW `/v/{slug}` |
| Discovery /asistente | 18 | UI | PW + regresión Gemini calidad (no verificadas) |
| Navegación shell business | 17 | UI | PW panel smoke |

**Gemini:** útil para calidad conversacional discovery/chatbot; **cero** incremento de verificadas.  
**Móvil:** Flutter `ui_only` del panel → pruebas dispositivo/integration cuando exista harness; fuera del dry-run H actual.

---

### G5 — Integraciones externas (overlay ~35–45)

| Integración | Acciones típicas | Estado | En H6 dry-run | Requiere OK aparte |
|---|---|---|---|---|
| Supabase Auth / OAuth Google-Apple | A002–A004 | Prohibido real (regla 11) | Solo URLs / mocks | Auth staging |
| Mail recovery | A005–A006, A221 | Prohibido envío real | Guía link oficial | Proveedor mail |
| WhatsApp Cloud API | ops WA, A473 emisión, A475 | Router OFF | Harness sintético | Pilot WA |
| Sync métodos pago / pasarelas | A271 | No | Mock | Credenciales |
| BCV / FX auto | A089–A091 | H4 manual only | Seguir sin API | API BCV |
| Maps / GPS | A369–A372 | Checkout web | PW con mock geo | Keys Maps |
| Cámara / storage imágenes | A250, A383–A386, A475 | Parcial | Fixture bytes | Storage |

---

### G6 — Operaciones E2E (overlay ~60–80)

| Flujo | Acciones | Superficies | Dependencias | Criterio cierre módulo |
|---|---|---|---|---|
| Checkout pedido | A361–A392 | commerce web | Fixture comercio QA; sin Trueno | 1 E2E happy-path + 1 deny |
| Tracking / rating | A437–A444 | web (+ guía WA) | Pedido fixture | E2E recibo |
| Kit checkout | A494–A501 | `/kit` | Sin cobro real | E2E hasta “pedido kit simulado” o stop antes de pago |
| Short-links | A473 + web_only `/o` | wa_master synth + web | BL-G1 | Det emisión + redeem |
| Invite repartidor | 11 web_only | web | Tokens synth | E2E accept |
| Handoff (ya G) | A471–A472 | hecho | Regresión | No reabrir salvo regresión |

---

## 3. Qué está implementado vs qué falta (síntesis)

| Dominio | Implementado (evidencia) | Falta para H6 |
|---|---|---|
| Consumidor WA búsqueda/delivery/handoff | G verificadas | A473 emisión; A475 imagen; BL-G2/G3 |
| Prospectos | H1 | Marketing residual A486/A489/A490; kit web E2E |
| Catálogo / pedidos / delivery / admin chat | H2–H4 dry-run | bot restantes (upsell, imagen, perfil, métricas…); guided panel |
| Auth estados | H5 sintético | OAuth/mail reales **fuera** hasta autorización |
| Checkout / tracking / UI rica | Código web existe | Playwright + fixtures; no contar cada clic |
| Panel Flutter | App existe | Integration/UI tests; guided “abre pantalla X” |

---

## 4. Módulos de entrega propuestos (agrupables)

Cada módulo = entrega completa. **No implementar** hasta aprobación del plan.

| Módulo | Nombre | Grupo(s) | Esfuerzo | Anclas verificables orientativas (no inflar) | Independiente? |
|---|---|---|---|---|---|
| **H6-A** | Backlog G (A473, auto-carrito, continuidad) | G1 + G6 + BL | M | A473 (+ ejercitar carrito sin 20 IDs) | Sí (prioridad residual G) |
| **H6-B** | Business chat residual (lecturas + perfil + QR + upsell/opciones) | G1 | M–A | 4–6 bot anclas | Sí; reusa H2/H5 |
| **H6-C** | Media producto (imagen/clear) dry-run | G1 + G5 mock | M | A265/A266 (A250 guía) | Relativo a storage mock |
| **H6-D** | Marketing / panel residual (A486…) | G2 | B | 1–2 guided URLs | Sí |
| **H6-E** | Kit `/kit` E2E (sin cobro) | G2 redirect + G6 | M | 1 ancla kit checkout simulado | Sí; Playwright |
| **H6-F** | Checkout comercio E2E fixture | G2 + G4 + G6 | A | 2–3 anclas (iniciar/completar/deny) | Sí; Playwright; mock geo/pago |
| **H6-G** | Tracking / calificación / cancel | G2 + G6 | M | 1–2 anclas | Depende pedido fixture |
| **H6-H** | Short-links + invite repartidor | G3 + G6 | M | A473 + 1 invite | Synth tokens |
| **H6-I** | Panel smoke Playwright (guided+ui shell) | G2 + G4 | M | 1–2 smokes; resto ejercitado | Independiente UI |
| **H6-J** | Discovery/chatbot UI smoke | G4 | M | 1–2; Gemini calidad aparte | Independiente |
| **H6-K** | Auth OAuth/recovery **real** | G3 + G5 | A | Solo si Bitech rompe regla 11 parcialmente en staging | **Bloqueado** por regla 11 |
| **H6-L** | Cola panel guided restante (branding, plan, WA ops…) | G2 | A (largo) | Guías por área, 1 ancla/área máx | Muchas pantallas; no un solo PR |

**Desarrollo independiente obligatorio:** H6-K (Auth real), sync pasarelas reales, BCV live, WA Cloud API pilot, Flutter device farm.

**Agrupables en un sprint:** H6-A+D; H6-B+C; H6-E; H6-F (solo); H6-I+J.

---

## 5. Hoja de ruta ordenada

Prioridad = valor conversacional / riesgo / dependencias resueltas · Effort B < M < A.

| Orden | Módulo | Prioridad | Effort | Depende de | Criterio de finalización |
|---:|---|---|---|---|---|
| 1 | **H6-A** backlog G | Alta | M | Fixtures G; sin WA real | A473 det emisión+canje synth; BL-G2 det prefill carrito **o** documentado como guided; BL-G3 regresión Gemini leída (no +verificadas) |
| 2 | **H6-B** business chat residual | Alta | M–A | H2/H5 | ≥4 anclas bot nuevas con propose/confirm o lectura fixture; regresión 45 |
| 3 | **H6-D** marketing residual | Media | B | H1 URLs | A486 (y afines) det URL; sin Auth real |
| 4 | **H6-C** media dry-run | Media | M | Mock storage | A265/A266 det; A250 guided si no hay cámara |
| 5 | **H6-E** kit E2E | Media | M | Playwright; sin pago real | 1 E2E kit hasta pre-pago o mock |
| 6 | **H6-H** short-links + invite | Media | M | Tokens synth | Canje `/o` + invite accept fixture |
| 7 | **H6-F** checkout E2E | Alta valor / A effort | A | Playwright; mocks pago/geo | Happy-path + deny; ≤3 verificadas nuevas |
| 8 | **H6-G** tracking | Media | M | Pedido fixture | Recibo + rating dry/E2E |
| 9 | **H6-I** panel smoke | Baja–media | M | PW | Smoke shell; guided ejercitadas |
| 10 | **H6-J** discovery/chatbot UI | Baja–media | M | PW | Smoke UI; Gemini opcional calidad |
| 11 | **H6-L** cola guided panel | Baja | A | I | Por sub-área; 1 ancla/área |
| — | **H6-K** Auth real | Bloqueado | A | Excepción regla 11 | No planificar activación aquí |

**Techo orientativo de verificadas nuevas en todo H6:** preferir **≤25–40** anclas de alta señal sobre 458 filas, el resto **ejercitado** o **implementado sin verificar**. Meta por submódulo: 2–8, no 50.

---

## 6. Matriz de métodos de prueba

| Método | Para qué | No para qué |
|---|---|---|
| **Vitest / dry-run** | bot_capability, contratos URL, auth synth, propose→confirm | Clics UI, OAuth real |
| **Gemini real acotado** | Typos, ambiguos, cambio de tema, calidad | Sumar `verificada` |
| **Playwright** | Checkout, kit, tracking, smokes UI, inbox | Sustituir pruebas de permiso/HMAC |
| **Móvil / Flutter** | ui_only panel, cámara, APK flows | Contar verificadas sin harness |
| **E2E multi-superficie** | Handoff ya cubierto; short-links; invite | WA Cloud real |

---

## 7. Criterios globales de finalización H6

H6 **no** exige 458 verificadas. Se considera cerrable cuando:

1. Backlog G (H6-A) resuelto o explícitamente deferido con OK Bitech.  
2. bot_capability pendientes de business materialmente cubiertos o reclasificados (gap documentado).  
3. Al menos un E2E checkout fixture y un E2E kit/tracking **o** deferidos con justificación.  
4. Smokes UI discovery + panel sin regresión de las **45**.  
5. CSV actualizado solo con evidencia; informe de cierre H6.  
6. **Cero** activación WA/router/deploy/Auth real salvo orden explícita posterior.

---

## 8. Fuera de alcance de este plan (hasta nueva orden)

- Implementar cualquier módulo H6.  
- WhatsApp real / `PLATFORM_WA_MASTER_ROUTER`.  
- Deploy / env producción.  
- Supabase Auth / OAuth / recovery mail reales.  
- Escrituras a Pizzas El Trueno u otros comercios reales.  
- Inflar verificadas por filas `ui_only`/`redirect` individuales.

---

## 9. Artefactos de apoyo

- CSV: `docs/QA/plan-cobertura-503.csv`  
- Stats generados para este plan: `docs/QA/_h6-pending-stats.json` (auxiliar; no es entrega de producto)  
- Backlog G: `docs/QA/backlog-post-g.md`  
- Cierres: H1…H5 en `docs/QA/informe-fase-h*-cierre.md`

---

## 10. Pedido a Bitech

Este documento es **solo el plan H6**.

¿Apruebas el alcance (módulos H6-A…L, techo anti-inflado, orden de ruta) para comenzar la implementación — y, si sí, con qué módulo arrancar (recomendación: **H6-A**)?
