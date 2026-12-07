'use client';

import type { ReactNode } from 'react';

export function CardShell(props: {
  title: string;
  subtitle?: string;
  testId: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div
      className="mt-1.5 w-full max-w-[min(96%,24rem)] overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-sm"
      data-business-card={props.testId}
    >
      <div className="border-b border-[var(--chat-card-border)] px-3 py-2">
        <p className="text-[13px] font-semibold text-[var(--chat-text)]">{props.title}</p>
        {props.subtitle ? (
          <p className="text-[11px] text-[var(--chat-text-muted)]">{props.subtitle}</p>
        ) : null}
      </div>
      {props.children}
      {props.footer ? (
        <div className="flex flex-wrap gap-1.5 border-t border-[var(--chat-card-border)] px-3 py-2">
          {props.footer}
        </div>
      ) : null}
    </div>
  );
}

export function CardButton(props: {
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onClick}
      className={
        props.primary
          ? 'rounded-full bg-[var(--chat-send)] px-3 py-1 text-[12px] font-semibold text-[var(--chat-send-fg)] transition-opacity disabled:opacity-50'
          : 'rounded-full border border-[var(--chat-card-border)] px-2.5 py-1 text-[12px] text-[var(--chat-text)] transition-colors hover:bg-[var(--chat-input)] disabled:opacity-50'
      }
    >
      {props.children}
    </button>
  );
}

export function StatusPill(props: { on: boolean; onLabel: string; offLabel: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
        props.on ? 'bg-emerald-500/15 text-emerald-600' : 'bg-zinc-500/15 text-[var(--chat-text-muted)]'
      }`}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${props.on ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
      {props.on ? props.onLabel : props.offLabel}
    </span>
  );
}

export const fieldClass =
  'w-full rounded-lg border border-[var(--chat-card-border)] bg-[var(--chat-input)] px-2.5 py-1.5 text-[13px] text-[var(--chat-text)] outline-none focus:border-[var(--chat-link)] disabled:opacity-60';

export function money(n: number | null | undefined, currency: string): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${new Intl.NumberFormat('es-VE', { maximumFractionDigits: 2 }).format(n)} ${currency}`;
}
