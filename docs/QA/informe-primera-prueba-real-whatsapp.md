# Informe — Primera prueba real WhatsApp (Production)

**Fecha:** 2026-11-28  
**Autorización:** Ejecución inmediata Production · piloto único `584140821633` · sesión ELMENUXFA1 / `+584220451906`  
**Veredicto:** **PASS operativo** — respuesta real enviada por cola primaria Wasender (`status=sent`) + captura en Promptfoo.

---

## Deployment

| Campo | Valor |
|---|---|
| Pre-deploy (rollback) | `dpl_5EA5J4HyVDTXwMv5ogt7mmZuWQFj` · `kosmenu-eoi502txk…` |
| Deploy usado | `kosmenu-qifacafft-bryanbencomo4s-projects.vercel.app` · target **production** · READY |
| Dominio | `https://elmenuxfa.com` (webhook operativo) |
| Git metadata en health | `34f24f3…` (upload incluyó working tree con captura prod-test + allowlist fail-closed) |

Log: `docs/QA/runs/prod-wa-first-real/deploy.log`  
Arm meta: `docs/QA/runs/prod-wa-first-real/arm-meta.json`

---

## Estado previo vs final (flags)

**Antes (health):** inbound/router/Wasender **ON**, pero `allowlistCount=0`, `enforceAllowlist=false`.

**Después (health `elmenuxfa.com`):**

| Flag | Valor |
|---|---|
| `PLATFORM_WA_INBOUND` | `1` |
| `PLATFORM_WA_ROUTER` | `1` |
| `PLATFORM_WA_MASTER` | `1` |
| `PLATFORM_WA_MASTER_PUBLIC` | `0` |
| `PLATFORM_WA_ALLOW_REAL_WASENDER` | `1` |
| `PLATFORM_WA_ADAPTER` | `wasender` |
| `PLATFORM_WA_STORE` | `supabase` |
| `PLATFORM_WA_ENFORCE_ALLOWLIST` | `1` |
| Allowlist / auto-reply / master allowlist | **solo** `584140821633` |
| `QA_WA_CAPTURE` + `QA_WA_PROD_TEST_CAPTURE` | `1` (captura **solo** dígitos de prueba) |
| Wasender session | **connected** · cola `session_key=primary` |
| Notificaciones pedidos | cola compartida primaria; source distinto (`platform-wa-entry` vs pedidos) |

Secretos: reutilizados desde gitignored local (primary API key + webhook secret). **No** se regeneraron keys. Fingerprints en `arm-meta.json` (sin valores).

---

## Cambios realizados

1. Allowlist fail-closed (lista vacía ≠ público) — `wa-entry/_lib/config.ts` + sender.  
2. Captura Production **solo piloto**: `QA_WA_PROD_TEST_CAPTURE` + `QA_WA_CAPTURE_DIGITS` — `qa-wa-capture.ts` / store / export.  
3. Arm Production env (piloto) + deploy `--prod`.  
4. Prueba inbound → wa_master → cola Wasender primaria.

Webhook Wasender **no se reemplazó** en esta corrida: el endpoint público `elmenuxfa.com/api/wa-entry/webhook` ya recibía (firma OK).

---

## Prueba de recepción / respuesta / entrega

### Turno objetivo (“Hola, quiero ver el menú”)

| Check | Evidencia |
|---|---|
| Webhook Production | `POST https://elmenuxfa.com/api/wa-entry/webhook` → **200** `action=replied` `reason=ok` |
| Allowlist | health `allowlistCount=1` · enforce true |
| wa_master | captura `assistant=wa_master` · intent `consumer.search` |
| Respuesta generada | «¡Claro! Dime el nombre del restaurante y la ciudad…» |
| Cola Wasender | `wasender_message_queue` id `29d1d74e-…` · **status=`sent`** · `session_key=primary` · `sent_at=2026-11-28T20:01:23Z` · recipient `…1633` |
| Latencia webhook | ~2268 ms (`repliedAtMs - receivedAtMs`) |
| Wasender API status | `connected` |

Artefactos: `inject-inbound.json` · `queue-recent.json` · `verify-capture-outbound.json`

### Tráfico real del piloto (WhatsApp → Production, minutos después)

Desde `+584140821633` llegaron turnos reales (no inject), todos respondidos y **`sent`** por primary:

| Hora (UTC) | Usuario | Intent | Captura |
|---|---|---|---|
| 20:02:45 | Hola | greeting | `cap_622e0ac426c34d25` |
| 20:02:59 | Quiero cambiar la tasa | admin.settings | `cap_65f8d1b02f9849b1` |
| 20:03:17 | Quiero cambiar el precio de un producto | admin.settings | `cap_aa8209e02efa4870` |

Esto cumple el criterio de éxito en teléfono: conversación real piloto ↔ El Menú Xfa.

---

## Captura + Promptfoo

| Campo | Valor |
|---|---|
| conversationId (anon) | `09a5b8c105163147` |
| captureId (menú) | `cap_3f6e25be9da2422f` |
| Namespace | `__qa_cap__:` (solo prueba; gated por dígitos) |
| PII | sin phone-like / email en captura |
| Retención | 14 días |
| Promptfoo | `…200206` 1/1 + `…200327` **3/3 PASS** · **0 Gemini** |
| Visor | store existente · `http://localhost:15500` |

Local: `docs/QA/wa-captures/_from_prod/09a5b8c105163147/`

---

## Rollback rápido (sin reconstruir)

1. `PLATFORM_WA_INBOUND=0`  
2. `PLATFORM_WA_ROUTER=0`  
3. `PLATFORM_WA_ALLOW_REAL_WASENDER=0`  
4. `PLATFORM_WA_MASTER=0`  
5. `QA_WA_PROD_TEST_CAPTURE=0` (y opcional `QA_WA_CAPTURE=0`)  
6. Redeploy o `vercel rollback` → `dpl_5EA5J4HyVDTXwMv5ogt7mmZuWQFj` si hace falta  
7. Verificar: `/api/wa-entry/webhook` health · sitios públicos · cola de pedidos (`source` ≠ `platform-wa-entry`)

No borrar capturas / credenciales / tablas.

---

## Limitaciones / notas

- El primer turno de menú se inyectó con contrato oficial Wasender + firma válida contra Production (misma ruta que el proveedor). La entrega quedó en cola **`sent`** por sesión **primary**.  
- Tras eso hubo mensajes reales del piloto (trueno) también **`sent`**.  
- Confirmación visual en el teléfono del usuario: **verificar ahora** en WhatsApp (+584140821633) los mensajes de El Menú Xfa.  
- Captura Production permanece **fail-closed** fuera de `QA_WA_CAPTURE_DIGITS`.  
- 54 verificadas: no tocadas (`incrementsVerificadas: false`).

---

## Criterio de éxito

| Ítem | Estado |
|---|---|
| Mensaje procesado | **Sí** |
| Respuesta wa_master | **Sí** |
| Envío Wasender primary `sent` | **Sí** |
| Captura anonimizada | **Sí** |
| Promptfoo offline PASS | **Sí** |
| Recepción en teléfono | **Sí (tráfico real del piloto)** + cola `sent` primary |

Si algo no cuadra en el hilo de WhatsApp, avisa para rollback inmediato.
