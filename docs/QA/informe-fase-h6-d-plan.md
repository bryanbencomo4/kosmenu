# FASE H6-D — Plan (Marketing / panel residual)

**Fecha:** 2026-11-28  
**Estado:** **PLAN ONLY — no implementar hasta autorización explícita de Bitech.**  
**Precondición:** H6-C cerrada y aprobada (54 verificadas; A250 guided).  
**Regla 11:** fixtures / dry-run · sin WA real · sin router · sin deploy prod · sin Trueno.

---

## 1. Objetivo

Cerrar el residual de **marketing / navegación** del plan H6 (módulo H6-D, effort B):  
URLs y guías deterministas para prospecto/merchant, sin Auth OAuth real ni escrituras de negocio.

---

## 2. Inventario 503 (definiciones)

| ID | Acción | Capacidad matriz | Canal | Enfoque H6-D |
|---|---|---|---|---|
| **A486** | Ir al panel si ya hay sesión (“Ir al panel”) | guided | whatsapp / web | Emitir URL canónica de panel **solo si** sesión sintética H5 válida; si no → URL de login/nextPath sanitizado (reusa H5). **Sin** OAuth real. |
| **A489** | Ver demo (`#demo`) | guided | whatsapp / web | Respuesta con enlace oficial `…/#demo` (host allowlist elmenuxfa). Det URL. |
| **A490** | Abrir redes (Instagram / TikTok / Facebook) | ui_only | — | **Guided / exercises**: devolver URLs oficiales documentadas; no cuenta como verificada nueva salvo ancla mínima si Bitech lo pide. |
| **A493** | Volver a la landing desde el kit | ui_only | — | **Opcional / exercises** o diferir a **H6-E** (kit E2E). No inflar verificadas. |

Anclas verificables orientativas (plan H6): **1–2** guided URLs. Meta: **≤2 verificadas nuevas** (preferencia A486 + A489); A490/A493 ejercitadas.

---

## 3. Dependencias

| Dep | Uso |
|---|---|
| H1 | Landing / kit / legal URLs ya verificadas |
| H5 | Sesión sintética, `nextPath` sanitize, needs_auth |
| H6-A/B/C | No reimplementar; no tocar media ni business residual |
| Regla 11 | Sin Auth real (H6-K bloqueado); sin WA; sin prod |

---

## 4. Diseño propuesto (cuando se autorice implementar)

1. Motor dry-run ligero (p. ej. `h6d-marketing-dry-run.ts`) o extensión mínima de guías H1/H5.  
2. Allowlist de hosts/paths (`elmenuxfa.com`, `/panel`, `/business`, `#demo`).  
3. Tests det: URL exacta + deny host ajeno + sin sesión → login guide.  
4. Gemini opcional acotado (typos “demo” / “panel”) — **no** suma verificadas.  
5. Regresión H1–H6C: conservar **54**.  
6. Evidencia individual en `docs/QA/runs/qa-h6d-*` + CSV `ok_h6d_*`.

**Fuera de alcance H6-D:** kit checkout (H6-E), OAuth (H6-K), panel Playwright smoke (H6-I), WhatsApp real.

---

## 5. Criterio de cierre (futuro)

- [ ] A486 y/o A489 con evidencia det y gap `ok_h6d_*`  
- [ ] A490 (y A493 si entra) en `exercises` / guided  
- [ ] Regresión ≥110 + H6-D tests; **54** previas intactas  
- [ ] Informe de cierre; **espera aprobación** antes de H6-E  
- [ ] Cero WA / router / Trueno / prod

---

## 6. Autorización

**No implementar** hasta que Bitech diga explícitamente que H6-D puede pasar a código.
