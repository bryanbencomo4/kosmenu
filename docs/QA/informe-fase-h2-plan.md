# FASE H2 — Plan detallado (sin implementar aún)

**Estado:** **implementado** — ver `informe-fase-h2-cierre.md` (pendiente aprobación Bitech).  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin deploy · sin env prod · sin Trueno ni comercios reales.

## Objetivo funcional

Que el **asistente de negocio (`business`)** proponga y confirme (con confirmación explícita) operaciones sobre **productos y categorías**, con datos de fixtures QA.  
**wa_master** solo hace handoff con contexto cuando hay identidad de dueño; **nunca** escribe el menú por WhatsApp central.

## Asistentes y fronteras

| Rol | Hace | No hace |
|---|---|---|
| **business** | NLU → propuesta (`propose_*`) → confirmación UI → apply en dry-run/fixture | Writes a Trueno / prod |
| **wa_master** | Guía + `h=` a business_assistant con pendingOperation | Crear/editar productos |
| **commerce_chatbot** | Pedidos del local | Admin de catálogo |
| **discovery** | Búsqueda consumidor | Registro admin |

## Capacidades a entregar (módulos internos H2)

1. **Lectura** — ver menú / categorías / producto (A244 y afines bot_capability de lectura).  
2. **Precio** — `propose` set_price + confirm (A254).  
3. **Disponibilidad** — disponible/agotado (A255) *sin* confundir con cerrar el local (regresión G-17).  
4. **CRUD producto** — create / update / delete con confirmación (A258–A260).  
5. **CRUD categoría** — create / update / delete (A261–A263).  
6. **Puerta de permisos** — sin sesión / sin rol → rechazo; aislamiento entre comercios sintéticos.  
7. **Handoff WA→business** — pendingOperation + producto/valor llegan al intérprete (ampliar HC-1 con fixtures, no Trueno).

## Criterios de hecho (por capacidad)

- Implementada en código (ruta business + validadores).  
- Dry-run / fixture: la propuesta contiene entidad + valor literales del usuario.  
- Confirmación requerida antes de “apply” simulado.  
- Prueba determinista por acción (no solo chat).  
- Gemini acotado: typos + cambio de tema + retención de tarea pendiente (como RG-2), sin writes reales.  
- Matriz 503: `veredicto=verificada` solo con evidencia det.

## Pruebas previstas

| Tipo | Escenarios |
|---|---|
| Determinista | `H2-PRODUCTS`, `H2-CATEGORIES`, `H2-PERMS` (synthetic merchant / no_permission / foreign) |
| Contrato handoff | Extensión HC-1 con fixture (no BD real) |
| Gemini | `QA_GEMINI_H2=1` · 3–4 conversaciones acotadas |

## Fuera de H2

- Pedidos / horarios / delivery comerciante → H3  
- Tasas / staff / pagos → H4  
- A473 / auto-carrito / continuidad → backlog G  
- Activación router / WhatsApp real

## Medición al cierre H2 (meta)

| Métrica | Meta orientativa |
|---|---:|
| Verificadas nuevas (bot_capability productos/categorías) | ≥ 8–12 con evidencia |
| Regresión G+H1 (13) | 0 fallos |
| Writes reales | 0 |
