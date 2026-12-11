'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Wallet, X } from 'lucide-react';

import { useLockBodyScroll } from '../../../../_lib/use-lock-body-scroll';
import { KioskDecor, KioskMotionStyles } from './KioskDecor';
import type { KioskFulfillment } from './kiosk-types';

export type KioskCheckoutStep = {
  id: number;
  title: string;
};

type KioskCheckoutProps = {
  fulfillment?: KioskFulfillment | null;
  fulfillmentOptions?: KioskFulfillment[];
  onFulfillmentChange?: (next: KioskFulfillment) => void;
  steps: KioskCheckoutStep[];
  currentStepId: number;
  title: string;
  subtitle: string;
  totalLabel: string;
  /** Caption above the sticky amount (default "Total"). Use "Pagar ahora" for encargo adelanto. */
  amountCaption?: string;
  /** Right-side order total line (e.g. "Total: $ 64.824") for encargo split. */
  orderTotalLabel?: string | null;
  /** Banner under amounts (e.g. "Monto pendiente: $ 32.395 COP"). */
  balanceBanner?: string | null;
  itemsLabel: string;
  error: string | null;
  backLabel: string;
  nextLabel: string;
  nextDisabled: boolean;
  submitting: boolean;
  onClose: () => void;
  onBack: () => void;
  onNext: () => void;
  children: ReactNode;
};

export function KioskCheckout({
  steps,
  currentStepId,
  title,
  subtitle,
  totalLabel,
  amountCaption = 'Total',
  orderTotalLabel = null,
  balanceBanner = null,
  itemsLabel,
  error,
  backLabel,
  nextLabel,
  nextDisabled,
  submitting,
  onClose,
  onBack,
  onNext,
  children,
}: KioskCheckoutProps) {
  useLockBodyScroll(true);
  const [summaryOpen, setSummaryOpen] = useState(true);
  const [compact, setCompact] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const compactRef = useRef(false);
  const sliverRafRef = useRef(0);
  const nextLabelLower = nextLabel.toLowerCase();
  const NextIcon = /guardando|listo/.test(nextLabelLower)
    ? Check
    : /pagar/.test(nextLabelLower)
      ? Wallet
      : ArrowRight;
  const currentIndex = Math.max(
    0,
    steps.findIndex((step) => step.id === currentStepId),
  );

  const syncHeaderSliver = () => {
    sliverRafRef.current = 0;
    const el = scrollerRef.current;
    if (!el) return;
    const top = el.scrollTop;
    const overflow = el.scrollHeight - el.clientHeight;
    // Collapsing frees ~48–64px of viewport. Short pages then lose overflow → scrollTop
    // snaps to 0 → header expands → loop. Only compact when room remains after collapse.
    const collapseRoom = 64;
    let next = compactRef.current;
    if (compactRef.current) {
      next = top > 10;
    } else {
      next = top > 48 && overflow > collapseRoom + 32;
    }
    if (next === compactRef.current) return;
    compactRef.current = next;
    setCompact(next);
    if (next) {
      // Keep scroll past the expand threshold after the header shrinks.
      window.requestAnimationFrame(() => {
        const node = scrollerRef.current;
        if (!node || !compactRef.current) return;
        if (node.scrollTop < 20) node.scrollTop = 28;
      });
    }
  };

  const onSheetScroll = () => {
    if (sliverRafRef.current) return;
    sliverRafRef.current = window.requestAnimationFrame(syncHeaderSliver);
  };

  useEffect(() => {
    compactRef.current = false;
    setCompact(false);
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [currentStepId]);

  useEffect(() => {
    return () => {
      if (sliverRafRef.current) window.cancelAnimationFrame(sliverRafRef.current);
    };
  }, []);

  return (
    <section className="fixed inset-0 z-[60] flex flex-col overflow-x-hidden bg-[var(--menu-background)] text-[var(--menu-text)]">
      <KioskDecor density="lite" />
      <KioskMotionStyles />

      <header
        className={`relative z-20 shrink-0 px-5 ${compact ? 'py-2' : 'py-3'}`}
      >
        <div className="mx-auto flex w-full max-w-[560px] items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className={`grid place-items-center rounded-[14px] bg-[var(--menu-surface)] text-[var(--menu-text)] shadow-[var(--menu-shadow)] ${
              compact ? 'h-9 w-9' : 'h-11 w-11'
            }`}
            aria-label="Cerrar checkout"
          >
            <X className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
          </button>
          <div className="min-w-0 flex-1">
            <h2
              className={`truncate font-extrabold tracking-[-0.04em] text-[var(--menu-text)] ${
                compact ? 'text-base' : 'text-xl'
              }`}
            >
              {title}
            </h2>
            {!compact ? (
              <p className="truncate text-sm font-medium text-[var(--menu-text-muted)]">{subtitle}</p>
            ) : null}
          </div>
        </div>
        <ol
          className={`mx-auto flex w-full max-w-[560px] items-center gap-2 ${
            compact ? 'mt-2' : 'mt-4'
          }`}
          aria-label="Progreso del checkout"
        >
          {steps.map((step, index) => {
            const done = index < currentIndex;
            const active = index === currentIndex;
            return (
              <li key={step.id} className="flex min-w-0 flex-1 items-center gap-2">
                <div className="min-w-0 flex-1">
                  {!compact ? (
                    <div className="flex items-center gap-2">
                      <span
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-bold"
                        style={{
                          backgroundColor:
                            done || active ? 'var(--menu-primary)' : 'var(--menu-surface-alt)',
                          color:
                            done || active ? 'var(--menu-on-primary)' : 'var(--menu-text-muted)',
                        }}
                      >
                        {done ? '✓' : index + 1}
                      </span>
                      <p
                        className={`truncate text-[10px] font-semibold uppercase tracking-[0.12em] ${
                          active ? 'text-[var(--menu-text)]' : 'text-[var(--menu-text-muted)]'
                        }`}
                      >
                        {step.title}
                      </p>
                    </div>
                  ) : null}
                  <div
                    className={`h-1 rounded-full ${compact ? 'mt-0' : 'mt-2'}`}
                    style={{
                      backgroundColor: done || active ? 'var(--menu-primary)' : 'var(--menu-border)',
                      opacity: active ? 1 : done ? 0.7 : 1,
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      </header>

      <div
        ref={scrollerRef}
        data-sheet-scroll
        onScroll={onSheetScroll}
        className="relative z-10 min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 [touch-action:pan-y]"
      >
        <div className="mx-auto w-full max-w-[560px] pb-4">
          {error ? (
            <div
              className="mb-4 rounded-[18px] px-4 py-3 text-sm font-semibold"
              style={{
                backgroundColor: 'color-mix(in srgb, #F43F5E 16%, var(--menu-surface))',
                color: 'color-mix(in srgb, #E11D48 72%, var(--menu-text))',
              }}
            >
              {error}
            </div>
          ) : null}
          <div>{children}</div>
        </div>
      </div>

      <footer className="relative z-10 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
        <div className="relative mx-auto flex w-full max-w-[560px] flex-col gap-3 rounded-[22px] bg-[var(--menu-surface)] px-4 pb-3 pt-5 shadow-[var(--menu-shadow)]">
          <button
            type="button"
            onClick={() => setSummaryOpen((open) => !open)}
            className="absolute left-1/2 top-0 z-10 flex h-6 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--menu-border)] bg-[var(--menu-surface)] text-[var(--menu-text-muted)] shadow-sm"
            aria-expanded={summaryOpen}
            aria-label={summaryOpen ? 'Plegar resumen de pago' : 'Mostrar resumen de pago'}
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${summaryOpen ? '' : 'rotate-180'}`}
              strokeWidth={2.6}
              aria-hidden
            />
          </button>
          <div
            className="grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ gridTemplateRows: summaryOpen ? '1fr' : '0fr' }}
            aria-hidden={!summaryOpen}
          >
            <div className="min-h-0 overflow-hidden">
              <div
                className={`flex flex-col gap-3 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  summaryOpen ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p
                      className="text-[10px] font-semibold uppercase tracking-[0.18em]"
                      style={{
                        color:
                          amountCaption.toLowerCase().includes('pagar')
                            ? 'var(--menu-primary)'
                            : 'var(--menu-text-muted)',
                      }}
                    >
                      {amountCaption}
                    </p>
                    <p className="text-[28px] font-extrabold tracking-[-0.05em] text-[var(--menu-text)]">
                      {totalLabel}
                    </p>
                  </div>
                  <div className="max-w-[48%] shrink-0 pr-0.5 text-right">
                    <p className="text-[10px] font-semibold leading-[1.2] text-[var(--menu-text-muted)]">
                      {itemsLabel}
                    </p>
                    {orderTotalLabel ? (
                      <p className="mt-1 whitespace-nowrap text-sm font-bold tabular-nums text-[var(--menu-text)]">
                        {orderTotalLabel}
                      </p>
                    ) : null}
                  </div>
                </div>
                {balanceBanner ? (
                  <div
                    className="inline-flex items-center justify-center gap-2 rounded-2xl border px-3 py-2.5 text-center text-[13px] font-semibold leading-snug"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--menu-primary) 32%, var(--menu-border))',
                      backgroundColor: 'color-mix(in srgb, var(--menu-primary) 10%, var(--menu-surface))',
                      color: 'var(--menu-primary)',
                    }}
                  >
                    <Wallet className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} aria-hidden />
                    <span>{balanceBanner}</span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              onClick={onBack}
              disabled={submitting}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-[16px] bg-[var(--menu-surface-alt)] px-4 text-sm font-bold text-[var(--menu-text-muted)] disabled:opacity-45"
            >
              <ArrowLeft className="h-4 w-4" />
              {backLabel}
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={nextDisabled}
              className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-[16px] text-sm font-bold disabled:opacity-45"
              style={{ backgroundColor: 'var(--menu-primary)', color: 'var(--menu-on-primary)' }}
            >
              <NextIcon className="h-4 w-4" strokeWidth={2.4} aria-hidden />
              {nextLabel}
            </button>
          </div>
          {submitting ? (
            <p className="text-center text-xs font-medium text-[var(--menu-text-muted)]">
              Estamos guardando tu pedido. No cierres esta ventana.
            </p>
          ) : null}
        </div>
      </footer>
    </section>
  );
}
