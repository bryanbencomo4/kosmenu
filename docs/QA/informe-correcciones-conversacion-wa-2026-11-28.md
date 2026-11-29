# Correcciones de conversación — asistente WhatsApp (consumidor) · 28-nov-2026

Rama: `fix/wa-orchestrator-intent-priority` · **No desplegado a Production.**

## Método

Se reprodujeron conversaciones reales de cliente contra el cerebro del Master WA (mundo QA aislado
`tests/fixtures/wa-qa-world.ts`, sin red ni Wasender). Cada respuesta que entorpecía al cliente se
corrigió y quedó fijada como prueba de regresión en `site/tests/wa-master-customer-conversations.test.ts`
(17 casos) y `site/tests/wa-master-memory-load.test.ts` (D1/D2).

## Commits

| Commit | Qué corrige |
|---|---|
| `ecf1853` | Pruebas WA declaran allowlist explícita tras el cambio fail-closed de `isAllowlisted` (13 pruebas rotas en la rama). |
| `3fc9ecb` | D1 «¿Qué bebidas tiene?» y D2 «Dime las papas» con restaurante activo (antes: «nadie tiene» / «no te entendí»). |
| `50f0c2a` | Nombre en minúsculas («me das el menu de toro bravo?»), plato como respuesta a «¿dónde estás?», pregunta tomada como nombre, «¿abren hoy?», «¿cómo pago?», «¿cuál es su número?», «quiero pedir 2» → traspaso al asistente del restaurante activo. |
| `63ea396` | «Cerca de ti» sin locales de otra ciudad (>60 km) cuando hay cercanos; «muéstrame otros» avanza de página y dice cuando no hay más; «volvamos a las hamburguesas de X» muestra sus hamburguesas y fija el contexto de «la más barata»; hablar de una categoría ya no se anota como pedido «1 HAMBURGUESAS». |

## Evidencia

- Suite completa `npx vitest run` (site/): **206 archivos / 1710 pruebas OK, 0 fallos** (45 skipped preexistentes).
- `npx tsc --noEmit`: OK · `eslint` en archivos tocados: OK.
- `npm run qa:det`: 224/224 · 503 inventariadas / 55 implementadas / **54 verificadas** (sin cambios).
- Promptfoo (`qa:pf`) **no ejecutado** en esta ronda: llama a proveedores reales; los proveedores wa_master/discovery/commerce siguen como stub (Etapa B pendiente).

## Pendiente conocido (no tocado)

- RBAC del asistente Business: cambios de precio/disponibilidad/horario no validan rol.
- Escrituras admin por WA siguen en `write_api_pending`.
- «¿Cómo pago?» sin métodos publicados responde con el enlace del menú; no se afirma nada del checkout sin verificarlo.

## Despliegue (autorizado por el usuario, 29-nov-2026 00:07 VET)

Production antes: `dpl_7Ywq6T8Ndi3cLKNPmyqWAFtEC2Zs` (agente en la nube: variantes de catálogo + registro de prospectos).
Esa línea **no estaba en esta rama**: se unió primero (`d6582be`, rama `release/wa-conversation-fixes-merge`).

- Verificación por hash de contenido contra los archivos del deploy vivo: `site/app`, `site/lib`,
  `site/public`, `site/components` y la raíz de `site/` son idénticos salvo `brain/menu.ts`,
  `brain/respond.ts`, `brain/topics.ts` y `types.ts`. Esos archivos solo los importa `wa-entry`.
- Subido desde un worktree limpio del commit (solo archivos versionados; sin `tmp/` ni `*.local`).
- Suite sobre la unión: 208 archivos / 1746 pruebas OK, 0 fallos · `tsc` OK.
- Preview `kosmenu-h29cmqq3i` READY (adaptador sim, sin envíos reales).
- Production `dpl_4LCrxeR15dGYvHffbKJYV8QB6DDT` READY en elmenuxfa.com. **Variables sin cambios**; health
  idéntico al anterior: wasender, Supabase prod `qqhberaayhohxlbbhdyi`, allowlist 1, enforce, secreto configurado.

## Rollback

1. Inmediato: `npx vercel promote dpl_7Ywq6T8Ndi3cLKNPmyqWAFtEC2Zs --scope bryanbencomo4s-projects`
   (o `npx vercel rollback` desde el proyecto).
2. Apagado suave si hiciera falta: `PLATFORM_WA_MASTER=0` (vuelve al router clásico) o `PLATFORM_WA_INBOUND=0`.

## Ronda 3 (29-nov-2026): producto vs atributos + respuestas con número

**Estado: en el repo, SIN desplegar.** Pendiente de autorización explícita para Preview/Production.

- **Bug «perro caliente pequeño» → «Toddy caliente»**: el resolvedor tomaba una sola palabra compartida ("caliente") como coincidencia y trataba el relleno de la frase («gustaría», «comprar», «puedo», «donde») como ingredientes no publicados. Ahora: el relleno conversacional no es atributo; la categoría del producto cuenta (Perros calientes → Clásico); con 2+ palabras el producto debe cubrir más de la mitad; el nombre del propio restaurante en la frase no es sabor; «caliente/calientes» son la misma palabra. Pruebas: `wa-master-offer-product-vs-attributes.test.ts`.
- **Respuestas con número**: la respuesta puede terminar en opciones 1️⃣2️⃣3️⃣; escribir solo el número (o «opción 2», «la 2», 2️⃣) hace lo que dice la opción. El orquestador traduce el número a la frase de la opción ANTES de que nadie lea el mensaje, así que permisos, validaciones y memoria aplican igual que si la persona lo hubiera escrito. Las opciones caducan a los 45 min, se borran con cualquier otra respuesta, y un número sin opciones vigentes conserva su significado anterior. Pruebas: `wa-master-quick-replies.test.ts`.
- **Dónde hay opciones**: saludo (buscar comida / ver menú / registrar negocio / hablar con una persona), lista de restaurantes (cada número abre ese menú; «Ver más opciones»), restaurante abierto (categoría, lo más barato, pedir, delivery, otros), respuesta de combinación (tamaños con precio, «Hacer mi pedido»).
- **Formato**: listas sin muro de enlaces (el número trae el enlace), 🟢/🔴 de estado, ficha de producto en 2 líneas, textos más cortos.
- **Otro hallazgo corregido**: «quiero hablar con una persona» escalaba pero respondía «no te entendí»; ahora responde el aviso de asesor.
- **Verificación**: Vitest completo 1784 pasan / 0 fallan (45 omitidas); `tsc` limpio; `qa:det` 224/224; informe 503 inventariadas / 55 implementadas / 54 verificadas. Pruebas antiguas actualizadas porque su contrato cambió a propósito: el listado ya no lleva enlaces, y se retiró la prohibición de «1️⃣» del corpus de 250 (ahora es una función).
- **Sin cambios** de variables de entorno, Wasender, webhook ni allowlist.

## Ronda 4 (29-nov-2026): menú principal y opciones en todos los mensajes

Origen: prueba real desde el número piloto tras el despliegue de la ronda 3. Cambios:

- **Menú principal siempre disponible**: escribir `0`, `menú`, `inicio`, `volver` o `reiniciar` reinicia la conversación (tarea, restaurante en mesa, búsqueda y preguntas pendientes se borran; el perfil y el historial se conservan) y devuelve el saludo con opciones.
- **Cada respuesta cierra con opciones**: opciones propias cuando las hay (lista de restaurantes, ficha, combinaciones, oferta de asistente); si no, el menú de la persona (consumidor: buscar comida / ver menú / registrar negocio / asesor; negocio vinculado: gestionar negocio / tasas y cobros / enlace de mi menú / buscar comida / asesor). Siempre termina en `0️⃣ Menú principal`. Excepción: una escalación a persona no lleva menú.
- **Pie separado del texto**: el redactor (Gemini) sigue redactando el cuerpo; el pie de opciones se añade después, así no se pierde.
- **Pregunta abierta manda**: si el bot espera una respuesta (p. ej. consumir o gestionar, o la ubicación), no pone menú por encima; un número suelto ahí pide la ubicación de nuevo en vez de listar restaurantes.
- **Oferta del asistente de negocio**: "1" = hacerlo con el asistente (enlace), "2" = lo hago yo en el panel.
- **«gracias por todo»** ya no responde «no te entendí».
- **«quiero hablar con una persona»** (y similares) escala con el aviso de asesor, sin «no te entendí».
- **Guardia anti-repetición**: compara sin el pie (si no, un eco pasaba desapercibido).

Verificación: Vitest 1793 pruebas pasan / 0 fallan; `qa:det` 224/224; informe 503 / 55 / 54. Pruebas nuevas: `wa-master-quick-replies.test.ts` (menú principal, pie en cada respuesta, negocio vinculado, ubicación con número). Pruebas antiguas actualizadas por cambio de contrato a propósito (listas sin enlaces, cuerpo + pie en vez de texto exacto).

Estado: en la rama, **sin desplegar a Production** en esta ronda.
