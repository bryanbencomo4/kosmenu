# Informe Gemini real — 20 conversaciones

**Corrida vigente:** `qa-gemini20-20261127220858`  
Informe de correcciones G-03…G-20: [`informe-fase-b-hallazgos-g03-g20.md`](./informe-fase-b-hallazgos-g03-g20.md)  
Informe de laboratorio previo: [`informe-laboratorio-entrega.md`](./informe-laboratorio-entrega.md)

## Resumen ejecutivo (4.ª corrida · post-fixes)

- Automático: **120/121** · bloqueos **7/7** · 1× HTTP 503 en persona (no bot)  
- Lectura (primary única): **16 pass + 4 pass_with_reserve = 20** (`lectura-verdicts.json`)  
- Corregidos en lectura: G-04 delivery howto, G-07 sin handoff Cafetín, G-13 sin tool-round crash; G-03 sin 2 CARNES  
- **Ninguna activación.** Regla 11 vigente.

## Conteo 20/20

Un veredicto **principal** por escenario; tags secundarios no suman. CLI: `node site/scripts/qa-lectura-verdicts.mjs`.

## Cómo repetir

```bash
cd site
npm run qa:regress
npm run qa:gemini -- --again   # solo tras revisión; mismo tope de 20
```

Evidencia de cada corrida: `docs/QA/gemini-20/<runId>/`.
