# Auditoría final post-limpieza Auth — Preview

**Fecha:** 2026-11-28  
**Proyecto:** `gsfxqzvmyzjjgpigrste`  
**Modo:** solo lectura · **sin deploy** · **sin mutaciones**  
**Referencias:** `informe-limpieza-auth-preview-plan.md` · raw `informe-auditoria-final-post-cleanup-raw.json` · `informe-preview-pedidos-delta.json`

---

## Veredicto

# GO — Preview restringido

Se puede autorizar el **primer despliegue Preview restringido**, con las condiciones de la §6 (env UI + alcance de prueba).  
Auth personal_provider quedó en **0**. Aislamiento de pedidos/chat para el usuario QA: **OK**.  
Discovery Gemini: **apagado** en este primer deploy.

**Deploy: no ejecutado.** Esperando tu autorización expresa de despliegue.

---

## 1. P1 y P2 (conservadas — sin modificar)

| Cuenta | userId fp | Clasificación heurística | Relaciones | Conclusión |
|---|---|---|---|---|
| **P1** `68274b5d-…` | `7456ec7f76c7` | `other_domain` (`domfp:18fe13b947c2`) · sin indicios de local-part técnico · provider `email` · sin rol admin | 0 shops · 0 members · 0 chat | **No sintético `.test`**, **no** proveedor personal típico. Dominio no identificado automáticamente. Riesgo residual bajo (sin relaciones). **Conservar** (como autorizaste). |
| **P2** `c19ede66-…` | `f34cb76cd584` | `other_domain` (`domfp:58b76489d016`) · **`technical_localpart`** (p.ej. patrón noreply/admin/test/qa/api…) · provider `email` | 0 shops · 0 members · 0 chat | Compatible con **cuenta técnica / de sistema**, no con proveedor personal típico. **Conservar**. |

Ninguna es `personal_provider`. No se imprimieron correos. No se eliminaron.

---

## 2. Privacidad

| Comprobación | Resultado |
|---|---|
| QA lee pedidos Trueno | **0** |
| QA lee pedidos de otros comercios | **0** |
| QA lee chat de otros comercios | **0** |
| QA memberships ajenas | **0** |
| Anon lee `pedidos` | **denegado** (`42501`) |
| Anon menú Trueno (metadatos/productos) | legible (público / clone) |
| Endpoints app listan Auth users | **No** (admin Auth solo service_role) |
| Dashboard Supabase | Fuera de la app; acceso = IAM del proyecto. **No compartir service_role Preview** con testers no autorizados |
| Sintéticos | Cada uno owner de **1** comercio · **ninguno** owner de Trueno ni del shop QA canónico · 0 memberships extra |

**Pedido QA visible al QA:** 1 (fp `227280113c5e`) · nombre con patrón QA · **sin teléfono**.

**Residual:** 11 pedidos en comercios “other” (owners sintéticos) tienen **teléfono con longitud plausible** + nombre. El usuario QA **no** los ve. Riesgo solo si alguien inicia sesión como esos owners sintéticos o usa service_role. Control: pruebas manuales **solo** con usuario QA + slug QA.

---

## 3. Pedidos 12 vs 11

| Hecho | Detalle |
|---|---|
| Total actual | **12** |
| Trueno | **0** |
| Shop QA | **1** — creado `2026-11-25T19:25:00Z` · sintético (nombre QA, sin phone) |
| Otros comercios | **11** — fechas jul–oct 2026 · clone / fixtures tempranos |
| Delta vs connectivity (11) | El **+1** es el pedido QA del **2026-11-25 19:25** (mismo día del informe de conectividad que aún reportaba 11, probablemente **antes** de esa inserción) |
| ¿Efecto Auth cleanup? | **Ninguno** — `deleteUser` no toca `pedidos` |
| ¿Efecto en pruebas? | Irrelevante si el tester usa solo shop QA; los 11 “other” quedan fuera del alcance QA por RLS |

---

## 4. Aislamiento (re-chequeo)

| Control | Estado |
|---|---|
| Supabase Preview ref | `gsfxqzvmyzjjgpigrste` |
| Anon fp Preview | `8fbab8c3081a` |
| Service fp local Preview | `7c2d51b6764c` ≠ Production |
| `QA_ISOLATION_MODE` | `1` |
| Trueno write-block (código + env) | activo |
| `PLATFORM_WA_*` / router / master | `0` |
| `CHATBOT_BLOCK_ORDERS` | `1` |
| Wasender / BDV / Resend | ausentes en rama fix |
| Vercel Authentication | ON (`all_except_custom_domains`) |
| Auth `personal_provider` | **0** |

---

## 5. Preparación de despliegue

### Manifiesto upload
- **639** archivos · **0** secretos en el set  
- `qa-isolation.ts` incluido · `scripts/` `tests/` `promptfoo/` `.env*` excluidos  

### Variables Preview @ `fix/wa-orchestrator-intent-priority` (aún NO aplicadas las de UI)

| Variable | Estado actual | Acción al autorizar deploy |
|---|---|---|
| `BUSINESS_ASSISTANT_ENABLED` | `1` | mantener |
| `NEXT_PUBLIC_BUSINESS_ASSISTANT` | **MISSING** | set `1` |
| `DISCOVERY_ASSISTANT_ENABLED` | **MISSING** | set `1` (UI/API shell) |
| `NEXT_PUBLIC_DISCOVERY_ASSISTANT` | **MISSING** | set `1` |
| `DISCOVERY_ASSISTANT_ALLOW_GEMINI` | **MISSING** | set **`0`** (Gemini Discovery OFF) |
| `DISCOVERY_ASSISTANT_ALLOW_PRODUCTION` | `0` | mantener |
| `SITE_URL` / `NEXT_PUBLIC_SITE_URL` | MISSING | set tras conocer URL Preview + redeploy |
| WA / cobros / mail | OFF | no añadir |

---

## 6. Condiciones del GO (checklist pre-deploy)

Al autorizar el despliegue, en este orden:

1. Aplicar env UI §5 (**Preview + rama fix only**; Gemini Discovery **0**).  
2. `vercel deploy` **sin** `--prod` desde `site/`.  
3. Fijar `SITE_URL` / `NEXT_PUBLIC_SITE_URL` → segundo deploy.  
4. Smokes: login QA · `/v/qa-chatbot-2026-trueno` · `/asistente-negocio` · `/asistente` (shell) · isolation write Trueno denied.  
5. Tester: **solo** usuario QA · **no** login owners sintéticos · **no** dashboard Auth salvo admin autorizado.

---

## 7. Fuera de alcance / no hecho

- Deploy  
- Borrado P1/P2 u otras cuentas  
- Scrub de teléfonos en pedidos “other”  
- Discovery Gemini live  
- Production / WA / router / H6-D / Promptfoo B-C  

**Esperando tu autorización expresa para desplegar Preview.**
