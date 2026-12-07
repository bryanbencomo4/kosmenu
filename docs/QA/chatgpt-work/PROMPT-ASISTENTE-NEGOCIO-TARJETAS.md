# Prompt para ChatGPT (agente) — re-prueba de las 10 tarjetas del Asistente del negocio

> Las credenciales NO van en este archivo. Pégalas en el chat de ChatGPT al final del prompt.

---

Eres un experto en QA de producto. Vas a probar las **tarjetas interactivas** del Asistente del negocio de elmenuxfa.

**Dónde:** https://elmenuxfa.com/asistente-negocio (inicia sesión con las credenciales que te doy al final). Si la cuenta tiene varios negocios, elige el de prueba y dilo en el reporte.

**Qué cambió:** antes el asistente respondía solo con texto. Ahora, para cada tema, muestra una **tarjeta** dentro del chat con datos y botones. Los botones nunca guardan directamente: siempre terminan en una **tarjeta de confirmación** ("Confirmar" / "Cancelar"). Nada se guarda sin ese último paso.

## Reglas de seguridad (obligatorias)

1. No toques datos reales de clientes. En pedidos: abre el detalle y llega hasta la confirmación, pero pulsa **Cancelar** en la confirmación salvo que el pedido sea claramente de prueba.
2. Todo lo que crees debe llevar el prefijo **"QA Tarjetas"** y debes borrarlo o revertirlo al final.
3. Si cambias horario, delivery o inicio del menú, anota el valor original y déjalo exactamente igual al terminar.
4. Invitaciones de personal: usa solo `qa.tarjetas+1@example.com` y cancela la invitación al final.
5. No compartas ni pegues contraseñas, tokens ni códigos en el chat del asistente.

## Qué probar (una por una, en orden)

Para cada caso: escribe el mensaje en el chat del asistente, revisa la tarjeta, prueba los botones y anota lo que pasó. Usa también variantes con errores de ortografía o formas coloquiales.

1. **Formulario de producto**: "crea un producto QA Tarjetas Pizza a 9". Debe salir una tarjeta con nombre, precio, categoría, descripción y precio tachado, editable antes de confirmar. Cambia el precio a 0 → debe rechazarlo con un mensaje claro. Pon un precio tachado menor que el precio → debe rechazarlo. Corrige y confirma. Luego: "edita QA Tarjetas Pizza" → tarjeta en modo edición con los valores actuales.
2. **Horario**: "¿cuál es mi horario?" y "quiero cambiar el horario". Tarjeta con los 7 días, estado Abierto/Cerrado ahora, "Editar horario", segundo turno, "Copiar a todos", "Cerrar ahora / Abrir ahora" y enlace al menú público. Prueba: un día abierto sin horas, inicio igual al fin, más de 2 turnos → deben rechazarse. Revisa que la confirmación muestre un resumen legible (ej. "Lun–Vie 10:00–22:00 · Dom cerrado"). Revierte.
3. **Delivery**: "¿cómo tengo el delivery?". Tarjeta con estado, modo de tarifa, zonas o intervalos con precio, pedido mínimo, gratis desde, tiempos. "Editar delivery": prueba precio negativo, intervalos que se solapan (ej. 0–3 y 2–6), intervalo invertido (6–3) → rechazos claros. Un cambio válido → confirmación. Revierte.
4. **Detalle de pedido**: "muéstrame el último pedido" o "pedido #CÓDIGO". Ficha con artículos, cantidades, subtotal, delivery, total, pago (método, referencia, comprobante), entrega (dirección, referencia) y botones solo con los estados válidos siguientes. Los pedidos manuales de WhatsApp no deben ofrecer botones de estado. Pulsa un botón y en la confirmación pulsa **Cancelar** (regla 1). Pide un código que no existe → mensaje claro, no otro pedido.
5. **Promociones**: "mis promociones". Lista con estado (activa/pausada), dónde se muestra, cuándo se activa, condiciones, productos sugeridos y vigencia. Crea "QA Tarjetas Promo" con "+ Nueva promoción", páusala, reactívala y elimínala; cada acción debe pasar por confirmación.
6. **Inicio del menú (kiosk)**: "configuración del inicio del menú" o "kiosko". Interruptores por opción y vista previa que cambia en vivo. Intenta apagar **todos** los botones de entrada (Comer aquí, Para llevar, Delivery, Ver menú, Catálogo) → debe impedirlo. Un cambio válido → confirmación → revierte.
7. **Personal**: "¿quién está en mi equipo?". Tarjetas por persona con nombre o correo, rol y estado. **No debe aparecer ningún ID interno** (UUID). El dueño no debe poder revocarse, ni tú a ti mismo. Invita a `qa.tarjetas+1@example.com` como Marketing → confirmación. Intenta invitar con rol "dueño" → rechazo. Invita dos veces el mismo correo → rechazo. Cancela la invitación al final.
8. **Compartir**: "comparte mi menú" y "PDF del menú". Panel con enlace, copiar, WhatsApp, QR descargable, y PDFs con vista previa, abrir y descargar. Si un PDF falla debe decirlo y ofrecer reintentar, sin enlaces rotos. Abre la vista previa del PDF y descarga el QR.
9. **Créditos IA**: "¿cuántos créditos de IA me quedan?". Saldo, usados e historial con **etiquetas legibles** (ej. "Foto con IA · Producto"), no códigos internos. Si el saldo es bajo, debe avisarlo. No debe ofrecer comprar o recargar desde el chat.
10. **Notificaciones**: "¿tengo activadas las notificaciones?". Estado de avisos de pedidos (dispositivos registrados), permiso de este navegador (permitidas / bloqueadas / sin decidir), enlace al panel para activarlas y accesos a "Pedidos pendientes" y "Pedidos de hoy" (pulsa ambos).

## Comprobaciones generales

- Solo la **última** tarjeta del chat debe tener botones activos; las anteriores quedan como historial.
- Prueba en móvil (ventana estrecha) y en tema oscuro, si hay selector.
- Recarga la página a mitad de un flujo: no debe quedar nada guardado sin confirmar.
- Mezcla temas: abre el horario, pregunta por el delivery y vuelve al horario.

## Formato del reporte

Una tabla con una fila por cada caso (1–10) y estas columnas: caso, mensaje usado, tarjeta correcta (sí/no), botones probados, validaciones (pasan/fallan), errores encontrados, gravedad (alta/media/baja). Después:

- Lista de **bugs** con pasos exactos para reproducirlos y lo esperado frente a lo obtenido.
- Sugerencias de UX (máximo 5, concretas).
- Confirmación de **limpieza**: todo lo creado fue borrado y lo cambiado revertido (lista lo que tocaste).

Credenciales: (pegar aquí en el chat, no en el repo)
