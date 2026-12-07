# ChatGPT Work — cómo probar integridad + foto (preview, sin prod)

**Fecha:** 2026-12-06  
**Rama:** `feature/assistant-messaging-ux`  
**Commit:** `cef4a25`  
**Entorno:** solo Preview Vercel (SSO). **No** uses producción. **No** merges. **No** actives flags WA/router.

## URL

- Preview site: https://kosmenu-kf9xxv6cj-bryanbencomo4s-projects.vercel.app  
- Ruta: `/asistente-negocio`  
- Entrada típica (embed/app): la misma ruta tras login SSO de Vercel.

Prod (`elmenuxfa.com` / deploy Production) **no** debe usarse para estas pruebas.

## Reglas de seguridad de la corrida

1. Preferir **Cancelar** propuestas; no Confirmar writes reales en Pizzas El Trueno salvo un caso controlado y reversible.
2. Si Confirmas algo por error, anótalo y revierte (precio/foto) o cancela la siguiente vez.
3. No tocar env vars, Gemini keys, ni `PLATFORM_WA_MASTER_*`.
4. Reportar: PASS / FAIL / BLOCKED + pasos + captura o copy exacto.

## Checklist (en orden)

### 1) Chrome chat (sanity UX previa)

- [ ] Header muestra `Asistente de {negocio}` (no “elmenuxfa.com” como interlocutor).
- [ ] Lista Chats: texto tipo `N chats`, sin pastilla verde tipo unread.
- [ ] Boot: pocos chips + `Más acciones`.

### 2) Cancel por texto invalida token (P0)

1. Escribe: `cambiar precio` → elige un producto → pon un precio (queda tarjeta Confirmar/Cancelar).
2. Escribe exactamente: `cancelar` (texto, no solo el botón).
3. Esperado: mensaje “Cambio cancelado…”, tarjeta sin botones / “Cambio cancelado”.
4. Si la tarjeta vieja aún muestra Confirmar, tócalo.
5. Esperado: **no** aplica el write (error/replay o “no válida”); menú sin el precio nuevo.

### 3) Confirm verbal con una sola pendiente

1. Genera **una** proposal (precio u otro cancelable).
2. Escribe: `sí` o `confirmar`.
3. Esperado: aplica esa proposal **o** mensaje claro; no bucle infinito “toca la tarjetita” si había exactamente una pendiente con token.

### 4) Varias pendientes

1. Si logras dos proposals abiertas, escribe `confirmar`.
2. Esperado: pide tocar la tarjetita concreta; no aplica a ciegas.

### 5) Multi-write honesto

1. Un mensaje con dos writes (ej. bajar un precio **y** cerrar el local).
2. Esperado: **una** tarjeta de confirmación + copy tipo “Primero confirmamos esto; después pedimos lo otro.”  
   No diga que “al confirmar queda lista la segunda parte” si no hay segunda tarjeta.

### 6) Persistencia

1. Con una proposal pendiente o cancelada, o con tarjeta “espera foto”, recarga la página / cambia de chat y vuelve.
2. Esperado: proposal/awaitPhoto siguen visibles (texto + tarjeta); no solo historial plano.

### 7) Tomar foto (no debe “perder” el producto)

1. `cambiar foto` → elige producto (o flujo que muestre `awaitPhoto`).
2. Chip **Tomar foto** o botón Cámara del picker/composer.
3. Si la cámara falla / HEIC / upload falla: mensaje claro y el producto **sigue seleccionado** (puedes reintentar Galería).
4. Si sube bien: sale proposal de foto; **Cancelar** (no Confirmar en Trueno).

### 8) Roles (solo si tienes usuario no-admin)

- Staff `cocina`/`caja`: no debe poder proponer cambio de precio / abrir-cerrar.
- Si no hay cuenta de prueba: marcar **SKIP** con motivo.

## Qué reportar a Bryan

```text
Preview: https://kosmenu-kf9xxv6cj-bryanbencomo4s-projects.vercel.app/asistente-negocio
Commit: cef4a25
Resultado global: PASS | FAIL | BLOCKED

1 Cancel texto: PASS/FAIL — …
2 Confirm verbal: PASS/FAIL — …
3 Multi-write: PASS/FAIL — …
4 Persistencia: PASS/FAIL — …
5 Tomar foto: PASS/FAIL — …
6 Roles: PASS/FAIL/SKIP — …

Writes confirmados (si alguno): ninguno | listar
Prod tocada: no
```

## Fuera de alcance de esta corrida

- Planner “sigue con lo de antes”
- Auth embed Flutter vs Next a pelo
- Sync de métodos de pago “ejemplo”
- Nonces durables cross-isolate Vercel
- Merge / prod / router WA
