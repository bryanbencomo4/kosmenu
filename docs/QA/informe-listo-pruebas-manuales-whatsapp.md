# Informe — listo para pruebas manuales WhatsApp + Promptfoo

**Fecha:** 2026-11-28 (actualizado — misión cierre circuito)  
**Rama:** `fix/wa-orchestrator-intent-priority`  
**Alcance:** circuito Preview → captura persistente → sync → Promptfoo (laboratorio QA existente).  
**Restricciones:** sin Production · sin WA real · sin Wasender · flags WA en 0 · sin H6-D · sin Cloud · 54 verificadas intactas.

---

## Veredicto

# NO-GO (circuito lab listo; Preview Redeploy + credenciales pendientes de tu autorización)

| Criterio | Estado |
|---|---|
| Circuito local captura → Promptfoo (4 asistentes) | **LISTO** · 7/7 fixtures PASS · 0 Gemini |
| Allowlist sin teléfonos hardcodeados | **LISTO** · tests negativos PASS |
| Persistencia Preview (sin migración) | **LISTO en código** · usa `wa_master_threads` `__qa_cap__:` |
| Export autorizado Preview → lab | **LISTO en código** · `/api/wa-entry/qa-captures` |
| Comando único `qa:pf:lab` | **LISTO** |
| Preview deploy Ready con este código | **PENDIENTE** — último deploy Error; fix lint OK; **esperando tu OK para redeploy** |
| Credenciales Wasender / allowlist env / captura env | **PENDIENTES** (tú aportas; no inventadas) |
| WhatsApp real / router / inbound | **APAGADO** (no se arma en esta fase) |

---

## 1. Preview Ready

| Ítem | Resultado |
|---|---|
| Último deploy | `kosmenu-h10pqvgsj` ● **Error** (lint `prefer-const`) |
| Fix `prefer-const` | Aplicado en `h4-admin-dry-run.ts` + `respond.ts` · ESLint sin error prefer-const |
| Hook captura accidental | **No**: requiere `QA_WA_CAPTURE=1`; Preview exige isolation; Production bloqueada; flag Preview actualmente **MISSING** |
| Flags WA en redeploy propuesto | Todos **0** (inbound/router/master/wasender) |
| Paquete upload | Manifest `docs/QA/predeploy-upload-manifest-wa-lab.json` · `secretsInUploadSet: []` · rutas captura/export en `app/` |
| Smoke local | 67 tests allowlist+captura+router · sync fixtures **7/7** |

### Procedimiento de redeploy (requiere tu autorización explícita)

No se ejecuta hasta tu OK. Sin `--prod`.

```text
1) Confirmar: redeploy Preview SOLO, WA flags permanecen 0.
2) Desde monorepo root (Vercel Root Directory = site):
     vercel deploy --target=preview
   (o el flujo git/Vercel que uses para Preview de esta rama)
3) Verificar build Ready + smoke HTTP del deployment nuevo.
4) NO setear WASENDER / inbound / router en este paso.
5) Opcional post-Ready (otro OK): QA_CAPTURE_EXPORT_TOKEN + QA_WA_CAPTURE=1
   solo Preview, para persistencia/export — aún sin Wasender.
```

---

## 2. Persistencia verificada (diseño + código)

**Decisión:** reutilizar Supabase **Preview** (`gsfxqzvmyzjjgpigrste`) vía claves reservadas en `wa_master_threads` (`__qa_cap__:` / `__qa_cap_idx__:`), mismo patrón que `__sec__:` — **sin migración** y sin BD paralela.

| Requisito | Cumplimiento |
|---|---|
| Solo Preview | Gate `VERCEL_ENV=preview` + assert URL contiene ref Preview; refuse prod ref |
| PII anonimizada | `redactQaText` + `conversationId` hash |
| Sin acceso público | Lectura solo con `x-qa-capture-token` = `QA_CAPTURE_EXPORT_TOKEN` |
| Service role | Cliente dedicado (no staging readonly wrap) |
| Retención | **14 días** (`QA_CAP_TTL_MS` + `expires_at_ms`) |
| Secretos | Redactados; no se almacenan API keys/passwords |

**Migración dedicada (opcional):**  
`supabase/migrations/DRAFT_20261128190000_qa_wa_captures.sql` — **NO aplicada**. Esperando autorización si quieres tabla propia + RLS explícita.

**Flujo:** Preview (capture) → `wa_master_threads` → `GET /api/wa-entry/qa-captures` → `qa:pf:sync-wa` / `qa:pf:lab` → Promptfoo store → `qa:pf:view`.

Persistencia en Preview **no** se ha ejercido contra Supabase real en esta sesión (sin redeploy / sin token). Cubierta con store en memoria + gates unitarios.

---

## 3. Capturas 4/4 asistentes (offline Promptfoo)

Corrida: `qa-promptfoo-wa-captures-20261128181813` → **7/7 pass · 0 Gemini · incrementsVerificadas: false**

| Asistente | Fixtures | Multi-turn | Intent | PASS |
|---|---|---|---|---|
| `wa_master` | demo001 + demo001b | sí (mismo conversationId) | search_food → refine_location + handoff | ✅ |
| `discovery` | disc001 + disc002 | sí | search_dish → refine_zone | ✅ |
| `commerce_chatbot` | com001 + com002 | sí | add_to_cart → confirm_order | ✅ |
| `business` | demo002 | (turno NLU) | currency + propose_currency | ✅ |

Stage B Gemini live: **stubs** (sin cambio). Esto **no** es Stage B live.

---

## 4. Integración Promptfoo

| Comando | Función |
|---|---|
| `npm run qa:pf:sync-wa` | Pull opcional Preview → validar → dedupe → eval offline → bridge `docs/QA/runs/` |
| `npm run qa:pf:lab` | sync + abre visor oficial |
| `npm run qa:pf:view` | Solo visor (sin nuevas evals) |
| `npm run qa:pf` / `qa:pf:ab` | Business Gemini opt-in (cupos; sin WA) |

Pull Preview: requiere `QA_CAPTURE_EXPORT_URL` + `QA_CAPTURE_EXPORT_TOKEN` en el entorno local del lab. Sin ellos → solo locales/fixtures (`--local-only`).

---

## 5. Seguridad y allowlist

**Eliminados defaults hardcodeados:**

| Antes | Ahora |
|---|---|
| `PLATFORM_WA_AUTO_REPLY_DIGITS` default `584140821633` | **Vacío ⇒ nadie** |
| `PLATFORM_WA_MASTER_ROUTER_DIGITS` default Bitech | **Vacío ⇒ router inactivo** |
| `PLATFORM_WA_MASTER_OWNER_DIGITS` default Bitech | **Vacío** |

Reglas: sin allowlist explícita / sin match exacto → rechazo. Router off por defecto. Tests negativos: `qa-wa-capture-persist.test.ts` + silence + router integration (**67 PASS**).

**Nota operacional:** si Production u otro entorno dependía del default implícito en código, debe tener `PLATFORM_WA_AUTO_REPLY_DIGITS` / `PLATFORM_WA_MASTER_ROUTER_DIGITS` **explícitos** en Vercel. **No se modificó ningún env** en esta misión (regla standing). No se consultó Production env.

---

## 6. Variables pendientes (solo Preview, cuando autorices)

| Variable | Para qué | Ahora |
|---|---|---|
| Redeploy Preview | Código Ready | Pendiente OK |
| `QA_WA_CAPTURE=1` | Activar captura | MISSING |
| `QA_CAPTURE_EXPORT_TOKEN` | Export autenticado | MISSING |
| `PLATFORM_WA_AUTO_REPLY_DIGITS` | Allowlist auto-reply | MISSING (fail-closed) |
| `PLATFORM_WA_ALLOWLIST_DIGITS` + `ENFORCE=1` | Allowlist entrada | MISSING |
| `PLATFORM_WA_MASTER_ROUTER_DIGITS` | Solo si enciendes router después | MISSING |
| Wasender key/secret de **prueba** | Fase posterior (no esta) | MISSING |
| Flags inbound/router/wasender | Deben seguir **0** hasta OK WA | `0` |

---

## 7. Credenciales externas necesarias (futuro GO WA)

1. Cuenta/sesión **Wasender de prueba** (no prod clientes).  
2. Número WhatsApp de prueba → digits allowlist.  
3. Webhook Preview URL + secret.  
4. Token export captura (generas tú; no lo inventamos).  

Ninguna se configura en esta fase.

---

## 8. Costos estimados

| Actividad | Gemini | Wasender |
|---|---|---|
| `qa:pf:lab` / sync fixtures | **0** | 0 |
| Persistencia Preview | 0 | 0 |
| Business `qa:pf` (opt-in) | ≤24 | 0 |
| WA real (después) | por turno ambiguo | sesión prueba |

---

## 9. Instrucciones exactas para iniciar (hoy, sin WA)

```bash
cd site
npm run qa:pf:lab -- --local-only --no-view   # sync 4 asistentes
npm run qa:pf:view                            # visor oficial
# o todo junto:
npm run qa:pf:lab -- --local-only
```

Fixtures: `docs/QA/wa-captures/_fixtures/`.  
Informe corrida: `docs/QA/promptfoo/qa-promptfoo-wa-captures-20261128181813/`.

---

## 10. Qué falta para GO de pruebas manuales WhatsApp

1. **Tu OK** → redeploy Preview (WA apagado).  
2. **Tu OK** → setear token export + `QA_WA_CAPTURE=1` (aún sin Wasender).  
3. Verificar persistencia real (1 captura sim/local → export → sync).  
4. **Tu OK separado** → Wasender prueba + allowlist + inbound (solo Preview).  
5. Primer mensaje allowlisted → sync → visor.

Hasta completar 1–2 como mínimo de infraestructura Preview: **NO-GO** para WhatsApp manual.  
**GO parcial de laboratorio Promptfoo offline:** sí (ya usable).

---

## 11. Criterio GO pleno

- Preview **Ready** con este código  
- Persistencia + export verificados en Preview  
- Allowlist explícita en env (sin defaults código)  
- Wasender prueba + inbound solo Preview con tu OK  
- Al menos 1 conversación real allowlisted visible en `qa:pf:view`  
- Production intacta · 54 verificadas sin cambio  

---

*Esperando tu autorización para redeploy Preview y/o variables de captura. No se activa WhatsApp real.*
