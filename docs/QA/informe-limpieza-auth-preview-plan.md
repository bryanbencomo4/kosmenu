# Limpieza Auth Preview — plan + ejecución

**Fecha plan:** 2026-11-28  
**Fecha ejecución:** 2026-11-28T17:42Z  
**Estado:** **EJECUTADA · VERIFICADA · PASS**  
**Proyecto:** Supabase Preview `gsfxqzvmyzjjgpigrste` únicamente  
**Evidencia:** `docs/QA/runs/auth-cleanup-preview-20261128174221/AUTH-CLEANUP-PREVIEW.json`  
**Verify:** `docs/QA/runs/auth-cleanup-preview-20261128174221/AUTH-CLEANUP-VERIFY.json`  

**Regla 11:** sin Production · sin deploy · sin WA/router · sin cambios a comercios/pedidos/chat/RLS.

---

## Resultado ejecutivo

| Check | Esperado | Obtenido |
|---|---|---|
| Auth users restantes | 6 | **6** |
| Sintéticos | 4 | **4** |
| Otros dominios (P1/P2) | 2 | **2** |
| `personal_provider` | 0 | **0** |
| D1–D6 eliminados | 6/6 | **6/6** |
| Login QA | OK | **OK** (fp `a12ea46c4ea0`) |
| Owner shop QA | intacto | **intacto** |
| `comercios` | sin cambio (20) | **20** |
| `chat_conversations` / `chat_messages` | 1 / 8 | **1 / 8** |
| Deploy | no | **no** |

---

## Operaciones realizadas

Allowlist exacta (solo estas):

| ID | UUID | fp | Resultado |
|---|---|---|---|
| D1 | `d787a6b2-91fb-4bd0-9a54-cac604676f79` | `2fda3e5bd8e6` | deleted OK |
| D2 | `d34893dc-aecf-41d3-81a6-f2b9306f445b` | `7955beac4ba5` | deleted OK |
| D3 | `bb84d895-c194-4e34-96a2-a18bade74feb` | `b23c46d58dcf` | deleted OK |
| D4 | `a061a263-f75b-4ff1-b01d-451b859d867d` | `b859145430f3` | deleted OK |
| D5 | `223298bb-3846-4e40-ace2-48dd7c7e82a4` | `d2737223f10c` | deleted OK |
| D6 | `0b5f594c-7eae-4957-9a0a-54f47939e09b` | `dc0ed561f7ec` | deleted OK |

API usada: **`auth.admin.deleteUser(id)`** únicamente.  
Antes de cada delete: ref Preview · ownership 0 · memberships 0 · bloqueo UUID QA.

### Conservadas (sin tocar)

| Rol | UUID | fp |
|---|---|---|
| QA canónico | `3bdf9a00-733c-43f0-96af-84d33c169129` | `a12ea46c4ea0` |
| Sintético | `e0922871-39c2-4740-a886-6cf2df1fbc4d` | `3e27e9e020f7` |
| Sintético | `ebb73d3c-e517-4bdd-b857-1d01d40ba896` | `4d0d6731ef3b` |
| Sintético | `115c8c72-1cc9-4038-a67b-091f5db3fbcf` | `679ff08be62c` |
| P1 (otro dominio) | `68274b5d-91ce-4956-bd02-d8399d83b882` | `7456ec7f76c7` |
| P2 (otro dominio) | `c19ede66-e1df-4fa2-bc94-7a4642fd1029` | `f34cb76cd584` |

---

## Protecciones aplicadas

- Credenciales: `.env.preview.*` · service fp `7c2d51b6764c`  
- Abort si ref ≠ `gsfxqzvmyzjjgpigrste`  
- `CONFIRM_AUTH_CLEANUP=1` + allowlist UUID  
- Hard-block usuario QA  
- Re-check ownership/membership pre-delete  
- Sin escrituras a tablas de negocio  
- Sin deploy / WA / router / Production  

---

## Nota sobre `pedidos`

Conteo actual Preview: **12** (baseline antiguo de conectividad: 11).  
`deleteUser` **no** modifica `pedidos`. El delta no proviene de esta limpieza; comercios/chat estables.

---

## Estado respecto al deploy

Limpieza Auth **completa**.  
**Deploy Preview: no ejecutado** — esperando tu siguiente instrucción.

Inventario previo (planificación): `docs/QA/informe-limpieza-auth-preview-inventory.json`  
Scripts:  
- `site/scripts/_audit-preview-auth-cleanup-plan-readonly.mjs`  
- `site/scripts/_preview-auth-cleanup-exec.mjs`  
- `site/scripts/_verify-preview-auth-cleanup-readonly.mjs`
