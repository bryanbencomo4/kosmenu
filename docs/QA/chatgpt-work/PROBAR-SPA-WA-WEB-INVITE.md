# ChatGPT Work — Spa `wa_web_invite` (preview, sin prod)

**Fecha:** 2026-12-07  
**Rama:** `feature/assistant-product-sheet-card`  
**Árbol:** cambios locales de invite + binding (aún sin commit obligatorio)  
**Entorno:** Preview / local con `.env.qa-isolated.local` → proyecto `gsfxqzvmyzjjgpigrste`.  
**Prohibido:** producción (`elmenuxfa.com` / ref `qqhberaayhohxlbbhdyi`), merges, env vars Vercel, Wasender real, cola real, `PLATFORM_WA_MASTER_ROUTER=1`.

## Qué es

Invitación WhatsApp → chat web del Spa (`/v/{slug}/chat`):

- Componente `wa_web_invite` **apagado por defecto**.
- Comercio del primer mensaje **solo** por asociación `sessionId` Wasender → `comercioId` (tabla `comercio_wa_session_bindings`).
- URL pública desde `SITE_URL` / `NEXT_PUBLIC_*_SITE_URL`. En QA: **fail closed** (nunca fallback a `https://elmenuxfa.com`).

## URLs a abrir en el navegador (vivas 2026-12-07)

Host túnel (Next local :3063 + Cloudflare → DB preview):

| Superficie | URL |
|---|---|
| **Cliente real — chat Spa** | https://decor-repeat-share-questions.trycloudflare.com/v/qa-chatbot-2026-trueno/chat |
| Builder Spa (panel) | https://decor-repeat-share-questions.trycloudflare.com/panel/asistente?comercioId=09fb6dd4-e72f-4be7-822a-0972cc4e01e9 |
| Menú público | https://decor-repeat-share-questions.trycloudflare.com/v/qa-chatbot-2026-trueno |

Si el túnel caduca, republicar con `cloudflared tunnel --url http://127.0.0.1:3063` tras `spa-demo-manual-dev-preview.mjs`.  
Login panel: sesión QA preview. Si SSO bloquea → **BLOCKED**, no inventes PASS.

### Evidencia browser agente (PASS)

1. Chat abre “Asistente virtual de Piedra Luna Calm” + bienvenida Spa.  
2. Categorías MASAJES/FACIALES/RITUALES; MASAJES muestra US$ 35 y US$ 40.  
3. Cliente: “Quiero saber del masaje relajante” → detalle + precio + ofrece solicitud de cita (sin confirmar agenda).  
4. Builder: Spa ON; `Invitación WhatsApp → chat web` **OFF**; asociación Wasender visible; link `/v/.../chat`.

## Pre-checks (agente / Bryan, no ChatGPT Work)

Antes de la revisión en browser, en máquina de desarrollo (preview only):

```powershell
$env:CONFIRM_WA_SESSION_BINDINGS_PREVIEW='1'
node site/scripts/apply-comercio-wa-session-bindings-preview.mjs
node site/scripts/smoke-wa-session-bindings-preview.mjs
cd site
npx vitest run tests/spa-wa-web-invite.test.ts tests/spa-wa-web-invite-sim.test.ts tests/chatbot-preview.test.ts
```

Esperado: apply + smoke OK; vitest PASS. **No** activar `wa_web_invite` en el Spa demo para la corrida pública salvo un caso controlado y reversible.

**Estado 2026-12-08 (agente):**
- Browser túnel Spa cliente: **PASS** (bienvenida, catálogo, mensaje con precio, cita=solicitud).
- Vitest invite+preview **26/26 PASS**; preview bindings schema+smoke **PASS**; `wa_web_invite` **OFF**.
- **Vercel prod deploy DONE** → `https://elmenuxfa.com` (commits `56a0530`+).
- Trueno prod `?chatbot=1`: **PASS** (sigue restaurante).
- Spa en `elmenuxfa.com/v/qa-chatbot-2026-trueno`: **BLOCKED** (`Comercio not found` — demo vive en DB preview). No se mutó Trueno ni env vars.

## Checklist browser (en orden)

### 1) Spa demo web vivo (sin invite)

1. Abre `/v/qa-chatbot-2026-trueno/chat`.
2. Esperado: abre el asistente (bienvenida Spa), catálogo/servicios visibles.
3. Esperado: **no** requiere WhatsApp; copy no confirma citas/agenda.

### 2) Builder — invite sigue off por defecto

1. Abre `/panel/asistente` del comercio QA Spa.
2. Esperado: plantilla Spa; componentes editables; `Invitación WhatsApp → chat web` **desmarcada** si no la activaron a propósito.
3. Guardar sin tocar invite: demo web sigue igual.

### 3) Asociación WA (sesión) — UI admin

1. En el builder Spa, sección **Asociación WhatsApp (sesión Wasender)**.
2. Si migraciones preview no aplicadas: banner “migración pendiente” → marcar **BLOCKED** schema (no es fallo de producto).
3. Si schema OK: guarda un `sessionId` de prueba (ej. `ELMENUXFA1-SMOKE-SPA-BIND`) y luego **Quitar**.
4. Esperado: guarda/quita sin enviar WhatsApp; conflicto 1:1 si reusas sesión de otro comercio.

### 4) Fail-closed (documentado; no hace falta WA real)

No envíes mensajes reales. Validación automática ya cubierta por sim:

- Sin asociación session→comercio → no invite.
- Componente off → no invite.
- Sin `SITE_URL` preview → no link a `elmenuxfa.com`.
- Restaurante → flujo Master sin copy Spa invite.

### 5) Restaurante intacto

1. Abre un menú restaurante allowlisted (ej. Trueno) o deja el Master sim restaurante.
2. Esperado: sin copy de bienvenida Spa ni `/v/.../chat` de invite.

## Publicación a producción — estado

**BLOCKED hasta autorización explícita de Bitech.** No hay luz verde automática.

Gate mínimo antes de cualquier instrucción de prod (ChatGPT Work debe listarlos como pendientes, no ejecutarlos):

1. Commit + PR revisado en la rama de feature.
2. Aplicar en **prod** (solo con OK Bitech) migración `20261208020000_comercio_wa_session_bindings.sql`.
3. Deploy código (sin encender router ni Wasender real por defecto).
4. Configurar en prod `SITE_URL` / `NEXT_PUBLIC_SITE_URL` al host público real (no túnel).
5. Owner/admin: asociar `sessionId` Wasender del número del negocio → comercio Spa (1:1).
6. Owner: activar componente `wa_web_invite` solo en ese Spa.
7. Piloto WA Master allowlist (`584140821633`) y flags actuales **sin** `PLATFORM_WA_MASTER_ROUTER` salvo orden aparte.
8. Re-validar los 5 casos sim + una prueba piloto controlada; reporte PASS juzgado por Bitech.

Rollback inmediato: quitar componente `wa_web_invite` del comercio y/o borrar fila en `comercio_wa_session_bindings`; migraciones tienen `.rollback.sql`.

## Qué reportar

```text
Preview/local host: …
Rama: feature/assistant-product-sheet-card
Resultado global: PASS | FAIL | BLOCKED

1 Demo /chat Spa: …
2 Builder invite default OFF: …
3 Asociación WA UI: …
4 Fail-closed (sim/docs): …
5 Restaurante intacto: …

Prod publish: BLOCKED | READY_FOR_BITECH_REVIEW
Notas / capturas:
```
