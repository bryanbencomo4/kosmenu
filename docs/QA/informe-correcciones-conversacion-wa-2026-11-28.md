# Correcciones de conversación — asistente WhatsApp (consumidor) · 28-nov-2026

Rama: `fix/wa-orchestrator-intent-priority` · **No desplegado a Production.**

## Método

Se reprodujeron conversaciones reales de cliente contra el cerebro del Master WA (mundo QA aislado
`tests/fixtures/wa-qa-world.ts`, sin red ni Wasender). Cada respuesta que entorpecía al cliente se
corrigió y quedó fijada como prueba de regresión en `site/tests/wa-master-customer-conversations.test.ts`
(17 casos) y `site/tests/wa-master-memory-load.test.ts` (D1/D2).

## Commits

| Commit | Qué corrige |
|---|---|
| `ecf1853` | Pruebas WA declaran allowlist explícita tras el cambio fail-closed de `isAllowlisted` (13 pruebas rotas en la rama). |
| `3fc9ecb` | D1 «¿Qué bebidas tiene?» y D2 «Dime las papas» con restaurante activo (antes: «nadie tiene» / «no te entendí»). |
| `50f0c2a` | Nombre en minúsculas («me das el menu de toro bravo?»), plato como respuesta a «¿dónde estás?», pregunta tomada como nombre, «¿abren hoy?», «¿cómo pago?», «¿cuál es su número?», «quiero pedir 2» → traspaso al asistente del restaurante activo. |
| `63ea396` | «Cerca de ti» sin locales de otra ciudad (>60 km) cuando hay cercanos; «muéstrame otros» avanza de página y dice cuando no hay más; «volvamos a las hamburguesas de X» muestra sus hamburguesas y fija el contexto de «la más barata»; hablar de una categoría ya no se anota como pedido «1 HAMBURGUESAS». |

## Evidencia

- Suite completa `npx vitest run` (site/): **206 archivos / 1710 pruebas OK, 0 fallos** (45 skipped preexistentes).
- `npx tsc --noEmit`: OK · `eslint` en archivos tocados: OK.
- `npm run qa:det`: 224/224 · 503 inventariadas / 55 implementadas / **54 verificadas** (sin cambios).
- Promptfoo (`qa:pf`) **no ejecutado** en esta ronda: llama a proveedores reales; los proveedores wa_master/discovery/commerce siguen como stub (Etapa B pendiente).

## Pendiente conocido (no tocado)

- RBAC del asistente Business: cambios de precio/disponibilidad/horario no validan rol.
- Escrituras admin por WA siguen en `write_api_pending`.
- «¿Cómo pago?» sin métodos publicados responde con el enlace del menú; no se afirma nada del checkout sin verificarlo.

## Despliegue y rollback (requiere OK explícito)

Production hoy: `dpl_GxfiWQTbyf7s4GPgfuPjDaSPv6Wx`, Master solo para el número piloto (allowlist), resto en silencio.

1. Preview de la rama → repetir las conversaciones desde el número piloto.
2. Promover a Production **sin tocar variables** (las flags actuales siguen mandando).
3. Rollback inmediato: promover de nuevo `dpl_GxfiWQTbyf7s4GPgfuPjDaSPv6Wx` (o el anterior `dpl_5EA5J4HyVDTXwMv5ogt7mmZuWQFj`).
4. Apagado suave si hiciera falta: `PLATFORM_WA_MASTER=0` (vuelve al router clásico) o `PLATFORM_WA_INBOUND=0`.
