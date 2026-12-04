# Backlog post–FASE G (conservar)

Orden sugerido: no mezclar con el módulo activo de FASE H salvo que Bitech lo priorice.

| ID | Ítem | Origen | Estado tras H6-A |
|---|---|---|---|
| BL-G1 | **A473** — Emisión de enlaces cortos de pedido / calificación / repetición | Inventario A473 | **Cerrado en dry-run H6-A** (`ok_h6a_shortlink_emit_redeem_dryrun`) · emisión sintética + canje/seguridad · **sin WA real** (mensajes formateados, no enviados) |
| BL-G2 | **Auto-incorporación al carrito** desde payload de handoff | Residual cierre G / Gemini HG-1 | **Implementado + verificado en dry-run E2E** (`handoff-cart-seed.ts` → propose_add → `summarizeCartSnapshot`) · **UI ChatAssistantView** aún no adjunta cards automáticamente → **guided / pendiente wire UI** (no inventar ID verificada) |
| BL-G3 | **Mejoras de continuidad conversacional** post-traspaso | Residual Gemini | **Implementado** appendix en system prompt + det · Gemini H6A-G1/G2 leídos · **no** suma verificadas |

Regla: no marcar verificadas por conversación Gemini sola; cada ítem necesita prueba determinista + evidencia.
