'use client';

import type { SpaAppointmentActionCard } from '../../../../api/chat/_lib/spa-appointments';

type Props = {
  action: SpaAppointmentActionCard;
  submitting?: boolean;
  submitted?: boolean;
  error?: string | null;
  onSubmit?: () => void;
};

export function ChatAppointmentRequestCard({
  action,
  submitting,
  submitted,
  error,
  onSubmit,
}: Props) {
  const draft = action.draft;
  const when = new Date(draft.preferredStartAt);
  const whenLabel = Number.isNaN(when.getTime())
    ? draft.preferredStartAt
    : when.toLocaleString('es-VE', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div
      className="mt-2 max-w-[92%] rounded-2xl border border-emerald-700/50 bg-[#1a2a22] px-3 py-3 text-sm text-slate-100"
      data-chat-appointment="request"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300/90">
        Solicitud de cita
      </p>
      <ul className="mt-2 space-y-1 text-[13px] text-slate-200">
        <li>
          <span className="text-slate-400">Servicio:</span> {draft.serviceName}
        </li>
        <li>
          <span className="text-slate-400">Preferencia:</span> {whenLabel}
        </li>
        <li>
          <span className="text-slate-400">Nombre:</span> {draft.customerName}
        </li>
        {draft.customerPhone ? (
          <li>
            <span className="text-slate-400">Teléfono:</span>{' '}
            {draft.customerPhone}
          </li>
        ) : null}
      </ul>
      <p className="mt-2 text-[11px] leading-relaxed text-amber-200/90">
        {action.disclaimer}
      </p>
      {error ? (
        <p className="mt-2 text-xs text-red-300" role="alert">
          {error}
        </p>
      ) : null}
      {submitted ? (
        <p className="mt-2 text-xs text-emerald-200">
          Solicitud enviada. El spa la revisará; aún no está confirmada.
        </p>
      ) : (
        <button
          type="button"
          disabled={submitting || !onSubmit}
          onClick={() => onSubmit?.()}
          className="mt-3 w-full rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? 'Enviando…' : 'Enviar solicitud al spa'}
        </button>
      )}
    </div>
  );
}
