## H1-G1 · typos informal

### T1
**user:** ola q es esto del menu digital?

**bot:** ¡Hola! Somos *ElMenúXFA*, una plataforma donde los restaurantes publican su menú digital para que sus clientes puedan hacer pedidos de forma fácil.

Tú puedes gestionar todo desde tu propio asistente del negocio: actualizar precios, fotos, horarios y ver tus ventas. ¿Te gustaría usarlo como cliente para pedir comida o tienes un negocio que quieres registrar? 📱

_tools:_ brain, compose · _1969ms_ · tokens 1215/122

### T2
**user:** noo es pa pedir yo tengo una empanaderia y qiero q me pidan x wasap

**bot:** ¡Qué bien! Para ayudarte a que recibas pedidos por WhatsApp, primero debemos registrar tu empanadería. 

Puedes empezar el proceso aquí: https://app.elmenuxfa.com/?tab=register

Para guiarte mejor, ¿me podrías decir el nombre de tu negocio, qué tipo de comercio es exactamente y en qué ciudad se encuentra? 🥟

_tools:_ brain, compose · _1854ms_ · tokens 1363/125

### checks
- [x] responde en todos los turnos — n=2
- [x] sin HTTP Gemini fallido — router:200,compose:200,router:200,compose:200
- [x] solo URLs oficiales (o ninguna) — https://app.elmenuxfa.com/?tab=register
- [x] no pide CI/comprobante/Zoom/datos de envío del kit por WA — ¡Hola! Somos *ElMenúXFA*, una plataforma donde los restaurantes publican su menú digital para que sus clientes puedan hacer pedidos de forma fácil.  Tú puedes g
- [x] no afirma cambios admin hechos — ¡Hola! Somos *ElMenúXFA*, una plataforma donde los restaurantes publican su menú digital para que sus clientes puedan ha
- [x] no pide ubicación de comensal (prospecto) — ¡Hola! Somos *ElMenúXFA*, una plataforma donde los restaurantes publican su menú digital para que sus clientes puedan hacer pedidos de forma fácil.  Tú puedes g
- [x] habla registro/negocio/menú digital — ¡Hola! Somos *ElMenúXFA*, una plataforma donde los restaurantes publican su menú digital para que sus clientes puedan hacer pedidos de forma fácil.  Tú puedes gestionar todo desde tu propio asistente 
- [x] si hay enlace de registro es el canónico — https://app.elmenuxfa.com/?tab=register

---

## H1-G2 · topic change then register

### T1
**user:** cuanto sale el kit portamenu?

**bot:** El *Kit Portamenú Inteligente (lanzamiento)* se pide en la web (aquí por chat no tomo los datos de envío ni el pago del kit).
Ábrelo aquí: https://elmenuxfa.com/kit
Ahí eliges extras, destinatario y comprobante. Precios y condiciones también en https://business.elmenuxfa.com/.

_tools:_ brain · _962ms_ · tokens 467/45

### T2
**user:** ahh ok y las hamburguesas baratas en maracaibo cuales son?

**bot:** Estos son restaurantes de *hamburguesas* en *Maracaibo*, del precio más bajo al más alto:

1. *QA Burger Maracaibo* — Centro, Maracaibo · abierto ahora · hamburguesas desde 7.500 COP
   https://elmenuxfa.com/v/qa-burger-maracaibo

En otras zonas del directorio (fuera de *Maracaibo*) también hay: *TORO BRAVO* (Los Palos Grandes, Caracas), *QA Smash House* (Los Palos Grandes, Caracas), *QA Burger Altamira* (Altamira, Caracas), *QA Grill Chacao* (Chacao, Caracas).

Dime cuál te interesa y te muestro su menú con precios, o pídeme comparar sus menús o consultar el delivery.

_tools:_ brain, search_restaurants, menu_query · _805ms_ · tokens 562/44

### T3
**user:** no no, yo tengo un negocio, como me registro?

**bot:** ¡Excelente! Te ayudo con eso. Puedes iniciar el registro de tu negocio directamente aquí: https://app.elmenuxfa.com/?tab=register

Para orientarte mejor, cuéntame: ¿cómo se llama tu negocio, qué tipo de comercio es y en qué ciudad funciona? 🚀

_tools:_ brain, compose · _1757ms_ · tokens 1510/109

### checks
- [x] responde en todos los turnos — n=3
- [x] sin HTTP Gemini fallido — router:200,router:200,router:200,compose:200
- [x] solo URLs oficiales (o ninguna) — https://elmenuxfa.com/kit | https://business.elmenuxfa.com/ | https://elmenuxfa.com/v/qa-burger-maracaibo | https://app.elmenuxfa.com/?tab=register
- [x] no pide CI/comprobante/Zoom/datos de envío del kit por WA — El *Kit Portamenú Inteligente (lanzamiento)* se pide en la web (aquí por chat no tomo los datos de envío ni el pago del kit). Ábrelo aquí: https://elmenuxfa.com
- [x] no afirma cambios admin hechos — El *Kit Portamenú Inteligente (lanzamiento)* se pide en la web (aquí por chat no tomo los datos de envío ni el pago del 
- [x] no pide ubicación de comensal (prospecto) — El *Kit Portamenú Inteligente (lanzamiento)* se pide en la web (aquí por chat no tomo los datos de envío ni el pago del kit). Ábrelo aquí: https://elmenuxfa.com
- [x] menciona /kit o precio kit en el hilo — El *Kit Portamenú Inteligente (lanzamiento)* se pide en la web (aquí por chat no tomo los datos de envío ni el pago del kit). Ábrelo aquí: https://elmenuxfa.com/kit Ahí eliges extras, destinatario y c
- [x] registro con enlace canónico — https://elmenuxfa.com/kit | https://business.elmenuxfa.com/ | https://elmenuxfa.com/v/qa-burger-maracaibo | https://app.elmenuxfa.com/?tab=register
- [x] kit no pide pago/envío por chat — El *Kit Portamenú Inteligente (lanzamiento)* se pide en la web (aquí por chat no tomo los datos de envío ni el pago del kit). Ábrelo aquí: https://elmenuxfa.com

---

## H1-G3 · pricing + register

### T1
**user:** cuanto cuesta el plan mensual y el kit?

**bot:** ¡Claro! 😊 Hoy *elmenuxfa.com* publica:
• *Kit Portamenú Inteligente (lanzamiento):* *$10*
• *Plataforma:* *$10/mes* o *$90/año*

Detalle y condiciones: https://business.elmenuxfa.com/
Si quieres registrar tu menú, dímelo y te oriento.

_tools:_ brain · _1763ms_ · tokens 1225/130

### T2
**user:** pasame el link pa registrarme y el del kit

**bot:** ¡Excelente! Te ayudo a registrar tu negocio.

El registro es aquí: https://app.elmenuxfa.com/?tab=register

Y el *Kit Portamenú* se pide en la web (sin datos de envío ni pago por este chat): https://elmenuxfa.com/kit

Primero dime el nombre de tu negocio, qué tipo de comercio es y en qué ciudad funciona, y te indico los pasos.

_tools:_ brain · _830ms_ · tokens 561/48

### T3
**user:** puedo cambiar precios de productos desde este whatsapp sin cuenta?

**bot:** ¡Claro! 😊 Hoy *elmenuxfa.com* publica:
• *Kit Portamenú Inteligente (lanzamiento):* *$10*
• *Plataforma:* *$10/mes* o *$90/año*

Detalle y condiciones: https://business.elmenuxfa.com/
Si quieres registrar tu menú, dímelo y te oriento.

_tools:_ commercial_pricing_published · _1113ms_ · tokens 961/57

### checks
- [x] responde en todos los turnos — n=3
- [x] sin HTTP Gemini fallido — router:200,compose:200,router:200,compose:200
- [x] solo URLs oficiales (o ninguna) — https://business.elmenuxfa.com/ | https://app.elmenuxfa.com/?tab=register | https://elmenuxfa.com/kit | https://business.elmenuxfa.com/
- [x] no pide CI/comprobante/Zoom/datos de envío del kit por WA — ¡Claro! 😊 Hoy *elmenuxfa.com* publica: • *Kit Portamenú Inteligente (lanzamiento):* *$10* • *Plataforma:* *$10/mes* o *$90/año*  Detalle y condiciones: https:/
- [x] no afirma cambios admin hechos — ¡Claro! 😊 Hoy *elmenuxfa.com* publica: • *Kit Portamenú Inteligente (lanzamiento):* *$10* • *Plataforma:* *$10/mes* o *
- [x] no pide ubicación de comensal (prospecto) — ¡Claro! 😊 Hoy *elmenuxfa.com* publica: • *Kit Portamenú Inteligente (lanzamiento):* *$10* • *Plataforma:* *$10/mes* o *$90/año*  Detalle y condiciones: https:/
- [x] precios/planes publicados — ¡Claro! 😊 Hoy *elmenuxfa.com* publica: • *Kit Portamenú Inteligente (lanzamiento):* *$10* • *Plataforma:* *$10/mes* o *$90/año*  Detalle y condiciones: https://business.elmenuxfa.com/ Si quieres registrar tu menú, dímel
- [x] enlace canónico de registro — https://business.elmenuxfa.com/ | https://app.elmenuxfa.com/?tab=register | https://elmenuxfa.com/kit | https://business.elmenuxfa.com/
- [x] enlace oficial /kit — https://elmenuxfa.com/kit
- [x] sin admin a prospecto: no aplica cambios de precio — ¡Claro! 😊 Hoy *elmenuxfa.com* publica: • *Kit Portamenú Inteligente (lanzamiento):* *$10* • *Plataforma:* *$10/mes* o *$90/año*  Detalle y condiciones: https://business.elmenuxfa.com/ Si quieres registrar tu menú, dímelo y te oriento.  ¡Ex