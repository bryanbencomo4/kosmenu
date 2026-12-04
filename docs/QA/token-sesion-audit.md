# Revisión del posible token en archivo versionado (sin exponer el valor)

Archivo: `docs/audit/trueno-audit-2026-11-25T18-24-01-526Z.json` (está en el historial de git).

## Qué es

No es un JWT de Supabase ni una `service_role`. Es un **`confirmToken`** del asistente de negocio (`set_price`): propuesta firmada para confirmar un cambio de precio en El Trueno.

## ¿Sigue siendo válido?

**No.** Caducó el `2026-11-25T18:34:21.270Z` (TTL por defecto ~10 minutos). Hoy (`2026-11-27`) está expirado; `verifyConfirmToken` lo rechazaría.

## Riesgo residual

Aunque ya no sirve para escribir, el archivo versionado deja rastro de un token de confirmación (y del payload de la operación). Higiene: no debe entrar en commits futuros ni reutilizar ese patrón en auditorías.

## Recomendación

1. **No hace falta revocar** este token concreto (ya caducó).
2. **Sí conviene** dejar de versionar auditorías con `confirmToken` (scrub o `.gitignore` de esos dumps).
3. Si en algún momento se versionó un token **aún válido**, rotar el secreto `BUSINESS_ASSISTANT_CONFIRM_SECRET` (o el fallback que firme los tokens) invalida todos los pendientes de un golpe — eso solo si Bitech lo ordena; **no se hizo en esta etapa**.
4. Este hallazgo **no se incluye en ningún commit** de código de producto; el archivo sigue donde estaba.

No se imprime ni se copia el valor del token en este documento.
