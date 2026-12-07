'use client';

import type { BusinessCardAction, OrderDetailCard as OrderDetailCardData } from '../../api/asistente-negocio/_lib/cards';
import { CardButton, CardShell, money } from './ui';

type Props = {
  card: OrderDetailCardData;
  live: boolean;
  busy: boolean;
  onAction: (label: string, action: BusinessCardAction) => void;
};

const STATUS_TONE: Record<OrderDetailCardData['status'], string> = {
  pendiente: 'bg-amber-500/15 text-amber-600',
  confirmado: 'bg-sky-500/15 text-sky-600',
  en_camino: 'bg-indigo-500/15 text-indigo-600',
  entregado: 'bg-emerald-500/15 text-emerald-600',
  cancelado: 'bg-zinc-500/15 text-[var(--chat-text-muted)]',
};

function Row(props: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3 text-[12px]">
      <span className="text-[var(--chat-text-muted)]">{props.label}</span>
      <span className={`text-right text-[var(--chat-text)] ${props.strong ? 'font-semibold' : ''}`}>{props.value}</span>
    </div>
  );
}

export function OrderDetailCard({ card, live, busy, onAction }: Props) {
  const c = card.currency;
  const actions = live && !busy ? card.nextStatuses : [];
  return (
    <CardShell
      testId="order_detail"
      title={`🧾 Pedido ${card.code}`}
      subtitle={`${card.customerName}${card.customerPhone ? ` · ${card.customerPhone}` : ''} · ${card.whenLabel}`}
      footer={
        actions.length ? (
          <>
            {actions.map((a) => (
              <CardButton
                key={a.status}
                primary={a.status !== 'cancelado'}
                onClick={() =>
                  onAction(`${a.label} pedido ${card.code}`, {
                    type: 'order_status',
                    data: { orderId: card.orderId, nextStatus: a.status },
                  })
                }
              >
                {a.label}
              </CardButton>
            ))}
          </>
        ) : null
      }
    >
      <div className="flex items-center justify-between px-3 pt-2">
        <span className="text-[11px] text-[var(--chat-text-muted)]">Estado</span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            card.whatsappManual ? 'bg-emerald-500/15 text-emerald-600' : STATUS_TONE[card.status]
          }`}
          data-status={card.status}
        >
          {card.statusLabel}
        </span>
      </div>

      <ul className="divide-y divide-[var(--chat-card-border)] px-3 py-1.5">
        {card.items.length ? (
          card.items.map((it, i) => (
            <li key={i} className="py-1">
              <div className="flex justify-between gap-2 text-[12px] text-[var(--chat-text)]">
                <span>
                  <span className="font-semibold">{it.quantity}×</span> {it.name}
                </span>
                <span className="shrink-0">{money(it.lineTotal, c)}</span>
              </div>
              {it.notes ? <p className="text-[11px] text-[var(--chat-text-muted)]">{it.notes}</p> : null}
            </li>
          ))
        ) : (
          <li className="py-1 text-[12px] text-[var(--chat-text-muted)]">Sin artículos detallados en este pedido.</li>
        )}
      </ul>

      <div className="space-y-0.5 border-t border-[var(--chat-card-border)] px-3 py-2">
        {card.subtotal != null ? <Row label="Subtotal" value={money(card.subtotal, c)} /> : null}
        {card.delivery.mode === 'delivery' ? (
          <Row
            label="Delivery"
            value={card.deliveryFeePending ? 'Por acordar' : card.deliveryCost != null ? money(card.deliveryCost, c) : '—'}
          />
        ) : null}
        <Row label="Total" value={money(card.total, c)} strong />
      </div>

      <div className="space-y-0.5 border-t border-[var(--chat-card-border)] px-3 py-2">
        <Row label="Pago" value={card.payment.method ?? 'Sin método indicado'} />
        {card.payment.reference ? <Row label="Referencia" value={card.payment.reference} /> : null}
        {card.payment.cashPaidWith ? <Row label="Paga con" value={money(card.payment.cashPaidWith, c)} /> : null}
        {card.payment.proofUrl ? (
          <a
            href={card.payment.proofUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-block text-[12px] text-[var(--chat-link)]"
          >
            Ver comprobante ↗
          </a>
        ) : null}
      </div>

      <div className="space-y-0.5 border-t border-[var(--chat-card-border)] px-3 py-2">
        <Row label="Entrega" value={card.delivery.mode === 'delivery' ? '🛵 Delivery' : '🏪 Retiro en el local'} />
        {card.delivery.address ? <Row label="Dirección" value={card.delivery.address} /> : null}
        {card.delivery.reference ? <Row label="Referencia" value={card.delivery.reference} /> : null}
        {card.delivery.instructions ? <Row label="Indicaciones" value={card.delivery.instructions} /> : null}
        {card.notes ? <Row label="Notas" value={card.notes} /> : null}
      </div>

      {!card.canManage ? (
        <p className="border-t border-[var(--chat-card-border)] px-3 py-1.5 text-[11px] text-[var(--chat-text-muted)]">
          Con tu rol puedes ver el pedido, pero no cambiar su estado.
        </p>
      ) : card.whatsappManual ? (
        <p className="border-t border-[var(--chat-card-border)] px-3 py-1.5 text-[11px] text-[var(--chat-text-muted)]">
          Este pedido se gestiona por WhatsApp.
        </p>
      ) : !card.nextStatuses.length ? (
        <p className="border-t border-[var(--chat-card-border)] px-3 py-1.5 text-[11px] text-[var(--chat-text-muted)]">
          Pedido cerrado — no tiene más cambios de estado.
        </p>
      ) : null}
    </CardShell>
  );
}
