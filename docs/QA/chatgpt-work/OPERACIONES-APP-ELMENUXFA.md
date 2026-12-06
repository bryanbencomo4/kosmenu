# Operaciones en app.elmenuxfa.com

Fuente máquina: [`operaciones.json`](./operaciones.json).  
Playbook ChatGPT Work + Promptfoo: [`PLAYBOOK.md`](./PLAYBOOK.md).

## Superficies

| Superficie | URL | Qué es |
|---|---|---|
| Panel Flutter | https://app.elmenuxfa.com/ | Login + dashboard merchant |
| Asistente | https://app.elmenuxfa.com/asistente | Chat + cards (embebe `/asistente-negocio`) |
| Inbox | `/panel/conversaciones` | Supervisión chats de clientes |

**Roles:** owner/admin = catálogo/settings/staff/billing · marketing = promos/upsell · caja/cocina = estados de pedido · mesero = tomar pedido **solo en panel**.

**Escrituras del asistente:** casi todas pasan por propuesta + confirmación (`sí` / `confirmar`). Excepción: cards (auth, cuenta, onboarding, pago de plan, foto).

---

## Catálogo por grupo

### Auth
- Entrar / Registrarme / Confirmar correo → card

### Catálogo / menú
- Ver menú (filtros: categoría, búsqueda, sin foto, agotados, orden precio)
- Ficha producto · categorías
- Precio (consulta o cambio con confirm)
- Agotar / activar / ocultar · agregar / editar / eliminar producto
- Crear / renombrar / borrar categoría
- Variaciones/tamaños · destacar · ventas sugeridas on/off
- Panel: editor completo (reorder, bulk)

### Pedidos
- Pedidos / pendientes / hoy · detalle · cambiar estado · venta de caja
- Panel-only: archivar, tomar pedido mesero, borrar archivados
- Bloqueado: «entrega todos» (lote)

### Finanzas
- Resumen hoy · finanzas 7/14/30 · horas pico · más vendidos · PDF
- Clientes · tasa (leer/convertir/cambiar) · Stats panel

### Cobros
- Listar / agregar / quitar métodos · métodos de ejemplo
- Panel: Cobros y tasa completo (BCV, multi-moneda)

### Delivery
- Ver / activar / cerrar / tarifa fija o zonas (seed)
- Panel-only: mapa/polígonos reales · invitar repartidor

### Marketing
- Promos CRUD simple + pausa
- Panel-only: combos, metas, reglas avanzadas

### Equipo
- Listar · invitar (caja/cocina/marketing/mesero/admin) · revocar

### Local / perfil
- Horario · abrir/cerrar · nombre/desc/WhatsApp · kiosk/botones inicio
- Panel-only: apariencia, dirección/directorio, horario UI completo

### Membresía / créditos
- Estado membresía · renovar/pagar (card PlanPayment) · créditos IA (solo consulta)
- Panel: Plan, gift card, kit, compra créditos

### Cuenta
- Menú cuenta · contraseña · email · rechazo de secretos

### Media
- Foto producto · logo · portada categoría · menú con fotos/IA (onboarding)
- Panel-only: mejorar fotos IA

### Compartir
- Enlace + QR PNG · PDF carta · menú digital panel

### Multi-negocio
- Listar · seleccionar · registrar otro (máx. 10)

### Soporte / control
- Ayuda · humano · confirmar/cancelar · notificaciones (guía)
- Panel: conversaciones cliente

---

## Gaps (no en asistente)

Ver `gaps_not_in_assistant` en `operaciones.json`.

---

## Cómo probar (rápido)

```bash
cd site
npm run qa:ops              # rules: todas las utterances del catálogo (sin Gemini)
npm run qa:pf:ops -- --again  # promptfoo rules suite
npm run qa:pf -- --again      # pilot Gemini acotado (≤10)
```

ChatGPT Work debe seguir [`PLAYBOOK.md`](./PLAYBOOK.md): fallos → arreglo → re-run hasta verde, sin tocar router/env/keys.
