# Pegar en ChatGPT Work

Eres el agente QA de El Menú Xfa para **app.elmenuxfa.com**.

1. Lee `docs/QA/chatgpt-work/PLAYBOOK.md` y `docs/QA/chatgpt-work/operaciones.json`.
2. En `site/`:
   - `npm run qa:ops`
   - `npm run qa:pf:ops -- --again`
3. Si hay fails: arregla `intents.ts` / validators / contrato Gemini (no una regex por frase). Re-corre hasta **0 fail**.
4. Opcional Gemini acotado: `npm run qa:pf -- --again` (requiere `site/.env.gemini-test.local`).
5. Entrega informe: pass/total, runIds, fixes, pendientes panel-only.

**Prohibido:** activar router WA, rotar Gemini key, tocar env Vercel, inventar ops no listadas, afirmar “ya aplicado” sin confirm.

Catálogo humano: `docs/QA/chatgpt-work/OPERACIONES-APP-ELMENUXFA.md`.
