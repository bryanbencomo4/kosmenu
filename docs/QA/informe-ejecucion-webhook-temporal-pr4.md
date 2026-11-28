# Ejecución abortada — webhook temporal PR #4

Fecha: 28 de noviembre de 2026, 17:40 hora de Venezuela (UTC−4).

Autorización recibida para interrumpir la recepción de ELMENUXFA1 durante como máximo 10 minutos y devolverla al fallar cualquier comprobación. No se usó esa ventana. El webhook no se cambió.

## Comprobación que falló

El paso 1 exige guardar la URL exacta y los eventos del webhook de ELMENUXFA1 antes de moverlo. Listar o editar esa sesión usa el Personal Access Token de Wasender (`GET /api/whatsapp-sessions`). En esta máquina no está:

- `WASENDER_API_KEY` ni un token personal
- login de Vercel (`vercel whoami` responde logged out)
- `site/.wa-entry-prod-deploy/vercel-production.env`
- `site/.wa-entry-preview-deploy/` (bypass y secreto de Preview)

Sin eso no se puede leer la URL actual ni restaurarla si el cambio falla. No se llamó a `PUT /api/whatsapp-sessions`. No se creó un bypass. No se envió ningún mensaje.

## Production, sin cambio

GET `https://elmenuxfa.com/api/wa-entry/webhook` después de abortar:

- `storeKind`: supabase
- `prodProjectRef`: `qqhberaayhohxlbbhdyi`
- `adapter`: wasender
- `realWasenderEnabled`: true
- `inboundEnabled`: true
- `enforceAllowlist`: true
- `allowlistCount`: 1

No hay merge ni deploy de producción. El commit de la corrección sigue siendo `8369da6` en [PR #4](https://github.com/bryanbencomo4/kosmenu/pull/4).

## Qué no se pudo comprobar

Preview sigue detrás de Vercel Authentication. No se leyó si ese deployment tiene API key de Wasender ni webhook secret. No hay recepción ni entrega real en WhatsApp. Las seis conversaciones no se ejecutaron. No hay PASS.

## Rollback

No hubo cambio que revertir. ELMENUXFA1 sigue con el webhook que ya tenía.
