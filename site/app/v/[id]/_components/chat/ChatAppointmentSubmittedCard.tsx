'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CalendarClock,
  Check,
  MessageCircle,
  Sparkles,
  X,
} from 'lucide-react';

import {
  formatSpaDateLong,
  formatSpaTimeOnly,
} from '../../../../api/chat/_lib/spa-appointments';
import {
  buildWhatsAppDeepLink,
  buildWhatsAppHref,
  isLikelyMobileWhatsAppClient,
  openWhatsAppChat,
} from '../../../../_lib/whatsapp-href';
import type { ChatAppointmentReceipt } from './chat-types';

type Props = {
  receipt: ChatAppointmentReceipt;
  spaWhatsappUrl?: string | null;
  spaWhatsappDigits?: string | null;
  businessName?: string | null;
  onCancel?: (appointmentId: string) => Promise<boolean> | boolean;
  onReschedule?: (receipt: ChatAppointmentReceipt) => void;
  onBrowseServices?: () => void;
};

function MetaRow({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-[var(--chat-card-border)] py-2.5 last:border-b-0">
      <span className="shrink-0 text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--chat-text-muted)]">
        {label}
      </span>
      <span className="text-right text-[13.5px] font-medium leading-snug text-[var(--chat-text)]">
        {value}
      </span>
    </div>
  );
}

function ActionButton({
  children,
  onClick,
  variant = 'secondary',
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
}) {
  const base =
    'inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-[12.5px] font-semibold tracking-tight transition disabled:cursor-not-allowed disabled:opacity-50';
  const styles =
    variant === 'primary'
      ? 'bg-[var(--chat-send)] text-[var(--chat-send-fg)] enabled:hover:brightness-110'
      : variant === 'danger'
        ? 'border border-rose-500/35 bg-rose-500/10 text-rose-700 enabled:hover:bg-rose-500/16 dark:text-rose-200'
        : variant === 'ghost'
          ? 'border border-transparent bg-[color-mix(in_srgb,var(--chat-text)_6%,transparent)] text-[var(--chat-text)] enabled:hover:bg-[color-mix(in_srgb,var(--chat-text)_10%,transparent)]'
          : 'border border-[var(--chat-card-border)] bg-[color-mix(in_srgb,var(--chat-card)_80%,transparent)] text-[var(--chat-text)] enabled:hover:bg-[color-mix(in_srgb,var(--chat-text)_6%,transparent)]';

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`${base} ${styles}`}
    >
      {children}
    </button>
  );
}

export function ChatAppointmentSubmittedCard({
  receipt,
  spaWhatsappUrl,
  spaWhatsappDigits,
  businessName,
  onCancel,
  onReschedule,
  onBrowseServices,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(receipt.status === 'cancelled');
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    // Keep action buttons reachable above the soft keyboard / composer.
    const t = window.setTimeout(() => {
      const root = rootRef.current;
      const actions = actionsRef.current;
      const scroller = root?.closest(
        '[data-chat-message-scroll]',
      ) as HTMLElement | null;
      if (!root || !actions || !scroller) return;
      const actionsRect = actions.getBoundingClientRect();
      const scrollRect = scroller.getBoundingClientRect();
      const pad = 20;
      if (actionsRect.bottom > scrollRect.bottom - pad) {
        scroller.scrollTop += actionsRect.bottom - scrollRect.bottom + pad;
      }
    }, 60);
    return () => window.clearTimeout(t);
  }, [receipt.appointmentId]);

  const blurKeyboard = () => {
    try {
      (document.activeElement as HTMLElement | null)?.blur?.();
    } catch {
      /* ignore */
    }
  };

  const biz = (businessName || receipt.businessName || '').trim();
  const dateLabel = formatSpaDateLong(receipt.preferredStartAt);
  const timeLabel = formatSpaTimeOnly(receipt.preferredStartAt);
  const whenLine =
    dateLabel && dateLabel !== receipt.preferredStartAt
      ? `${dateLabel} · ${timeLabel}`
      : timeLabel || receipt.preferredStartAt;

  const waText = [
    `Hola${biz ? `, soy cliente de ${biz}` : ''}.`,
    `Acabo de solicitar una cita:`,
    `• ${receipt.serviceName}`,
    `• ${whenLine}`,
    `• A nombre de ${receipt.customerName}`,
    `Quedo atento/a a su confirmación.`,
  ].join('\n');

  const digits =
    (spaWhatsappDigits || '').replace(/\D/g, '') ||
    (spaWhatsappUrl || '').replace(/\D/g, '');
  const canWhatsApp = Boolean(digits || spaWhatsappUrl);

  const handleWhatsApp = () => {
    if (digits) {
      openWhatsAppChat(digits, waText);
      return;
    }
    if (spaWhatsappUrl) {
      window.open(spaWhatsappUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    const href = isLikelyMobileWhatsAppClient()
      ? buildWhatsAppDeepLink(digits, waText) ||
        buildWhatsAppHref(digits, waText)
      : buildWhatsAppHref(digits, waText);
    if (href) window.open(href, '_blank', 'noopener,noreferrer');
  };

  const handleCancel = async () => {
    if (!onCancel || cancelled || busy) return;
    blurKeyboard();
    setBusy(true);
    setError(null);
    try {
      const ok = await onCancel(receipt.appointmentId);
      if (ok) setCancelled(true);
      else setError('No se pudo cancelar la solicitud. Intenta de nuevo.');
    } catch {
      setError('No se pudo cancelar la solicitud. Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className="w-full max-w-[min(92%,22rem)] overflow-hidden rounded-2xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-[0_10px_28px_rgba(17,24,60,0.08)]"
      data-chat-appointment-receipt="1"
    >
      <div className="relative overflow-hidden border-b border-[var(--chat-card-border)] px-3.5 pb-3 pt-3.5">
        <div
          className="pointer-events-none absolute inset-0 opacity-90"
          style={{
            background:
              'radial-gradient(120% 90% at 0% 0%, color-mix(in srgb, var(--chat-send) 20%, transparent), transparent 55%), radial-gradient(90% 70% at 100% 0%, color-mix(in srgb, var(--chat-send) 9%, transparent), transparent 50%)',
          }}
          aria-hidden
        />
        <div className="relative flex items-start gap-2.5">
          <span
            className={`grid h-10 w-10 place-items-center rounded-xl ${
              cancelled
                ? 'bg-[color-mix(in_srgb,var(--chat-text)_10%,transparent)] text-[var(--chat-text-muted)]'
                : 'bg-[color-mix(in_srgb,var(--chat-send)_18%,transparent)] text-[var(--chat-send)]'
            }`}
          >
            {cancelled ? (
              <X className="h-4 w-4" strokeWidth={2.25} aria-hidden />
            ) : (
              <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden />
            )}
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--chat-text-muted)]">
              {biz || 'Solicitud de cita'}
            </p>
            <p className="mt-0.5 text-[15.5px] font-semibold tracking-tight text-[var(--chat-text)]">
              {cancelled ? 'Solicitud cancelada' : 'Solicitud enviada'}
            </p>
            <p className="mt-1.5 inline-flex items-center rounded-full bg-[color-mix(in_srgb,var(--chat-text)_7%,transparent)] px-2 py-0.5 text-[11px] font-medium text-[var(--chat-text-muted)]">
              {cancelled ? 'Cancelada por ti' : 'Pendiente de confirmación'}
            </p>
          </div>
        </div>
      </div>

      <div className="px-3.5 py-1">
        <MetaRow label="Servicio" value={receipt.serviceName} />
        <MetaRow label="Horario pedido" value={whenLine} />
        <MetaRow label="A nombre de" value={receipt.customerName} />
        {receipt.customerPhone ? (
          <MetaRow label="WhatsApp" value={receipt.customerPhone} />
        ) : null}
      </div>

      {!cancelled ? (
        <div className="mx-3.5 mt-2 rounded-xl bg-[color-mix(in_srgb,var(--chat-send)_8%,transparent)] px-3 py-2.5">
          <p className="text-[12.5px] leading-relaxed text-[var(--chat-text)]">
            Te enviamos un WhatsApp con los detalles para que los tengas a la
            mano. El negocio aún revisará tu solicitud.
          </p>
        </div>
      ) : (
        <div className="mx-3.5 mt-2 rounded-xl bg-[color-mix(in_srgb,var(--chat-text)_5%,transparent)] px-3 py-2.5">
          <p className="text-[12.5px] leading-relaxed text-[var(--chat-text-muted)]">
            Tu solicitud quedó cancelada. Si cambias de idea, puedes pedir otro
            horario cuando quieras.
          </p>
        </div>
      )}

      {error ? (
        <p
          className="mx-3.5 mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-200"
          role="alert"
        >
          {error}
        </p>
      ) : null}

      <div ref={actionsRef} className="grid gap-2 px-3.5 py-3.5">
        {!cancelled && canWhatsApp ? (
          <ActionButton
            variant="primary"
            onClick={() => {
              blurKeyboard();
              handleWhatsApp();
            }}
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            Escribir al WhatsApp del negocio
          </ActionButton>
        ) : null}
        {!cancelled ? (
          <div className="grid grid-cols-2 gap-2">
            <ActionButton
              variant="secondary"
              disabled={busy}
              onClick={() => {
                blurKeyboard();
                onReschedule?.(receipt);
              }}
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden />
              Reprogramar
            </ActionButton>
            <ActionButton
              variant="danger"
              disabled={busy || !onCancel}
              onClick={() => void handleCancel()}
            >
              {busy ? 'Cancelando…' : 'Cancelar'}
            </ActionButton>
          </div>
        ) : null}
        <ActionButton
          variant="ghost"
          onClick={() => {
            blurKeyboard();
            onBrowseServices?.();
          }}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden />
          Ver más servicios
        </ActionButton>
      </div>
    </div>
  );
}
