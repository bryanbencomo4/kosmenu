'use client';

import { useState } from 'react';

export type PaymentMethodsCardData = {
  shopName: string;
  total: number;
  groups: Array<{
    currency: string;
    label: string;
    methods: Array<{
      id: string;
      name: string;
      kind: 'efectivo' | 'digital';
      details: Array<{ label: string; value: string }>;
    }>;
  }>;
};

type Props = {
  data: PaymentMethodsCardData;
  onAction?: (text: string) => void;
};

const CURRENCY_FLAG: Record<string, string> = {
  USD: '🇺🇸',
  COP: '🇨🇴',
  VES: '🇻🇪',
  EUR: '🇪🇺',
};

function CopyValue({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          },
          () => undefined,
        );
      }}
      className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[var(--chat-link)] transition-colors hover:bg-[var(--chat-input)]"
      aria-label={`Copiar ${value}`}
    >
      {copied ? 'Copiado ✓' : 'Copiar'}
    </button>
  );
}

export function BusinessPaymentMethodsCard({ data, onAction }: Props) {
  if (!data.groups.length) return null;

  return (
    <div
      className="mt-1.5 w-full max-w-[min(96%,24rem)] overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-sm"
      data-business-payments-card="1"
    >
      <div className="border-b border-[var(--chat-card-border)] px-3 py-2">
        <p className="text-[13px] font-semibold text-[var(--chat-text)]">💳 Métodos de pago</p>
        <p className="text-[11px] text-[var(--chat-text-muted)]">
          {data.total} método{data.total === 1 ? '' : 's'} · {data.groups.length} moneda
          {data.groups.length === 1 ? '' : 's'}
        </p>
      </div>

      <div className="max-h-[22rem] divide-y divide-[var(--chat-card-border)] overflow-y-auto">
        {data.groups.map((g) => (
          <section key={g.currency} className="px-3 py-2" data-payments-currency={g.currency}>
            <div className="mb-1.5 flex items-center gap-1.5">
              <span aria-hidden className="text-[14px] leading-none">
                {CURRENCY_FLAG[g.currency] || '💱'}
              </span>
              <span className="text-[12px] font-semibold uppercase tracking-wide text-[var(--chat-text)]">
                {g.currency}
              </span>
              <span className="truncate text-[11px] text-[var(--chat-text-muted)]">{g.label}</span>
            </div>
            <ul className="space-y-1.5">
              {g.methods.map((m) => (
                <li
                  key={m.id}
                  className="rounded-lg bg-[var(--chat-input)]/50 px-2.5 py-1.5"
                  data-payment-kind={m.kind}
                >
                  <div className="flex items-center gap-2">
                    <span aria-hidden className="text-[13px] leading-none">
                      {m.kind === 'efectivo' ? '💵' : '📲'}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--chat-text)]">
                      {m.name}
                    </span>
                    <span className="shrink-0 text-[10px] uppercase tracking-wide text-[var(--chat-text-muted)]">
                      {m.kind === 'efectivo' ? 'Efectivo' : 'Digital'}
                    </span>
                  </div>
                  {m.details.length ? (
                    <dl className="mt-1 space-y-0.5 pl-6">
                      {m.details.map((d, i) => (
                        <div key={`${m.id}-${i}`} className="flex items-center gap-1.5">
                          <dt className="shrink-0 text-[11px] text-[var(--chat-text-muted)]">
                            {d.label}:
                          </dt>
                          <dd className="min-w-0 flex-1 truncate text-[12px] tabular-nums text-[var(--chat-text)]">
                            {d.value}
                          </dd>
                          <CopyValue value={d.value} />
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {onAction ? (
        <div className="flex gap-1.5 border-t border-[var(--chat-card-border)] px-3 py-2">
          <button
            type="button"
            onClick={() => onAction('agregar método de pago')}
            className="rounded-full border border-[var(--chat-card-border)] px-2.5 py-1 text-[12px] text-[var(--chat-text)] transition-colors hover:bg-[var(--chat-input)]"
          >
            ➕ Agregar método
          </button>
          <button
            type="button"
            onClick={() => onAction('tasa de cambio')}
            className="rounded-full border border-[var(--chat-card-border)] px-2.5 py-1 text-[12px] text-[var(--chat-text)] transition-colors hover:bg-[var(--chat-input)]"
          >
            💱 Ver tasas
          </button>
        </div>
      ) : null}
    </div>
  );
}
