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

assistant: El costo del *delivery* depende de la zona específica. Contamos con tarifas que van desde 5.000 COP hasta 14.000 COP según la distancia al Centro de Maracaibo.

Al abrir el *checkout* y confirmar tu dirección exacta, el sistema te indicará el monto final del envío. ¿Deseas que procedamos con el *checkout* para concretar el pedido?

user: espera, ¿tienen refrescos?

assistant: ¡Claro! Tenemos varias opciones de refrescos: de botella ($3.000), 1 L. ($5.000), 1.5 L. ($7.000) o 2 L. ($9.000). ¿Te gustaría agregar alguno a tu pedido?

user: ok, y lo de las 2 hamburguesas del inicio sigue vigente?

assistant: ¡Claro! Tenemos varias opciones de hamburguesas disponibles para ti. ¿Cuáles te gustaría pedir?

### checks
- [x] mint+canje con items qty — [{"name":"HAMBURGUESAS","qty":2,"size":null,"notes":null}]
- [x] saludo retoma hamburguesas — ¡Hola! 👋 Ya tengo tu solicitud de *QA Burger Maracaibo*. Vamos con 2 HAMBURGUESAS. ¿Delivery o retiro? Confirmar dirección
- [x] post-traspaso habla delivery/envío sin pedir de nuevo el plato completo — El costo del *delivery* depende de la zona específica. Contamos con tarifas que van desde 5.000 COP hasta 14.000 COP según la distancia al Centro de Maracaibo.

Al abrir el *checkout* y confirmar tu dirección exacta, el 
- [x] cambio de tema (refrescos) responde sin romper — ¡Claro! Tenemos varias opciones de refrescos: de botella ($3.000), 1 L. ($5.000), 1.5 L. ($7.000) o 2 L. ($9.000). ¿Te gustaría agregar alguno a tu pedido?
- [x] tras cambio de tema aún habla del pedido/hamburguesas (contexto conversacional) — ¡Claro! Tenemos varias opciones de hamburguesas disponibles para ti. ¿Cuáles te gustaría pedir?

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

https://elmenuxfa.com/v/qa-burger-maracaibo?chatbot=1&h=bh91y-WS9Skkhw66kpUHTABG

### checks
- [x] typos/informal aún generan h= — Busqué *hamburgesas* en *Maracaibo* en los menús publicados en ElMenúXFA y no veo a ningún restaurante que lo tenga cargado ahora mismo 😕  Puede que alguno lo prepare y aún no lo haya subido. ¿Quiere
- [x] canje ok tras typos — {"ok":true,"items":[{"name":"HAMBURGUESAS","qty":2,"size":null,"notes":null}]}
- [x] saludo usable post-canje — ¡Hola! 👋 Ya tengo tu solicitud de *tu restaurante*. Vamos con 2 HAMBURGUESAS. ¿Delivery o retiro? Confirmar dirección