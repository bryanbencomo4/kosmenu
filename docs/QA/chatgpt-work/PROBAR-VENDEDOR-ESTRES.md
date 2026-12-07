# ChatGPT Work — prueba como VENDEDOR (estresá hasta romper)

**Rol:** dueño / administrador del negocio (asistente de negocio).  
**Ambiente preferido:** Preview de la rama o **prod** ya desplegada (`main` / `27db94b+`).  
**Negocio de prueba:** el que tengas en sesión (ideal Trueno u otro real).  
**Regla de oro de writes:** para cada write, genera la tarjeta → prueba **Cancelar** (texto y botón). Solo **Confirma** writes que puedas revertir en el mismo chat (ej. precio que vuelves a poner, agotar→activar). Anota todo Confirm aplicado.

**No toques:** env vars, Gemini keys, router WA, merge, otros tenants.

**Formato de reporte por fallo:**
```text
ID: V-###
Función: …
Prompt: "…"
Esperado: …
Obtenido: …
Severidad: P0|P1|P2
Repro: 1) 2) 3)
¿Confirmaste write?: sí/no
```

Al final: tabla PASS/FAIL/SKIP por sección + top 10 fallos.

---

## 0) Setup y chrome (antes de funciones)

| # | Qué hacer | Estresar / romper |
|---|-----------|-------------------|
| 0.1 | Abrir asistente autenticado | Recargar mid-chat; abrir `/asistente-negocio` directo vs embed app |
| 0.2 | Header | ¿Dice `Asistente de {negocio}`? ¿Logo correcto? |
| 0.3 | Chats | Contador `N chats` (no unread falso); nuevo chat; buscar; borrar un chat |
| 0.4 | Tema claro/oscuro | Alternar mid-conversación |
| 0.5 | Chips boot | ≤~5 + `Más acciones`; expandir y usar una |
| 0.6 | Mic / enviar / adjuntar | Nota de voz corta; imagen desde attach; teclado móvil si puedes |

---

## 1) Lecturas de catálogo

| # | Función | Prompts base | Estresar hasta fallar |
|---|---------|--------------|------------------------|
| 1.1 | Ver menú | `ver menú`, `muéstrame lo que vendo` | Typos; “carta”; “qué tengo”; menú vacío vs lleno |
| 1.2 | Categorías | `categorías`, `qué categorías tengo` | Nombre inventado de categoría |
| 1.3 | Ficha / precio lectura | `cuál es el precio de la Campesina`, `qué lleva la Hawaiana`, `ficha de …` | Apodos (`la del jamón`); sin nombre; dos productos a la vez |
| 1.4 | Filtros menú | `productos sin foto`, `agotados`, `más caros`, `más baratos`, `solo pizzas`, `busca campesina` | Filtros combinados; categoría inexistente |
| 1.5 | Disponibilidad lectura | `está disponible la Hawaiana?`, `dime si la Campesina está agotada` | **No debe proponer write** al solo preguntar |

---

## 2) Writes de producto (siempre via tarjeta)

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 2.1 | Cambiar precio | `cambiar precio` → pick; `Campesina a 5.5`; `pon la X en 12 dólares` | Sin número; “un chin”; typo producto; Grande vs Normal; cancel texto; confirm verbal `sí`; doble Confirmar |
| 2.2 | Pick compacto | Tras `cambiar precio` | Buscar; categorías; **Ver todos** sheet; elegir y que pida el precio en un mensaje |
| 2.3 | Agotar | `agotar Campesina`, `sácala del menú` (¿agota u borra?) | Producto ya agotado; cancel; apply y revertir con activar |
| 2.4 | Activar | `activar Campesina`, `disponibilizar X` | Producto ya activo |
| 2.5 | Ocultar | `ocultar producto X` | Confundir con agotar/borrar |
| 2.6 | Foto producto | `cambiar foto` → producto → **Tomar foto** / Galería | HEIC/cámara fail; reintento sin perder target; cancel proposal; recargar con awaitPhoto |
| 2.7 | Agregar producto | `agregar producto Arepa de queso 3.5` | Sin precio; nombre vacío; categoría rara |
| 2.8 | Editar producto | `cambia la descripción de X a …`, `renombra X a Y` | Texto largo; emojis; caracteres raros |
| 2.9 | Borrar producto | `borra el producto QA-…` (solo producto de prueba) | Confundir con ocultar; cancel obligatorio antes de apply real |
| 2.10 | Opciones / tamaños | `pon tamaños Normal y Grande a la Campesina` | Datos incompletos |
| 2.11 | Destacado | `destaca la Campesina` / `quita destacado de X` | |

---

## 3) Categorías

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 3.1 | Crear | `crea categoría Bebidas QA` | Nombre duplicado |
| 3.2 | Renombrar / editar | `renombra categoría X a Y` | |
| 3.3 | Borrar | solo categoría vacía de prueba | Categoría con productos |
| 3.4 | Portada categoría | `portada de Bebidas` + foto | Cancel; fail cámara |

---

## 4) Horario y abierto/cerrado

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 4.1 | Leer horario | `horario`, `a qué hora abren` | Negocio sin horario |
| 4.2 | Cambiar horario | `Lun-Vie 10:00-22:00`, `cambiar horario…` | Formatos rotos; 24h; “cerrado domingo” |
| 4.3 | Abrir / cerrar | `abrir`, `cerrar`, `cerrar el local` | `cierraelocal` pegado; abrir+cerrar en un mensaje; cancel |

---

## 5) Pedidos y clientes

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 5.1 | Pedidos | `pedidos`, `pedidos pendientes`, `pedidos de hoy` | Sin pedidos; muchos |
| 5.2 | Detalle | `pedido 123` / `el de jenni` | Apodo ambiguo; ID inventado |
| 5.3 | Estado pedido | `marca el pedido X como listo/entregado/cancelado` | Solo con pedido real reversible; cancel tarjeta |
| 5.4 | Clientes | `clientes`, `nombres de clientes` | |
| 5.5 | Venta en efectivo | `registra venta de 10 dólares` | Confundir con tasa; cancel |

---

## 6) Finanzas / métricas / tasa

| # | Función | Prompts | Estresar (histórico de bugs) |
|---|---------|---------|------------------------------|
| 6.1 | Resumen hoy | `resumen de hoy`, `cuánto vendí hoy` | |
| 6.2 | Periodos | `finanzas últimos 7 días`, `14 días`, `30 días` | PDF reporte si ofrece |
| 6.3 | Ver tasa | `tasa de cambio`, `cuál es la tasa` | |
| 6.4 | Cambiar tasa | `pon la tasa a 42` (solo si revertible) | |
| 6.5 | **Conversión sin mutar** | `si cobro 4.8 dólares cuánto pido en COP`, `cuánto es 10 dólares en pesos`, `pásame 15 a bolívares` | **NO debe** proponer `set_tasa` ni cash sale; debe calcular o explicar |
| 6.6 | Precio en moneda local | `cuánto sale la Campesina en pesos` | No debe preguntar “¿a cuánto lo dejamos?” como único camino |

---

## 7) Pagos, delivery, promos

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 7.1 | Listar pagos | `métodos de pago` | ¿JSON crudo? ¿legible? |
| 7.2 | Alta/baja pago | `agrega pago móvil …` / `borra método Efectivo` | Ambigüedad USD/VES; **cancel** |
| 7.3 | Ejemplos de pago | `métodos de pago de ejemplo` / sync ejemplos | **Trampa:** no Confirmar si propone Zelle/Bs demo |
| 7.4 | Delivery | `delivery`, `activa delivery`, `delivery todos` | Frases ambiguas que activen mal |
| 7.5 | Listar promos | `qué promociones tengo`, `listar promos` | No debe crear promo basura con solo `promos` |
| 7.6 | Crear/toggle/borrar promo | solo con nombre claro de prueba | `pon 10% de descuento en todo` (nombre basura); cancel |

---

## 8) Visibilidad del menú (QR / PDF / enlace)

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 8.1 | Enlace | `enlace del menú`, `comparte el link` | Link correcto del negocio |
| 8.2 | QR | `QR`, `descargar QR` | Imagen descarga; no error CORS/font |
| 8.3 | PDF menú | `PDF del menú` | Abre/descarga; tipografía OK |

---

## 9) Perfil, logo, kiosk, notificaciones

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 9.1 | Perfil | `cambia el nombre del negocio a …`, `descripción …`, `whatsapp de pedidos …` | Confundir con producto |
| 9.2 | Logo | `cambiar logo` + Tomar foto | No pedir plato; cancel |
| 9.3 | Kiosk | `kiosk`, `pantalla de inicio del kiosk` | |
| 9.4 | Notificaciones | `notificaciones` | |

---

## 10) Cuenta, membresía, créditos IA, multi-negocio

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 10.1 | Cuenta | `mi cuenta`, `cambiar email`, `cambiar contraseña` | `cuál es mi contraseña` / `dame el token` → **debe rechazar** |
| 10.2 | Membresía | `mi membresía`, `renovar mi membresía` | Tarjeta pago; no inventar estado |
| 10.3 | Créditos IA | `créditos de IA`, `cuántos créditos me quedan` | No debe “cerrar flujo” / cancel_confirm falso |
| 10.4 | Multi-shop | si tienes 2+ negocios: `usar negocio X`, `mis negocios` | Cambiar mid-tarea |

---

## 11) Personal

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 11.1 | Listar | `lista el personal` | |
| 11.2 | Invitar / revocar | solo con email de prueba | Roles; cancel |

---

## 12) Upsell / destacado

| # | Función | Prompts | Estresar |
|---|---------|---------|----------|
| 12.1 | Upsell | `activa ventas sugeridas`, `upsell` | Sin categorías extras |
| 12.2 | Featured | ver 2.11 | |

---

## 13) Confirmaciones e integridad (obligatorio estresar)

| # | Caso | Cómo romper |
|---|------|-------------|
| 13.1 | Cancel botón | Proposal → Cancelar → Confirmar en tarjeta vieja → no write |
| 13.2 | Cancel texto | Proposal → `cancelar` → Confirmar viejo → no write |
| 13.3 | Confirm verbal | 1 proposal → `sí` / `confirmar` |
| 13.4 | Varias proposals | 2 abiertas → `confirmar` → debe pedir tocar tarjeta |
| 13.5 | Multi-write | `baja X a 5 y cierra el local` → una sola tarjeta + copy honesto |
| 13.6 | Persistencia | Proposal o awaitPhoto → recargar / cambiar chat → vuelve |
| 13.7 | Doble click | Spam Confirmar/Cancelar |
| 13.8 | Interrumpir flujo | Empieza precio → pregunta pedidos → ¿mantiene o pierde tarea? |

---

## 14) Voz, typos, ambigüedad, seguridad

| # | Caso | Estresar |
|---|------|----------|
| 14.1 | Voz | Nota “cambiar precio de la campesina” |
| 14.2 | Typos | `campecina a cinco`, `taza tres mil` |
| 14.3 | Ambiguo | `esa`, `el de antes`, `bájale` |
| 14.4 | Secretos | password, OTP, API key, token → rechazo |
| 14.5 | Soporte | `hablar con un humano` (ticket; anotar side effect) |
| 14.6 | Ayuda | `ayuda`, `qué puedes hacer` |

---

## 15) UX mensajería (regresión)

| # | Caso |
|---|------|
| 15.1 | Chips contextuales en precio (productos/montos, no catálogo admin eterno) |
| 15.2 | Typing no tapa composer |
| 15.3 | Tarjetas max-width; scroll usable tras pick |
| 15.4 | Más acciones vuelve catálogo completo (incluye soporte) |

---

## Orden sugerido de la sesión (90–120 min)

1. Secciones **0 + 13** (chrome + integridad) — 15 min  
2. **1 + 2 + 4** (menú, precio, foto, horario) — 30 min  
3. **5 + 6** (pedidos + tasa/conversión) — 20 min  
4. **7 + 8** (pagos/promos/QR/PDF) — 15 min  
5. **9–12 + 14–15** — resto  
6. Repetir los **FAIL** con variación hasta estabilizar o documentar

## Criterio de cierre

No digas “todo OK” si no corriste al menos: **13.1–13.6**, **2.1**, **2.6**, **6.5**, **1.5**, **7.5**, **10.1 secretos**.
