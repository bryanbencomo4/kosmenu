'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { marketingWhatsappDigits } from '../../_lib/public-site-config';
import type { CreatedShop } from './BusinessSetupCard';
import { publicMenuUrl } from './MenuReadyCard';
import { freshAccessToken } from './menu-ai-client';
import {
  loadPaymentStatus,
  loadPlanCheckout,
  redeemGiftCard,
  submitManualPayment,
  uploadReceipt,
  type PlanCheckout,
} from './plan-payment-client';
import {
  formatBolivares,
  formatUsd,
  isGiftCard,
  isPagoMovil,
  isPlausibleGiftCode,
  normalizeGiftCode,
  pagoMovilTail,
  slaLabel,
  validateManualPayment,
  vesAmountFromUsd,
  type PaymentMethod,
  type PaymentSubmission,
  type PlanOption,
} from './plan-payment-lib';
import {
  OnboardingCard,
  OnboardingChoice,
  OnboardingField,
  OnboardingNotice,
  OnboardingPrimaryButton,
  OnboardingSpinner,
} from './onboarding-ui';

type Phase = 'loading' | 'unavailable' | 'form' | 'review' | 'rejected' | 'active';

const MONTH_CHOICES = [1, 3, 6, 12] as const;
const POLL_MS = 20_000;

function helpHref(shop: CreatedShop, reason: string, renewing = false): string {
  const text = `Hola 👋 Necesito ayuda para ${renewing ? 'renovar' : 'activar'} mi plan en elmenuxfa.com.\nNegocio: ${shop.nombre}\n${reason}`;
  return `https://wa.me/${marketingWhatsappDigits}?text=${encodeURIComponent(text)}`;
}

/** Step 4: activate or renew the plan inside the chat (Pago Móvil with receipt, or a gift card). */
export function PlanPaymentCard(props: {
  shop: CreatedShop;
  getToken: () => string | null;
  /** Called once when the plan turns out to be active (menu public) or a renewal is confirmed. */
  onActive: () => void;
  /** renew = allow checkout even if the shop is already online / plan active. */
  purpose?: 'activate' | 'renew';
  /** Dev preview / tests only: skips the network load. */
  previewCheckout?: PlanCheckout;
}) {
  const { shop } = props;
  const renewing = props.purpose === 'renew';
  const stepLabel = renewing ? 'Renueva tu plan' : 'Activa tu plan';
  const formTitle = renewing ? 'Renueva tu plan' : 'Activa tu plan';
  const formSubtitle = renewing
    ? 'Elige tu plan y paga sin salir del chat. Al verificarlo, se extiende tu membresía.'
    : 'Elige tu plan y paga sin salir del chat. En cuanto lo verifiquemos, tu menú queda público.';
  const previewRef = useRef(props.previewCheckout);
  const [phase, setPhase] = useState<Phase>('loading');
  const [checkout, setCheckout] = useState<PlanCheckout | null>(null);
  const [planCode, setPlanCode] = useState<PlanOption['code']>('menu_yearly');
  const [months, setMonths] = useState<number>(1);
  const [methodCode, setMethodCode] = useState<string>('');
  const [reference, setReference] = useState('');
  const [payer, setPayer] = useState('');
  const [giftCode, setGiftCode] = useState('');
  const [receipt, setReceipt] = useState<{ path: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latest, setLatest] = useState<PaymentSubmission | null>(null);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const notified = useRef(false);

  // The parent re-renders with new function identities: read them through refs so the loading
  // effect and the polling interval never restart.
  const getTokenRef = useRef(props.getToken);
  getTokenRef.current = props.getToken;
  const onActiveRef = useRef(props.onActive);
  onActiveRef.current = props.onActive;
  const token = useCallback(() => freshAccessToken(() => getTokenRef.current()), []);

  const markActive = useCallback(() => {
    setPhase('active');
    if (!notified.current) {
      notified.current = true;
      onActiveRef.current();
    }
  }, []);

  // Load plans, methods, BCV rate and any payment already sent.
  useEffect(() => {
    let cancelled = false;
    const apply = (data: PlanCheckout) => {
      setCheckout(data);
      setLatest(data.latest);
      setMethodCode(data.methods[0]?.code ?? '');
      if (!data.plans.some((p) => p.code === 'menu_yearly')) setPlanCode('menu_monthly');
      // Renewals stay on the form even when the shop is already online.
      if (data.active && !renewing) markActive();
      else if (data.pending) setPhase('review');
      else if (data.latest?.status === 'rejected') setPhase('rejected');
      else setPhase('form');
    };
    if (previewRef.current) {
      apply(previewRef.current);
      return;
    }
    (async () => {
      const t = await token();
      if (!t) {
        if (!cancelled) setPhase('unavailable');
        return;
      }
      try {
        const data = await loadPlanCheckout(t, shop.comercioId);
        if (cancelled) return;
        if (!data) {
          setPhase('unavailable');
          return;
        }
        apply(data);
      } catch {
        if (!cancelled) setPhase('unavailable');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shop.comercioId, token, markActive, renewing]);

  const checkStatus = useCallback(
    async (quiet: boolean) => {
      if (!quiet) setChecking(true);
      try {
        const t = await token();
        if (!t) return;
        const s = await loadPaymentStatus(t, shop.comercioId);
        if (!s) return;
        setLatest(s.latest);
        // When renewing, the shop is already online — only finish on a new approved payment.
        if (renewing) {
          if (s.latest?.status === 'approved') markActive();
          else if (s.latest?.status === 'rejected') setPhase('rejected');
        } else if (s.active || s.latest?.status === 'approved') {
          markActive();
        } else if (s.latest?.status === 'rejected') {
          setPhase('rejected');
        }
      } finally {
        if (!quiet) setChecking(false);
      }
    },
    [markActive, renewing, shop.comercioId, token],
  );

  // While the payment is in review, look again every few seconds (also when the tab comes back).
  useEffect(() => {
    if (phase !== 'review') return;
    const id = window.setInterval(() => void checkStatus(true), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkStatus(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [phase, checkStatus]);

  const plan = checkout?.plans.find((p) => p.code === planCode) ?? checkout?.plans[0] ?? null;
  const method: PaymentMethod | null = checkout?.methods.find((m) => m.code === methodCode) ?? null;
  const effectiveMonths = plan?.interval === 'year' ? 12 : months;
  const usd = plan ? (plan.interval === 'year' ? plan.priceUsd : plan.priceUsd * months) : 0;
  const ves = vesAmountFromUsd(usd, checkout?.bcvRate ?? null);
  const monthly = checkout?.plans.find((p) => p.code === 'menu_monthly');
  const yearly = checkout?.plans.find((p) => p.code === 'menu_yearly');
  const saving = monthly && yearly ? Math.round((monthly.priceUsd * 12 - yearly.priceUsd) * 100) / 100 : 0;
  const url = publicMenuUrl(shop.slug);

  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1600);
    } catch {
      /* clipboard blocked: the value stays visible to copy by hand */
    }
  };

  const pickReceipt = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const t = await token();
      if (!t) {
        setError('Tu sesión venció 🔐 Vuelve a entrar y seguimos.');
        return;
      }
      const up = await uploadReceipt(t, shop.comercioId, file);
      if (up.ok === false) {
        setError(up.text);
        return;
      }
      setReceipt({ path: up.path, name: file.name || 'comprobante' });
    } finally {
      setUploading(false);
    }
  };

  const sendPayment = async () => {
    if (busy || !method || !plan) return;
    setError(null);
    if (isPagoMovil(method) && ves == null) {
      setError('No pude leer la tasa BCV del día 😅 Intenta de nuevo en un momento.');
      return;
    }
    const tail = isPagoMovil(method) ? pagoMovilTail(reference) : reference.trim();
    const invalid = validateManualPayment(method, { months: effectiveMonths, reference: tail, receiptPath: receipt?.path ?? null });
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    try {
      const t = await token();
      if (!t) {
        setError('Tu sesión venció 🔐 Vuelve a entrar y seguimos.');
        return;
      }
      const out = await submitManualPayment(t, {
        comercioId: shop.comercioId,
        methodCode: method.code,
        planCode: plan.code,
        months: effectiveMonths,
        reference: tail,
        payerName: payer,
        receiptPath: receipt?.path ?? null,
        declaredAmount: isPagoMovil(method) ? ves : null,
        declaredCurrency: isPagoMovil(method) ? 'VES' : null,
      });
      if (out.ok === false) {
        setError(out.text);
        if (/en revisión/.test(out.text)) setPhase('review');
        return;
      }
      setLatest(out.submission);
      setPhase('review');
    } catch {
      setError('Se me fue la red un segundo 😅 Revisa tu conexión e intenta de nuevo. Si ya enviaste el pago, no lo repitas: abre “Revisar ahora”.');
    } finally {
      setBusy(false);
    }
  };

  const redeem = async () => {
    if (busy) return;
    setError(null);
    if (!isPlausibleGiftCode(giftCode)) {
      setError('Escribe el código completo de tu tarjeta de regalo (lo encuentras impreso en ella).');
      return;
    }
    setBusy(true);
    try {
      const t = await token();
      if (!t) {
        setError('Tu sesión venció 🔐 Vuelve a entrar y seguimos.');
        return;
      }
      const out = await redeemGiftCard(t, shop.comercioId, normalizeGiftCode(giftCode));
      if (out.ok === false) {
        setError(out.text);
        return;
      }
      markActive();
    } catch {
      setError('Se me fue la red un segundo 😅 Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const card = (title: string, subtitle: string | undefined, children: ReactNode, icon = '💳') => (
    <OnboardingCard step={4} stepLabel={stepLabel} icon={icon} title={title} subtitle={subtitle} dataAttr="business-plan-payment">
      {children}
    </OnboardingCard>
  );

  if (phase === 'loading') {
    return card(
      formTitle,
      undefined,
      <p className="flex items-center gap-2 text-[13.5px] text-[var(--chat-text-muted)]" role="status">
        <OnboardingSpinner /> Cargando precios y formas de pago…
      </p>,
    );
  }

  if (phase === 'unavailable') {
    return card(
      formTitle,
      undefined,
      <>
        <OnboardingNotice tone="error">No pude cargar los datos de pago ahora 😅 Intenta de nuevo en un momento.</OnboardingNotice>
        <div className="-mx-3 -mb-3">
          <a
            href={helpHref(shop, 'No me cargó la pantalla de pago.', renewing)}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-[42px] w-full items-center justify-center border-t border-[var(--chat-card-border)] text-[14px] font-medium text-[var(--chat-send)]"
          >
            💬 Escribir a ventas
          </a>
        </div>
      </>,
    );
  }

  if (phase === 'active') {
    return card(
      renewing ? '¡Membresía renovada! 🎉' : '¡Tu plan está activo! 🎉',
      renewing
        ? `Listo: la membresía de ${shop.nombre} queda extendida.`
        : `${shop.nombre} ya es público y tus clientes pueden pedir.`,
      <>
        {url ? (
          <div className="mb-1 flex items-center gap-2 rounded-lg bg-[var(--chat-composer)] py-1.5 pl-3 pr-1.5">
            <span className="min-w-0 flex-1 truncate text-[13.5px] text-[var(--chat-link)]" data-testid="plan-active-url">
              {url.replace(/^https?:\/\//, '')}
            </span>
            <button
              type="button"
              onClick={() => void copy('url', url)}
              className="shrink-0 rounded-full bg-[var(--chat-card)] px-3 py-1 text-[12.5px] font-medium text-[var(--chat-send)] shadow-[0_1px_2px_rgba(0,0,0,0.1)]"
            >
              {copied === 'url' ? '✓ Copiado' : 'Copiar'}
            </button>
          </div>
        ) : null}
      </>,
      '✅',
    );
  }

  if (phase === 'review') {
    const m = checkout?.methods.find((x) => x.code === latest?.methodCode);
    return card(
      'Recibimos tu pago 🧾',
      `Lo estamos verificando (suele tardar ${m ? slaLabel(m.reviewSlaMinutes) : 'unas horas'}). Te avisamos aquí y por correo.`,
      <>
        <div className="mb-2.5 flex items-center gap-2 rounded-lg bg-[var(--chat-composer)] px-3 py-2 text-[13px] text-[var(--chat-text)]" role="status">
          <OnboardingSpinner />
          <span>
            En revisión{latest?.amountUsd ? ` · ${formatUsd(latest.amountUsd)}` : ''}
            {latest?.reference ? ` · ref. ${latest.reference}` : ''}
          </span>
        </div>
        {error ? <OnboardingNotice tone="error">{error}</OnboardingNotice> : null}
        <OnboardingPrimaryButton busy={checking} onClick={() => void checkStatus(false)} data-testid="plan-check-now">
          🔄 Revisar ahora
        </OnboardingPrimaryButton>
        <div className="-mx-3 -mb-3 mt-3">
          <a
            href={helpHref(shop, 'Ya envié mi pago y quiero que lo revisen.', renewing)}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-[42px] w-full items-center justify-center border-t border-[var(--chat-card-border)] text-[14px] font-medium text-[var(--chat-send)]"
          >
            💬 Hablar con ventas
          </a>
        </div>
      </>,
      '⏳',
    );
  }

  if (!checkout || !plan) return null;
  const pm = method;

  const rejectedNotice =
    phase === 'rejected' ? (
      <OnboardingNotice tone="error">
        No pudimos validar tu pago anterior{latest?.reviewNote ? `: ${latest.reviewNote}` : ''}. Revisa los datos y envíalo de nuevo.
      </OnboardingNotice>
    ) : null;

  return card(
    formTitle,
    formSubtitle,
    <>
      {rejectedNotice}
      {error ? <OnboardingNotice tone="error">{error}</OnboardingNotice> : null}

      <p className="mb-1.5 text-[12.5px] font-medium text-[var(--chat-text-muted)]">Plan</p>
      <div className="mb-2.5 grid gap-2">
        {checkout.plans.map((p) => {
          const selected = p.code === plan.code;
          return (
            <button
              key={p.code}
              type="button"
              aria-pressed={selected}
              disabled={busy}
              onClick={() => setPlanCode(p.code)}
              data-testid={`plan-option-${p.code}`}
              className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
                selected
                  ? 'border-[var(--chat-send)] bg-[color-mix(in_srgb,var(--chat-send)_12%,transparent)]'
                  : 'border-[var(--chat-card-border)] bg-[var(--chat-composer)]'
              }`}
            >
              <span>
                <span className="block text-[14px] font-semibold text-[var(--chat-text)]">
                  {p.interval === 'year' ? 'Anual' : 'Mensual'} · {formatUsd(p.priceUsd)}
                  {p.interval === 'year' ? '/año' : '/mes'}
                </span>
                {p.interval === 'year' && saving > 0 ? (
                  <span className="block text-[12px] text-[var(--chat-send)]">Ahorras {formatUsd(saving)} al año</span>
                ) : (
                  <span className="block text-[12px] text-[var(--chat-text-muted)]">Pagas mes a mes</span>
                )}
              </span>
              <span aria-hidden className="text-[16px]">
                {selected ? '●' : '○'}
              </span>
            </button>
          );
        })}
      </div>

      {plan.interval === 'month' ? (
        <div className="mb-2.5">
          <p className="mb-1.5 text-[12.5px] font-medium text-[var(--chat-text-muted)]">¿Cuántos meses pagas hoy?</p>
          <div className="flex flex-wrap gap-1.5">
            {MONTH_CHOICES.map((n) => (
              <OnboardingChoice key={n} selected={months === n} disabled={busy} onClick={() => setMonths(n)}>
                {n === 1 ? '1 mes' : `${n} meses`}
              </OnboardingChoice>
            ))}
          </div>
        </div>
      ) : null}

      <p className="mb-1.5 text-[12.5px] font-medium text-[var(--chat-text-muted)]">Forma de pago</p>
      {checkout.methods.length ? (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {checkout.methods.map((m) => (
            <OnboardingChoice
              key={m.code}
              selected={m.code === pm?.code}
              disabled={busy}
              onClick={() => {
                setMethodCode(m.code);
                setError(null);
              }}
            >
              {isGiftCard(m) ? '🎁 ' : '📲 '}
              {m.name}
            </OnboardingChoice>
          ))}
        </div>
      ) : (
        <OnboardingNotice tone="info">Ahora mismo no hay formas de pago disponibles en el chat. Escríbenos y te ayudamos.</OnboardingNotice>
      )}

      {pm && isPagoMovil(pm) ? (
        <>
          <div className="mb-2.5 rounded-lg bg-[var(--chat-composer)] px-3 py-2.5" data-testid="plan-pm-summary">
            <p className="text-[12.5px] text-[var(--chat-text-muted)]">Transfiere exactamente</p>
            <p className="text-[19px] font-bold text-[var(--chat-text)]">{ves != null ? formatBolivares(ves) : '—'}</p>
            <p className="text-[12px] text-[var(--chat-text-muted)]">
              {formatUsd(usd)} a tasa BCV{checkout.bcvRate ? ` (${checkout.bcvRate.toFixed(2).replace('.', ',')} Bs/$)` : ''}
            </p>
            {pm.accountFields.length ? (
              <ul className="mt-2 space-y-1.5 border-t border-[var(--chat-card-border)] pt-2">
                {pm.accountFields.map((f) => (
                  <li key={`${f.label}-${f.value}`} className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="min-w-0">
                      <span className="block text-[11.5px] text-[var(--chat-text-muted)]">{f.label}</span>
                      <span className="block break-all font-medium text-[var(--chat-text)]">{f.value}</span>
                    </span>
                    {f.copyable && f.value ? (
                      <button
                        type="button"
                        onClick={() => void copy(f.label, f.value)}
                        className="shrink-0 rounded-full bg-[var(--chat-card)] px-2.5 py-1 text-[12px] font-medium text-[var(--chat-send)] shadow-[0_1px_2px_rgba(0,0,0,0.1)]"
                      >
                        {copied === f.label ? '✓' : 'Copiar'}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[12px] text-[var(--chat-text-muted)]">Los datos de la cuenta destino aparecen aquí. Si no los ves, escríbenos.</p>
            )}
          </div>
          {ves == null ? <OnboardingNotice tone="error">No pude leer la tasa BCV del día. Intenta de nuevo en un momento.</OnboardingNotice> : null}

          <OnboardingField
            label="Últimos 4 dígitos de la referencia"
            inputMode="numeric"
            autoComplete="off"
            placeholder="1234"
            value={reference}
            disabled={busy}
            onChange={(e) => setReference(e.target.value.replace(/[^\d\s-]/g, '').slice(0, 24))}
            data-testid="plan-reference"
          />
          <OnboardingField
            label="Nombre de quien pagó (opcional)"
            autoComplete="off"
            value={payer}
            disabled={busy}
            onChange={(e) => setPayer(e.target.value.slice(0, 80))}
          />

          <p className="mb-1 text-[12.5px] font-medium text-[var(--chat-text-muted)]">Comprobante del pago</p>
          <button
            type="button"
            disabled={busy || uploading}
            onClick={() => fileRef.current?.click()}
            data-testid="plan-receipt-btn"
            className={`mb-3 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-dashed text-[13.5px] font-medium ${
              receipt
                ? 'border-[var(--chat-send)] bg-[color-mix(in_srgb,var(--chat-send)_10%,transparent)] text-[var(--chat-text)]'
                : 'border-[var(--chat-card-border)] bg-[var(--chat-composer)] text-[var(--chat-text)]'
            }`}
          >
            {uploading ? (
              <>
                <OnboardingSpinner /> Subiendo…
              </>
            ) : receipt ? (
              <>✓ {receipt.name.length > 28 ? `${receipt.name.slice(0, 25)}…` : receipt.name} · cambiar</>
            ) : (
              <>📎 Subir captura o foto del comprobante</>
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf"
            className="hidden"
            onChange={(e) => {
              void pickReceipt(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <OnboardingPrimaryButton busy={busy} disabled={uploading} onClick={() => void sendPayment()} data-testid="plan-submit">
            {busy ? 'Enviando…' : 'Ya pagué, enviar mi pago'}
          </OnboardingPrimaryButton>
          <p className="mt-2 text-[11.5px] text-[var(--chat-text-muted)]">La revisión suele tardar {pm ? slaLabel(pm.reviewSlaMinutes) : 'unas horas'}. Te avisamos por correo y aquí mismo.</p>
        </>
      ) : null}

      {pm && isGiftCard(pm) ? (
        <>
          <OnboardingField
            label="Código de tu tarjeta de regalo"
            autoComplete="off"
            autoCapitalize="characters"
            placeholder="EMX-XXXX-XXXX-XXXX"
            value={giftCode}
            disabled={busy}
            onChange={(e) => setGiftCode(e.target.value.slice(0, 40))}
            data-testid="plan-gift-code"
          />
          <OnboardingPrimaryButton busy={busy} onClick={() => void redeem()} data-testid="plan-redeem">
            {busy ? 'Canjeando…' : renewing ? '🎁 Canjear y renovar' : '🎁 Canjear y activar'}
          </OnboardingPrimaryButton>
        </>
      ) : null}

      <div className="-mx-3 -mb-3 mt-3">
        <a
          href={helpHref(shop, 'Prefiero pagar con otro método (Binance Pay, efectivo con asesor…).', renewing)}
          target="_blank"
          rel="noreferrer"
          className="flex min-h-[42px] w-full items-center justify-center border-t border-[var(--chat-card-border)] text-[14px] font-medium text-[var(--chat-send)]"
        >
          💬 Prefiero otro método de pago
        </a>
      </div>
    </>,
  );
}
