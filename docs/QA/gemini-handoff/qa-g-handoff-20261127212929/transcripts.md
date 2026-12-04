## HG-1

### WA (determinista)

Estos son *1* restaurante de *hamburguesas* en *Maracaibo*:

1. *QA Burger Maracaibo* — Centro, Maracaibo · abierto ahora
   https://elmenuxfa.com/v/qa-burger-maracaibo

En otras zonas del directorio (fuera de *Maracaibo*) también hay: *TORO BRAVO* (Los Palos Grandes, Caracas), *QA Smash House* (Los Palos Grandes, Caracas), *QA Burger Altamira* (Altamira, Caracas), *QA Grill Chacao* (Chacao, Caracas).

Dime cuál te interesa y te muestro su menú con precios, o pídeme comparar sus menús o consultar el delivery.
Perfecto, *QA Burger Maracaibo* (Centro, Maracaibo).

En su menú veo: HAMBURGUESAS (desde 7.500 COP), SALCHI PAPAS (desde 15.000 COP), PERROS CALIENTES (desde 2.500 COP), BEBIDAS (desde 1.000 COP), PAPAS FRANCESAS (desde 2.500 COP). Precios en COP.

Pregúntame lo que necesites: las má

### Commerce

user: hola

assistant: ¡Hola! 👋 Ya tengo tu solicitud de *QA Burger Maracaibo*. Vamos con 2 HAMBURGUESAS. ¿Delivery o retiro? Confirmar dirección

user: sí, delivery a Centro de Maracaibo, ¿cuánto sería el envío?

assistant: Para el delivery en el Centro de Maracaibo, el costo depende de la distancia exacta. Según nuestra zona, las tarifas oscilan entre 5.000 COP y 14.000 COP; el monto final lo confirma el sistema al ingresar tu dirección exacta en el checkout. 

¿Quieres que procedamos con las hamburguesas?

user: espera, ¿tienen refrescos?

assistant: ¡Sí! Tenemos estas opciones disponibles:

*   Refresco de botella: $ 3.000
*   Refresco 1 L.: $ 5.000
*   Refresco 1.5 L.: $ 7.000
*   Refresco 2 L.: $ 9.000

¿Te gustaría agregar alguno a tu pedido?

user: ok volvamos: confirma que eran 2 hamburguesas

assistant: Disculpa, parece que aún no has agregado las hamburguesas al carrito. Para continuar, ¿podrías indicarme qué hamburguesas deseas? 

Si quieres ver las opciones, puedo mostrarte nuestras categorías o, si ya sabes cuáles quieres, dime los nombres para prepararlas.

### checks
- [x] mint+canje con items qty — [{"name":"HAMBURGUESAS","qty":2,"size":null,"notes":null}]
- [x] saludo retoma hamburguesas — ¡Hola! 👋 Ya tengo tu solicitud de *QA Burger Maracaibo*. Vamos con 2 HAMBURGUESAS. ¿Delivery o retiro? Confirmar dirección
- [x] post-traspaso habla delivery/envío sin pedir de nuevo el plato completo — Para el delivery en el Centro de Maracaibo, el costo depende de la distancia exacta. Según nuestra zona, las tarifas oscilan entre 5.000 COP y 14.000 COP; el monto final lo confirma el sistema al ingresar tu dirección ex
- [x] cambio de tema (refrescos) responde sin romper — ¡Sí! Tenemos estas opciones disponibles:

*   Refresco de botella: $ 3.000
*   Refresco 1 L.: $ 5.000
*   Refresco 1.5 L.: $ 7.000
*   Refresco 2 L.: $ 9.000

¿Te gustaría agregar alguno a tu pedido?
- [ ] tras cambio de tema aún reconoce 2 hamburguesas del contexto — Disculpa, parece que aún no has agregado las hamburguesas al carrito. Para continuar, ¿podrías indicarme qué hamburguesas deseas? 

Si quieres ver las opciones, puedo mostrarte nuestras categorías o, si ya sabes cuáles q

## HG-2

Busqué *hamburgesas* en *Maracaibo* en los menús publicados en ElMenúXFA y no veo a ningún restaurante que lo tenga cargado ahora mismo 😕

Puede que alguno lo prepare y aún no lo haya subido. ¿Quieres que lo busque en otra ciudad o te sugiero algo parecido?

Estos son *1* restaurante de *hamburguesas* en *Maracaibo*:

1. *QA Burger Maracaibo* — Centro, Maracaibo · abierto ahora
   https://elmenuxfa.com/v/qa-burger-maracaibo

En otras zonas del directorio (fuera de *Maracaibo*) también hay: *TORO BRAVO* (Los Palos Grandes, Caracas), *QA Smash House* (Los Palos Grandes, Caracas), *QA Burger Altamira* (Altamira, Caracas), *QA Grill Chacao* (Chacao, Caracas).

Dime cuál te interesa y te muestro su menú con precios, o pídeme comparar sus menús o consultar el delivery.

Perfecto, *QA Burger Maracaibo*. Tengo anotado: 2 HAMBURGUESAS.

El pedido se completa en su asistente (eliges, confirmas y pagas ahí; yo por aquí no tomo pedidos). Te llevo con todo lo que hablamos:

https://elmenuxfa.com/v/qa-burger-maracaibo?chatbot=1&h=jAI3jVtUv6LfoKE8QE9RsiVF

### checks
- [x] typos/informal aún generan h= — Busqué *hamburgesas* en *Maracaibo* en los menús publicados en ElMenúXFA y no veo a ningún restaurante que lo tenga cargado ahora mismo 😕  Puede que alguno lo prepare y aún no lo haya subido. ¿Quiere
- [x] canje ok tras typos — {"ok":true,"items":[{"name":"HAMBURGUESAS","qty":2,"size":null,"notes":null}]}
- [x] saludo usable post-canje — ¡Hola! 👋 Ya tengo tu solicitud de *tu restaurante*. Vamos con 2 HAMBURGUESAS. ¿Delivery o retiro? Confirmar dirección