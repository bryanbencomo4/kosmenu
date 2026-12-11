'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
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
  type SpaAppointmentStatus,
} from '../../api/chat/_lib/spa-appointments';
import { openWhatsAppChat } from '../../_lib/whatsapp-href';

export type CitaDetailData = {
  appointmentId: string;
  comercioId: string;
  status: SpaAppointmentStatus | string;
  statusLabel: string;
  serviceName: string;
  preferredStartAt: string;
  durationMinutes: number;
  customerName: string;
  merchantNote?: string | null;
  businessName: string;
  businessSlug?: string | null;
  businessWhatsappDigits?: string | null;
};

const STATUS_TONE: Record<string, string> = {
  pending: 'bg-stone-100 text-stone-700',
  confirmed: 'bg-emerald-50 text-emerald-800',
  rejected: 'bg-rose-50 text-rose-800',
  reschedule_proposed: 'bg-amber-50 text-amber-900',
  cancelled: 'bg-stone-100 text-stone-500',
};

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-stone-200/80 py-3 last:border-b-0">
      <span className="shrink-0 text-[11px] font-medium uppercase tracking-[0.08em] text-stone-500">
        {label}
      </span>
      <span className="text-right text-[14px] font-semibold leading-snug text-stone-900">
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
    'inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold tracking-tight transition disabled:cursor-not-allowed disabled:opacity-50';
  const styles =
    variant === 'primary'
      ? 'bg-stone-900 text-white enabled:hover:bg-stone-800'
      : variant === 'danger'
        ? 'border border-rose-300/80 bg-rose-50 text-rose-800 enabled:hover:bg-rose-100'
        : variant === 'ghost'
          ? 'bg-stone-100/80 text-stone-800 enabled:hover:bg-stone-200/70'
          : 'border border-stone-200 bg-white text-stone-800 enabled:hover:bg-stone-50';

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

export function CitaDetailClient({ data }: { data: CitaDetailData }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [cancelled, setCancelled] = useState(data.status === 'cancelled');
  const [error, setError] = useState<string | null>(null);

  const whenLine = useMemo(() => {
    const dateLabel = formatSpaDateLong(data.preferredStartAt);
    const timeLabel = formatSpaTimeOnly(data.preferredStartAt);
    if (dateLabel && dateLabel !== data.preferredStartAt) {
      return `${dateLabel} · ${timeLabel}`;
    }
    return timeLabel || data.preferredStartAt;
  }, [data.preferredStartAt]);

  const statusLabel = cancelled ? 'Cancelada' : data.statusLabel;
  const statusTone =
    STATUS_TONE[cancelled ? 'cancelled' : data.status] || STATUS_TONE.pending;
  const canAct =
    !cancelled &&
    (data.status === 'pending' || data.status === 'reschedule_proposed');
  const waDigits = (data.businessWhatsappDigits || '').replace(/\D/g, '');
  const menuHref = data.businessSlug
    ? `/v/${encodeURIComponent(data.businessSlug)}`
    : null;
  const chatHref = menuHref ? `${menuHref}?chatbot=1` : null;

  const waText = [
    `Hola${data.businessName ? `, soy cliente de ${data.businessName}` : ''}.`,
    `Consulto mi solicitud de cita:`,
    `• ${data.serviceName}`,
    `• ${whenLine}`,
    `• A nombre de ${data.customerName}`,
  ].join('\n');

  const handleWhatsApp = () => {
    if (!waDigits) return;
    openWhatsAppChat(waDigits, waText);
  };

  const handleCancel = async () => {
    if (!canAct || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/cita/${encodeURIComponent(data.appointmentId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'cancel' }),
        },
      );
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
      } | null;
      if (!res.ok || !json?.ok) {
        setError('No se pudo cancelar la solicitud. Intenta de nuevo.');
        return;
      }
      setCancelled(true);
      router.refresh();
    } catch {
      setError('No se pudo cancelar la solicitud. Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  const handleReschedule = () => {
    if (!chatHref) return;
    const seed = `Quiero reprogramar mi cita de ${data.serviceName}. ¿Qué otros horarios tienen disponibles?`;
    try {
      if (data.comercioId) {
        window.sessionStorage.setItem(
          `elmenuxfa:chat-appt-seed:${data.comercioId}`,
          seed,
        );
      }
    } catch {
      /* ignore */
    }
    window.location.href = chatHref;
  };

  const handleBrowseServices = () => {
    if (menuHref) window.location.href = menuHref;
  };

  return (
    <main className="relative min-h-[100svh] overflow-hidden bg-[#f4f1ec] text-stone-900">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(900px 480px at 8% -8%, rgba(180, 156, 122, 0.22), transparent 55%), radial-gradient(700px 420px at 100% 0%, rgba(148, 163, 154, 0.18), transparent 50%)',
        }}
        aria-hidden
      />

      <div className="relative mx-auto w-full max-w-[28rem] px-5 pb-16 pt-10">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-stone-500">
          Solicitud de cita
        </p>
        <h1 className="mt-2 text-[1.75rem] font-semibold tracking-tight text-stone-950">
          {data.businessName}
        </h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-stone-600">
          Revisa tu solicitud y elige qué quieres hacer a continuación.
        </p>

        <section className="mt-7 overflow-hidden rounded-2xl border border-stone-200/90 bg-white/95 shadow-[0_18px_40px_rgba(28,25,23,0.08)]">
          <div className="relative border-b border-stone-200/80 px-4 pb-4 pt-4">
            <div
              className="pointer-events-none absolute inset-0 opacity-90"
              style={{
                background:
                  'radial-gradient(120% 90% at 0% 0%, rgba(180,156,122,0.18), transparent 55%)',
              }}
              aria-hidden
            />
            <div className="relative flex items-start gap-3">
              <span
                className={`grid h-11 w-11 place-items-center rounded-2xl ${
                  cancelled
                    ? 'bg-stone-100 text-stone-500'
                    : 'bg-[#ece4d8] text-[#6f5a3e]'
                }`}
              >
                {cancelled ? (
                  <X className="h-4 w-4" strokeWidth={2.25} aria-hidden />
                ) : (
                  <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden />
                )}
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-[15.5px] font-semibold tracking-tight text-stone-950">
                  {cancelled ? 'Solicitud cancelada' : 'Solicitud enviada'}
                </p>
                <p
                  className={`mt-1.5 inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${statusTone}`}
                >
                  {statusLabel}
                </p>
              </div>
            </div>
          </div>

          <div className="px-4 py-1">
            <MetaRow label="Servicio" value={data.serviceName} />
            <MetaRow label="Duración" value={`${data.durationMinutes} min`} />
            <MetaRow label="Horario pedido" value={whenLine} />
            <MetaRow label="A nombre de" value={data.customerName} />
            {data.merchantNote && !cancelled ? (
              <MetaRow label="Nota" value={data.merchantNote} />
            ) : null}
          </div>

          {!cancelled ? (
            <div className="mx-4 mt-2 rounded-xl bg-[#f3eee6] px-3.5 py-3">
              <p className="text-[13px] leading-relaxed text-stone-700">
                Te enviamos un WhatsApp con los detalles para que los tengas a
                la mano. El negocio aún revisará tu solicitud.
              </p>
            </div>
          ) : (
            <div className="mx-4 mt-2 rounded-xl bg-stone-100 px-3.5 py-3">
              <p className="text-[13px] leading-relaxed text-stone-600">
                Tu solicitud quedó cancelada. Si cambias de idea, puedes pedir
                otro horario cuando quieras.
              </p>
            </div>
          )}

          {error ? (
            <p
              className="mx-4 mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800"
              role="alert"
            >
              {error}
            </p>
          ) : null}

          <div className="grid gap-2 px-4 py-4">
            {canAct && waDigits ? (
              <ActionButton variant="primary" onClick={handleWhatsApp}>
                <MessageCircle className="h-4 w-4" aria-hidden />
                Escribir al WhatsApp del negocio
              </ActionButton>
            ) : null}
            {canAct ? (
              <div className="grid grid-cols-2 gap-2">
                <ActionButton
                  variant="secondary"
                  disabled={busy || !chatHref}
                  onClick={handleReschedule}
                >
                  <CalendarClock className="h-3.5 w-3.5" aria-hidden />
                  Reprogramar
                </ActionButton>
                <ActionButton
                  variant="danger"
                  disabled={busy}
                  onClick={() => void handleCancel()}
                >
                  {busy ? 'Cancelando…' : 'Cancelar'}
                </ActionButton>
              </div>
            ) : null}
            {menuHref ? (
              <ActionButton variant="ghost" onClick={handleBrowseServices}>
                <Sparkles className="h-3.5 w-3.5" aria-hidden />
                Ver más servicios
              </ActionButton>
            ) : null}
          </div>
        </section>

        <p className="mt-5 text-center text-[12px] text-stone-500">
          Zona horaria: Venezuela
        </p>
      </div>
    </main>
  );
}
