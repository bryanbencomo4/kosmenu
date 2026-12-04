# Automatización permanente del módulo QA — tres niveles

Principio: **funcionalidad existente en el código ≠ funcionalidad probada.** Una acción solo cuenta cuando una prueba ejecutada la verificó; las cifras salen de `docs/QA/runs/*` contra la matriz `inventario-503`.

| Nivel | Qué comprueba | Cuándo corre | Comando | Gasta Gemini |
|---|---|---|---|---|
| 1 · Deterministas | Contratos (traspasos, permisos, guardias), regresiones de hallazgos (FX-*), suite completa | Tras cada edición (hook, solo `tests/qa-matrix`, no bloquea) y antes de cada entrega (suite completa) | `npm run qa:det` (módulo + informe) · `npm run qa:regress` (suite completa + comparación con la base) | No |
| 2 · Gemini real | Comprensión y conversación (hasta 20 conversaciones, tope duro) | **Solo cuando Bitech lo autorice**; el script se niega a repetir sin `--again` | `npm run qa:gemini` | Sí (acotado: ≤420 llamadas, tiempo límite por llamada) |
| 2.5 · Promptfoo | Calidad NLU / A/B de prompts / regresiones LLM sobre la **implementación real** (providers custom). **No incrementa verificadas.** Visor oficial local. | Opt-in; cupos + `PROMPTFOO_SAFE_MODE=1` + `--again` | `npm run qa:pf` · `npm run qa:pf:ab` · `npm run qa:pf:view` | Sí en eval; **no** en view |
| 3 · Integrales de la matriz | Gemini real **o** interfaz según la expectativa de cada acción; verificación de base de datos cuando existan credenciales de solo lectura | Por etapas, tras revisión | `qa:gemini` (conversacional) · `qa:ui` (pendiente, ver `estrategia-ui.md`) · `qa:trueno` (solo lectura) | Según el caso |

## Qué hace el sistema solo

- **Detecta fallos:** cada comprobación queda registrada; la corrida completa compara con la base.
- **Conserva evidencias:** `docs/QA/runs/<corrida>/<escenario>.json`, transcripciones en `docs/QA/gemini-20/<corrida>/`, y los "antes" de cada corrección en `docs/QA/evidencia/`.
- **Compara con la línea base:** `qa-base-20261127-201442` (inmutable: `qa:baseline` se niega a sobrescribirla; copia de seguridad en `docs/QA/evidencia/`). Informe `docs/QA/regresion-qa-*.md`: regresiones, desaparecidas, resueltas.
- **Genera informes:** `npm run qa:report` → `docs/QA/informe-matriz.md/.json` y `docs/QA/matriz-503.csv` (una fila por acción con asistente, perfil, canal, capacidad, implementación, prueba, nivel y evidencia).

## Bloqueos permanentes en las pruebas

- Red por defecto-denegar: solo Gemini y loopback (más, en el futuro, el único host QA autorizado). WhatsApp, notificaciones y cobros: bloqueados y contados.
- Escritura por ID: solo el comercio autorizado (El Trueno) y **solo tras tu confirmación de identidad**. Hoy: 0 escrituras.
- La clave de Gemini solo en `site/.env.gemini-test.local` (ignorado por git); nunca se imprime ni se guarda.
