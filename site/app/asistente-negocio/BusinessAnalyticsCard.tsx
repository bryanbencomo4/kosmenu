'use client';

export type AnalyticsCardData = {
  title: string;
  currency: string;
  periodDays: number;
  current: { orders: number; sales: number; avgTicket: number | null };
  previous: { orders: number; sales: number; avgTicket: number | null } | null;
  pctSales: number | null;
  pctOrders: number | null;
  topProducts: Array<{ name: string; quantity: number }>;
  peakHours: Array<{ hour: number; orders: number }>;
  hasProductBreakdown: boolean;
};

function money(amount: number | null, currency: string): string {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const code = (currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat('es-VE', {
      style: 'currency',
      currency: code === 'BS' ? 'VES' : code,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount} ${code}`;
  }
}

function pctLabel(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(0)}%`;
}

function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  return `${String(h).padStart(2, '0')}:00`;
}

type Props = {
  data: AnalyticsCardData;
  onAction?: (text: string) => void;
};

const PERIOD_CHIPS: Array<{ days: number; label: string }> = [
  { days: 1, label: '24 h' },
  { days: 7, label: '7 d' },
  { days: 14, label: '14 d' },
  { days: 30, label: '30 d' },
];

export function BusinessAnalyticsCard({ data, onAction }: Props) {
  const period = data.periodDays;
  const cells = [
    {
      id: 'sales',
      label: `Ventas ${period}d`,
      value: money(data.current.sales, data.currency),
      sub: data.previous ? pctLabel(data.pctSales) : undefined,
      action: `análisis últimos ${period} días`,
    },
    {
      id: 'orders',
      label: `Pedidos ${period}d`,
      value: String(data.current.orders),
      sub: data.previous ? pctLabel(data.pctOrders) : undefined,
      action: `pedidos últimos ${period} días agregados`,
    },
    {
      id: 'ticket',
      label: 'Ticket promedio',
      value: money(data.current.avgTicket, data.currency),
      action: `ticket promedio últimos ${period} días`,
    },
    {
      id: 'prev',
      label: `Periodo anterior`,
      value: data.previous ? money(data.previous.sales, data.currency) : '—',
      sub: data.previous ? `${data.previous.orders} pedidos` : undefined,
      action: `compara últimos ${period} días`,
    },
  ];

  return (
    <div
      className="mt-1.5 w-full max-w-[min(96%,24rem)] overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-sm"
      data-business-analytics-card={period}
    >
      <div className="border-b border-[var(--chat-card-border)] px-3 py-2">
        <p className="text-[13px] font-semibold text-[var(--chat-text)]">{data.title}</p>
        <p className="text-[11px] text-[var(--chat-text-muted)]">
          Agregados · sin datos personales · Caracas
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {PERIOD_CHIPS.map((p) => {
            const active = p.days === period;
            return (
              <button
                key={p.days}
                type="button"
                onClick={() => onAction?.(`finanzas últimos ${p.days} días`)}
                className={[
                  'rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors',
                  active
                    ? 'bg-[var(--chat-send)] text-[var(--chat-send-fg)]'
                    : 'bg-[var(--chat-input)] text-[var(--chat-text)] hover:opacity-90',
                ].join(' ')}
              >
                {p.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onAction?.(`reporte de finanzas últimos ${period} días`)}
            className="rounded-full bg-[var(--chat-input)] px-2.5 py-1 text-[11px] font-semibold text-[var(--chat-text)] hover:opacity-90"
          >
            📄 PDF
          </button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-px bg-[var(--chat-card-border)]">
        {cells.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => onAction?.(c.action)}
            className="bg-[var(--chat-card)] px-3 py-2.5 text-left transition-colors hover:bg-[var(--chat-input)]/50"
          >
            <p className="text-[11px] text-[var(--chat-text-muted)]">{c.label}</p>
            <p className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--chat-text)]">
              {c.value}
            </p>
            {c.sub ? (
              <p className="mt-0.5 text-[11px] tabular-nums text-[var(--chat-text-muted)]">{c.sub}</p>
            ) : null}
          </button>
        ))}
      </div>
      {data.topProducts.length > 0 ? (
        <div className="border-t border-[var(--chat-card-border)] px-3 py-2">
          <p className="text-[11px] font-medium text-[var(--chat-text-muted)]">Más pedidos</p>
          <ul className="mt-1 space-y-0.5">
            {data.topProducts.slice(0, 5).map((p) => (
              <li
                key={p.name}
                className="flex justify-between gap-2 text-[12px] text-[var(--chat-text)]"
              >
                <span className="truncate">{p.name}</span>
                <span className="shrink-0 tabular-nums text-[var(--chat-text-muted)]">×{p.quantity}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {data.peakHours.length > 0 ? (
        <div className="border-t border-[var(--chat-card-border)] px-3 py-2">
          <p className="text-[11px] font-medium text-[var(--chat-text-muted)]">Horas pico</p>
          <p className="mt-1 text-[12px] text-[var(--chat-text)]">
            {data.peakHours
              .map((h) => `${hourLabel(h.hour)} (${h.orders})`)
              .join(' · ')}
          </p>
        </div>
      ) : null}
    </div>
  );
}
