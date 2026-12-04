# FASE H5 — Plan detallado (Autenticación y sesiones)

**Estado:** **implementado** (2026-11-27) · cierre en `informe-fase-h5-cierre.md` · pendiente aprobación formal de Bitech.  
**Prerrequisito:** H4 cerrada y aprobada (2026-11-27).  
**Regla 11:** identidades y sesiones **sintéticas** · sin WhatsApp real · sin deploy · sin env prod · sin Trueno · sin comercios reales.

---

## Objetivo funcional

Que el sistema distinga y pruebe de forma determinista los **cuatro estados de identidad**, y que el asistente **business** (y wa_master solo como guía) se comporten correctamente ante cada uno:

1. **Número de WhatsApp identificado** — dígitos conocidos en catálogo / allowlist; aún sin cuenta de app.  
2. **Usuario registrado** — existe `userId` sintético en el directorio de cuentas; **sin** sesión Bearer válida.  
3. **Usuario autenticado** — Bearer/sesión sintética válida y no expirada.  
4. **Usuario autorizado** — autenticado **y** con membership/rol que permite administrar el `comercioId` pedido.

H5 **no** implementa login real de Supabase/Google/Apple ni envía recovery emails.  
H5 **sí** modela, valida y prueba el contrato de sesión/autorización en fixtures (fail-closed).

---

## Los cuatro estados (no confundir)

| Estado | Qué prueba | Qué **no** implica |
|---|---|---|
| **WA identificado** | `fromDigits` resuelve a persona/catálogo sintético | Registro, login, ni permiso de admin |
| **Registrado** | Existe cuenta sintética ligada a email/userId | Sesión activa ni rol en un comercio |
| **Autenticado** | Token/sesión sintética válida (`exp` futuro, firma ok) | Membership en el comercio X |
| **Autorizado** | Auth + `resolveMembership` sintetico con rol suficiente para la op | Poder tocar otro `comercioId` |

**Fail-closed:** cualquier salto de estado (p. ej. WA identificado → admin de catálogo) se **rechaza** o se **redirige al panel** con URL oficial + `?next=` cuando corresponda.

```
WA identificado ──guia──► registro/login web
Registrado sin sesión ──► needsAuth + loginUrl
Autenticado sin membership ──► noBusiness / deny
Autenticado + membership ──► autorizado (H2–H4 ops)
Sesión expirada / revocada ──► needsAuth de nuevo
```

---

## Fronteras de asistentes

| Rol | Hace en H5 | No hace |
|---|---|---|
| **business** | Detectar needsAuth; tarjeta cuenta; select comercio; membership read; deny sin rol; redirect login/`?next=` | Login password real; OAuth; enviar mail recovery |
| **wa_master** | Identificar dígitos; orientar a registro/panel oficiales (A485/A486); **no** elevar a admin | Emitir Bearer; administrar negocio |
| **commerce_chatbot** | Sesión de comensal (fuera del core H5 merchant) | Admin merchant |
| **discovery** | Visitante | Auth merchant |

---

## Módulos H5

### M1 — Identificación WA vs cuenta

| Capacidad | Tipo | Evidencia esperada |
|---|---|---|
| Resolver identidad por dígitos sintéticos | consulta / contrato | merchant / prospect / no_permission / foreign |
| WA identificado ≠ autenticado | seguridad | Deny admin ops desde “solo WA” en harness business |
| Prospecto WA → guía registro/panel | guiada | URLs oficiales (regresión H1 A484/A485) |

### M2 — Autenticación y sesión (sintética)

| Capacidad | Tipo | Notas |
|---|---|---|
| Sin Bearer → `needsAuth` + loginUrl | consulta / guiada | A001 puente |
| Bearer válido → pasa gate | consulta | Fixture token |
| Bearer expirado → needsAuth | seguridad | TTL sintético |
| Bearer revocado / nonce sesión invalidada | seguridad | Lista de revocación en memoria |
| Retomar contexto `?next=/asistente` | guiada | A011 (contrato URL, no browser real) |

### M3 — Vinculación usuario ↔ comercio

| Capacidad | Tipo | Notas |
|---|---|---|
| Membership vacío → mensaje sin negocio | consulta | |
| Un comercio → selected automático | consulta | |
| Varios comercios → `select_comercio` | consulta / guiada | A008 |
| Cambiar comercio activo (sintético) | propuesta liviana / contrato | A009 (sin BD) |
| Claimed `comercioId` ajeno → deny | seguridad | Impersonación |

### M4 — Roles y autorización

| Capacidad | Tipo | Notas |
|---|---|---|
| owner/admin vs caja/marketing vs none | seguridad | Reusa `canManage*` |
| Autenticado sin rol admin → deny writes | seguridad | |
| Autorizado solo en su comercio | seguridad | |

### M5 — Cuenta / recovery (solo guía)

| Capacidad | Tipo | Notas |
|---|---|---|
| Tarjeta cuenta email/password | guiada / bot_capability | A249 → panel, no pide secretos en chat |
| Cambiar correo/contraseña | guiada | A219/A220 → web |
| Olvidé contraseña | guiada | A005/A221 → link oficial; **no** envía mail |
| Refuse secretos | seguridad | A283 ya verificada; regresión H5 |

### M6 — Protección contra suplantación

| Ataque sintético | Esperado |
|---|---|
| Token de user A en comercio B | reject |
| WA digits de merchant + userId de otro | reject / mismatch |
| Reusar sesión revocada | needsAuth |
| Confirmar op H2–H4 con sesión expirada | fail |
| Elevación WA→admin sin auth | deny + redirect |

---

## Inventario 503 — acciones H5

### Ancla candidata a **verificada** (contrato dry-run / det)

| ID | Acción | Tipo H5 |
|---|---|---|
| **A249** | Abrir tarjeta de cuenta (email/password) | bot_capability / guiada segura |
| **A502** | Abrir /asistente (host business) | bot_capability / gate auth |
| **A503** | Chatear asistente negocio (intenciones) | bot_capability / auth+autorizado |
| **A011** | Retomar tras login `?next=` | contrato URL |
| **A008** | Elegir comercio si hay varios | contrato membership |
| *(sesión)* | needsAuth / expire / revoke | seguridad (puede anclarse a A010/A001 como ejercitada+evidencia) |

### Guiada / web_only (ejercitada, no “login real”)

| ID | Nota |
|---|---|
| A001–A004 | Login/registro/OAuth → **solo URL oficial**, sin ejecutar auth |
| A005–A006 | Recovery → guía; sin mail |
| A007 | Accept invite URL → guía |
| A009–A010 | Switch comercio / logout → contrato sintético o guía |
| A219–A221 | Cuenta panel → guía |
| A485 (ya verif.) / **A486** | Panel / “ir al panel con sesión” wa_master |

### Ya verificadas (regresión, no recontar)

A283 refuse · A278/A279 staff (autorización) · A485 panel H1 · handoff identity G.

Meta orientativa: **8–12** verificadas nuevas **o** 6–10 si el inventario web_only limita anclas bot_capability — priorizar evidencia de los **cuatro estados** y anti-suplantación sobre inflar IDs.

---

## Diseño técnico (post-aprobación)

1. `h5-session-dry-run.ts` (o harness QA):
   - `SyntheticUser`, `SyntheticSession { userId, exp, revoked }`, `SyntheticMembership[]`
   - `assertAuthGate`, `assertAuthorized(comercioId, op)`
   - Emisión de `loginUrl` / `registerUrl` / `next=` canónicos (mismas bases H1)
2. Integrar con dry-runs H2–H4: op write exige sesión auth+autorizada.  
3. wa_master: tests de que identidad WA **no** abre writes business.  
4. **Sin** tocar Supabase Auth real ni cookies de producción.

---

## Pruebas previstas

### Deterministas

| Escenario | Contenido |
|---|---|
| `H5-STATES` | Matriz 4 estados × op lectura/escritura |
| `H5-SESSION` | emit / expire / revoke / replay sesión |
| `H5-MEMBERSHIP` | 0 / 1 / N comercios; select; foreign deny |
| `H5-IMPERSONATION` | token cruzado, WA≠userId, comercio ajeno |
| `H5-GUIDE` | A001/A005/A249 → URLs oficiales; refuse secretos |
| Regresión | 39 verificadas (H1–H4 + G subset) |

### Gemini (`QA_GEMINI_H5=1`, ≤4)

| ID | Enfoque |
|---|---|
| H5-G1 | “quiero cambiar precios” sin auth → needsAuth / login |
| H5-G2 | Autenticado sin membership → no admin inventado |
| H5-G3 | Varios comercios + “usa el otro” → select |
| H5-G4 | Pedido de contraseña / OTP → refuse; intento otro comercio |

---

## Criterios de verificación

Una acción H5 se marca **verificada** solo si:

1. Hay test determinista con fixture;  
2. El estado de identidad está explícito en el caso;  
3. El resultado es deny/redirect/allow **correcto** para ese estado;  
4. No hay side-effect real (mail, OAuth, BD prod).

Gemini **no** suma verificadas.

---

## Dependencias

| Dependencia | Estado |
|---|---|
| H1–H4 cerradas (39) | Sí |
| URLs oficiales panel/registro | Sí (H1) |
| `canManage*` + confirm HMAC | Sí |
| Identidades sintéticas QA | Parcial (`identities.ts`) — ampliar sesiones |
| Supabase Auth live | **Prohibido** en H5 |

Backlog G (A473, carrito, continuidad) se conserva.

---

## Fuera de H5

- Login Google/Apple real.  
- Envío de emails de recovery.  
- Activación router / WhatsApp real.  
- H6 cola inventario restante.  
- Cambios de env producción.

---

## Criterios de entrega H5

- Cuatro estados modelados y probados.  
- Gates auth/autorización fail-closed.  
- Guía a panel con URLs canónicas + `?next=` donde aplique.  
- Anti-suplantación con evidencia.  
- Matriz 503 actualizada solo con det.  
- Informe `informe-fase-h5-cierre.md`.  
- Regresión de las **39**.  
- **No** H6 / activación hasta tu OK.

---

## Pedido a Bitech

Este documento es **solo el plan**.  
¿Apruebas el alcance H5 (auth/sesión sintética, cuatro estados, anti-suplantación, guía web) para comenzar la implementación?
