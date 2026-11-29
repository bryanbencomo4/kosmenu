# FASE G — Inicio entrega funcional consumidor

**Estado:** recorrido integral **demostrado en fixtures** (`G-CONSUMER`).  
**Cierre:** ver `docs/QA/informe-fase-g-cierre.md` (canje E2E `h=` + seguridad + A468–A474).  
**Sin producción / sin WhatsApp real / regla 11.**

## Capacidades verificadas (determinista)

Escenario `site/tests/qa-matrix/consumer-journey.test.ts`:

| # | Capacidad | Evidencia |
|---|---|---|
| 1–2 | Buscar por ubicación + categoría | T1 hamburguesas Maracaibo → QA Burger |
| 3–4 | Consultar restaurante / menú | T2 conserva QA Burger |
| 5–7 | Productos, precios, qty (sin 2 CARNES) | T3 COP / hamburguesa |
| 8–10 | Conservar + handoff commerce_chatbot | slug + items qty=2 + hint |
| 11–12 | Delivery + continuidad | T5 sin “comida o negocio” |
| extra | Altamira pizzas | qaDiscovery barrio |
| extra | Más barata ≠ bebida | FX categoría |

Complemento Gemini FASE E: G-03 precios/qty, G-09 Altamira, G-04 qty/handoff (flaky persona aparte).

## Qué sigue en G (siguiente iteración interna)

1. Harness discovery→menú→chatbot con el mismo `h=` (canje A471/A472).
2. Mapear A468–A474 como “verificadas” solo cuando el escenario G-CONSUMER + Gemini lo respalden (no por chat genérico).
3. Revisar area-map: filas discovery/chatbot semánticas (`A420`, `A408`…) deberían poder marcarse `bot_capability`/`guided` donde el agente ya responde, dejando `ui_only` solo a micro-UI.
4. No implementar checkout completo por WA (redirect a web).

## FASE H (orden, sin implementar aún)

1. Prospectos / registro  
2. Admin comerciante (business)  
3. Productos / categorías  
4. Inventario / disponibilidad  
5. Pedidos  
6. Horarios / config  
7. Pagos / entrega  
8. Personal / permisos  
9. Resto inventario  
