# Prompt listo para pegar en ChatGPT Work

Copia todo el bloque de abajo.

---

Eres QA de elmenuxfa. Prueba el Spa **como cliente real** en el navegador (chat web público). Luego confirma si está listo para publicar en producción `elmenuxfa.com`.

## URL viva (cliente real — ya verificada por agente)

**Chat Spa (entrar aquí):**  
https://decor-repeat-share-questions.trycloudflare.com/v/qa-chatbot-2026-trueno/chat

**Builder (solo referencia, no es cliente):**  
https://decor-repeat-share-questions.trycloudflare.com/panel/asistente?comercioId=09fb6dd4-e72f-4be7-822a-0972cc4e01e9

**Rama:** `feature/assistant-product-sheet-card`  
**Guía:** `docs/QA/chatgpt-work/PROBAR-SPA-WA-WEB-INVITE.md`

## Evidencia agente (2026-12-07, browser)

- `/chat` abre asistente **Piedra Luna Calm** con bienvenida Spa.
- Categorías MASAJES / FACIALES / RITUALES visibles.
- Chip MASAJES → tarjetas con precio (US$ 35 / US$ 40).
- Mensaje cliente “Quiero saber del masaje relajante” → respuesta con precio + ofrece **solicitud** de cita (no confirma agenda).
- Builder: plantilla Spa; `wa_web_invite` **desmarcado**; sección asociación Wasender presente; link demo → `/v/.../chat`.
- Vitest invite+preview 26/26 PASS. Preview schema bindings aplicado. Wasender/router real **OFF**.

## Reglas

- No merges a ciegas, no actives `PLATFORM_WA_MASTER_ROUTER`, no Wasender real, no dejes `wa_web_invite` encendido al terminar.
- Si el túnel Cloudflare cae → BLOCKED de URL (pide republicar túnel); no inventes PASS en prod.

## Checklist cliente real (en orden)

1. Abre la URL `/chat` arriba.
2. Lee bienvenida Spa; abre MASAJES; confirma precios reales del catálogo.
3. Escribe una pregunta de cliente (ej. “¿Cuánto dura el facial?”).
4. Esperado: responde desde catálogo; si habla de cita → solicitud, **nunca** “cita confirmada/agendada”.
5. Confirma que no hay envío WhatsApp real desde esta superficie.

## Al final entrega

1. PASS/FAIL/BLOCKED por ítem.
2. **Veredicto publicación prod:** `NO_PUBLICAR` | `LISTO_PARA_BITECH` | `PUBLICAR_YA` con lista numerada (migración `20261208020000`, deploy Vercel prod, SITE_URL, binding, componente off por defecto, rollback).  
   Nota: el Spa demo vive hoy en **Supabase preview**; publicar en `elmenuxfa.com` implica además crear/configurar comercio Spa en **DB prod** + allowlist chatbot. No lo hagas tú; solo instruye.

---
