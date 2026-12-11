'use client';

import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import PhoneInput, {
  isValidPhoneNumber,
  parsePhoneNumber,
  type Country,
} from 'react-phone-number-input';

import {
  buildAppointmentFieldPrompt,
  caracasCalendarParts,
  formatSpaWallTimeAmPm,
  type SpaAppointmentFieldPrompt,
} from '../../../../api/chat/_lib/spa-appointments';

function toPhoneE164(raw: string | null | undefined): string {
  const t = String(raw || '').trim();
  if (!t) return '';
  try {
    const parsed = parsePhoneNumber(t, 'VE');
    if (parsed?.number) return parsed.number;
  } catch {
    /* fall through */
  }
  const digits = t.replace(/\D/g, '');
  if (/^0\d{10}$/.test(digits)) return `+58${digits.slice(1)}`;
  if (/^4\d{9}$/.test(digits) || /^2\d{9}$/.test(digits)) return `+58${digits}`;
  if (/^58\d{10}$/.test(digits)) return `+${digits}`;
  if (t.startsWith('+') && digits.length >= 10) return `+${digits}`;
  return t;
}

function addDays(ymd: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
  const d = new Date(utc);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export type AppointmentFieldPick = {
  kind: SpaAppointmentFieldPrompt['kind'];
  /** Canonical value (YYYY-MM-DD, HH:mm, name, phone). */
  value: string;
  /** Natural Spanish line sent as the user message. */
  displayText: string;
};

export type AppointmentFieldDraft = {
  date?: string | null;
  time?: string | null;
  name?: string | null;
  phone?: string | null;
  serviceName?: string | null;
  serviceProductId?: string | null;
};

type Props = {
  prompts: SpaAppointmentFieldPrompt[];
  /** Needed to load day slots (hours + busy + past). */
  comercioId?: string | null;
  /** Prefill known identity (e.g. reschedule keeps name/phone). */
  initialDraft?: AppointmentFieldDraft | null;
  disabled?: boolean;
  /**
   * Fired when the stepper finishes. Return `false` to keep the form
   * visible after a failed submit (do not hide/reset).
   */
  onComplete: (payload: {
    draft: AppointmentFieldDraft;
    displayText: string;
  }) => void | boolean | Promise<void | boolean>;
};

const WEEKDAYS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

function monthLabel(ymd: string): string {
  const [y, m] = ymd.split('-').map(Number);
  const d = new Date(Date.UTC(y!, (m || 1) - 1, 1));
  return d.toLocaleDateString('es-VE', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function buildMonthCells(viewYmd: string): Array<{ ymd: string | null; day: number | null }> {
  const [y, m] = viewYmd.split('-').map(Number);
  const first = new Date(Date.UTC(y!, (m || 1) - 1, 1));
  const jsDay = first.getUTCDay();
  const mondayIndex = (jsDay + 6) % 7;
  const daysInMonth = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  const cells: Array<{ ymd: string | null; day: number | null }> = [];
  for (let i = 0; i < mondayIndex; i += 1) cells.push({ ymd: null, day: null });
  for (let day = 1; day <= daysInMonth; day += 1) {
    const ymd = `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push({ ymd, day });
  }
  while (cells.length % 7 !== 0) cells.push({ ymd: null, day: null });
  return cells;
}

function formatDateHuman(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, (m || 1) - 1, d || 1));
  return dt.toLocaleDateString('es-VE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
}

function packDisplayText(draft: AppointmentFieldDraft): string {
  const parts: string[] = [];
  const today = caracasCalendarParts().ymd;
  const timeLabel = draft.time ? formatSpaWallTimeAmPm(draft.time) : '';
  if (draft.date && draft.time) {
    const when =
      draft.date === today
        ? `hoy a las ${timeLabel}`
        : draft.date === addDays(today, 1)
          ? `mañana a las ${timeLabel}`
          : `el ${formatDateHuman(draft.date)} a las ${timeLabel}`;
    parts.push(when);
  } else if (draft.date) {
    parts.push(
      draft.date === today
        ? 'hoy'
        : draft.date === addDays(today, 1)
          ? 'mañana'
          : `el ${formatDateHuman(draft.date)}`,
    );
  } else if (draft.time) {
    parts.push(`a las ${timeLabel}`);
  }
  if (draft.name) parts.push(`me llamo ${draft.name}`);
  if (draft.phone) parts.push(`mi teléfono es ${draft.phone}`);
  const svc = draft.serviceName ? ` para ${draft.serviceName}` : '';
  if (parts.length === 0) return `Quiero solicitar una cita${svc}`;
  return `Quiero solicitar una cita${svc}: ${parts.join(', ')}`;
}

function Shell({
  step,
  total,
  icon,
  title,
  children,
  onBack,
  disabled,
}: {
  step: number;
  total: number;
  icon: ReactNode;
  title: string;
  children: ReactNode;
  onBack?: () => void;
  disabled?: boolean;
}) {
  const canGoBack = Boolean(onBack) && step > 1;
  return (
    <div
      className="mt-2 w-full max-w-[min(92%,22rem)] overflow-hidden rounded-xl border border-[var(--chat-card-border)] bg-[var(--chat-card)] shadow-sm"
      data-chat-appointment-field="1"
      data-chat-appt-step={`${step}/${total}`}
    >
      <div className="flex items-center gap-2 px-3 pt-2.5">
        {canGoBack ? (
          <button
            type="button"
            aria-label="Paso anterior"
            disabled={disabled}
            onClick={onBack}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--chat-text-muted)] hover:bg-[color-mix(in_srgb,var(--chat-text)_8%,transparent)] disabled:opacity-40"
            data-chat-appt-back="1"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={2.2} />
          </button>
        ) : null}
        <div className={`flex min-w-0 flex-1 gap-1 ${canGoBack ? '' : 'px-0.5'}`} aria-hidden>
          {Array.from({ length: total }, (_, i) => (
            <span
              key={i}
              className={`h-[3px] flex-1 rounded-full ${
                i < step
                  ? 'bg-[var(--chat-send)]'
                  : 'bg-[var(--chat-card-border)]'
              }`}
            />
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 px-3.5 pt-1.5">
        <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--chat-text-muted)]">
          Paso {step} de {total}
        </p>
        {canGoBack ? (
          <button
            type="button"
            disabled={disabled}
            onClick={onBack}
            className="text-[12px] font-semibold text-[var(--chat-send)] disabled:opacity-40"
            data-chat-appt-back-label="1"
          >
            Atrás
          </button>
        ) : null}
      </div>
      <div className="flex items-center gap-2.5 border-b border-[var(--chat-card-border)] px-3.5 py-2">
        <span className="grid h-8 w-8 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--chat-send)_18%,transparent)] text-[var(--chat-send)]">
          {icon}
        </span>
        <p className="text-[13.5px] font-semibold text-[var(--chat-text)]">{title}</p>
      </div>
      <div className="px-3 py-2.5">{children}</div>
    </div>
  );
}

function DateStep({
  prompt,
  step,
  total,
  disabled,
  onChoose,
  onBack,
}: {
  prompt: SpaAppointmentFieldPrompt;
  step: number;
  total: number;
  disabled?: boolean;
  onChoose: (ymd: string) => void;
  onBack?: () => void;
}) {
  const today = caracasCalendarParts().ymd;
  const [viewMonth, setViewMonth] = useState(() => `${today.slice(0, 7)}-01`);
  const cells = useMemo(() => buildMonthCells(viewMonth), [viewMonth]);

  const shiftMonth = (delta: number) => {
    const [y, m] = viewMonth.split('-').map(Number);
    const next = new Date(Date.UTC(y!, (m || 1) - 1 + delta, 1));
    setViewMonth(
      `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-01`,
    );
  };

  return (
    <Shell
      step={step}
      total={total}
      icon={<CalendarDays className="h-4 w-4" strokeWidth={2} />}
      title={prompt.label}
      onBack={onBack}
      disabled={disabled}
    >
      <div className="mb-2 flex gap-1.5" data-chat-appt-date-quick="1">
        {[
          { ymd: today, label: 'Hoy' },
          { ymd: addDays(today, 1), label: 'Mañana' },
        ].map((chip) => (
          <button
            key={chip.ymd}
            type="button"
            disabled={disabled}
            onClick={() => onChoose(chip.ymd)}
            className="rounded-full bg-[color-mix(in_srgb,var(--chat-text)_10%,transparent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--chat-text)] active:opacity-80 disabled:opacity-40"
          >
            {chip.label}
          </button>
        ))}
      </div>
      <div className="mb-1.5 flex items-center justify-between px-0.5">
        <button
          type="button"
          aria-label="Mes anterior"
          onClick={() => shiftMonth(-1)}
          className="grid h-8 w-8 place-items-center rounded-full text-[var(--chat-text-muted)] hover:bg-[color-mix(in_srgb,var(--chat-text)_8%,transparent)]"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-[12.5px] font-semibold capitalize text-[var(--chat-text)]">
          {monthLabel(viewMonth)}
        </span>
        <button
          type="button"
          aria-label="Mes siguiente"
          onClick={() => shiftMonth(1)}
          className="grid h-8 w-8 place-items-center rounded-full text-[var(--chat-text-muted)] hover:bg-[color-mix(in_srgb,var(--chat-text)_8%,transparent)]"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center" data-chat-appt-calendar="1">
        {WEEKDAYS.map((d) => (
          <span
            key={d}
            className="py-1 text-[10px] font-semibold text-[var(--chat-text-muted)]"
          >
            {d}
          </span>
        ))}
        {cells.map((cell, i) => {
          const disabledDay = !cell.ymd || cell.ymd < today || disabled;
          const isToday = cell.ymd === today;
          return (
            <button
              key={`${cell.ymd || 'x'}-${i}`}
              type="button"
              disabled={disabledDay}
              onClick={() => cell.ymd && onChoose(cell.ymd)}
              className={[
                'grid h-9 place-items-center rounded-full text-[12.5px] tabular-nums',
                disabledDay
                  ? 'text-[var(--chat-text-muted)] opacity-40'
                  : isToday
                    ? 'bg-[var(--chat-send)] font-semibold text-[var(--chat-send-fg)]'
                    : 'font-medium text-[var(--chat-text)] hover:bg-[color-mix(in_srgb,var(--chat-text)_8%,transparent)] active:scale-95',
              ].join(' ')}
            >
              {cell.day || ''}
            </button>
          );
        })}
      </div>
    </Shell>
  );
}

function normalizeWallTime(raw: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw || '').trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return null;
  if (!Number.isFinite(minute) || minute < 0 || minute > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function TimeStep({
  prompt,
  dateHint,
  selectedTime,
  comercioId,
  serviceProductId,
  step,
  total,
  disabled,
  onChoose,
  onBack,
}: {
  prompt: SpaAppointmentFieldPrompt;
  dateHint: string | null;
  /** Previously chosen HH:mm — highlighted when returning to this step. */
  selectedTime?: string | null;
  comercioId?: string | null;
  /** Fallback when the time prompt itself omitted product id. */
  serviceProductId?: string | null;
  step: number;
  total: number;
  disabled?: boolean;
  onChoose: (slot: string) => void;
  onBack?: () => void;
}) {
  const productId = (
    prompt.serviceProductId ||
    serviceProductId ||
    ''
  ).trim();
  const [slots, setSlots] = useState<string[] | null>(null);
  const [loadState, setLoadState] = useState<
    'idle' | 'loading' | 'ok' | 'none' | 'closed' | 'error'
  >('idle');
  const [retryTick, setRetryTick] = useState(0);

  const serviceName = (prompt.serviceName || '').trim();

  useEffect(() => {
    let cancelled = false;
    const day = (dateHint || '').trim();
    if (!day || !comercioId || (!productId && !serviceName)) {
      setSlots([]);
      setLoadState('error');
      return;
    }
    setLoadState('loading');
    setSlots(null);
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 20_000);
    void (async () => {
      try {
        const qs = new URLSearchParams({ date: day });
        if (productId) qs.set('productId', productId);
        if (serviceName) qs.set('serviceName', serviceName);
        const res = await fetch(
          `/api/chat/${encodeURIComponent(comercioId)}/availability?${qs.toString()}`,
          { signal: ctrl.signal },
        );
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          state?: string;
          slots?: Array<{ wallTime?: string }>;
        } | null;
        if (cancelled) return;
        if (!res.ok || data?.ok === false) {
          setSlots([]);
          setLoadState('error');
          return;
        }
        const next = (data?.slots || [])
          .map((s) => normalizeWallTime(String(s.wallTime || '')))
          .filter((t): t is string => Boolean(t));
        setSlots(next);
        if (data?.state === 'closed') setLoadState('closed');
        else if (next.length === 0) setLoadState('none');
        else setLoadState('ok');
      } catch {
        if (!cancelled) {
          setSlots([]);
          setLoadState('error');
        }
      } finally {
        window.clearTimeout(timer);
      }
    })();
    return () => {
      cancelled = true;
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [comercioId, dateHint, productId, retryTick, serviceName]);

  return (
    <Shell
      step={step}
      total={total}
      icon={<Clock3 className="h-4 w-4" strokeWidth={2} />}
      title={prompt.label}
      onBack={onBack}
      disabled={disabled}
    >
      {dateHint ? (
        <p className="mb-2 text-[11.5px] text-[var(--chat-text-muted)]">
          Fecha:{' '}
          <span className="font-medium text-[var(--chat-text)]">
            {formatDateHuman(dateHint)}
          </span>
          {selectedTime ? (
            <>
              {' · '}
              Elegida:{' '}
              <span className="font-medium text-[var(--chat-text)]">
                {formatSpaWallTimeAmPm(selectedTime)}
              </span>
            </>
          ) : null}
        </p>
      ) : null}
      {loadState === 'loading' || slots === null ? (
        <p className="py-3 text-center text-[12.5px] text-[var(--chat-text-muted)]">
          Cargando horarios…
        </p>
      ) : loadState === 'closed' ? (
        <p className="py-3 text-center text-[12.5px] text-[var(--chat-text-muted)]">
          Ese día el spa no atiende. Elige otra fecha.
        </p>
      ) : loadState === 'none' || slots.length === 0 ? (
        <p className="py-3 text-center text-[12.5px] text-[var(--chat-text-muted)]">
          No hay horarios libres ese día (pasados, ocupados o fuera de atención).
          Prueba otra fecha.
        </p>
      ) : loadState === 'error' ? (
        <div className="py-3 text-center">
          <p className="text-[12.5px] text-[var(--chat-text-muted)]">
            No pude cargar los horarios. Vuelve un momento o elige otra fecha.
          </p>
          <button
            type="button"
            disabled={disabled}
            onClick={() => setRetryTick((n) => n + 1)}
            className="mt-2 text-[12.5px] font-semibold text-[var(--chat-send)] disabled:opacity-40"
          >
            Reintentar
          </button>
        </div>
      ) : (
        <div
          className="grid max-h-56 grid-cols-3 gap-1.5 overflow-y-auto overscroll-contain pr-0.5"
          data-chat-appt-time-grid="1"
        >
          {slots.map((slot) => {
            const isSelected = Boolean(selectedTime && selectedTime === slot);
            return (
              <button
                key={slot}
                type="button"
                disabled={disabled}
                aria-pressed={isSelected}
                onClick={() => onChoose(slot)}
                className={[
                  'rounded-lg px-2 py-2 text-[12.5px] font-semibold tabular-nums active:opacity-80 disabled:opacity-40',
                  isSelected
                    ? 'bg-[var(--chat-send)] text-[var(--chat-send-fg)] ring-2 ring-[var(--chat-send)]'
                    : 'bg-[color-mix(in_srgb,var(--chat-text)_8%,transparent)] text-[var(--chat-text)]',
                ].join(' ')}
              >
                {formatSpaWallTimeAmPm(slot)}
              </button>
            );
          })}
        </div>
      )}
    </Shell>
  );
}

function TextStep({
  prompt,
  value,
  onChange,
  step,
  total,
  disabled,
  onChoose,
  onBack,
}: {
  prompt: SpaAppointmentFieldPrompt;
  /** Controlled from parent draft — name and phone stay independent. */
  value: string;
  onChange: (next: string) => void;
  step: number;
  total: number;
  disabled?: boolean;
  onChoose: (value: string) => void;
  onBack?: () => void;
}) {
  const isPhone = prompt.kind === 'phone';
  const phoneValue = isPhone ? toPhoneE164(value) : value;
  const [phoneCountry, setPhoneCountry] = useState<Country>(() => {
    if (!isPhone) return 'VE';
    try {
      return parsePhoneNumber(toPhoneE164(value))?.country || 'VE';
    } catch {
      return 'VE';
    }
  });
  const canSend = isPhone
    ? Boolean(phoneValue && isValidPhoneNumber(phoneValue))
    : value.trim().length >= 2;

  const scrollFieldIntoView = (el: HTMLElement | null) => {
    if (!el) return;
    const run = () => {
      const scroller = el.closest(
        '[data-chat-message-scroll]',
      ) as HTMLElement | null;
      if (!scroller) return;
      // Never use Element.scrollIntoView — it pans the document / visualViewport
      // on Android and recreates the white gap under the chat shell.
      const fieldRect = el.getBoundingClientRect();
      const scrollRect = scroller.getBoundingClientRect();
      const pad = 28;
      if (fieldRect.bottom > scrollRect.bottom - pad) {
        scroller.scrollTop += fieldRect.bottom - scrollRect.bottom + pad;
      } else if (fieldRect.top < scrollRect.top + pad) {
        scroller.scrollTop -= scrollRect.top + pad - fieldRect.top;
      }
      if (window.scrollY !== 0 || window.pageXOffset !== 0) {
        window.scrollTo(0, 0);
      }
    };
    run();
    requestAnimationFrame(run);
    window.setTimeout(run, 80);
    window.setTimeout(run, 280);
  };

  useEffect(() => {
    // Keep the in-bubble name/phone field above the soft keyboard (list scroll only).
    const field = document.querySelector(
      `[data-chat-appt-text-field="${prompt.kind}"]`,
    ) as HTMLElement | null;
    if (!field) return;
    scrollFieldIntoView(field);
    const onVv = () => scrollFieldIntoView(field);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', onVv);
    vv?.addEventListener('scroll', onVv);
    return () => {
      vv?.removeEventListener('resize', onVv);
      vv?.removeEventListener('scroll', onVv);
    };
  }, [prompt.kind]);

  const submitValue = isPhone ? phoneValue : value.trim();

  return (
    <Shell
      step={step}
      total={total}
      icon={<Check className="h-4 w-4" strokeWidth={2.2} />}
      title={prompt.label}
      onBack={onBack}
      disabled={disabled}
    >
      {isPhone ? (
        <style>{`
          .chat-appt-phone-field .PhoneInput {
            display: flex;
            min-height: 2.625rem;
            align-items: center;
            gap: 0.4rem;
            padding-inline: 0.65rem;
          }
          .chat-appt-phone-field .PhoneInputInput {
            min-width: 0;
            flex: 1;
            height: 2.625rem;
            border: 0;
            background: transparent;
            color: var(--chat-text);
            font-size: 14px;
            outline: 0;
          }
          .chat-appt-phone-field .PhoneInputInput::placeholder {
            color: var(--chat-text-muted);
          }
          .chat-appt-phone-field .PhoneInputCountry {
            margin-right: 0.15rem;
            padding-right: 0.45rem;
            border-right: 1px solid var(--chat-card-border);
            background: transparent;
          }
          .chat-appt-phone-field .PhoneInputCountrySelect,
          .chat-appt-phone-field .PhoneInputCountrySelectArrow {
            color: var(--chat-text-muted);
          }
        `}</style>
      ) : null}
      <div className="flex items-center gap-2" data-chat-appt-text-field={prompt.kind}>
        {isPhone ? (
          <div
            className="chat-appt-phone-field min-w-0 flex-1 rounded-lg border border-[var(--chat-card-border)] bg-[color-mix(in_srgb,var(--chat-text)_5%,transparent)] focus-within:ring-2 focus-within:ring-[var(--chat-send)]"
          >
            <PhoneInput
              international
              countryCallingCodeEditable={false}
              defaultCountry="VE"
              country={phoneCountry}
              value={phoneValue || undefined}
              disabled={disabled}
              onChange={(next) => onChange(next || '')}
              onCountryChange={(country) => {
                if (country) setPhoneCountry(country);
              }}
              placeholder="412 1234567"
              numberInputProps={{
                autoComplete: 'tel',
                inputMode: 'tel',
                onFocus: (e: FocusEvent<HTMLInputElement>) => {
                  scrollFieldIntoView(e.currentTarget);
                },
                onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
                  if (e.key === 'Enter' && canSend && !disabled) {
                    e.preventDefault();
                    onChoose(submitValue);
                  }
                },
              }}
            />
          </div>
        ) : (
          <input
            type="text"
            autoComplete="name"
            placeholder="Tu nombre"
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            onFocus={(e) => scrollFieldIntoView(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canSend && !disabled) {
                e.preventDefault();
                onChoose(value.trim());
              }
            }}
            className="min-w-0 flex-1 rounded-lg border border-[var(--chat-card-border)] bg-[color-mix(in_srgb,var(--chat-text)_5%,transparent)] px-3 py-2.5 text-[14px] text-[var(--chat-text)] outline-none placeholder:text-[var(--chat-text-muted)] focus:ring-2 focus:ring-[var(--chat-send)]"
          />
        )}
        <button
          type="button"
          disabled={disabled || !canSend}
          onClick={() => onChoose(submitValue)}
          className="inline-flex h-10 shrink-0 items-center justify-center rounded-full bg-[var(--chat-send)] px-3.5 text-[12.5px] font-semibold text-[var(--chat-send-fg)] disabled:opacity-40"
        >
          {step >= total ? 'Listo' : 'Siguiente'}
        </button>
      </div>
    </Shell>
  );
}

/**
 * Single in-bubble stepper for missing Spa appointment fields.
 * Advances locally; emits one packed user message on completion.
 */
export function ChatAppointmentFieldCapture({
  prompts,
  comercioId = null,
  initialDraft = null,
  disabled = false,
  onComplete,
}: Props) {
  const ordered = useMemo(() => {
    const seen = new Set<string>();
    const out: SpaAppointmentFieldPrompt[] = [];
    const preferred: SpaAppointmentFieldPrompt['kind'][] = [
      'date',
      'time',
      'name',
      'phone',
    ];
    const byKind = new Map<string, SpaAppointmentFieldPrompt>();
    for (const p of prompts) {
      if (!p?.kind || byKind.has(p.kind)) continue;
      byKind.set(p.kind, p);
    }
    for (const kind of preferred) {
      const p = byKind.get(kind);
      if (p && !seen.has(kind)) {
        seen.add(kind);
        out.push(p);
      }
    }
    const svcOpts = {
      serviceName:
        out.find((p) => p.serviceName)?.serviceName ||
        initialDraft?.serviceName ||
        null,
      serviceProductId:
        out.find((p) => p.serviceProductId)?.serviceProductId ||
        initialDraft?.serviceProductId ||
        null,
    };
    // Never dump the user into free-text chat for identity — keep it in-card.
    const hasNameStep = out.some((p) => p.kind === 'name');
    const hasPhoneStep = out.some((p) => p.kind === 'phone');
    const seededName = Boolean((initialDraft?.name || '').trim());
    const seededPhone = (initialDraft?.phone || '').replace(/\D/g, '').length >= 7;
    if (!hasNameStep && !seededName) {
      out.push(buildAppointmentFieldPrompt('name', svcOpts));
    }
    if (!hasPhoneStep && !seededPhone) {
      out.push(buildAppointmentFieldPrompt('phone', svcOpts));
    }
    return out;
  }, [prompts, initialDraft]);

  const serviceName =
    ordered.find((p) => p.serviceName)?.serviceName ||
    initialDraft?.serviceName ||
    null;
  const serviceProductId =
    ordered.find((p) => p.serviceProductId)?.serviceProductId ||
    initialDraft?.serviceProductId ||
    null;
  const [stepIndex, setStepIndex] = useState(0);
  const [draft, setDraft] = useState<AppointmentFieldDraft>(() => ({
    date:
      initialDraft?.date ||
      ordered.find((p) => p.kind === 'time')?.dateHint ||
      null,
    time: initialDraft?.time || null,
    name: initialDraft?.name || null,
    phone: initialDraft?.phone || null,
    serviceName,
    serviceProductId,
  }));
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (ordered.length === 0 || done) return null;

  const total = ordered.length;
  const current = ordered[Math.min(stepIndex, total - 1)]!;
  const stepNum = Math.min(stepIndex, total - 1) + 1;
  const controlsDisabled = Boolean(disabled || submitting);

  const advance = (patch: AppointmentFieldDraft) => {
    const nextDraft = {
      ...draft,
      ...patch,
      serviceName,
      serviceProductId,
    };
    setDraft(nextDraft);
    if (stepIndex + 1 >= total) {
      setSubmitting(true);
      void (async () => {
        try {
          const result = await onComplete({
            draft: nextDraft,
            displayText: packDisplayText(nextDraft),
          });
          if (result === false) {
            setSubmitting(false);
            return;
          }
          setDone(true);
        } catch {
          setSubmitting(false);
        }
      })();
      return;
    }
    setStepIndex((i) => i + 1);
  };

  const goBack =
    stepIndex > 0
      ? () => {
          setStepIndex((i) => Math.max(0, i - 1));
        }
      : undefined;

  if (current.kind === 'date') {
    return (
      <DateStep
        prompt={current}
        step={stepNum}
        total={total}
        disabled={controlsDisabled}
        onBack={goBack}
        onChoose={(ymd) => advance({ date: ymd })}
      />
    );
  }
  if (current.kind === 'time') {
    return (
      <TimeStep
        prompt={current}
        dateHint={draft.date || current.dateHint || null}
        selectedTime={draft.time || null}
        comercioId={comercioId}
        serviceProductId={serviceProductId || draft.serviceProductId || null}
        step={stepNum}
        total={total}
        disabled={controlsDisabled}
        onBack={goBack}
        onChoose={(slot) => advance({ time: slot })}
      />
    );
  }
  const textValue =
    current.kind === 'phone' ? draft.phone || '' : draft.name || '';

  return (
    <TextStep
      key={current.kind}
      prompt={current}
      value={textValue}
      onChange={(next) => {
        // Persist while typing so back/forward never drops name or phone.
        if (current.kind === 'phone') {
          setDraft((d) => ({
            ...d,
            phone: next,
            serviceName,
            serviceProductId,
          }));
        } else {
          setDraft((d) => ({
            ...d,
            name: next,
            serviceName,
            serviceProductId,
          }));
        }
      }}
      step={stepNum}
      total={total}
      disabled={controlsDisabled}
      onBack={goBack}
      onChoose={(value) =>
        advance(current.kind === 'phone' ? { phone: value } : { name: value })
      }
    />
  );
}
