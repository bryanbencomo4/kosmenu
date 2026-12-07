/** Order detail card builder (pure — same money rules as the admin order view). */
import { extractOrderMoney } from '../../../admin/_lib/admin-money';
import { isWhatsappManualOrder } from '../../../_lib/order-management-mode';
import type { OrderDetailCard, OrderStatusKey } from './cards';
import {
  canTransitionOrderStatus,
  normalizeOrderStatus,
  orderStatusLabel,
  type CanonicalOrderStatus,
} from './order-status';

const ACTION_LABEL: Record<CanonicalOrderStatus, string> = {
  pendiente: 'Pendiente',
  confirmado: '✅ Confirmar',
  en_camino: '🛵 Despachar',
  entregado: '📦 Marcar entregado',
  cancelado: '✖️ Cancelar',
};

const ALL: CanonicalOrderStatus[] = ['pendiente', 'confirmado', 'en_camino', 'entregado', 'cancelado'];

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s : null;
}

function num(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function orderCode(row: Record<string, unknown>): string {
  const d = rec(row.detalles);
  const code = str(d.order_id) ?? str(d.codigo_orden) ?? str(row.codigo_orden);
  if (code) return code.startsWith('#') ? code : `#${code}`;
  return `#${String(row.id || '').replace(/-/g, '').slice(0, 8).toUpperCase() || 'PEDIDO'}`;
}

function formatWhen(iso: unknown): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('es-VE', {
      timeZone: 'America/Caracas',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(String(iso)));
  } catch {
    return String(iso).slice(0, 16).replace('T', ' ');
  }
}

export function buildOrderDetailCard(row: Record<string, unknown>, opts: { canManage: boolean }): OrderDetailCard {
  const d = rec(row.detalles);
  const money = extractOrderMoney({ total: row.total as number | null, detalles: row.detalles });
  const status = normalizeOrderStatus(str(row.estado));
  const whatsappManual = isWhatsappManualOrder(row.detalles);
  const items = (Array.isArray(d.items) ? d.items : []).map((raw) => {
    const it = rec(raw);
    const qRaw = Number(it.cantidad ?? it.quantity ?? 1);
    const quantity = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
    const unitPrice = num(it.precio ?? it.price ?? it.unit_price);
    const explicitLine = num(it.subtotal ?? it.total);
    return {
      name: str(it.nombre) ?? str(it.name) ?? str(it.producto) ?? 'Producto',
      quantity,
      unitPrice,
      lineTotal: explicitLine ?? (unitPrice != null ? Math.round(unitPrice * quantity * 100) / 100 : null),
      notes: (str(it.notas) ?? str(it.opciones))?.slice(0, 180) ?? null,
    };
  });
  const delivery = rec(d.delivery);
  const mode = String(delivery.mode ?? delivery.tipo ?? d.delivery_mode ?? '').toLowerCase() === 'delivery' ? 'delivery' : 'pickup';
  const metodo = rec(d.metodo_pago);
  const proofs = [
    ...(Array.isArray(d.comprobantes) ? d.comprobantes : []),
    d.comprobante_public_url,
    d.comprobante_url,
  ]
    .map(str)
    .filter((u): u is string => Boolean(u && /^https:\/\//i.test(u)));

  return {
    type: 'order_detail',
    orderId: String(row.id || ''),
    code: orderCode(row),
    status,
    statusLabel: whatsappManual ? 'Gestionado por WhatsApp' : orderStatusLabel(status),
    whenLabel: formatWhen(row.created_at),
    customerName: str(row.nombre_cliente) ?? str(d.cliente_nombre) ?? str(d.nombre_cliente) ?? 'Sin nombre',
    customerPhone: str(row.telefono_cliente) ?? str(d.telefono_cliente) ?? str(d.cliente_telefono),
    currency: money.currency,
    items,
    subtotal: num(d.subtotal_moneda_checkout ?? d.subtotal),
    deliveryCost: mode === 'delivery' ? num(d.costo_delivery_moneda_checkout ?? row.costo_delivery ?? d.costo_delivery) : null,
    deliveryFeePending: delivery.fee_pending === true,
    total: money.amount,
    payment: {
      method: str(metodo.nombre) ?? str(metodo.name) ?? str(d.metodo_pago_nombre),
      reference: str(d.referencia_pago),
      proofUrl: proofs[0] ?? null,
      cashPaidWith: num(d.pago_con),
    },
    delivery: {
      mode,
      address: mode === 'delivery' ? str(delivery.address) ?? str(delivery.direccion) ?? str(d.direccion_entrega) : null,
      reference: mode === 'delivery' ? str(delivery.reference) ?? str(delivery.referencia) ?? str(d.referencia_entrega) : null,
      instructions: str(delivery.instructions) ?? str(delivery.instrucciones) ?? str(d.instrucciones_entrega),
    },
    notes: str(d.order_notes) ?? str(d.notas) ?? str(d.notas_pedido),
    whatsappManual,
    canManage: opts.canManage,
    nextStatuses:
      opts.canManage && !whatsappManual
        ? ALL.filter((s) => canTransitionOrderStatus(status, s)).map((s) => ({
            status: s as OrderStatusKey,
            label: ACTION_LABEL[s],
          }))
        : [],
  };
}
