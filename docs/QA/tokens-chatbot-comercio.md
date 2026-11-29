# Consumo de tokens del chatbot del comercio (investigación)

Corrida de referencia: `qa-gemini20-20261127203623` · ~8.193 tokens de entrada por turno (unas 7× el resto).

## De dónde sale el gasto (sin tocar la clave)

Medición sobre el menú fixture (Bladi, 26 productos, 5 categorías) y el prompt/tools actuales:

| Pieza | Tamaño aproximado | ¿Se puede recortar sin perder comprensión? |
|---|---:|---|
| System prompt (`buildChatSystemPrompt`) | ~4.500–5.500 caracteres de reglas | Poco. Son reglas de seguridad, carrito, delivery y moneda. Recortar aquí baja calidad. |
| `commercialPlaybookDigest` | ~600 caracteres | Ya es un resumen corto. Mantener. |
| `buildCatalogDigest` | ≤1.200 caracteres (tope duro) | Ya está acotado: conteos, categorías y 6 más baratos. **No** manda el catálogo completo. |
| Declaraciones de herramientas (`CHAT_TOOL_DECLARATIONS`) | Dominante: decenas de tools con descripciones largas, enviadas **en cada turno** | Aquí está el mayor ahorro posible sin sacrificar memoria/continuidad. |
| Historial de mensajes | Crece con la conversación | Normal; ya hay `maxHistoryMessages`. |
| Respuestas de tools (search_products, etc.) | Variables | Necesarias para no inventar; se pueden compactar campos irrelevantes. |

Conclusión: el digest del catálogo **no** es el culpable. El coste fijo por turno lo marcan sobre todo las **declaraciones de herramientas** repetidas en cada llamada HTTP a Gemini.

## Qué se puede reducir (propuesta, aún no aplicada)

1. **Herramientas por fase** (recomendado): en exploración solo enviar `get_categories`, `search_products`, `find_cheapest_products`, `recommend_products`, `get_business_information`; al armar pedido añadir `prepare_cart_line_proposal` / `get_cart_snapshot` / `propose_open_checkout`; delivery/pagos solo cuando el usuario lo mencione. Misma calidad, menos tokens fijos.
2. **Acortar descripciones de tools** que hoy repiten reglas ya dichas en el system prompt (dejar 1 línea + parámetros).
3. **Compactar resultados de tools**: devolver solo campos que el modelo usa (`id`, `nombre`, `precio`, `matched_*`), no filas enteras.

## Qué no se debe recortar

- Reglas de no inventar precios/productos, no cobrar, no revelar datos.
- Digest de categorías + más baratos (ya mínimo útil).
- Historial reciente (rompe continuidad).

## Estado

Solo investigación. **Ningún cambio de prompt/tools aplicado en esta etapa** (prioridad: correcciones de comprensión y seguridad). Cuando Bitech autorice, el primer cambio sería el filtrado de tools por fase, medido otra vez en una corrida de 4 conversaciones del chatbot.
