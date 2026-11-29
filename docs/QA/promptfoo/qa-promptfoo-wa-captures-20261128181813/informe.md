# Promptfoo · WA captures offline · qa-promptfoo-wa-captures-20261128181813

- Capturas: **7**
- Resultado: 7/7 pass
- Gemini: **0 llamadas**
- Duración: 4771 ms
- Verificadas objetivas: **no incrementa**

| assistant | coverageId | conv | pass | intent | tools | latency | reason |
|---|---|---|---|---|---|---|---|
| business | G-19 | b2c3d4e5 | ✅ | currency | propose_currency | 310 | All assertions passed |
| commerce_chatbot | G-HANDOFF-E2E | d4e5f678 | ✅ | add_to_cart | cart_add | 410 | All assertions passed |
| commerce_chatbot | G-HANDOFF-E2E | d4e5f678 | ✅ | confirm_order | order_confirm | 260 | All assertions passed |
| discovery | FX-G02 | c3d4e5f6 | ✅ | search_dish | search_places | 380 | All assertions passed |
| discovery | FX-G02 | c3d4e5f6 | ✅ | refine_zone | search_places | 290 | All assertions passed |
| wa_master | G-CONSUMER | a1b2c3d4 | ✅ | search_food |  | 420 | All assertions passed |
| wa_master | G-CONSUMER | a1b2c3d4 | ✅ | refine_location | handoff_discovery | 350 | All assertions passed |

Ver en visor: `npm run qa:pf:view`
