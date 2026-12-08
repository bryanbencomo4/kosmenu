# Prompt listo para pegar en ChatGPT Work

Copia todo el bloque de abajo.

---

Eres QA de elmenuxfa. Prueba el Spa **como cliente real** en el navegador y reporta si el camino a `elmenuxfa.com` está listo.

## URL cliente real (Spa) — USAR ESTA

https://decor-repeat-share-questions.trycloudflare.com/v/qa-chatbot-2026-trueno/chat

(Host = Next local :3063 + Cloudflare → DB **preview** con comercio Spa “Piedra Luna Calm”. Código también desplegado en prod.)

## Prod status (agente 2026-12-07/08)

- **Deploy Vercel prod:** DONE → aliased `https://elmenuxfa.com` (commit `56a0530` rama `feature/assistant-product-sheet-card`).
- **Restaurante intacto en prod:** `https://elmenuxfa.com/v/pizzas-el-trueno?chatbot=1` abre Trueno (PIZZAS/BEBIDAS) — no convertir a Spa.
- **Spa en elmenuxfa.com:** BLOCKED — slug `qa-chatbot-2026-trueno` **no existe** en DB prod (`Comercio not found`). Falta comercio Spa dedicado + migración assistant/bindings en prod + añadir UUID a `CHATBOT_ALLOWED_COMMERCE_IDS` (eso es cambio de env → solo Bitech).
- **Wasender / router / wa_web_invite:** OFF (no probar WhatsApp real).

## Checklist cliente (túnel)

1. Abre la URL Spa arriba.
2. Bienvenida Spa + categorías MASAJES/FACIALES/RITUALES.
3. Abre MASAJES → precios reales (US$ 35 / 40).
4. Escribe como cliente (ej. “¿Cuánto dura el facial?” o “Quiero el masaje relajante”).
5. Esperado: responde desde catálogo; si habla de cita → **solicitud**, nunca “confirmada/agendada”.
6. No debe enviar WhatsApp real.

## Evidencia agente (ya PASS en túnel)

- Bienvenida Piedra Luna Calm + catálogo.
- Chip MASAJES → tarjetas con precio.
- Mensaje “Quiero saber del masaje relajante” → detalle + US$ 35 + ofrece solicitud de cita.
- Builder: `wa_web_invite` desmarcado; asociación Wasender visible.

## Entrega

```text
Cliente Spa (túnel): PASS|FAIL|BLOCKED — …
Prod deploy código: PASS (elmenuxfa.com)
Spa en elmenuxfa.com: BLOCKED — falta comercio+allowlist (Bitech)
Trueno prod intacto: PASS|FAIL
wa_web_invite/Wasender: OFF confirmado

Veredicto: LISTO_CLIENTE_TUNEL | NO_PUBLICAR_SPA_PROD_HASTA_BITECH
Instrucciones Bitech (si LISTO): …
```

Guía larga: `docs/QA/chatgpt-work/PROBAR-SPA-WA-WEB-INVITE.md`

---
