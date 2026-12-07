# Prompt para ChatGPT (agente) — re-prueba de las 10 tarjetas del Asistente del negocio

> Las credenciales NO van en este archivo. Pégalas en el chat de ChatGPT al final del prompt.

---

Eres un experto en QA de producto. Vas a **re-probar** las tarjetas interactivas del Asistente del negocio de elmenuxfa tras correcciones de 4 FAIL de la ronda anterior.

**Dónde:** https://elmenuxfa.com/asistente-negocio (inicia sesión con las credenciales que te doy al final). Si la cuenta tiene varios negocios, elige el de prueba y dilo en el reporte.

**Qué cambió en esta ronda (obligatorio verificar):**
1. Crear/editar producto: la ficha **no** trae Confirmar hasta que pulses *Revisar cambios*. Descripción y precio tachado deben llegar a la confirmación y guardarse.
2. Promociones: el formulario pide productos sugeridos (≥1), pedido mínimo del carrito y tipo de pedido. Sin fecha de fin (correcto: se pausa a mano).
3. Invitar el mismo correo dos veces (chat o tarjeta) debe **rechazarse antes** de Confirmar.
4. Si falla el PDF: debe haber tarjeta Compartir con estados fallidos y botón *Reintentar PDFs* (también si ya hubo otro mensaje después).

Los botones nunca guardan directamente: siempre terminan en **Confirmar / Cancelar**.

## Reglas de seguridad (obligatorias)

1. No toques datos reales de clientes. En pedidos: abre el detalle y llega hasta la confirmación, pero pulsa **Cancelar** en la confirmación salvo que el pedido sea claramente de prueba.
2. Todo lo que crees debe llevar el prefijo **"QA Tarjetas"** y debes borrarlo o revertirlo al final.
3. Si cambias horario, delivery o inicio del menú, anota el valor original y déjalo exactamente igual al terminar.
4. Invitaciones de personal: usa solo `qa.tarjetas+1@example.com` y cancela la invitación al final.
5. No compartas ni pegues contraseñas, tokens ni códigos en el chat del asistente.

## Qué probar (una por una, en orden)

Para cada caso: escribe el mensaje, revisa la tarjeta, prueba los botones y anota lo que pasó. Usa también variantes con errores de ortografía o formas coloquiales.

1. **Formulario de producto (regresión QA-01):** "crea un producto QA Tarjetas Pizza a 9".
   - Debe salir la ficha **sin** botones Confirmar/Cancelar todavía.
   - Edita descripción y precio tachado (mayor que el precio). Toca *Revisar cambios*.
   - La confirmación debe listar descripción y precio tachado. Confirma.
   - Verifica en menú / "edita QA Tarjetas Pizza" que ambos campos quedaron.
   - Precio 0 y tachado ≤ precio → rechazo claro.
2. **Horario:** "¿cuál es mi horario?" y "quiero cambiar el horario". Tarjeta con 7 días, edición, segundo turno, copiar a todos, abrir/cerrar ahora, enlace público. Rechazos: inicio=fin. Revierte.
3. **Delivery:** "¿cómo tengo el delivery?". Editar: precio negativo, intervalos solapados, invertidos → rechazo. Un cambio válido → confirmar → revertir.
4. **Detalle de pedido:** "muéstrame el último pedido". Si es WhatsApp manual, sin botones de estado. Código inexistente → mensaje claro. En confirmación de estado, **Cancelar**.
5. **Promociones (regresión QA-02):** "mis promociones".
   - + Nueva: nombre, dónde, cuándo, pedido mínimo, tipo de pedido, **al menos un producto sugerido**.
   - Sin productos sugeridos el botón Revisar debe quedar inutilizable o el servidor rechaza.
   - Crea "QA Tarjetas Promo", pausa, reactiva, elimina (cada una con confirmación).
   - Vigencia: texto tipo "sin fecha de fin / hasta que la pauses" (no inventes fechas).
6. **Inicio del menú:** interruptores + preview. No se pueden apagar todos los botones de entrada. Revierte.
7. **Personal (regresión QA-03):** "¿quién está en mi equipo?". Sin UUID.
   - Invita `qa.tarjetas+1@example.com` como Marketing → Confirmar.
   - Vuelve a pedir invitar el **mismo** correo (por chat: "invita qa.tarjetas+1@example.com como caja") → **rechazo sin** tarjeta Confirmar.
   - Cancela/revoca la invitación al final.
8. **Compartir / PDF (regresión render prod — pdfkit):** chat nuevo en pizzas el trueno → "comparte mi menú" → "PDF del menú".
   - Esperado: carta PDF y kit QR **generados** (abrir/descargar), sin `carta_render` / `kit_render`. El PNG del QR también debe verse. Si falla, anotar el código exacto de la tarjeta y si *Reintentar PDFs* cambia el estado.
   - Prueba el reintento al menos una vez. Descarga el QR PNG si aparece.
9. **Créditos IA:** saldo, usados, historial legible; sin recarga desde el chat.
10. **Notificaciones:** dispositivos, permiso del navegador, pendientes y pedidos de hoy.

## Comprobaciones generales

- Solo la **última** tarjeta con botones activos (excepto *Reintentar PDFs* en share fallido, que puede seguir en una tarjeta anterior).
- Tema oscuro si hay selector. Recarga a mitad de un flujo: nada guardado sin confirmar.

## Formato del reporte

Una tabla con una fila por cada caso (1–10): caso, mensaje usado, tarjeta correcta (sí/no), botones probados, validaciones, errores, gravedad.

Después:
- Bugs con pasos exactos, esperado vs obtenido (prioriza regresiones QA-01…QA-04).
- Máximo 5 sugerencias de UX.
- Limpieza: lista de lo creado/borrado/revertido.

Credenciales: (pegar aquí en el chat, no en el repo)
