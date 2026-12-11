'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

type CalendarMode = 'day' | 'week' | 'month';

const BG = '#F8F7FC';
const CARD = '#FFFFFF';
const INK = '#11183C';
const MUTED = '#6B6F92';
const PURPLE = '#6D28D9';
const GREEN = '#16A34A';
const ORANGE = '#F97316';
const LINE = '#E5E7EB';
const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19] as const;
const HOUR_H = 72;

const ACTIVE_STATUSES = new Set([
  'pending',
  'confirmed',
  'reschedule_proposed',
]);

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
      return 'Reprogramación';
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

function statusStyle(status: string) {
  switch (status) {
    case 'pending':
      return {
        bg: 'bg-orange-50',
        border: 'border-orange-200',
        fg: 'text-orange-700',
        chip: 'bg-[#F97316] text-white',
        glyph: '⏱',
      };
    case 'confirmed':
      return {
        bg: 'bg-emerald-50',
        border: 'border-emerald-200',
        fg: 'text-emerald-700',
        chip: 'bg-[#16A34A] text-white',
        glyph: '✓',
      };
    case 'reschedule_proposed':
      return {
        bg: 'bg-violet-50',
        border: 'border-violet-200',
        fg: 'text-violet-700',
        chip: 'bg-[#6D28D9] text-white',
        glyph: '↻',
      };
    case 'rejected':
    case 'cancelled':
      return {
        bg: 'bg-slate-100',
        border: 'border-slate-200',
        fg: 'text-slate-600',
        chip: 'bg-slate-400 text-white',
        glyph: '✕',
      };
    default:
      return {
        bg: 'bg-slate-50',
        border: 'border-slate-200',
        fg: 'text-slate-600',
        chip: 'bg-slate-500 text-white',
        glyph: '•',
      };
  }
}

function eventMeta(eventType: string) {
  const key = eventType.toLowerCase();
  if (key.includes('confirm')) {
    return { title: 'Cita confirmada', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200', glyph: '✓' };
  }
  if (key.includes('reject')) {
    return { title: 'Solicitud rechazada', tone: 'bg-rose-50 text-rose-700 ring-rose-200', glyph: '✕' };
  }
  if (key.includes('cancel')) {
    return { title: 'Cita cancelada', tone: 'bg-rose-50 text-rose-700 ring-rose-200', glyph: '⊘' };
  }
  if (key.includes('reschedule') || key.includes('propose')) {
    return { title: 'Reprogramación propuesta', tone: 'bg-violet-50 text-violet-700 ring-violet-200', glyph: '↻' };
  }
  if (key.includes('pending') || key.includes('creat') || key.includes('request')) {
    return { title: 'Nueva solicitud', tone: 'bg-emerald-50 text-emerald-700 ring-emerald-200', glyph: '✦' };
  }
  return { title: 'Actualización', tone: 'bg-slate-50 text-slate-600 ring-slate-200', glyph: '•' };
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

function caracasYmd(when: Date | string): string {
  const d = typeof when === 'string' ? new Date(when) : when;
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function caracasNowYmd() {
  return caracasYmd(new Date());
}

function caracasNowParts() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    ymd: `${map.year}-${map.month}-${map.day}`,
    hour: Number(map.hour || 0),
    minute: Number(map.minute || 0),
  };
}

function caracasYmdToLocalDate(ymd: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return new Date();
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
}

function addDaysYmd(ymd: string, n: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n, 12);
  return caracasYmd(new Date(utc));
}

function weekStartYmd(ymd: string): string {
  const d = caracasYmdToLocalDate(ymd);
  const weekday = (d.getUTCDay() + 6) % 7; // Mon=0
  return addDaysYmd(ymd, -weekday);
}

function monthStartYmd(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${m[1]}-${m[2]}-01`;
}

function addMonthsYmd(ymd: string, n: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1 + n, 1, 12);
  return caracasYmd(new Date(utc)).slice(0, 8) + '01';
}

function daysInMonthYmd(ymd: string): number {
  const m = /^(\d{4})-(\d{2})/.exec(ymd);
  if (!m) return 30;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

function rangeLabel(mode: CalendarMode, anchorYmd: string) {
  const months = [
    'ene', 'feb', 'mar', 'abr', 'may', 'jun',
    'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
  ];
  if (mode === 'day') {
    const day = caracasYmdToLocalDate(anchorYmd);
    return `${day.getUTCDate()} ${months[day.getUTCMonth()]} ${day.getUTCFullYear()}`;
  }
  if (mode === 'month') {
    const day = caracasYmdToLocalDate(monthStartYmd(anchorYmd));
    return `${months[day.getUTCMonth()]} ${day.getUTCFullYear()}`;
  }
  const start = caracasYmdToLocalDate(weekStartYmd(anchorYmd));
  const end = caracasYmdToLocalDate(addDaysYmd(weekStartYmd(anchorYmd), 6));
  if (start.getUTCMonth() === end.getUTCMonth()) {
    return `${start.getUTCDate()}–${end.getUTCDate()} ${months[end.getUTCMonth()]} ${end.getUTCFullYear()}`;
  }
  return `${start.getUTCDate()} ${months[start.getUTCMonth()]} – ${end.getUTCDate()} ${months[end.getUTCMonth()]} ${end.getUTCFullYear()}`;
}

function caracasWallTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('es-VE', {
    timeZone: 'America/Caracas',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function durationLabel(a: Appointment): string | null {
  if (a.durationMinutes && a.durationMinutes > 0) {
    return `${a.durationMinutes} min`;
  }
  if (a.preferredEndAt) {
    const ms =
      new Date(a.preferredEndAt).getTime() -
      new Date(a.preferredStartAt).getTime();
    if (Number.isFinite(ms) && ms > 0) {
      return `${Math.round(ms / 60_000)} min`;
    }
  }
  return null;
}

function isActiveStatus(status: string) {
  return ACTIVE_STATUSES.has(status);
}

function caracasHour(iso: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Caracas',
    hour: '2-digit',
    hourCycle: 'h23',
    hour12: false,
  }).formatToParts(new Date(iso));
  return Number(parts.find((p) => p.type === 'hour')?.value || 0);
}

const STATUS_FILTERS: Array<{ id: string; label: string; color: string }> = [
  { id: 'all', label: 'Todas', color: '#166534' },
  { id: 'pending', label: 'Pendientes', color: ORANGE },
  { id: 'confirmed', label: 'Confirmadas', color: GREEN },
  { id: 'reschedule_proposed', label: 'Reprogramación', color: PURPLE },
  { id: 'rejected', label: 'Rechazadas', color: '#9CA3AF' },
  { id: 'cancelled', label: 'Canceladas', color: '#D1D5DB' },
];

export function CitasPanelClient() {
  const { token, ready, email, signOut } = usePanelSession();
  const searchParams = useSearchParams();
  const queryComercioId = (searchParams.get('comercioId') || '').trim();
  const queryAppointmentId = (searchParams.get('appointmentId') || '').trim();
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
  const [calendarMode, setCalendarMode] = useState<CalendarMode>('week');
  const [anchorYmd, setAnchorYmd] = useState(() => caracasNowYmd());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [nowTick, setNowTick] = useState(0);
  const deepLinkHandledRef = useRef<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick((n) => n + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);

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
        'Actualizado. Aviso al cliente registrado (WhatsApp real solo con Wasender + allowlist). Si confirmaste, se programó el recordatorio por defecto (30 min antes; más solo si el spa lo configuró).',
      );
      setProposeFor(null);
      setProposeIso('');
      setNote('');
      await loadCitas();
    } catch {
      setError('No se pudo actualizar.');
    }
  };

  const weekStart = weekStartYmd(anchorYmd);
  const monthStart = monthStartYmd(anchorYmd);

  const rangeYmds = useMemo(() => {
    if (calendarMode === 'day') return [anchorYmd];
    if (calendarMode === 'week') {
      return Array.from({ length: 7 }, (_, i) => addDaysYmd(weekStart, i));
    }
    const dim = daysInMonthYmd(monthStart);
    return Array.from({ length: dim }, (_, i) => addDaysYmd(monthStart, i));
  }, [anchorYmd, calendarMode, monthStart, weekStart]);

  const inRange = (a: Appointment) => {
    const ymd = caracasYmd(a.preferredStartAt);
    return rangeYmds.includes(ymd);
  };

  const matchesFilter = (a: Appointment) => {
    if (statusFilter === 'all') return true;
    return a.status === statusFilter;
  };

  const calendarAppointments = appointments.filter(
    (a) => inRange(a) && isActiveStatus(a.status),
  );

  const visibleAppointments = appointments
    .filter((a) => inRange(a) && matchesFilter(a))
    .slice()
    .sort(
      (a, b) =>
        new Date(a.preferredStartAt).getTime() -
        new Date(b.preferredStartAt).getTime(),
    );

  const countForFilter = (id: string) =>
    appointments.filter((a) => {
      if (!inRange(a)) return false;
      if (id === 'all') return true;
      return a.status === id;
    }).length;

  function selectAppointment(a: Appointment) {
    setSelectedId(a.id);
    setHistoryOpen(a.id);
    setAnchorYmd(caracasYmd(a.preferredStartAt));
    requestAnimationFrame(() => {
      document
        .getElementById(`cita-${a.id}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  useEffect(() => {
    if (!queryAppointmentId || loading || appointments.length === 0) return;
    if (deepLinkHandledRef.current === queryAppointmentId) return;
    const target = appointments.find((a) => a.id === queryAppointmentId);
    if (!target) return;
    deepLinkHandledRef.current = queryAppointmentId;
    setStatusFilter('all');
    selectAppointment(target);
    // Deep-link open once per appointmentId from WhatsApp / email.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selectAppointment is stable enough per render
  }, [appointments, loading, queryAppointmentId]);

  function shift(delta: number) {
    if (calendarMode === 'day') setAnchorYmd((cur) => addDaysYmd(cur, delta));
    else if (calendarMode === 'week')
      setAnchorYmd((cur) => addDaysYmd(cur, delta * 7));
    else setAnchorYmd((cur) => addMonthsYmd(monthStartYmd(cur), delta));
  }

  function eventChip(a: Appointment, compact: boolean) {
    const style = statusStyle(a.status);
    const dur = durationLabel(a);
    return (
      <button
        key={a.id}
        type="button"
        title={`${caracasWallTime(a.preferredStartAt)} · ${a.serviceName} · ${a.customerName}${dur ? ` · ${dur}` : ''}`}
        onClick={() => selectAppointment(a)}
        className={`mb-1 w-full rounded-[10px] border px-2 py-1.5 text-left leading-tight transition ${style.bg} ${style.border} ${
          selectedId === a.id ? 'ring-2 ring-[#6D28D9]/50' : ''
        }`}
      >
        <span className={`block truncate text-[10.5px] font-bold tabular-nums ${style.fg}`}>
          {caracasWallTime(a.preferredStartAt)}
          {dur ? ` · ${dur}` : ''}
        </span>
        <span className="block truncate text-[11px] font-semibold" style={{ color: INK }}>
          {a.serviceName}
        </span>
        {!compact ? (
          <span className="mt-0.5 block truncate text-[10px]" style={{ color: MUTED }}>
            {a.customerName}
          </span>
        ) : null}
        <span className={`mt-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${style.chip}`}>
          <span aria-hidden>{style.glyph}</span>
          {statusLabel(a.status)}
        </span>
      </button>
    );
  }

  const now = caracasNowParts();
  void nowTick;
  const timelineDays =
    calendarMode === 'day'
      ? [anchorYmd]
      : calendarMode === 'week'
        ? rangeYmds
        : [];
  const showNowLine =
    timelineDays.includes(now.ymd) &&
    now.hour >= HOURS[0] &&
    now.hour <= HOURS[HOURS.length - 1];
  const nowTop =
    (now.hour - HOURS[0]) * HOUR_H + (now.minute / 60) * HOUR_H;

  if (!ready) {
    return (
      <main className="min-h-[100dvh] px-4 py-10 text-sm" style={{ background: BG, color: MUTED }}>
        <p className="mx-auto max-w-[1400px]">Cargando sesión…</p>
      </main>
    );
  }

  return (
    <main className="min-h-[100dvh] overflow-x-hidden" style={{ background: BG, color: INK }}>
      <div className="mx-auto max-w-[1400px] px-4 py-6 pb-24 sm:px-6 lg:px-8">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: PURPLE }}>
              Spa <span style={{ color: MUTED }}>›</span>{' '}
              <span style={{ color: MUTED }}>Agenda</span>
            </p>
            <h1 className="mt-1 text-[30px] font-bold leading-tight tracking-tight" style={{ color: INK }}>
              Citas
            </h1>
            <p className="mt-2 text-[13.5px] leading-relaxed" style={{ color: MUTED }}>
              Confirma, rechaza o propone otro horario. Una solicitud no es
              reserva hasta que la confirmes.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <Link
              href={`/panel/asistente${comercioId ? `?comercioId=${encodeURIComponent(comercioId)}` : ''}`}
              className="min-h-11 rounded-full border px-4 py-2 transition hover:bg-white"
              style={{ borderColor: LINE, color: INK, background: CARD }}
            >
              Builder
            </Link>
            <button
              type="button"
              onClick={() => void signOut()}
              className="min-h-11 rounded-full border px-4 py-2 transition hover:bg-white"
              style={{ borderColor: LINE, color: INK, background: CARD }}
            >
              Salir{email ? ` · ${email}` : ''}
            </button>
          </div>
        </header>

        <label className="mb-4 block text-sm">
          <span
            className="mb-1.5 block text-[12px] font-medium uppercase tracking-[0.08em]"
            style={{ color: MUTED }}
          >
            Negocio
          </span>
          <select
            className="min-h-11 w-full rounded-2xl border px-3 py-2 outline-none ring-[#6D28D9]/40 focus:ring-2"
            style={{
              borderColor: LINE,
              background: CARD,
              color: INK,
            }}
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

        {/* Toolbar */}
        <section
          className="mb-3 rounded-[20px] border p-3 shadow-[0_8px_18px_rgba(17,24,60,0.04)]"
          style={{ background: CARD, borderColor: LINE }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-full p-1" style={{ background: '#F3F4F6' }}>
              {(
                [
                  ['day', 'Día'],
                  ['week', 'Semana'],
                  ['month', 'Mes'],
                ] as const
              ).map(([id, label]) => {
                const selected = calendarMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className="min-h-9 rounded-full px-4 text-sm font-semibold transition"
                    style={{
                      background: selected ? GREEN : 'transparent',
                      color: selected ? '#fff' : MUTED,
                    }}
                    onClick={() => setCalendarMode(id)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                className="grid h-9 w-9 place-items-center rounded-full text-lg transition hover:opacity-80"
                style={{ background: '#F3F4F6', color: INK }}
                onClick={() => shift(-1)}
                aria-label="Anterior"
              >
                ‹
              </button>
              <span className="min-w-[10.5rem] text-center text-sm font-semibold" style={{ color: INK }}>
                {rangeLabel(calendarMode, anchorYmd)}
              </span>
              <button
                type="button"
                className="grid h-9 w-9 place-items-center rounded-full text-lg transition hover:opacity-80"
                style={{ background: '#F3F4F6', color: INK }}
                onClick={() => shift(1)}
                aria-label="Siguiente"
              >
                ›
              </button>
              <button
                type="button"
                className="min-h-9 rounded-full border px-3 text-sm font-bold transition hover:bg-slate-50"
                style={{ borderColor: LINE, color: INK, background: CARD }}
                onClick={() => setAnchorYmd(caracasNowYmd())}
              >
                Hoy
              </button>
            </div>
          </div>
        </section>

        {/* Status filters */}
        <div className="mb-4 flex flex-wrap gap-2">
          {STATUS_FILTERS.map((f) => {
            const active = statusFilter === f.id;
            const count = countForFilter(f.id);
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setStatusFilter(f.id)}
                className="rounded-full border px-3.5 py-2 text-[12.5px] font-semibold transition"
                style={{
                  background: active ? f.color : CARD,
                  borderColor: active ? f.color : `${f.color}59`,
                  color: active ? '#fff' : f.color,
                }}
              >
                {f.label} {count}
              </button>
            );
          })}
        </div>

        {error ? (
          <p
            className="mb-3 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700"
            role="alert"
          >
            {error}
          </p>
        ) : null}
        {status ? (
          <p
            className="mb-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
            role="status"
          >
            {status}
          </p>
        ) : null}

        {/* Calendar */}
        {calendarMode === 'month' ? (
          <section
            className="mb-3 overflow-hidden rounded-3xl border shadow-[0_8px_20px_rgba(17,24,60,0.04)]"
            style={{ background: CARD, borderColor: LINE }}
          >
            <div className="grid grid-cols-7 border-b text-center text-[11px] font-bold uppercase tracking-[0.08em]" style={{ borderColor: LINE, color: MUTED }}>
              {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => (
                <div key={d} className="px-1 py-3">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {(() => {
                const start = caracasYmdToLocalDate(monthStart);
                const pad = (start.getUTCDay() + 6) % 7;
                const cells: Array<string | null> = [
                  ...Array.from({ length: pad }, () => null),
                  ...rangeYmds,
                ];
                while (cells.length % 7 !== 0) cells.push(null);
                return cells.map((ymd, idx) => {
                  if (!ymd) {
                    return (
                      <div
                        key={`e-${idx}`}
                        className="min-h-[88px] border-b border-r"
                        style={{ borderColor: LINE, background: '#FAFAFB' }}
                      />
                    );
                  }
                  const day = caracasYmdToLocalDate(ymd);
                  const isToday = ymd === now.ymd;
                  const dayAppts = calendarAppointments.filter(
                    (a) => caracasYmd(a.preferredStartAt) === ymd,
                  );
                  return (
                    <button
                      key={ymd}
                      type="button"
                      className="min-h-[88px] border-b border-r p-2 text-left transition hover:bg-violet-50/40"
                      style={{ borderColor: LINE }}
                      onClick={() => {
                        setAnchorYmd(ymd);
                        setCalendarMode('day');
                      }}
                    >
                      <span
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold"
                        style={{
                          background: isToday ? PURPLE : 'transparent',
                          color: isToday ? '#fff' : INK,
                        }}
                      >
                        {day.getUTCDate()}
                      </span>
                      <div className="mt-1 space-y-1">
                        {dayAppts.slice(0, 2).map((a) => {
                          const s = statusStyle(a.status);
                          return (
                            <div
                              key={a.id}
                              className={`truncate rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${s.bg} ${s.border} ${s.fg}`}
                            >
                              {caracasWallTime(a.preferredStartAt)} {a.serviceName}
                            </div>
                          );
                        })}
                        {dayAppts.length > 2 ? (
                          <div className="text-[10px] font-medium" style={{ color: MUTED }}>
                            +{dayAppts.length - 2} más
                          </div>
                        ) : null}
                      </div>
                    </button>
                  );
                });
              })()}
            </div>
          </section>
        ) : (
          <section
            className="mb-3 overflow-hidden rounded-3xl border shadow-[0_8px_20px_rgba(17,24,60,0.04)]"
            style={{ background: CARD, borderColor: LINE }}
          >
            <div className="overflow-x-auto">
              <div
                className="min-w-[720px]"
                style={{
                  display: 'grid',
                  gridTemplateColumns: `56px repeat(${timelineDays.length}, minmax(${calendarMode === 'day' ? 220 : 118}px, 1fr))`,
                }}
              >
                {/* Day headers */}
                <div className="border-b" style={{ borderColor: LINE }} />
                {timelineDays.map((ymd) => {
                  const day = caracasYmdToLocalDate(ymd);
                  const isToday = ymd === now.ymd;
                  const labels = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];
                  return (
                    <button
                      key={`h-${ymd}`}
                      type="button"
                      className="m-2 rounded-[14px] border px-1 py-2.5 text-center transition"
                      style={{
                        borderColor: isToday ? PURPLE : LINE,
                        background: isToday ? PURPLE : '#F9FAFB',
                        color: isToday ? '#fff' : INK,
                      }}
                      onClick={() => {
                        setAnchorYmd(ymd);
                        setCalendarMode('day');
                      }}
                    >
                      <div
                        className="text-[11px] font-bold uppercase tracking-[0.06em]"
                        style={{ color: isToday ? 'rgba(255,255,255,0.85)' : MUTED }}
                      >
                        {labels[(day.getUTCDay() + 6) % 7]}
                      </div>
                      <div className="text-lg font-bold tabular-nums">{day.getUTCDate()}</div>
                    </button>
                  );
                })}
              </div>

              <div className="relative min-w-[720px]">
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: `56px repeat(${timelineDays.length}, minmax(${calendarMode === 'day' ? 220 : 118}px, 1fr))`,
                  }}
                >
                  {HOURS.map((hour) => (
                    <div key={`row-${hour}`} className="contents">
                      <div
                        className="border-t px-1.5 pt-1.5 text-[11px] font-semibold tabular-nums"
                        style={{
                          borderColor: `${LINE}B3`,
                          color: MUTED,
                          height: HOUR_H,
                        }}
                      >
                        {String(hour).padStart(2, '0')}:00
                      </div>
                      {timelineDays.map((ymd) => {
                        const cell = calendarAppointments.filter(
                          (a) =>
                            caracasYmd(a.preferredStartAt) === ymd &&
                            caracasHour(a.preferredStartAt) === hour,
                        );
                        return (
                          <div
                            key={`${hour}-${ymd}`}
                            className="border-l border-t px-1 py-1"
                            style={{
                              borderColor: LINE,
                              height: HOUR_H,
                              overflow: 'hidden',
                            }}
                          >
                            {cell.map((a) =>
                              eventChip(a, calendarMode === 'week'),
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>

                {showNowLine ? (
                  <div
                    className="pointer-events-none absolute left-12 right-0 z-10 flex items-center"
                    style={{ top: nowTop }}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ background: PURPLE }}
                    />
                    <span className="h-0.5 flex-1" style={{ background: PURPLE }} />
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        )}

        {/* Legend */}
        <div className="mb-5 flex flex-wrap items-center justify-end gap-4 text-[12px]" style={{ color: MUTED }}>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: GREEN }} />
            Confirmada
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: ORANGE }} />
            Pendiente
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: PURPLE }} />
            Reprogramación
          </span>
        </div>

        {loading ? (
          <p className="text-sm" style={{ color: MUTED }}>
            Cargando…
          </p>
        ) : visibleAppointments.length === 0 ? (
          <div
            className="rounded-[28px] border border-dashed px-5 py-10 text-center"
            style={{ borderColor: LINE, background: CARD }}
          >
            <p className="text-sm" style={{ color: MUTED }}>
              No hay citas en este{' '}
              {calendarMode === 'day'
                ? 'día'
                : calendarMode === 'month'
                  ? 'mes'
                  : 'rango'}
              .
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {visibleAppointments.map((a) => {
              const style = statusStyle(a.status);
              return (
                <li
                  key={a.id}
                  id={`cita-${a.id}`}
                  className={`overflow-hidden rounded-[24px] border bg-white shadow-[0_8px_20px_rgba(17,24,60,0.04)] ${
                    selectedId === a.id ? 'ring-2 ring-[#6D28D9]/35' : ''
                  }`}
                  style={{ borderColor: selectedId === a.id ? PURPLE : LINE }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-4" style={{ borderColor: LINE }}>
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold tracking-tight" style={{ color: INK }}>
                        {a.serviceName}
                      </p>
                      <p className="mt-1 text-sm" style={{ color: MUTED }}>
                        {a.customerName}
                        {a.customerPhone ? ` · ${a.customerPhone}` : ''}
                      </p>
                      <p className="mt-2 text-sm font-semibold" style={{ color: PURPLE }}>
                        {fmt(a.preferredStartAt)}
                        {a.durationMinutes ? ` · ${a.durationMinutes} min` : null}
                      </p>
                      {a.proposedStartAt ? (
                        <p className="mt-1 text-sm text-amber-700">
                          Propuesta: {fmt(a.proposedStartAt)}
                        </p>
                      ) : null}
                      {a.merchantNote ? (
                        <p className="mt-1 text-xs" style={{ color: MUTED }}>
                          Nota: {a.merchantNote}
                        </p>
                      ) : null}
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${style.chip}`}
                    >
                      <span aria-hidden>{style.glyph}</span>
                      {statusLabel(a.status)}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2 px-4 py-3">
                    {a.status === 'pending' || a.status === 'reschedule_proposed' ? (
                      <>
                        <button
                          type="button"
                          className="min-h-11 flex-1 rounded-2xl px-3 py-2 text-sm font-semibold text-white sm:flex-none"
                          style={{ background: GREEN }}
                          onClick={() => void decide(a.id, 'confirm')}
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          className="min-h-11 flex-1 rounded-2xl border px-3 py-2 text-sm sm:flex-none"
                          style={{ borderColor: LINE, color: INK, background: CARD }}
                          onClick={() => void decide(a.id, 'reject')}
                        >
                          Rechazar
                        </button>
                        <button
                          type="button"
                          className="min-h-11 flex-1 rounded-2xl border px-3 py-2 text-sm sm:flex-none"
                          style={{ borderColor: LINE, color: INK, background: CARD }}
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
                        className="min-h-11 flex-1 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 sm:flex-none"
                        onClick={() => void decide(a.id, 'cancel')}
                      >
                        Cancelar
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="min-h-11 flex-1 rounded-2xl border px-3 py-2 text-sm sm:flex-none"
                      style={{ borderColor: LINE, color: MUTED, background: 'transparent' }}
                      onClick={() =>
                        setHistoryOpen((cur) => (cur === a.id ? null : a.id))
                      }
                    >
                      Historial
                    </button>
                  </div>

                  {proposeFor === a.id ? (
                    <div className="space-y-3 border-t px-4 py-4" style={{ borderColor: LINE, background: '#F9FAFB' }}>
                      <label className="block text-xs font-medium uppercase tracking-[0.08em]" style={{ color: MUTED }}>
                        Nuevo horario (hora de Venezuela)
                        <input
                          type="datetime-local"
                          className="mt-1.5 min-h-11 w-full rounded-2xl border px-3 py-2 text-sm"
                          style={{ borderColor: LINE, background: CARD, color: INK }}
                          defaultValue={utcIsoToCaracasDateTimeLocal(a.preferredStartAt)}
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
                        <p className="text-sm" style={{ color: INK }}>
                          Se propondrá:{' '}
                          <span className="font-semibold">{formatSpaDateTime(proposeIso)}</span>
                        </p>
                      ) : (
                        <p className="text-sm text-amber-700">
                          Elige una hora distinta a {fmt(a.preferredStartAt)}.
                        </p>
                      )}
                      {proposeIso && isSameSpaMinute(proposeIso, a.preferredStartAt) ? (
                        <p className="text-sm text-rose-600" role="alert">
                          No puedes proponer exactamente la misma hora.
                        </p>
                      ) : null}
                      <label className="block text-xs font-medium uppercase tracking-[0.08em]" style={{ color: MUTED }}>
                        Nota (opcional)
                        <input
                          className="mt-1.5 min-h-11 w-full rounded-2xl border px-3 py-2 text-sm"
                          style={{ borderColor: LINE, background: CARD, color: INK }}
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
                        className="min-h-11 w-full rounded-2xl px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                        style={{ background: ORANGE }}
                        onClick={() => void decide(a.id, 'propose_reschedule')}
                      >
                        Enviar propuesta (no confirma)
                      </button>
                    </div>
                  ) : null}

                  {historyOpen === a.id ? (
                    <div className="border-t px-4 py-4" style={{ borderColor: LINE, background: '#F9FAFB' }}>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: MUTED }}>
                        Historial de decisión
                      </p>
                      {(a.decisionHistory || []).length === 0 ? (
                        <p className="mt-2 text-sm" style={{ color: MUTED }}>
                          Sin eventos guardados.
                        </p>
                      ) : (
                        <ul className="mt-3 space-y-3">
                          {(a.decisionHistory || []).map((ev, idx) => (
                            <li
                              key={`${a.id}-h-${idx}`}
                              className="rounded-2xl border bg-white px-3 py-2"
                              style={{ borderColor: LINE }}
                            >
                              <span className="text-[11px]" style={{ color: MUTED }}>
                                {fmt(ev.at)} · {actionLabel(ev.action)}
                              </span>
                              <p className="mt-0.5 text-sm" style={{ color: INK }}>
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
              );
            })}
          </ul>
        )}

        {notifications.length > 0 ? (
          <section className="mt-8">
            <div className="mb-3 flex items-end justify-between gap-3">
              <h2 className="text-lg font-semibold tracking-tight" style={{ color: INK }}>
                Actividad reciente
              </h2>
              <span className="text-xs font-medium" style={{ color: MUTED }}>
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
                    className="flex gap-3 rounded-[22px] border bg-white px-3.5 py-3.5 shadow-[0_8px_18px_rgba(17,24,60,0.04)]"
                    style={{ borderColor: LINE }}
                  >
                    <span
                      className={`mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-sm font-semibold ring-1 ${meta.tone}`}
                      aria-hidden
                    >
                      {meta.glyph}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-[14px] font-semibold tracking-tight" style={{ color: INK }}>
                          {meta.title}
                        </p>
                        <time className="text-[11.5px]" style={{ color: MUTED }}>
                          {fmt(n.createdAt)}
                        </time>
                      </div>
                      <p className="mt-1 text-sm leading-relaxed" style={{ color: MUTED }}>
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
