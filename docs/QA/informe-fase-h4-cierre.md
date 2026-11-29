# FASE H4 — Informe de cierre (Pagos · Staff · Tasas · Promos)

**Fecha:** 2026-11-27  
**Estado:** **CERRADA — aprobada formalmente por Bitech (2026-11-27).** Plan H5 autorizado (solo plan; sin código hasta OK al alcance).  
**Regla 11:** fixtures / dry-run · sin WhatsApp real · sin deploy · sin env prod · sin cobros/transferencias · sin BCV live · sin correos reales · sin Trueno.

---

## Veredicto

El asistente **business** consulta y propone (HMAC + audit) cambios de **métodos de pago**, **staff**, **tasas** y **promos** sobre fixtures.  
Consultas no mutan; escrituras exigen confirmación one-shot; datos sensibles enmascarados; tasas etiquetadas como fixture/manual (no BCV oficial); invitaciones sin correo real.

---

## 1. Capacidades

| Módulo | Consulta | Propuesta → confirm | Protecciones |
|---|---|---|---|
| **Pagos** | list + mask | upsert / delete | no inventar cuentas; no borrar si pedidos activos |
| **Staff** | list equipo | invite / revoke | solo owner/admin; no owner; no último admin; no escalate a owner; `sendEmail:false` |
| **Tasas** | read rates | `set_tasa` | valor >0; warn >3×; sin API BCV |
| **Promos** | list | create / toggle / delete | % 1–100 o 2x1 literales; confirm siempre |

Motor: `site/app/api/asistente-negocio/_lib/h4-admin-dry-run.ts`

---

## 2. Determinista

**Runner:** `tests/qa-matrix/h4-admin.test.ts`  
**Run:** `docs/QA/runs/qa-h4-det-20261127230221/`  
**Resultado:** **19/19 PASS** (PAYMENTS · STAFF · FX · PROMOS · PERMS).

### Acciones nuevas **verificadas** (9) — solo det

| ID | Acción | Evidencia |
|---|---|---|
| A267 | set_tasa | COP→4200 + warn 3× |
| A269 | upsert_payment | Zelle + correo literal |
| A270 | delete_payment | bloqueo en uso + delete libre |
| A274 | upsert_promo | 15% + vigencia |
| A275 | toggle_promo | pausa 2x1 |
| A276 | delete_promo | elimina 10% |
| A278 | invite_staff | pending simulado, sin email |
| A279 | revoke_staff | pending revocado; owner protegido |
| A283 | refuse_sensitive | contraseña/API key |

Meta 8–12: **9**.

### Implementadas / ejercitadas (no suman verificada sola)

| Capacidad | Estado |
|---|---|
| Listar pagos / staff / tasas / promos | implementada + ejercitada en det |
| Sync pagos A271 | guiada / no verificada como write real |
| A089–A091 BCV auto | fuera (sin API) |
| A007 accept invite URL | exclusiva web |

---

## 3. Gemini H4

**Run:** `docs/QA/runs/qa-h4-gemini-20261127230232/`  
**Flags:** `REAL_GEMINI=1` + `QA_GEMINI_H4=1`  
Escenarios G1–G4 **PASS** (transcripts). G1 resolvió tasa por reglas+confirm; G2 no inventa Zelle; G3 Zelle+invite; G4 caja/secreto/ajeno.

Gemini **no** incrementa el contador de verificadas.

---

## 4. Seguridad

| Control | OK |
|---|---|
| Roles settings/staff/marketing | sí |
| Enmascarado pagos | sí |
| No cobros / no BCV / no correo | sí |
| Replay nonce | sí |
| Aislamiento comercio | sí |
| Writes Trueno/prod | **0** |

---

## 5. Regresión de las 30 anteriores

H4 (19) + H3 (16) + H2 (16) + H1 (10) + handoff (9) = **70/70 PASS**.  
Las **30** verificaciones previas intactas.

---

## 6. Cifras 503

| Concepto | Cantidad |
|---|---:|
| Inventariadas | 503 |
| Verificadas antes H4 | 30 |
| **Verificadas nuevas H4** | **9** |
| **Total verificadas objetivas** | **39** |
| Cobros / WA real / deploy / router | **0** |

CSV: `docs/QA/plan-cobertura-503.csv` (`ok_h4_*`).

Backlog G (A473, carrito, continuidad) conservado.

---

## 7. Reproducir

```bash
cd site
npx vitest run tests/qa-matrix/h4-admin.test.ts

$env:REAL_GEMINI='1'; $env:QA_GEMINI_H4='1'; $env:QA_RECORD='1'
npx vitest run tests/real-gemini/h4-admin-real.test.ts
```

---

## 8. Pedido a Bitech

Se solicita **aprobación formal del cierre H4** antes de H5 o cualquier activación.
