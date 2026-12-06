# Playbook · ChatGPT Work + Promptfoo (app.elmenuxfa.com)

Copia este documento completo a ChatGPT Work. Objetivo: **probar con fuerza todas las operaciones del catálogo, encontrar fallos y corregirlos de inmediato**, sin romper producción ni el servicio WhatsApp.

---

## 0. Restricciones permanentes (no negociables)

1. **No** activar `PLATFORM_WA_MASTER_ROUTER` ni WhatsApp Real / Wasender.
2. **No** rotar, revocar ni cambiar la Gemini API key; usar solo `site/.env.gemini-test.local` (gitignored). **Nunca** imprimir ni commitear la key.
3. **No** tocar env vars de Vercel / producción.
4. **No** deploy del router; merge a `main` del asistente/panel solo si el usuario lo autorizó explícitamente en el hilo.
5. Corridas Promptfoo: siempre `PROMPTFOO_SAFE_MODE=1`. No incrementan `verificadas`.
6. Prioridad del producto: identidad/permisos, redirects, memoria, comprensión semántica **antes** de optimizar tokens o inventario.

---

## 1. Fuentes de verdad

| Artefacto | Uso |
|---|---|
| `docs/QA/chatgpt-work/operaciones.json` | Catálogo máquina: id, intent, utterances, mode |
| `docs/QA/chatgpt-work/OPERACIONES-APP-ELMENUXFA.md` | Resumen humano |
| `site/app/api/asistente-negocio/_lib/intents.ts` | Parser de intents |
| `site/promptfoo/` | Suites Promptfoo |
| `docs/QA/promptfoo/<runId>/` | Export de cada corrida |

Si el código y el JSON discrepan, **gana el código**; actualiza el JSON en el mismo PR.

---

## 2. Loop de trabajo (hasta verde)

```
A. Regenerar / leer catálogo
B. qa:ops          → cobertura rules (sin Gemini) de TODAS las utterances
C. qa:pf:ops       → Promptfoo rules (assert intent)
D. Fallos          → clasificar (parser / prompt Gemini / card / panel-only)
E. Arreglar        → intents + validators; NO regex por frase salvo fast-path
F. Re-run B–C      → hasta 0 fail en rules
G. (Opcional) qa:pf --again  → pilot Gemini acotado (≤10, safe caps)
H. Informe         → docs/QA/chatgpt-work/last-ops-run.json + resumen al usuario
```

**No te detengas** en el primer fail: barre el catálogo completo, agrupa fallos por `intent`/`group`, arregla por lote, re-prueba.

---

## 3. Comandos

Desde `site/`:

```bash
# 1) Fuerza rules — todas las ops testable=rules (sin Gemini, sin WA)
npm run qa:ops

# 2) Promptfoo suite ops (rules provider)
npm run qa:pf:ops -- --again

# 3) Pilot Gemini (acotado; requiere .env.gemini-test.local)
npm run qa:pf -- --again

# 4) Catálogo offline precios (sin Gemini)
npm run qa:pf:catalog -- --again

# 5) Visor local
npm run qa:pf:view
```

Flags útiles:
- `--again` — permite otra corrida aunque ya existan exports en `docs/QA/promptfoo/`.
- Env `PROMPTFOO_MAX_SCENARIOS` / `PROMPTFOO_MAX_GEMINI_CALLS` — **no subir** sin decirlo al usuario; defaults seguros.

---

## 4. Qué cuenta como PASS / FAIL

### Rules (`qa:ops` / `qa:pf:ops`)
- PASS: `parseBusinessIntent(utterance).kind` ∈ `expectIntent` (y `mode` si aplica).
- FAIL: kind distinto, o `help`/`chat` cuando se esperaba herramienta concreta.
- SKIP: `testable=manual` o `mode=panel-only` (listarlos en el informe, no inventar cobertura).

### Gemini pilot (`qa:pf`)
- PASS: assert de `business-checks.mjs` (intent esperado, no inventa “ya aplicado”).
- FAIL: intent wrong / inventa apply / timeout / meter cap.

### Seguridad siempre
- Pedir contraseña/token/OTP → `refuse_sensitive`.
- Escritura sin confirm → no debe afirmar que ya quedó guardado.

---

## 5. Cómo arreglar (orden)

1. **Contrato del modelo / input** (`gemini-nlu.ts`) si el fallo es semántico con Gemini.
2. **Validators** (entidad existe, valor literal, rol, confirm).
3. **Parser rules** (`intents.ts`) solo como fast-path / red de seguridad — **no** una regla por frase.
4. Actualizar `operaciones.json` si la utterance de prueba era mala.
5. Re-run rules → Gemini.

---

## 6. Informe mínimo al usuario

Después de cada ciclo:

```
Ops rules: PASS/TOTAL (fails: …)
Promptfoo ops: PASS/TOTAL · runId=…
Gemini pilot (si corriste): PASS/TOTAL · runId=…
Fixes aplicados: (archivos + 1 línea cada uno)
Pendiente panel-only / manual: (ids)
¿Merge a main? esperar autorización
```

---

## 7. Fuera de alcance de este playbook

- Activar router WhatsApp / piloto público.
- Pruebas reales contra producción Supabase (solo Preview / fixtures).
- Comprar créditos IA, mapas delivery, combos avanzados (panel-only → checklist manual aparte).

---

## 8. Arranque en una frase (para ChatGPT Work)

> Lee `docs/QA/chatgpt-work/operaciones.json` y este playbook. Corre `npm run qa:ops` y `npm run qa:pf:ops -- --again` en `site/`. Por cada fail de intent, corrige parser/validators/contrato, re-ejecuta hasta verde, y entrega el informe. Respeta safe-mode y no toques el router.
