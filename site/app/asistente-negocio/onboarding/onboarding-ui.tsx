'use client';

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';

export const ONBOARDING_STEPS = ['Tu cuenta', 'Tu negocio', 'Tu menú', '¡Listo!'] as const;

/**
 * Card that hangs under an assistant bubble, like a WhatsApp interactive message:
 * same corner radius and bubble shadow, step progress on top.
 */
export function OnboardingCard(props: {
  step: 1 | 2 | 3 | 4;
  /** Overrides the step name (e.g. "Activa tu plan" for the payment card). */
  stepLabel?: string;
  icon: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
  dataAttr: string;
}) {
  return (
    <div
      className="mt-1.5 w-[min(94%,22rem)] shrink-0 overflow-hidden rounded-[7.5px] bg-[var(--chat-card)] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)]"
      {...{ [`data-${props.dataAttr}`]: '1' }}
    >
      <div className="flex gap-1 px-3 pt-2.5" aria-hidden>
        {ONBOARDING_STEPS.map((label, i) => (
          <span
            key={label}
            className={`h-[3px] flex-1 rounded-full ${i < props.step ? 'bg-[var(--chat-send)]' : 'bg-[var(--chat-card-border)]'}`}
          />
        ))}
      </div>
      <p className="px-3 pt-1.5 text-[11.5px] font-medium uppercase tracking-wide text-[var(--chat-send)]">
        Paso {props.step} de {ONBOARDING_STEPS.length} · {props.stepLabel ?? ONBOARDING_STEPS[props.step - 1]}
      </p>
      <div className="flex items-start gap-2.5 px-3 pt-1.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--chat-send)_14%,transparent)] text-[18px]" aria-hidden>
          {props.icon}
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold leading-tight text-[var(--chat-text)]">{props.title}</p>
          {props.subtitle ? (
            <p className="mt-0.5 text-[13px] leading-snug text-[var(--chat-text-muted)]">{props.subtitle}</p>
          ) : null}
        </div>
      </div>
      <div className="px-3 pb-3 pt-2.5">{props.children}</div>
    </div>
  );
}

export function OnboardingField(
  props: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; trailing?: ReactNode },
) {
  const { label, hint, trailing, className, ...input } = props;
  return (
    <label className="mb-2.5 block">
      <span className="mb-1 block text-[12.5px] font-medium text-[var(--chat-text-muted)]">{label}</span>
      <span className="flex items-center rounded-lg border border-[var(--chat-card-border)] bg-[var(--chat-composer)] focus-within:border-[var(--chat-send)]">
        <input
          {...input}
          className={`min-h-[42px] w-full min-w-0 bg-transparent px-3 text-[15px] text-[var(--chat-text)] outline-none placeholder:text-[var(--chat-text-muted)] ${className || ''}`}
        />
        {trailing}
      </span>
      {hint ? <span className="mt-1 block text-[11.5px] text-[var(--chat-text-muted)]">{hint}</span> : null}
    </label>
  );
}

export function OnboardingPrimaryButton(props: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }) {
  const { busy, children, className, disabled, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[var(--chat-send)] px-4 text-[14.5px] font-semibold text-[var(--chat-send-fg)] transition active:opacity-85 disabled:opacity-55 ${className || ''}`}
    >
      {busy ? <OnboardingSpinner /> : null}
      {children}
    </button>
  );
}

/** WhatsApp quick-reply style: full-width row with green text, separated by a hairline. */
export function OnboardingLinkButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  const { children, className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={`flex min-h-[42px] w-full items-center justify-center gap-1.5 border-t border-[var(--chat-card-border)] text-[14px] font-medium text-[var(--chat-send)] transition active:bg-[var(--chat-composer)] disabled:opacity-50 ${className || ''}`}
    >
      {children}
    </button>
  );
}

export function OnboardingSpinner() {
  return (
    <span
      className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent"
      aria-hidden
    />
  );
}

export function OnboardingNotice(props: { tone: 'error' | 'info' | 'ok'; children: ReactNode }) {
  const tone =
    props.tone === 'error'
      ? 'bg-[rgba(234,67,53,0.12)] text-[#e5484d]'
      : props.tone === 'ok'
        ? 'bg-[color-mix(in_srgb,var(--chat-send)_12%,transparent)] text-[var(--chat-text)]'
        : 'bg-[var(--chat-composer)] text-[var(--chat-text)]';
  return (
    <p role={props.tone === 'error' ? 'alert' : 'status'} className={`mb-2.5 rounded-lg px-3 py-2 text-[13px] leading-snug ${tone}`}>
      {props.children}
    </p>
  );
}

export function OnboardingChoice(props: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      aria-pressed={props.selected}
      className={`rounded-full border px-3 py-1.5 text-[13px] transition ${
        props.selected
          ? 'border-[var(--chat-send)] bg-[color-mix(in_srgb,var(--chat-send)_14%,transparent)] font-semibold text-[var(--chat-text)]'
          : 'border-[var(--chat-card-border)] bg-[var(--chat-composer)] text-[var(--chat-text)]'
      }`}
    >
      {props.children}
    </button>
  );
}
