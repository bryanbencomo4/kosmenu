# Validación Preview — PR #4 (WhatsApp)

Fecha de esta revisión: 28 de noviembre de 2026, 17:09 hora de Venezuela (UTC−4).

No hubo merge. No se usó `vercel deploy --prod`. No se cambió el webhook de ELMENUXFA1. No se enviaron mensajes de WhatsApp. No se leyeron ni se escribieron secretos.

## 1. CI

Commit de la corrección: `8369da68a71c634004480d2db16376ce73b1fdae`.
Base: `f1c9cc82cf28b31bc2bf1030c36940ea908b6f4d`.
PR: https://github.com/bryanbencomo4/kosmenu/pull/4

En ese commit, GitHub Actions dejó en success `typecheck / test` y `supervision dual e2e`. El job de typecheck imprimió:

- 171 archivos de prueba pasados, 1 omitido
- 1391 pruebas pasadas, 14 omitidas
- `tsc --noEmit` terminó sin error

Las 1391 son las 1383 que ya pasaban en `f1c9cc8` más las 8 de esta corrección (G-NEW en `site/tests/wa-master-search-delivery-image.test.ts` y `site/tests/public-directory-geo.test.ts`). El diff contra la base no toca `.env`, credenciales ni secretos. Archivos cambiados: directorio público, cerebro de `wa_master`, y pruebas.

## 2. Preview desplegado

Vercel marcó el deployment del commit como completado, sin alias de producción:

- Sitio: https://vercel.com/bryanbencomo4s-projects/kosmenu/jJmuwdkyAkv27YxieKqBeMhNJ1rE
- Alias de la rama: https://kosmenu-git-cursor-wa-search-con-586505-bryanbencomo4s-projects.vercel.app
- App Flutter del mismo commit: https://vercel.com/bryanbencomo4s-projects/kosmenu_app/tgyiiSNnUUQajAa6UaUPM9RH8RFP

A las 17:09 VET, un GET sin autenticación a `/api/wa-entry/webhook` en el alias de la rama respondió 302 hacia el SSO de Vercel y el cuerpo `Protected by Vercel Authentication`. La protección del Preview sigue activa. No se desactivó ni se usó un bypass.

Ese GET no devolvió el JSON de health. Por eso no pude releer en vivo, en este deployment, `QA_ISOLATION_MODE`, el project ref de Supabase ni `ALLOW_REAL_WASENDER`. El diseño ya escrito para Preview sigue siendo Supabase `gsfxqzvmyzjjgpigrste`, adaptador aislado y sin envío real. No lo doy por reverificado en `8369da6`.

En esta máquina no está el directorio local `site/.wa-entry-preview-deploy/` (URL de bypass y env de Preview, gitignored). No lo reconstruí.

## 3. Production, leída y no modificada

GET a `https://elmenuxfa.com/api/wa-entry/webhook` a la misma hora:

- `inboundEnabled`: true
- `routerEnabled`: true
- `adapter`: wasender
- `storeKind`: supabase
- `prodProjectRef`: `qqhberaayhohxlbbhdyi`
- `previewProjectRef`: null
- `realWasenderEnabled`: true
- `enforceAllowlist`: true
- `allowlistCount`: 1
- secreto de webhook configurado, sin mostrar su valor

Ese host sigue siendo el de producción. No se cambió su webhook, sus flags ni sus credenciales.

## 4. WhatsApp: bloqueo

El número de prueba `+584140821633` habla con el emisor `+584220451906`, sesión ELMENUXFA1. Esa sesión tiene un solo webhook, el de producción. Wasender no queda documentado aquí con dos destinos a la vez para la misma sesión.

La vía segura ya escrita está en `docs/whatsapp-universal-entry-secondary-session.md`:

- Sesión distinta: `ELMENUXFA-WA-ENTRY-TEST`
- Webhook solo en esa sesión, con el bypass de Preview
- ELMENUXFA1 prohibido de tocar
- Estado de esa sesión, en el propio documento: no creada ni conectada
- Salida de Preview prevista como simulada (`ALLOW_REAL_WASENDER=0`), así que un mensaje entrante no volvería por WhatsApp real

No existe en este entorno el archivo local del bypass. Crear la sesión, escanear el QR o pegar el webhook es un paso del propietario en el dashboard de Wasender. Hacerlo contra ELMENUXFA1 reemplazaría el webhook productivo. No lo hice.

No se envió ningún mensaje. Las seis frases de la conversación real no se ejecutaron por WhatsApp.

## 5. Las seis pruebas y el resto del caso

| Caso | Por WhatsApp real | En la suite determinista del PR |
| --- | --- | --- |
| ¿Dónde puedo conseguir pizza en San Cristóbal? | No ejecutado | Cubre G-NEW-01: pizza real, sin pastel, sin Coro |
| ¿A qué hora abre esa pizzería? | No ejecutado | G-NEW-05, horario del local ya citado |
| ¿Y dónde queda? | No ejecutado | G-NEW-06 |
| ¿Tienen delivery? | No ejecutado | G-NEW-07 |
| Pásame su menú | No ejecutado | G-NEW-08 |
| ¿Y el otro restaurante que mencionaste? | No ejecutado | G-NEW-09 |
| Pastel de pizza no es pizza | No ejecutado | G-NEW-02 |
| Sin locales a cientos de km para rellenar | No ejecutado | G-NEW-03 |
| Táriba como localidad cercana, no como San Cristóbal | No ejecutado | G-NEW-04 |
| Nota de voz conserva el contexto | No ejecutado | G-NEW-11 y G-NEW-12, con `transcribeAudio` real y HTTP de Gemini simulado |
| No inventar horario | No ejecutado | El cerebro responde que no está registrado si no hay `openLabel` |

Esas pruebas de suite no sustituyen la conversación desde el teléfono.

## 6. Promptfoo y las cifras 54 y 110

Promptfoo, `docs/QA/` histórico, `coverage.json` y los informes H1–H6C no están en el repositorio. No creé otro laboratorio, no sincronicé un store que no existe y no reconté 54 ni 110. La regresión que sí existe es la de la sección 1.

## 7. Rollback

La corrección no está mergeada. Producción no recibió este commit.

Si hay que retirar el Preview:

1. En Vercel, descartar o dejar expirar el deployment de la rama `cursor/wa-search-continuity-b18f`. No promoverlo a producción.
2. No editar el webhook, la sesión ni el secreto de ELMENUXFA1.
3. No borrar tablas, capturas ni la cola de pedidos.
4. Cerrar el PR sin merge deja `elmenuxfa.com` en el deployment que ya tenía.

## 8. Qué falta para la prueba desde el teléfono

Hace falta una autorización aparte, y hacerla en este orden:

1. Crear y conectar `ELMENUXFA-WA-ENTRY-TEST` con un WhatsApp que no sea el emisor `+584220451906`.
2. Poner el webhook solo en esa sesión, nunca en ELMENUXFA1.
3. Armar la recepción de Preview con allowlist y sin envío real.
4. Recién entonces escribir desde el número allowlisted.

Mientras el mensaje salga hacia `+584220451906`, sigue entrando a producción. No hay forma segura de partir ese webhook sin dejar a producción sin entrada.
