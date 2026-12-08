'use client';

import {
  formatSpaDateTime,
  type SpaAppointmentActionCard,
} from '../../../../api/chat/_lib/spa-appointments';

type Props = {
  action: SpaAppointmentActionCard;
  submitting?: boolean;
  submitted?: boolean;
  error?: string | null;
  onSubmit?: () => void;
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

export function ChatAppointmentRequestCard({
  action,
  submitting,
  submitted,
  error,
  onSubmit,
}: Props) {
  const draft = action.draft;
  const whenLabel = formatSpaDateTime(draft.preferredStartAt);

  return (
    <div
      className="mt-2 max-w-[min(92%,22rem)] overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-sm"
      data-chat-appointment="request"
    >
      <div className="border-b border-[var(--chat-card-border)] px-3.5 pb-2.5 pt-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--chat-send)_18%,transparent)] text-[15px] text-[var(--chat-send)]">
            ✦
          </span>
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--chat-text-muted)]">
              Spa · solicitud
            </p>
            <p className="truncate text-[15px] font-semibold tracking-tight text-[var(--chat-text)]">
              {submitted ? 'Solicitud enviada' : 'Reserva pendiente'}
            </p>
          </div>
        </div>
      </div>

      <div className="px-3.5 py-1">
        <MetaRow label="Servicio" value={draft.serviceName} />
        <MetaRow label="Preferencia" value={whenLabel} />
        <MetaRow label="Nombre" value={draft.customerName} />
        {draft.customerPhone ? (
          <MetaRow label="Teléfono" value={draft.customerPhone} />
        ) : null}
      </div>

      <div className="px-3.5 pb-3.5 pt-2">
        {!submitted ? (
          <p className="rounded-lg bg-[color-mix(in_srgb,var(--chat-text)_6%,transparent)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--chat-text-muted)]">
            {action.disclaimer}
          </p>
        ) : null}

        {error ? (
          <p
            className="mt-2 rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
            role="alert"
          >
            {error}
          </p>
        ) : null}

        {submitted ? (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-[var(--chat-card-border)] bg-[color-mix(in_srgb,var(--chat-send)_10%,transparent)] px-3 py-2.5 text-[12.5px] font-medium text-[var(--chat-text)]">
            <span className="grid h-5 w-5 place-items-center rounded-full bg-[color-mix(in_srgb,var(--chat-send)_20%,transparent)] text-[11px] text-[var(--chat-send)]">
              ✓
            </span>
            El spa la revisará; aún no está confirmada.
          </div>
        ) : (
          <button
            type="button"
            disabled={submitting || !onSubmit}
            onClick={() => onSubmit?.()}
            className="mt-3 min-h-11 w-full rounded-lg bg-[var(--chat-send)] px-3 py-2.5 text-sm font-semibold tracking-tight text-[var(--chat-send-fg)] transition enabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Enviando…' : 'Enviar solicitud al spa'}
          </button>
        )}
      </div>
    </div>
  );
}
