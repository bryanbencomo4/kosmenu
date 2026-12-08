'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

import {
  caracasDateTimeLocalToUtcIso,
  formatSpaDateTime,
  isSameSpaMinute,
  utcIsoToCaracasDateTimeLocal,
} from '../../api/chat/_lib/spa-appointments';
import { usePanelSession } from '../_lib/usePanelSession';

type DecisionEvent = {
  at: string;
  action: string;
  fromStatus: string | null;
  toStatus: string;
  note?: string | null;
  proposedStartAt?: string | null;
};

type Appointment = {
  id: string;
  serviceName: string;
  preferredStartAt: string;
  preferredEndAt?: string;
  durationMinutes?: number;
  customerName: string;
  customerPhone: string | null;
  status: string;
  proposedStartAt: string | null;
  merchantNote: string | null;
  decisionHistory?: DecisionEvent[];
  createdAt: string;
};

type Notif = {
  id: string;
  appointmentId: string;
  channel: string;
  eventType: string;
  body: string;
  createdAt: string;
};

type ShopOption = { id: string; nombre: string; role: string };

function fmt(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-VE', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'America/Caracas',
  });
}

function statusLabel(status: string) {
  switch (status) {
    case 'pending':
      return 'Pendiente';
    case 'confirmed':
      return 'Confirmada';
    case 'rejected':
      return 'Rechazada';
    case 'reschedule_proposed':
      return 'Reprogramación propuesta';
    case 'cancelled':
      return 'Cancelada';
    default:
      return status || '—';
  }
}

function actionLabel(action: string) {
  switch (action) {
    case 'confirm':
      return 'Confirmó';
    case 'reject':
      return 'Rechazó';
    case 'cancel':
      return 'Canceló';
    case 'propose_reschedule':
      return 'Propuso reprogramar';
    case 'created':
      return 'Solicitud creada';
    default:
      return action || 'Actualización';
  }
}

function statusTone(status: string) {
  switch (status) {
    case 'pending':
      return 'bg-amber-400/15 text-amber-100 ring-1 ring-amber-300/25';
    case 'confirmed':
      return 'bg-emerald-400/15 text-emerald-100 ring-1 ring-emerald-300/25';
    case 'rejected':
    case 'cancelled':
      return 'bg-rose-400/15 text-rose-100 ring-1 ring-rose-300/25';
    case 'reschedule_proposed':
      return 'bg-sky-400/15 text-sky-100 ring-1 ring-sky-300/25';
    default:
      return 'bg-white/10 text-slate-200 ring-1 ring-white/10';
  }
}

function eventMeta(eventType: string) {
  const key = eventType.toLowerCase();
  if (key.includes('confirm')) {
    return {
      title: 'Cita confirmada',
      tone: 'bg-emerald-400/15 text-emerald-100 ring-emerald-300/20',
      glyph: '✓',
    };
  }
  if (key.includes('reject')) {
    return {
      title: 'Solicitud rechazada',
      tone: 'bg-rose-400/15 text-rose-100 ring-rose-300/20',
      glyph: '✕',
    };
  }
  if (key.includes('cancel')) {
    return {
      title: 'Cita cancelada',
      tone: 'bg-rose-400/15 text-rose-100 ring-rose-300/20',
      glyph: '⊘',
    };
  }
  if (key.includes('reschedule') || key.includes('propose')) {
    return {
      title: 'Reprogramación propuesta',
      tone: 'bg-sky-400/15 text-sky-100 ring-sky-300/20',
      glyph: '↻',
    };
  }
  if (
    key.includes('pending') ||
    key.includes('creat') ||
    key.includes('request')
  ) {
    return {
      title: 'Nueva solicitud',
      tone: 'bg-emerald-400/15 text-emerald-100 ring-emerald-300/20',
      glyph: '✦',
    };
  }
  return {
    title: 'Actualización',
    tone: 'bg-white/10 text-slate-200 ring-white/10',
    glyph: '•',
  };
}

function channelLabel(channel: string) {
  switch (channel.toLowerCase()) {
    case 'sim':
    case 'simulation':
    case 'simulate':
      return 'Simulación';
    case 'whatsapp':
    case 'wa':
      return 'WhatsApp';
    case 'sms':
      return 'SMS';
    case 'email':
      return 'Email';
    default:
      return channel || 'Aviso';
  }
}

function cleanNotificationBody(body: string) {
  return body
    .trim()
    .replace(/^(sim|whatsapp|wa)\s*[·•\-]\s*/i, '')
    .replace(/^status_[a-z0-9_]+\s*:\s*/i, '');
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, n: number) {
  const next = new Date(d);
  next.setDate(next.getDate() + n);
  return next;
}

function rangeLabel(mode: 'day' | 'week', anchor: Date) {
  const day = startOfDay(anchor);
  if (mode === 'day') {
    return day.toLocaleDateString('es-VE', { dateStyle: 'medium' });
  }
  const weekday = (day.getDay() + 6) % 7; // Mon=0
  const start = addDays(day, -weekday);
  const end = addDays(start, 6);
  return `${start.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit' })} – ${end.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
}

export function CitasPanelClient() {
  const { token, ready, email, signOut } = usePanelSession();
  const searchParams = useSearchParams();
  const queryComercioId = (searchParams.get('comercioId') || '').trim();
  const [shops, setShops] = useState<ShopOption[]>([]);
  const [comercioId, setComercioId] = useState('');
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [notifications, setNotifications] = useState<Notif[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [proposeFor, setProposeFor] = useState<string | null>(null);
  const [proposeIso, setProposeIso] = useState('');
  const [note, setNote] = useState('');
  const [historyOpen, setHistoryOpen] = useState<string | null>(null);
  const [calendarMode, setCalendarMode] = useState<'day' | 'week'>('day');
  const [anchor, setAnchor] = useState(() => new Date());
  const [statusFilter, setStatusFilter] = useState<
    'all' | Appointment['status'] | string
  >('all');

  const authHeaders = useCallback((): HeadersInit => {
    if (!token) return {};
    return { Authorization: `Bearer ${token}` };
  }, [token]);

  const loadShops = useCallback(async () => {
    if (!token) return;
    const res = await fetch('/api/panel/conversaciones/me', {
      headers: authHeaders(),
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      comercios?: ShopOption[];
    } | null;
    const list = Array.isArray(data?.comercios) ? data!.comercios! : [];
    setShops(list);
    const preferred =
      list.find((s) => s.id === queryComercioId)?.id ||
      list.find((s) => s.id === comercioId)?.id ||
      list[0]?.id ||
      '';
    if (preferred && preferred !== comercioId) setComercioId(preferred);
  }, [authHeaders, comercioId, queryComercioId, token]);

  const loadCitas = useCallback(async () => {
    if (!token || !comercioId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/panel/citas?comercioId=${encodeURIComponent(comercioId)}`,
        { headers: authHeaders(), cache: 'no-store' },
      );
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        migrationPending?: boolean;
        appointments?: Appointment[];
        notifications?: Notif[];
      };
      if (!res.ok || !data.ok) {
        setError(
          data.migrationPending
            ? 'Migración de citas pendiente en esta base (preview).'
            : data.error || 'No se pudieron cargar las citas.',
        );
        setAppointments([]);
        return;
      }
      setAppointments(data.appointments || []);
      setNotifications(data.notifications || []);
    } catch {
      setError('No se pudieron cargar las citas.');
    } finally {
      setLoading(false);
    }
  }, [authHeaders, comercioId, token]);

  useEffect(() => {
    if (!ready || !token) return;
    void loadShops();
  }, [ready, token, loadShops]);

  useEffect(() => {
    if (!ready || !token || !comercioId) return;
    void loadCitas();
  }, [ready, token, comercioId, loadCitas]);

  const decide = async (
    appointmentId: string,
    action: 'confirm' | 'reject' | 'propose_reschedule' | 'cancel',
  ) => {
    if (!token || !comercioId) return;
    setStatus(null);
    setError(null);
    try {
      const res = await fetch('/api/panel/citas', {
        method: 'PATCH',
        headers: {
          ...authHeaders(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          comercioId,
          appointmentId,
          action,
          proposedStartAt:
            action === 'propose_reschedule' ? proposeIso : null,
          merchantNote: note || null,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(
          data.error === 'slot_unavailable'
            ? 'Ese horario choca con otra cita ya confirmada.'
            : data.error === 'same_slot'
              ? 'Elige un horario distinto al original.'
              : data.error === 'proposed_start_required'
                ? 'Indica el nuevo horario de la propuesta.'
                : data.error === 'invalid_transition'
                  ? 'Esa acción no aplica al estado actual.'
                  : data.error || 'No se pudo actualizar.',
        );
        return;
      }
      setStatus(
        'Actualizado. Aviso al cliente registrado (WhatsApp real solo en allowlist; si no, simulación). Si confirmaste, también se programaron recordatorios 24h/2h.',
      );
      setProposeFor(null);
      setProposeIso('');
      setNote('');
      await loadCitas();
    } catch {
      setError('No se pudo actualizar.');
    }
  };

  const dayStart = startOfDay(anchor);
  const weekStart = (() => {
    const weekday = (dayStart.getDay() + 6) % 7;
    return addDays(dayStart, -weekday);
  })();
  const rangeStart = calendarMode === 'day' ? dayStart : weekStart;
  const rangeEnd = addDays(rangeStart, calendarMode === 'day' ? 1 : 7);
  const weekHours = Array.from({ length: 13 }, (_, i) => i + 8); // 08–20 Caracas
  const visibleAppointments = appointments
    .filter((a) => {
      const start = new Date(a.preferredStartAt);
      if (Number.isNaN(start.getTime())) return false;
      if (!(start >= rangeStart && start < rangeEnd)) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      return true;
    })
    .slice()
    .sort(
      (a, b) =>
        new Date(a.preferredStartAt).getTime() -
        new Date(b.preferredStartAt).getTime(),
    );

  const statusFilters: Array<{ id: string; label: string }> = [
    { id: 'all', label: 'Todas' },
    { id: 'pending', label: 'Pendientes' },
    { id: 'confirmed', label: 'Confirmadas' },
    { id: 'reschedule_proposed', label: 'Reprogramación' },
    { id: 'rejected', label: 'Rechazadas' },
    { id: 'cancelled', label: 'Canceladas' },
  ];

  function caracasHour(iso: string) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Caracas',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(iso));
    return Number(parts.find((p) => p.type === 'hour')?.value || 0);
  }

  function sameCalendarDay(iso: string, day: Date) {
    const start = new Date(iso);
    return (
      start.getFullYear() === day.getFullYear() &&
      start.getMonth() === day.getMonth() &&
      start.getDate() === day.getDate()
    );
  }

  if (!ready) {
    return (
      <main className="relative min-h-[100dvh] overflow-hidden bg-[#0b1411] px-4 py-10 text-sm text-slate-300">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(52,120,90,0.22),_transparent_55%)]" />
        <p className="relative mx-auto max-w-3xl">Cargando sesión…</p>
      </main>
    );
  }

  return (
    <main className="relative min-h-[100dvh] overflow-hidden bg-[#0b1411] text-slate-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(52,120,90,0.25),_transparent_52%),radial-gradient(ellipse_at_bottom_right,_rgba(30,58,48,0.45),_transparent_45%)]" />
      <div className="relative mx-auto max-w-3xl px-4 py-6 pb-24 sm:py-8">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-xl">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#8fbfa3]">
              Spa · agenda
            </p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white">
              Citas
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Confirma, rechaza o propone otro horario. Una solicitud no es
              reserva hasta que la confirmes.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <Link
              href={`/panel/asistente${comercioId ? `?comercioId=${encodeURIComponent(comercioId)}` : ''}`}
              className="min-h-11 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-slate-200 backdrop-blur transition hover:bg-white/[0.08]"
            >
              Builder
            </Link>
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-11 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-slate-200 backdrop-blur transition hover:bg-white/[0.08]"
            >
              Salir{email ? ` · ${email}` : ''}
            </button>
          </div>
        </header>

        <label className="mb-4 block text-sm">
          <span className="mb-1.5 block text-[12px] font-medium uppercase tracking-[0.08em] text-slate-400">
            Negocio
          </span>
          <select
            className="min-h-11 w-full rounded-2xl border border-white/10 bg-[#13201a]/90 px-3 py-2 text-slate-100 outline-none ring-emerald-400/30 focus:ring-2"
            value={comercioId}
            onChange={(e) => setComercioId(e.target.value)}
          >
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre} ({s.role})
              </option>
            ))}
          </select>
        </label>

        <section className="mb-5 overflow-hidden rounded-[28px] border border-white/10 bg-[#122019]/80 p-4 shadow-[0_20px_60px_rgba(0,0,0,0.35)] backdrop-blur">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-full bg-black/25 p-1 ring-1 ring-white/10">
              <button
                type="button"
                className={`min-h-9 rounded-full px-4 text-sm font-semibold transition ${
                  calendarMode === 'day'
                    ? 'bg-[#2f6f53] text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
                onClick={() => setCalendarMode('day')}
              >
                Día
              </button>
              <button
                type="button"
                className={`min-h-9 rounded-full px-4 text-sm font-semibold transition ${
                  calendarMode === 'week'
                    ? 'bg-[#2f6f53] text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
                onClick={() => setCalendarMode('week')}
              >
                Semana
              </button>
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-lg text-slate-200 transition hover:bg-white/[0.08]"
                onClick={() =>
                  setAnchor((cur) =>
                    addDays(cur, calendarMode === 'day' ? -1 : -7),
                  )
                }
                aria-label="Anterior"
              >
                ‹
              </button>
              <span className="min-w-[10rem] text-center text-sm font-medium text-slate-100">
                {rangeLabel(calendarMode, anchor)}
              </span>
              <button
                type="button"
                className="grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-white/[0.04] text-lg text-slate-200 transition hover:bg-white/[0.08]"
                onClick={() =>
                  setAnchor((cur) =>
                    addDays(cur, calendarMode === 'day' ? 1 : 7),
                  )
                }
                aria-label="Siguiente"
              >
                ›
              </button>
              <button
                type="button"
                className="min-h-10 rounded-full border border-white/10 bg-white/[0.04] px-3 text-sm font-medium text-slate-200 transition hover:bg-white/[0.08]"
                onClick={() => setAnchor(new Date())}
              >
                Hoy
              </button>
            </div>
          </div>

          {calendarMode === 'week' ? (
            <>
              <div className="mt-4 grid grid-cols-7 gap-2">
                {Array.from({ length: 7 }).map((_, i) => {
                  const day = addDays(weekStart, i);
                  const count = appointments.filter((a) =>
                    sameCalendarDay(a.preferredStartAt, day),
                  ).length;
                  const isSelected =
                    day.getFullYear() === dayStart.getFullYear() &&
                    day.getMonth() === dayStart.getMonth() &&
                    day.getDate() === dayStart.getDate();
                  return (
                    <button
                      key={day.toISOString()}
                      type="button"
                      className={`rounded-2xl px-1 py-3 text-center transition ${
                        isSelected
                          ? 'bg-[#2f6f53] text-white shadow-lg shadow-emerald-950/40'
                          : 'bg-black/20 text-slate-300 ring-1 ring-white/5 hover:bg-white/[0.06]'
                      }`}
                      onClick={() => {
                        setAnchor(day);
                        setCalendarMode('day');
                      }}
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] opacity-80">
                        {['L', 'M', 'X', 'J', 'V', 'S', 'D'][i]}
                      </div>
                      <div className="mt-1 text-lg font-semibold tabular-nums">
                        {day.getDate()}
                      </div>
                      <div
                        className={`mt-1 text-[11px] font-medium ${
                          isSelected ? 'text-emerald-50' : 'text-[#8fbfa3]'
                        }`}
                      >
                        {count}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 overflow-x-auto rounded-2xl border border-white/10 bg-black/20">
                <div className="min-w-[640px]">
                  <div className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))] border-b border-white/10 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400">
                    <div className="px-1 py-2 text-center">Hora</div>
                    {Array.from({ length: 7 }).map((_, i) => (
                      <div key={`h-${i}`} className="px-1 py-2 text-center">
                        {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'][i]}
                      </div>
                    ))}
                  </div>
                  {weekHours.map((hour) => (
                    <div
                      key={hour}
                      className="grid grid-cols-[3rem_repeat(7,minmax(0,1fr))] border-b border-white/[0.04]"
                    >
                      <div className="px-1 py-2 text-center text-[11px] tabular-nums text-slate-500">
                        {String(hour).padStart(2, '0')}:00
                      </div>
                      {Array.from({ length: 7 }).map((_, i) => {
                        const day = addDays(weekStart, i);
                        const cell = appointments.filter((a) => {
                          if (statusFilter !== 'all' && a.status !== statusFilter) {
                            return false;
                          }
                          return (
                            sameCalendarDay(a.preferredStartAt, day) &&
                            caracasHour(a.preferredStartAt) === hour
                          );
                        });
                        return (
                          <div
                            key={`${hour}-${i}`}
                            className="min-h-[44px] border-l border-white/[0.04] px-1 py-1"
                          >
                            {cell.map((a) => (
                              <button
                                key={a.id}
                                type="button"
                                title={`${a.serviceName} · ${a.customerName}`}
                                onClick={() => {
                                  setAnchor(day);
                                  setCalendarMode('day');
                                  setStatusFilter(a.status);
                                }}
                                className={`mb-1 w-full truncate rounded-lg px-1.5 py-1 text-left text-[10px] font-semibold leading-tight ${statusTone(a.status)}`}
                              >
                                {a.customerName.split(' ')[0]}
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : null}
        </section>

        <div className="mb-4 flex flex-wrap gap-2">
          {statusFilters.map((f) => {
            const active = statusFilter === f.id;
            const count =
              f.id === 'all'
                ? appointments.filter((a) => {
                    const start = new Date(a.preferredStartAt);
                    return (
                      !Number.isNaN(start.getTime()) &&
                      start >= rangeStart &&
                      start < rangeEnd
                    );
                  }).length
                : appointments.filter((a) => {
                    const start = new Date(a.preferredStartAt);
                    return (
                      a.status === f.id &&
                      !Number.isNaN(start.getTime()) &&
                      start >= rangeStart &&
                      start < rangeEnd
                    );
                  }).length;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                  active
                    ? 'bg-[#2f6f53] text-white shadow'
                    : 'bg-white/[0.04] text-slate-300 ring-1 ring-white/10 hover:bg-white/[0.08]'
                }`}
              >
                {f.label}
                <span className="ml-1.5 tabular-nums opacity-70">{count}</span>
              </button>
            );
          })}
        </div>

        {error ? (
          <p
            className="mb-3 rounded-2xl border border-rose-400/20 bg-rose-950/40 px-3 py-2 text-sm text-rose-100"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        {status ? (
          <p
            className="mb-3 rounded-2xl border border-emerald-400/20 bg-emerald-950/35 px-3 py-2 text-sm text-emerald-100"
            role="status"
          >
            {status}
          </p>
        ) : null}

        {loading ? (
          <p className="text-sm text-slate-400">Cargando…</p>
        ) : visibleAppointments.length === 0 ? (
          <div className="rounded-[28px] border border-dashed border-white/10 bg-white/[0.02] px-5 py-10 text-center">
            <p className="text-sm text-slate-400">
              No hay citas en este {calendarMode === 'day' ? 'día' : 'rango'}.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {visibleAppointments.map((a) => (
              <li
                key={a.id}
                className="overflow-hidden rounded-[26px] border border-white/10 bg-[#13201a]/88 shadow-[0_16px_40px_rgba(0,0,0,0.28)] backdrop-blur"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold tracking-tight text-white">
                      {a.serviceName}
                    </p>
                    <p className="mt-1 text-sm text-slate-300">
                      {a.customerName}
                      {a.customerPhone ? ` · ${a.customerPhone}` : ''}
                    </p>
                    <p className="mt-2 text-sm text-[#d7e8dc]">
                      {fmt(a.preferredStartAt)}
                      {a.durationMinutes ? ` · ${a.durationMinutes} min` : null}
                    </p>
                    {a.proposedStartAt ? (
                      <p className="mt-1 text-sm text-amber-200/90">
                        Propuesta: {fmt(a.proposedStartAt)}
                      </p>
                    ) : null}
                    {a.merchantNote ? (
                      <p className="mt-1 text-xs text-slate-400">
                        Nota: {a.merchantNote}
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.08em] ${statusTone(a.status)}`}
                  >
                    {statusLabel(a.status)}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2 px-4 py-3">
                  {a.status === 'pending' ||
                  a.status === 'reschedule_proposed' ? (
                    <>
                      <button
                        type="button"
                        className="min-h-11 flex-1 rounded-2xl bg-[#2f6f53] px-3 py-2 text-sm font-semibold text-white shadow-lg shadow-emerald-950/30 sm:flex-none"
                        onClick={() => void decide(a.id, 'confirm')}
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        className="min-h-11 flex-1 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 sm:flex-none"
                        onClick={() => void decide(a.id, 'reject')}
                      >
                        Rechazar
                      </button>
                      <button
                        type="button"
                        className="min-h-11 flex-1 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-slate-200 sm:flex-none"
                        onClick={() => {
                          setProposeFor(a.id);
                          setProposeIso('');
                          setNote('');
                        }}
                      >
                        Reprogramar
                      </button>
                    </>
                  ) : null}
                  {a.status === 'pending' ||
                  a.status === 'reschedule_proposed' ||
                  a.status === 'confirmed' ? (
                    <button
                      type="button"
                      className="min-h-11 flex-1 rounded-2xl border border-rose-400/20 bg-rose-950/30 px-3 py-2 text-sm text-rose-100 sm:flex-none"
                      onClick={() => void decide(a.id, 'cancel')}
                    >
                      Cancelar
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="min-h-11 flex-1 rounded-2xl border border-white/10 bg-transparent px-3 py-2 text-sm text-slate-300 sm:flex-none"
                    onClick={() =>
                      setHistoryOpen((cur) => (cur === a.id ? null : a.id))
                    }
                  >
                    Historial
                  </button>
                </div>

                {proposeFor === a.id ? (
                  <div className="space-y-3 border-t border-white/[0.06] bg-black/20 px-4 py-4">
                    <label className="block text-xs font-medium uppercase tracking-[0.08em] text-slate-400">
                      Nuevo horario (hora de Venezuela)
                      <input
                        type="datetime-local"
                        className="mt-1.5 min-h-11 w-full rounded-2xl border border-white/10 bg-[#0d1713] px-3 py-2 text-sm text-slate-100"
                        defaultValue={utcIsoToCaracasDateTimeLocal(
                          a.preferredStartAt,
                        )}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (!v) {
                            setProposeIso('');
                            return;
                          }
                          setProposeIso(caracasDateTimeLocalToUtcIso(v) || '');
                        }}
                      />
                    </label>
                    {proposeIso ? (
                      <p className="text-sm text-[#d7e8dc]">
                        Se propondrá:{' '}
                        <span className="font-semibold">
                          {formatSpaDateTime(proposeIso)}
                        </span>
                      </p>
                    ) : (
                      <p className="text-sm text-amber-200/90">
                        Elige una hora distinta a {fmt(a.preferredStartAt)}.
                      </p>
                    )}
                    {proposeIso &&
                    isSameSpaMinute(proposeIso, a.preferredStartAt) ? (
                      <p className="text-sm text-rose-200" role="alert">
                        No puedes proponer exactamente la misma hora.
                      </p>
                    ) : null}
                    <label className="block text-xs font-medium uppercase tracking-[0.08em] text-slate-400">
                      Nota (opcional)
                      <input
                        className="mt-1.5 min-h-11 w-full rounded-2xl border border-white/10 bg-[#0d1713] px-3 py-2 text-sm text-slate-100"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={
                        !proposeIso ||
                        isSameSpaMinute(proposeIso, a.preferredStartAt)
                      }
                      className="min-h-11 w-full rounded-2xl bg-amber-600/90 px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                      onClick={() => void decide(a.id, 'propose_reschedule')}
                    >
                      Enviar propuesta (no confirma)
                    </button>
                  </div>
                ) : null}

                {historyOpen === a.id ? (
                  <div className="border-t border-white/[0.06] bg-black/20 px-4 py-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                      Historial de decisión
                    </p>
                    {(a.decisionHistory || []).length === 0 ? (
                      <p className="mt-2 text-sm text-slate-500">
                        Sin eventos guardados.
                      </p>
                    ) : (
                      <ul className="mt-3 space-y-3">
                        {(a.decisionHistory || []).map((ev, idx) => (
                          <li
                            key={`${a.id}-h-${idx}`}
                            className="rounded-2xl border border-white/5 bg-white/[0.03] px-3 py-2"
                          >
                            <span className="text-[11px] text-slate-500">
                              {fmt(ev.at)} · {actionLabel(ev.action)}
                            </span>
                            <p className="mt-0.5 text-sm text-slate-200">
                              {statusLabel(ev.fromStatus || '')} →{' '}
                              {statusLabel(ev.toStatus)}
                              {ev.note ? ` · ${ev.note}` : ''}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {notifications.length > 0 ? (
          <section className="mt-8">
            <div className="mb-3 flex items-end justify-between gap-3">
              <h2 className="text-lg font-semibold tracking-tight text-white">
                Actividad reciente
              </h2>
              <span className="text-xs font-medium text-slate-500">
                {Math.min(notifications.length, 8)}
              </span>
            </div>
            <ul className="space-y-2.5">
              {notifications.slice(0, 8).map((n) => {
                const meta = eventMeta(n.eventType);
                const body = cleanNotificationBody(n.body);
                return (
                  <li
                    key={n.id}
                    className="flex gap-3 rounded-[22px] border border-white/10 bg-[#13201a]/75 px-3.5 py-3.5 shadow-[0_12px_30px_rgba(0,0,0,0.22)] backdrop-blur"
                  >
                    <span
                      className={`mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-sm font-semibold ring-1 ${meta.tone}`}
                      aria-hidden
                    >
                      {meta.glyph}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-[14px] font-semibold tracking-tight text-white">
                          {meta.title}
                        </p>
                        <time className="text-[11.5px] text-slate-500">
                          {fmt(n.createdAt)}
                        </time>
                      </div>
                      <p className="mt-1 text-sm leading-relaxed text-slate-300">
                        {body || meta.title}
                      </p>
                      <span
                        className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${meta.tone}`}
                      >
                        {channelLabel(n.channel)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
      </div>
    </main>
  );
}
