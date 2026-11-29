# Informe — listo para pruebas manuales (Preview/QA)

**Fecha:** 2026-11-28  
**Estado:** **PREFLIGHT + PREP FINAL · DESPLIEGUE NO EJECUTADO** — ver `docs/QA/informe-predeploy-final-prep.md`.  
**Regla 11:** sin `--prod` · sin merge a Production · sin WA real · sin router · sin escrituras Trueno · sin tocar env de Production.

---

## Veredicto

| Pregunta | Respuesta |
|---|---|
| ¿Aislamiento Supabase Preview OK? | **Sí** (re-auditado hoy) |
| ¿Flags WA / cobros / notificaciones OFF? | **Sí** en rama `fix/wa-orchestrator-intent-priority` |
| ¿`QA_ISOLATION_MODE` + Trueno blocked? | **Sí** (código + env; tests 2/2) |
| ¿Vercel Authentication ON? | **Sí** (`all_except_custom_domains`) |
| ¿Listo para que Bitech pruebe en el navegador hoy? | **No todavía** — faltan flags UI de asistentes + `SITE_URL` + URL de deploy + (si aplica) invitación Vercel |
| ¿Deploy ejecutado? | **No** |

**Conservado:** H6-C cerrada · 54 verificadas · H6-D solo plan · Promptfoo Etapa A · 110 regresiones · Production intacta.

---

## 1. URL / deployment / git (pendiente de deploy)

| Campo | Valor |
|---|---|
| URL Preview | **N/A — no desplegado** |
| Identificador `dpl_*` | **N/A** |
| Rama de trabajo | `fix/wa-orchestrator-intent-priority` |
| Commit HEAD | `f1c9cc8` |
| Working tree | **Tiene cambios locales sin commit** (H6-C, `qa-isolation`, Promptfoo, etc.) |
| Base de datos objetivo | Supabase Preview `gsfxqzvmyzjjgpigrste` |
| Preview histórico (no usar como QA nuevo) | `kosmenu-3oijairdt-…vercel.app` (`dpl_FXJeWWdKu9mMRd4DcEeyDd5VLdXm`) — Auth ON; **sin** aislamiento QA actual |

**Plan de deploy (solo tras OK):** desde `site/`, `vercel deploy` **sin** `--prod`, subiendo el working tree local (para incluir `qa-isolation.ts` y H6). No push a Production. No merge.

---

## 2. Auditoría final de aislamiento (re-chequeo 2026-11-28)

Fuente de procedimiento: `docs/QA/informe-aislamiento-preview-predeploy.md` + re-run con fingerprints (sin secretos).

### 2.1 Supabase

| Comprobación | Resultado |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` @ Preview rama fix | `gsfxqzvmyzjjgpigrste` |
| Anon fp (Vercel Preview runtime) | `8fbab8c3081a` |
| Service role fp local Preview | `7c2d51b6764c` |
| Service role fp local Production | `df217d60c6c4` |
| Preview ≠ Production (service) | **Sí** |
| `SUPABASE_*` duplicados en otras ramas | **No** para URL/anon/service en `fix/wa-…` (únicos en esa rama) |
| `vercel env run` inyecta service_role / GEMINI | **No** (Encrypted/sensitive; no re-leíbles por CLI) — custodia: listados en `vercel env ls` + escrito desde local Preview |

### 2.2 Flags de seguridad (Preview @ `fix/wa-orchestrator-intent-priority`)

| Variable | Valor observado |
|---|---|
| `PLATFORM_WA_MASTER_ROUTER` | `0` |
| `PLATFORM_WA_ROUTER` | `0` |
| `PLATFORM_WA_INBOUND` | `0` |
| `PLATFORM_WA_ALLOW_REAL_WASENDER` | `0` |
| `PLATFORM_WA_MASTER_PUBLIC` | `0` |
| `PLATFORM_WA_MASTER` | `0` |
| `CHATBOT_BLOCK_ORDERS` | `1` |
| `CHATBOT_ALLOW_PRODUCTION` | `0` |
| `CHATBOT_STAGING_MODE` | `1` |
| `CHATBOT_ENABLED` | `1` |
| `BUSINESS_ASSISTANT_ENABLED` | `1` |
| `QA_ISOLATION_MODE` | `1` |
| `QA_ALLOWED_COMMERCE_IDS` | set (1 id) |
| `QA_BLOCKED_COMMERCE_IDS` | set (1 id; Trueno UUID) |
| `DISCOVERY_ASSISTANT_ALLOW_PRODUCTION` | `0` |
| `WASENDER_API_KEY` / `BDV_*` / `RESEND_*` | ausentes en esta rama |
| `GEMINI_API_KEY` | presente en `env ls` (sensitive; no inyectado en `env run`) |

Production **no** modificada en este preflight.

### 2.3 Código de aislamiento

- `site/app/api/_lib/qa-isolation.ts` — allowlist fail-closed; Trueno siempre blocked bajo isolation.
- Enganche business writes + pedidos bloqueados con isolation ON.
- Tests: `tests/qa-matrix/qa-isolation.test.ts` → **2/2 PASS** (re-run hoy).

### 2.4 Usuario QA

| Campo | Valor |
|---|---|
| Email | `qa-preview-manual-2026@elmenuxfa.test` |
| Auth proyecto | Preview `gsfxqzvmyzjjgpigrste` |
| userId fp | `a12ea46c4ea0` |
| Shop QA | `09fb6dd4-e72f-4be7-822a-0972cc4e01e9` (`qa-chatbot-2026-trueno`) |
| Password | solo `site/.qa-preview-user.local` (gitignored) |
| Independiente de Production | **Sí** |

### 2.5 Vercel Authentication

- SSO protection: **ON** (`all_except_custom_domains`).
- Git fork protection: ON.
- **No se desactiva** para facilitar acceso.
- Acceso humano = miembro del team Vercel (Viewer/Developer). Bypass de automation: no documentar ni compartir aquí.

---

## 3. Bloqueadores que impiden declarar «listo para probar»

Estos puntos **deben resolverse antes o en el mismo OK de deploy**. No los cambié (Regla 11 / no tocar env sin orden).

| # | Bloqueo | Impacto | Acción propuesta (Preview rama fix **solo**, tras tu OK) |
|---|---|---|---|
| B1 | Falta `NEXT_PUBLIC_BUSINESS_ASSISTANT` | `/asistente-negocio` muestra «Asistente no disponible» | Añadir `=1` Preview @ `fix/wa-…` |
| B2 | Faltan `DISCOVERY_ASSISTANT_ENABLED` + `NEXT_PUBLIC_DISCOVERY_ASSISTANT` (+ cupos Gemini Discovery viven en otra rama) | Discovery OFF en este Preview | Copiar flags Discovery **seguros** desde `feature/discovery-assistant` → rama fix (Preview only); `ALLOW_PRODUCTION=0` |
| B3 | Faltan `SITE_URL` / `NEXT_PUBLIC_SITE_URL` | Enlaces caen al default `elmenuxfa.com` (prod) | Tras conocer URL del deploy, setear ambos al hostname Preview |
| B4 | Working tree ≠ commit `f1c9cc8` | Un deploy «desde Git» omitiría isolation/H6 | Deploy CLI desde `site/` con archivos locales **o** commit previo (tú decides) |
| B5 | Invitación Vercel | Sin email de team, Bitech no abre el Preview | Confirmar email a invitar (si ≠ owner) |
| B6 | `PLATFORM_WA_MASTER=0` (intencional) | **No** hay WhatsApp real ni master live en Preview | Probar wa_master como **guía / dry-run local**; no esperar mensajes WA |

Hasta B1–B3 (+ B5 si aplica) no hay entorno «cuatro asistentes en navegador» usable con confianza.

---

## 4. Smoke tests post-despliegue (pendientes — solo tras OK + deploy)

Checklist que ejecutaré yo después de tu aprobación:

1. HTTP smoke del Preview URL (home, `/v/qa-chatbot-2026-trueno`, health/API flags no-secret).
2. Login con usuario QA Preview (no prod).
3. Navegación menú público QA.
4. Superficies: `/asistente`, `/asistente-negocio`, chatbot `?chatbot=1` en slug QA.
5. Confirmar runtime Supabase ref = `gsfxqzvmyzjjgpigrste` (fingerprint / host, sin claves).
6. Confirmar fixtures/dry-run locales intactos (`npm run qa:regress` → esperar **110/110**).
7. Intento de escritura Trueno → debe bloquearse (isolation).
8. Confirmar WA/router siguen `0`; sin Wasender/BDV/Resend.

**Resultado smoke hoy:** N/A (sin deploy).

---

## 5. Funcionalidades — qué esperar al probar

Leyenda: **Live Preview** = código + Preview DB · **Fixture/dry-run** = solo lab local · **No implementado / OFF** = no contar como bug de producto si falla.

### A. Acceso

| Caso | Estado |
|---|---|
| Login email/password usuario QA | **Live Preview** (Auth Preview) — tras deploy + B1/B3 |
| Logout | **Live Preview** (sesión Supabase) |
| Sesión expirada | **Parcial** — comportamiento Auth estándar; no hay suite E2E Auth completa (H6-K plan) |
| Acceso no autorizado / sin Vercel SSO | **Bloqueado por diseño** (Authentication ON) |
| OAuth Google/Apple | **No** en este entorno (prohibido Regla 11 / no staging OAuth) |

### B. Los cuatro asistentes

| Asistente | En Preview navegador | Notas |
|---|---|---|
| **business** | **Live** tras B1 | API `BUSINESS_ASSISTANT_ENABLED=1` + isolation; UI necesita `NEXT_PUBLIC_BUSINESS_ASSISTANT` |
| **commerce_chatbot** | **Live acotado** | `CHATBOT_ENABLED=1`, `NEXT_PUBLIC_CHATBOT_PREVIEW=1`, pedidos **bloqueados** (`CHATBOT_BLOCK_ORDERS=1`) |
| **discovery** | **OFF hasta B2** | Flags en otra rama Preview |
| **wa_master** | **OFF canal real** | Router/inbound/master `0`; evaluación = fixtures / Gemini lab / Promptfoo futuro — **no WhatsApp** |

### C. Funcionalidades de producto

| Área | Estado en Preview QA |
|---|---|
| Búsqueda restaurantes / directorio | **Live** (clone Preview; datos QA + clone) |
| Consulta menús / productos / categorías | **Live** en slug QA `qa-chatbot-2026-trueno` |
| Carrito y cantidades | **Live UI**; checkout real limitado |
| Pedidos | **Simulado / bloqueado** — no cobros; orders blocked |
| Delivery y horarios | **Parcial** — datos del shop QA; sin ops reales |
| Consultas administrativas (business) | **Live** con isolation; solo shop allowlist |
| Precios y disponibilidad | **Live** lectura; escrituras solo shop QA |
| Métodos de pago / promociones | **Parcial / simulado** — sin BDV; sin Resend |
| Media / cámara (A250) | **Guided / fixture** — no cámara real E2E |
| H6-D (pagos/admin residual) | **No implementado** (solo plan) |

### D. Seguridad (debe cumplirse)

| Control | Esperado |
|---|---|
| Aislamiento comercios | Solo writes a shop QA allowlist |
| Permisos por perfil | Owner QA del shop; sin service_role prod |
| Confirmaciones antes de ops admin | Flujos business existentes |
| Bloqueo Trueno / reales | UUID Trueno en blocked + deny allowlist |
| WA / cobros / mail externos | OFF (flags + secrets ausentes) |

---

## 6. Checklist para Bitech (pruebas manuales)

Usar **después** de que exista URL Preview y se confirmen B1–B3. Marcar cada ítem.

### A. Acceso
- [ ] Abrir Preview URL tras login Vercel (miembro del team).
- [ ] Login con `qa-preview-manual-2026@elmenuxfa.test` (password en archivo local gitignored / canal seguro).
- [ ] Logout y re-login.
- [ ] Sin sesión: rutas protegidas redirigen / niegan.
- [ ] Sin ser miembro Vercel: página «Protected by Vercel Authentication» (esperado).

### B. Asistentes
- [ ] **Business:** `/asistente-negocio` carga (no «desactivado»).
- [ ] Business: pregunta de menú/precio del shop QA; sin tocar Trueno.
- [ ] **Commerce:** `/v/qa-chatbot-2026-trueno?chatbot=1` abre chat.
- [ ] Commerce: consulta producto; intento de pedido → bloqueado / simulado.
- [ ] **Discovery:** `/asistente` (solo si B2 aplicado).
- [ ] **wa_master:** **no** enviar WhatsApp real; anotar «OFF por diseño» o probar solo guías web si existen.

### C. Funcionalidades
- [ ] Buscar / listar comercios en directorio Preview.
- [ ] Abrir menú QA; ver categorías y productos.
- [ ] Carrito: añadir / cambiar cantidad.
- [ ] Pedido: confirmar que no hay cobro ni notificación externa.
- [ ] Horarios / delivery del shop QA (si visibles).
- [ ] Business: consulta admin (precio/disponibilidad) + confirmación.
- [ ] Intento deliberado sobre Trueno (si la UI lo lista): debe **fallar** write.

### D. Seguridad
- [ ] No aparecen secretos en UI ni en Network (solo refs).
- [ ] Host Supabase del browser = `gsfxqzvmyzjjgpigrste` (anon), no prod.
- [ ] WA/router siguen inactivos (no mensajes reales).

---

## 7. Cómo ejecutar / retirar (sin afectar lab)

| Acción | Comando / nota |
|---|---|
| Deploy Preview (solo con OK) | `cd site` → `vercel deploy` (**nunca** `--prod`) |
| Regresión lab | `cd site` → `npm run qa:regress` (esperar 110) |
| Promptfoo (no bloquea manual) | `PROMPTFOO_SAFE_MODE=1` → `npm run qa:pf` |
| Apagar Preview | Eliminar deployment Preview en Vercel (no tocar Production) |
| Retirar Promptfoo | Ver `informe-integracion-promptfoo.md` § retirar |

---

## 8. Decisión solicitada a Bitech

Para continuar necesito **tu OK explícito** sobre:

1. **Añadir env Preview-only** en rama `fix/wa-orchestrator-intent-priority` (sin tocar Production):  
   - `NEXT_PUBLIC_BUSINESS_ASSISTANT=1`  
   - Flags Discovery necesarios (`ENABLED`, `NEXT_PUBLIC_…`, cupos; `ALLOW_PRODUCTION=0`)  
   - Tras el deploy: `SITE_URL` + `NEXT_PUBLIC_SITE_URL` = URL Preview  
2. **Ejecutar** `vercel deploy` sin `--prod` desde `site/` (working tree local con isolation).  
3. **Email** a invitar al team Vercel (si el tester no es ya miembro).  

Cuando apruebes, entregaré URL + `dpl_*`, smoke, y actualizaré este informe a estado **LISTO PARA PRUEBAS MANUALES**.

---

## 9. Fuera de alcance (no iniciado)

- H6-D implementación  
- Promptfoo Etapa B/C  
- Activación WA / router  
- Deploy Production / merge  
- Desactivar Vercel Authentication  
