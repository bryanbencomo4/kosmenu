/**
 * Spa appointment REQUEST domain (pure helpers).
 * Pending until merchant confirms — never auto-book from the bot.
 */

export const SPA_APPOINTMENT_STATUSES = [
  'pending',
  'confirmed',
  'rejected',
  'reschedule_proposed',
  'cancelled',
] as const;

export type SpaAppointmentStatus = (typeof SPA_APPOINTMENT_STATUSES)[number];

export const SPA_APPOINTMENT_MERCHANT_ACTIONS = [
  'confirm',
  'reject',
  'propose_reschedule',
  'cancel',
] as const;

export type SpaAppointmentMerchantAction =
  (typeof SPA_APPOINTMENT_MERCHANT_ACTIONS)[number];

export type SpaAppointmentDraftInput = {
  serviceName?: unknown;
  serviceProductId?: unknown;
  preferredStartAt?: unknown;
  durationMinutes?: unknown;
  customerName?: unknown;
  customerPhone?: unknown;
  customerEmail?: unknown;
  customerNotes?: unknown;
  consumerSessionId?: unknown;
};

export type SpaAppointmentDraft = {
  serviceName: string;
  serviceProductId: string | null;
  preferredStartAt: string;
  preferredEndAt: string;
  durationMinutes: number;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  customerNotes: string | null;
  consumerSessionId: string | null;
};

export type SpaAppointmentRecord = SpaAppointmentDraft & {
  id: string;
  comercioId: string;
  status: SpaAppointmentStatus;
  proposedStartAt: string | null;
  proposedEndAt: string | null;
  merchantNote: string | null;
  bufferMinutes?: number;
  decisionHistory?: SpaDecisionEvent[];
  createdAt: string;
  updatedAt: string;
};

const DEFAULT_DURATION_MIN = 60;

function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\0/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, max);
}

function parseIsoDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function defaultAppointmentEnd(
  start: Date,
  durationMinutes: number,
): Date {
  return new Date(start.getTime() + durationMinutes * 60_000);
}

export function rangesOverlap(
  aStart: Date,
  aEnd: Date,
  bStart: Date,
  bEnd: Date,
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function sanitizeSpaAppointmentDraft(
  input: SpaAppointmentDraftInput,
):
  | { ok: true; draft: SpaAppointmentDraft }
  | { ok: false; error: string; missing?: string[] } {
  const serviceName = cleanText(input.serviceName, 160);
  const customerName = cleanText(input.customerName, 120);
  const customerPhone = cleanText(input.customerPhone, 32) || null;
  const customerEmail = cleanText(input.customerEmail, 160) || null;
  const customerNotes = cleanText(input.customerNotes, 500) || null;
  const consumerSessionId = cleanText(input.consumerSessionId, 120) || null;
  const serviceProductId = cleanText(input.serviceProductId, 64) || null;

  let durationMinutes = DEFAULT_DURATION_MIN;
  if (input.durationMinutes != null && input.durationMinutes !== '') {
    const n = Math.floor(Number(input.durationMinutes));
    if (!Number.isFinite(n) || n < 15 || n > 480) {
      return { ok: false, error: 'duration_invalid' };
    }
    durationMinutes = n;
  }

  const start = parseIsoDate(input.preferredStartAt);
  const missing: string[] = [];
  if (!serviceName) missing.push('serviceName');
  if (!customerName) missing.push('customerName');
  if (!start) missing.push('preferredStartAt');
  if (missing.length) {
    return { ok: false, error: 'missing_fields', missing };
  }

  // Prefer times at least ~5 minutes from now (soft guard).
  if (start!.getTime() < Date.now() - 60_000) {
    return { ok: false, error: 'preferred_in_past' };
  }

  const end = defaultAppointmentEnd(start!, durationMinutes);
  return {
    ok: true,
    draft: {
      serviceName,
      serviceProductId,
      preferredStartAt: start!.toISOString(),
      preferredEndAt: end.toISOString(),
      durationMinutes,
      customerName,
      customerPhone,
      customerEmail,
      customerNotes,
      consumerSessionId,
    },
  };
}

/** Language the bot must not use before merchant confirm. */
export function claimsPrematureAppointmentConfirmation(text: string): boolean {
  const t = String(text || '').toLowerCase();
  return /cita (qued[oó]|queda|est[aá]) (confirmada|agendada|reservada)|ya (te )?agend[eé]|reserva confirmada|qued[oó] agendada|te agend[eé]|confirm[eé] tu cita|est[aá] reservad[oa]/.test(
    t,
  );
}

export function buildAppointmentRequestCopy(draft: SpaAppointmentDraft): string {
  const when = new Date(draft.preferredStartAt);
  const whenLabel = Number.isNaN(when.getTime())
    ? draft.preferredStartAt
    : when.toLocaleString('es-VE', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
  return [
    `Quedó registrada tu *solicitud* de cita (aún no confirmada):`,
    `• Servicio: ${draft.serviceName}`,
    `• Preferencia: ${whenLabel}`,
    `• Nombre: ${draft.customerName}`,
    draft.customerPhone ? `• Teléfono: ${draft.customerPhone}` : null,
    '',
    'El spa la revisará y te avisará si la confirma, la rechaza o propone otro horario. Esto no reserva el cupo todavía.',
  ]
    .filter((line) => line != null)
    .join('\n');
}

export function buildStatusNotificationBody(params: {
  status: SpaAppointmentStatus;
  serviceName: string;
  customerName: string;
  whenIso: string;
  proposedIso?: string | null;
  merchantNote?: string | null;
}): string {
  const when = new Date(params.whenIso);
  const whenLabel = Number.isNaN(when.getTime())
    ? params.whenIso
    : when.toLocaleString('es-VE', { dateStyle: 'medium', timeStyle: 'short' });
  const name = params.customerName || 'hola';
  const service = params.serviceName;

  switch (params.status) {
    case 'pending':
      return `${name}, recibimos tu solicitud de “${service}” para ${whenLabel}. El spa aún no la confirma.`;
    case 'confirmed':
      return `${name}, el spa *confirmó* tu cita de “${service}” para ${whenLabel}.${params.merchantNote ? ` Nota: ${params.merchantNote}` : ''}`;
    case 'rejected':
      return `${name}, el spa no pudo aceptar tu solicitud de “${service}” (${whenLabel}).${params.merchantNote ? ` Motivo: ${params.merchantNote}` : ''} Puedes pedir otro horario.`;
    case 'reschedule_proposed': {
      const prop = params.proposedIso ? new Date(params.proposedIso) : null;
      const propLabel =
        prop && !Number.isNaN(prop.getTime())
          ? prop.toLocaleString('es-VE', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })
          : params.proposedIso || 'otro horario';
      return `${name}, el spa propone otro horario para “${service}”: ${propLabel} (en lugar de ${whenLabel}).${params.merchantNote ? ` Nota: ${params.merchantNote}` : ''} Responde con el equipo para aceptar.`;
    }
    case 'cancelled':
      return `${name}, tu solicitud/cita de “${service}” fue cancelada.`;
    default:
      return `${name}, hubo una actualización de tu solicitud de “${service}”.`;
  }
}

export type AppointmentSlot = {
  startAt: string;
  endAt: string;
  status: SpaAppointmentStatus;
  id?: string;
};

/** True if confirming `candidate` would clash with an already confirmed slot. */
export function hasConfirmedSlotConflict(
  candidate: { startAt: string; endAt: string; ignoreId?: string },
  existing: AppointmentSlot[],
): boolean {
  const cStart = new Date(candidate.startAt);
  const cEnd = new Date(candidate.endAt);
  if (Number.isNaN(cStart.getTime()) || Number.isNaN(cEnd.getTime())) {
    return true;
  }
  for (const row of existing) {
    if (row.status !== 'confirmed') continue;
    if (candidate.ignoreId && row.id && row.id === candidate.ignoreId) continue;
    const s = new Date(row.startAt);
    const e = new Date(row.endAt);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) continue;
    if (rangesOverlap(cStart, cEnd, s, e)) return true;
  }
  return false;
}

export type SpaAppointmentActionCard = {
  type: 'appointment_request';
  draft: SpaAppointmentDraft;
  /** Ready for client to POST /appointments */
  canSubmit: true;
  disclaimer: string;
};

export function buildAppointmentActionCard(
  draft: SpaAppointmentDraft,
): SpaAppointmentActionCard {
  return {
    type: 'appointment_request',
    draft,
    canSubmit: true,
    disclaimer:
      'Esto envía una solicitud al spa. No confirma la cita ni reserva el cupo.',
  };
}

/** Service timing resolved from catalog name / opciones / explicit minutes. */
export type SpaServiceTiming = {
  durationMinutes: number;
  /** Prep/cleanup after the service before the next confirmed slot may start. */
  bufferMinutes: number;
  source: 'explicit' | 'product_name' | 'opciones_menu' | 'default';
};

const DURATION_IN_NAME_RE = /(\d{1,3})\s*(?:min|mins|minuto|minutos)\b/i;

export function resolveSpaServiceTiming(input: {
  durationMinutes?: unknown;
  serviceName?: unknown;
  opcionesMenu?: unknown;
  /** Optional business default buffer (prep/cleanup). */
  defaultBufferMinutes?: unknown;
}): SpaServiceTiming {
  const defaultBuffer = clampInt(input.defaultBufferMinutes, 0, 120, 0);

  if (input.durationMinutes != null && input.durationMinutes !== '') {
    const n = Math.floor(Number(input.durationMinutes));
    if (Number.isFinite(n) && n >= 15 && n <= 480) {
      return {
        durationMinutes: n,
        bufferMinutes: defaultBuffer,
        source: 'explicit',
      };
    }
  }

  const fromOpciones = readDurationFromOpciones(input.opcionesMenu);
  if (fromOpciones != null) {
    return {
      durationMinutes: fromOpciones,
      bufferMinutes: defaultBuffer,
      source: 'opciones_menu',
    };
  }

  const name = String(input.serviceName || '');
  const m = DURATION_IN_NAME_RE.exec(name);
  if (m) {
    const n = Math.floor(Number(m[1]));
    if (Number.isFinite(n) && n >= 15 && n <= 480) {
      return {
        durationMinutes: n,
        bufferMinutes: defaultBuffer,
        source: 'product_name',
      };
    }
  }

  return {
    durationMinutes: DEFAULT_DURATION_MIN,
    bufferMinutes: defaultBuffer,
    source: 'default',
  };
}

function clampInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function readDurationFromOpciones(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const candidates = [
    row.duration_minutes,
    row.durationMinutes,
    row.duracion_minutos,
    row.duracion,
    (row.cita as Record<string, unknown> | undefined)?.duration_minutes,
    (row.appointment as Record<string, unknown> | undefined)?.duration_minutes,
  ];
  for (const c of candidates) {
    const n = Math.floor(Number(c));
    if (Number.isFinite(n) && n >= 15 && n <= 480) return n;
  }
  return null;
}

/** Expand a booked window with prep/cleanup buffers for conflict checks. */
export function expandBusyWindow(
  startAt: string,
  endAt: string,
  bufferMinutes = 0,
): { startAt: string; endAt: string } {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const buf = Math.max(0, Math.floor(bufferMinutes) || 0) * 60_000;
  return {
    startAt: new Date(start.getTime() - buf).toISOString(),
    endAt: new Date(end.getTime() + buf).toISOString(),
  };
}

export function hasConfirmedSlotConflictWithBuffer(
  candidate: { startAt: string; endAt: string; ignoreId?: string },
  existing: AppointmentSlot[],
  bufferMinutes = 0,
): boolean {
  const expanded = existing.map((row) => {
    if (row.status !== 'confirmed') return row;
    const w = expandBusyWindow(row.startAt, row.endAt, bufferMinutes);
    return { ...row, startAt: w.startAt, endAt: w.endAt };
  });
  return hasConfirmedSlotConflict(candidate, expanded);
}

export type SpaDecisionEvent = {
  at: string;
  action: SpaAppointmentMerchantAction | 'created';
  fromStatus: SpaAppointmentStatus | null;
  toStatus: SpaAppointmentStatus;
  by?: string | null;
  note?: string | null;
  proposedStartAt?: string | null;
};

export function canTransitionSpaAppointmentStatus(
  from: SpaAppointmentStatus,
  action: SpaAppointmentMerchantAction,
): { ok: true; to: SpaAppointmentStatus } | { ok: false; error: string } {
  if (from === 'cancelled') {
    return { ok: false, error: 'already_cancelled' };
  }
  if (action === 'confirm') {
    if (from === 'confirmed') return { ok: true, to: 'confirmed' }; // idempotent
    if (from === 'pending' || from === 'reschedule_proposed') {
      return { ok: true, to: 'confirmed' };
    }
    return { ok: false, error: 'invalid_transition' };
  }
  if (action === 'reject') {
    if (from === 'pending' || from === 'reschedule_proposed') {
      return { ok: true, to: 'rejected' };
    }
    return { ok: false, error: 'invalid_transition' };
  }
  if (action === 'propose_reschedule') {
    if (from === 'pending' || from === 'reschedule_proposed') {
      return { ok: true, to: 'reschedule_proposed' };
    }
    return { ok: false, error: 'invalid_transition' };
  }
  if (action === 'cancel') {
    if (
      from === 'pending' ||
      from === 'reschedule_proposed' ||
      from === 'confirmed'
    ) {
      return { ok: true, to: 'cancelled' };
    }
    return { ok: false, error: 'invalid_transition' };
  }
  return { ok: false, error: 'invalid_action' };
}

export function appendDecisionHistory(
  history: SpaDecisionEvent[] | null | undefined,
  event: SpaDecisionEvent,
): SpaDecisionEvent[] {
  const prev = Array.isArray(history) ? history.slice(-49) : [];
  return [...prev, event];
}

export type SpaAvailabilitySlot = {
  startAt: string;
  endAt: string;
};

/**
 * Build offerable slots for one calendar day (local wall times in `timeZone`).
 * Only returns slots that fit inside open ranges and do not clash with confirmed
 * appointments (+ buffer). Bot/panel must only offer these verified options.
 */
export function listSpaAvailabilitySlots(params: {
  dayIsoDate: string; // YYYY-MM-DD in business TZ intent
  openRanges: Array<{ start: string; end: string }>; // HH:MM
  durationMinutes: number;
  bufferMinutes?: number;
  stepMinutes?: number;
  confirmed: AppointmentSlot[];
  timeZone?: string;
  now?: Date;
}): SpaAvailabilitySlot[] {
  const duration = clampInt(params.durationMinutes, 15, 480, DEFAULT_DURATION_MIN);
  const buffer = clampInt(params.bufferMinutes, 0, 120, 0);
  const step = clampInt(params.stepMinutes, 15, 120, 30);
  const tz = (params.timeZone || 'America/Caracas').trim() || 'America/Caracas';
  const now = params.now || new Date();
  const out: SpaAvailabilitySlot[] = [];

  for (const range of params.openRanges) {
    const startMin = hhmmToMinutes(range.start);
    const endMin = hhmmToMinutes(range.end);
    if (endMin <= startMin) continue;
    for (let cursor = startMin; cursor + duration <= endMin; cursor += step) {
      const startAt = wallTimeToUtcIso(params.dayIsoDate, cursor, tz);
      const endAt = wallTimeToUtcIso(params.dayIsoDate, cursor + duration, tz);
      if (!startAt || !endAt) continue;
      if (new Date(startAt).getTime() < now.getTime() + 5 * 60_000) continue;
      const clash = hasConfirmedSlotConflictWithBuffer(
        { startAt, endAt },
        params.confirmed,
        buffer,
      );
      if (clash) continue;
      out.push({ startAt, endAt });
    }
  }
  return out;
}

function hhmmToMinutes(value: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return 0;
  return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
}

function wallTimeToUtcIso(
  dayIsoDate: string,
  minutesFromMidnight: number,
  timeZone: string,
): string | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayIsoDate.trim());
  if (!day) return null;
  const y = Number(day[1]);
  const mo = Number(day[2]);
  const d = Number(day[3]);
  const wantMin = ((minutesFromMidnight % (24 * 60)) + 24 * 60) % (24 * 60);
  // Start from a UTC guess and nudge until local wall clock matches.
  let utcMs = Date.UTC(
    y,
    mo - 1,
    d,
    Math.floor(wantMin / 60),
    wantMin % 60,
    0,
  );
  for (let i = 0; i < 4; i += 1) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(utcMs));
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const gotY = Number(map.year);
    const gotM = Number(map.month);
    const gotD = Number(map.day);
    const gotMin = Number(map.hour) * 60 + Number(map.minute);
    const dayDelta =
      Date.UTC(y, mo - 1, d) - Date.UTC(gotY, gotM - 1, gotD);
    const minuteDelta = wantMin - gotMin;
    const deltaMs = dayDelta + minuteDelta * 60_000;
    if (deltaMs === 0) break;
    utcMs += deltaMs;
  }
  return new Date(utcMs).toISOString();
}

/** Reminder design: idempotent jobs, real send OFF by default. */
export const SPA_REMINDER_TEMPLATE_KEYS = [
  'reminder_24h',
  'reminder_2h',
] as const;
export type SpaReminderTemplateKey = (typeof SPA_REMINDER_TEMPLATE_KEYS)[number];

export type SpaReminderSettings = {
  /** Master switch for enqueueing reminder jobs. */
  enabled: boolean;
  /** Real WhatsApp send stays off in this phase even if jobs exist. */
  realSendEnabled: boolean;
  offsetsMinutes: number[];
  templates: Record<string, string>;
};

export const DEFAULT_SPA_REMINDER_SETTINGS: SpaReminderSettings = {
  enabled: false,
  realSendEnabled: false,
  offsetsMinutes: [24 * 60, 2 * 60],
  templates: {
    reminder_24h:
      'Hola {{customerName}}, te recordamos tu cita de “{{serviceName}}” mañana a las {{whenLabel}}. Si no puedes asistir, avísanos.',
    reminder_2h:
      'Hola {{customerName}}, tu cita de “{{serviceName}}” es en unas 2 horas ({{whenLabel}}). Te esperamos.',
  },
};

export function parseSpaReminderSettings(raw: unknown): SpaReminderSettings {
  const base = { ...DEFAULT_SPA_REMINDER_SETTINGS, templates: { ...DEFAULT_SPA_REMINDER_SETTINGS.templates } };
  if (!raw || typeof raw !== 'object') return base;
  const row = raw as Record<string, unknown>;
  const offsets = Array.isArray(row.offsetsMinutes)
    ? row.offsetsMinutes
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 15 && n <= 7 * 24 * 60)
    : base.offsetsMinutes;
  return {
    enabled: row.enabled === true,
    realSendEnabled: false, // hard-locked off this phase
    offsetsMinutes: offsets.length ? offsets : base.offsetsMinutes,
    templates: {
      ...base.templates,
      ...(row.templates && typeof row.templates === 'object'
        ? (row.templates as Record<string, string>)
        : {}),
    },
  };
}

export function buildReminderIdempotencyKey(
  appointmentId: string,
  offsetMinutes: number,
): string {
  return `reminder:${appointmentId}:${offsetMinutes}`;
}

export function renderReminderTemplate(
  template: string,
  vars: {
    customerName: string;
    serviceName: string;
    whenLabel: string;
  },
): string {
  return String(template || '')
    .replace(/\{\{customerName\}\}/g, vars.customerName)
    .replace(/\{\{serviceName\}\}/g, vars.serviceName)
    .replace(/\{\{whenLabel\}\}/g, vars.whenLabel);
}

export function planReminderJobs(params: {
  appointmentId: string;
  preferredStartAt: string;
  settings: SpaReminderSettings;
  now?: Date;
}): Array<{
  appointmentId: string;
  remindAt: string;
  offsetMinutes: number;
  templateKey: string;
  idempotencyKey: string;
}> {
  if (!params.settings.enabled) return [];
  const start = new Date(params.preferredStartAt);
  if (Number.isNaN(start.getTime())) return [];
  const now = params.now || new Date();
  const jobs = [];
  for (const offset of params.settings.offsetsMinutes) {
    const remindAt = new Date(start.getTime() - offset * 60_000);
    if (remindAt.getTime() <= now.getTime()) continue;
    const templateKey =
      offset >= 20 * 60 ? 'reminder_24h' : offset <= 3 * 60 ? 'reminder_2h' : `reminder_${offset}m`;
    jobs.push({
      appointmentId: params.appointmentId,
      remindAt: remindAt.toISOString(),
      offsetMinutes: offset,
      templateKey,
      idempotencyKey: buildReminderIdempotencyKey(params.appointmentId, offset),
    });
  }
  return jobs;
}

export function notificationEventTypeForStatus(
  status: SpaAppointmentStatus,
): string {
  return `status_${status}`;
}
