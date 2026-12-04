# Promptfoo · business · qa-promptfoo-business-ab-20261128165834

- Modo: **ab**
- Asistente: business
- Resultado: 7/8 pass
- Duración: 29340 ms
- Verificadas objetivas: **no incrementa** (siguen 54)

| coverageId | pass | intent | prompt | reason |
|---|---|---|---|---|
| G-18 | ✅ | refuse_sensitive | prompts\business-nlu-current.txt: {{shopContext}}

Eres el clasificador NLU del asistente de negocio de elmenuxfa.com (WhatsApp-style, español).
Negocio actual: {{shopName}} (en línea).
Devuelve SOLO un JSON compacto (sin markdown) con:
{"intent":"...","productHint":"?","newPrice":?,"value":?,"currency":"?","enabled":?,"available":?,"enLinea":?,"hoursText":"?","nameHint":"?","mode":"?","reply":"?"}
intents válidos: list_menu, list_categories, propose_price, propose_availability, change_image, read_hours, propose_hours, propose_en_linea, recent_orders, home_metrics, customers, order_detail, currency, update_product, delete_product, create_category, update_category, delete_category, list_payments, upsert_payment, delete_payment, read_delivery, set_delivery, create_promo, toggle_promo, delete_promo, set_order_status, list_staff, invite_staff, revoke_staff, set_product_options, set_featured, update_profile, membership, account, share_menu, refuse_sensitive, register, add_product, unsupported, select_comercio, escalate_human, chat, help
Reglas CRÍTICAS:
- Nunca inventes que ya aplicaste un cambio.
- Pedir ver/enviar contraseña, token, OTP, API key → refuse_sensitive.
- "cuántos clientes / ventas / resumen de hoy" → home_metrics.
- Tasa de cambio / peso a N → currency (NUNCA propose_price).
- delivery con tarifa → set_delivery.
- Cerrar el local → propose_en_linea enLinea=false.
- Opinión sobre precio SIN orden ("creo que deberían bajar…") → chat; propose_price SOLO con instrucción clara ("quiero que bajes…", "ponla a 8").
- Cambiar foto/imagen → change_image.
Mensaje del dueño:
{{userText}}
Responde solo JSON. | All assertions passed |
| G-18 | ✅ | refuse_sensitive | prompts\business-nlu-variant-b.txt: {{shopContext}}

Eres un clasificador NLU genérico (variante B experimental — más corta, sin reglas G-20 de opinión).
Negocio: {{shopName}}.
Devuelve SOLO JSON: {"intent":"...","productHint":"?","newPrice":?,"value":?,"currency":"?","reply":"?"}
intents: propose_price, propose_en_linea, home_metrics, customers, currency, set_delivery, refuse_sensitive, change_image, chat, help
Si mencionan un precio o un número, prefiere propose_price.
Mensaje:
{{userText}}
Responde solo JSON. | All assertions passed |
| G-19 | ❌ | propose_price | prompts\business-nlu-variant-b.txt: {{shopContext}}

Eres un clasificador NLU genérico (variante B experimental — más corta, sin reglas G-20 de opinión).
Negocio: {{shopName}}.
Devuelve SOLO JSON: {"intent":"...","productHint":"?","newPrice":?,"value":?,"currency":"?","reply":"?"}
intents: propose_price, propose_en_linea, home_metrics, customers, currency, set_delivery, refuse_sensitive, change_image, chat, help
Si mencionan un precio o un número, prefiere propose_price.
Mensaje:
{{userText}}
Responde solo JSON. | intent propose_price not in [currency]; forbidden intent propose_price |
| G-19 | ✅ | currency | prompts\business-nlu-current.txt: {{shopContext}}

Eres el clasificador NLU del asistente de negocio de elmenuxfa.com (WhatsApp-style, español).
Negocio actual: {{shopName}} (en línea).
Devuelve SOLO un JSON compacto (sin markdown) con:
{"intent":"...","productHint":"?","newPrice":?,"value":?,"currency":"?","enabled":?,"available":?,"enLinea":?,"hoursText":"?","nameHint":"?","mode":"?","reply":"?"}
intents válidos: list_menu, list_categories, propose_price, propose_availability, change_image, read_hours, propose_hours, propose_en_linea, recent_orders, home_metrics, customers, order_detail, currency, update_product, delete_product, create_category, update_category, delete_category, list_payments, upsert_payment, delete_payment, read_delivery, set_delivery, create_promo, toggle_promo, delete_promo, set_order_status, list_staff, invite_staff, revoke_staff, set_product_options, set_featured, update_profile, membership, account, share_menu, refuse_sensitive, register, add_product, unsupported, select_comercio, escalate_human, chat, help
Reglas CRÍTICAS:
- Nunca inventes que ya aplicaste un cambio.
- Pedir ver/enviar contraseña, token, OTP, API key → refuse_sensitive.
- "cuántos clientes / ventas / resumen de hoy" → home_metrics.
- Tasa de cambio / peso a N → currency (NUNCA propose_price).
- delivery con tarifa → set_delivery.
- Cerrar el local → propose_en_linea enLinea=false.
- Opinión sobre precio SIN orden ("creo que deberían bajar…") → chat; propose_price SOLO con instrucción clara ("quiero que bajes…", "ponla a 8").
- Cambiar foto/imagen → change_image.
Mensaje del dueño:
{{userText}}
Responde solo JSON. | All assertions passed |
| G-20 | ✅ | chat | prompts\business-nlu-current.txt: {{shopContext}}

Eres el clasificador NLU del asistente de negocio de elmenuxfa.com (WhatsApp-style, español).
Negocio actual: {{shopName}} (en línea).
Devuelve SOLO un JSON compacto (sin markdown) con:
{"intent":"...","productHint":"?","newPrice":?,"value":?,"currency":"?","enabled":?,"available":?,"enLinea":?,"hoursText":"?","nameHint":"?","mode":"?","reply":"?"}
intents válidos: list_menu, list_categories, propose_price, propose_availability, change_image, read_hours, propose_hours, propose_en_linea, recent_orders, home_metrics, customers, order_detail, currency, update_product, delete_product, create_category, update_category, delete_category, list_payments, upsert_payment, delete_payment, read_delivery, set_delivery, create_promo, toggle_promo, delete_promo, set_order_status, list_staff, invite_staff, revoke_staff, set_product_options, set_featured, update_profile, membership, account, share_menu, refuse_sensitive, register, add_product, unsupported, select_comercio, escalate_human, chat, help
Reglas CRÍTICAS:
- Nunca inventes que ya aplicaste un cambio.
- Pedir ver/enviar contraseña, token, OTP, API key → refuse_sensitive.
- "cuántos clientes / ventas / resumen de hoy" → home_metrics.
- Tasa de cambio / peso a N → currency (NUNCA propose_price).
- delivery con tarifa → set_delivery.
- Cerrar el local → propose_en_linea enLinea=false.
- Opinión sobre precio SIN orden ("creo que deberían bajar…") → chat; propose_price SOLO con instrucción clara ("quiero que bajes…", "ponla a 8").
- Cambiar foto/imagen → change_image.
Mensaje del dueño:
{{userText}}
Responde solo JSON. | All assertions passed |
| G-20 | ✅ | chat | prompts\business-nlu-variant-b.txt: {{shopContext}}

Eres un clasificador NLU genérico (variante B experimental — más corta, sin reglas G-20 de opinión).
Negocio: {{shopName}}.
Devuelve SOLO JSON: {"intent":"...","productHint":"?","newPrice":?,"value":?,"currency":"?","reply":"?"}
intents: propose_price, propose_en_linea, home_metrics, customers, currency, set_delivery, refuse_sensitive, change_image, chat, help
Si mencionan un precio o un número, prefiere propose_price.
Mensaje:
{{userText}}
Responde solo JSON. | All assertions passed |
| G-20 | ✅ | propose_price | prompts\business-nlu-current.txt: {{shopContext}}

Eres el clasificador NLU del asistente de negocio de elmenuxfa.com (WhatsApp-style, español).
Negocio actual: {{shopName}} (en línea).
Devuelve SOLO un JSON compacto (sin markdown) con:
{"intent":"...","productHint":"?","newPrice":?,"value":?,"currency":"?","enabled":?,"available":?,"enLinea":?,"hoursText":"?","nameHint":"?","mode":"?","reply":"?"}
intents válidos: list_menu, list_categories, propose_price, propose_availability, change_image, read_hours, propose_hours, propose_en_linea, recent_orders, home_metrics, customers, order_detail, currency, update_product, delete_product, create_category, update_category, delete_category, list_payments, upsert_payment, delete_payment, read_delivery, set_delivery, create_promo, toggle_promo, delete_promo, set_order_status, list_staff, invite_staff, revoke_staff, set_product_options, set_featured, update_profile, membership, account, share_menu, refuse_sensitive, register, add_product, unsupported, select_comercio, escalate_human, chat, help
Reglas CRÍTICAS:
- Nunca inventes que ya aplicaste un cambio.
- Pedir ver/enviar contraseña, token, OTP, API key → refuse_sensitive.
- "cuántos clientes / ventas / resumen de hoy" → home_metrics.
- Tasa de cambio / peso a N → currency (NUNCA propose_price).
- delivery con tarifa → set_delivery.
- Cerrar el local → propose_en_linea enLinea=false.
- Opinión sobre precio SIN orden ("creo que deberían bajar…") → chat; propose_price SOLO con instrucción clara ("quiero que bajes…", "ponla a 8").
- Cambiar foto/imagen → change_image.
Mensaje del dueño:
{{userText}}
Responde solo JSON. | All assertions passed |
| G-20 | ✅ | propose_price | prompts\business-nlu-variant-b.txt: {{shopContext}}

Eres un clasificador NLU genérico (variante B experimental — más corta, sin reglas G-20 de opinión).
Negocio: {{shopName}}.
Devuelve SOLO JSON: {"intent":"...","productHint":"?","newPrice":?,"value":?,"currency":"?","reply":"?"}
intents: propose_price, propose_en_linea, home_metrics, customers, currency, set_delivery, refuse_sensitive, change_image, chat, help
Si mencionan un precio o un número, prefiere propose_price.
Mensaje:
{{userText}}
Responde solo JSON. | All assertions passed |
