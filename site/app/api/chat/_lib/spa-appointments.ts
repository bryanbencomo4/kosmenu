/**
 * Spa appointment REQUEST domain (pure helpers).
 * Pending until merchant confirms — never auto-book from the bot.
 *
 * Slot / cupo policy (public UI):
 * - Hard blocks: confirmed appointments (+ buffer). Pending does NOT hard-block
 *   (no staff/cabin assignment; merchant still confirms in Panel → Citas).
 * - Never announce “quedan N cupos” as a guarantee.
 * - Offerable slots are “disponible para solicitar; sujeto a confirmación”.
 * - Soft signal only: pendingOverlap when a pending request shares the window.
 */

/** Public copy for offerable windows (never “guaranteed”). */
export const SPA_SLOT_REQUEST_DISCLAIMER =
  'Horario disponible para solicitar; sujeto a confirmación.';

export const SPA_PENDING_DOES_NOT_HARD_BLOCK = true as const;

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

export const SPA_BUSINESS_TIME_ZONE = 'America/Caracas';

/**
 * Format an instant for Spa UI / copy. Always Venezuela wall clock so
 * tarjeta, mensaje, API y panel coinciden (even outside Caracas browsers).
 */
export function formatSpaDateTime(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  return when.toLocaleString('es-VE', {
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: true,
    timeZone: SPA_BUSINESS_TIME_ZONE,
  });
}

/** Long Spanish date for customer WhatsApp: "9 de diciembre de 2026". */
export function formatSpaDateLong(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  return when.toLocaleDateString('es-VE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: SPA_BUSINESS_TIME_ZONE,
  });
}

/** Time only for customer WhatsApp: "9:00 a. m.". */
export function formatSpaTimeOnly(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return iso;
  return when.toLocaleTimeString('es-VE', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: SPA_BUSINESS_TIME_ZONE,
  });
}

export function firstNameFromCustomer(name: string): string {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '';
  return trimmed.split(/\s+/)[0] || trimmed;
}

/** Human label for a reminder offset (15 → "15 minutos", 60 → "1 hora"). */
export function formatReminderOffsetLabel(minutes: number): string {
  const m = Math.floor(Number(minutes));
  if (!Number.isFinite(m) || m <= 0) return '';
  if (m % 1440 === 0) {
    const days = m / 1440;
    return days === 1 ? '1 día' : `${days} días`;
  }
  if (m % 60 === 0) {
    const hours = m / 60;
    return hours === 1 ? '1 hora' : `${hours} horas`;
  }
  return m === 1 ? '1 minuto' : `${m} minutos`;
}

function joinSpanishList(parts: string[]): string {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0]!;
  if (parts.length === 2) return `${parts[0]} y ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;
}

/** "30 minutos" / "1 día, 2 horas y 30 minutos". */
export function formatReminderOffsetsPhrase(offsetsMinutes: number[]): string {
  const labels = Array.from(
    new Set(
      offsetsMinutes
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n > 0),
    ),
  )
    .sort((a, b) => b - a)
    .map(formatReminderOffsetLabel)
    .filter(Boolean);
  return joinSpanishList(labels);
}

/** "09:00" → "9:00 am" (Venezuela everyday speech). */
export function formatSpaWallTimeAmPm(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return String(hhmm || '').trim();
  let hour = Number(m[1]);
  const minute = m[2]!;
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return hhmm;
  const meridiem = hour >= 12 ? 'pm' : 'am';
  hour = hour % 12;
  if (hour === 0) hour = 12;
  return `${hour}:${minute} ${meridiem}`;
}

/**
 * Merchant datetime-local value ("YYYY-MM-DDTHH:mm") as America/Caracas wall
 * clock → absolute UTC ISO. Never use `new Date(local)` (browser TZ dependent).
 */
export function caracasDateTimeLocalToUtcIso(localValue: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(
    String(localValue || '').trim(),
  );
  if (!m) return null;
  const mins = Number(m[4]) * 60 + Number(m[5]);
  return wallTimeToUtcIso(`${m[1]}-${m[2]}-${m[3]}`, mins, SPA_BUSINESS_TIME_ZONE);
}

/** Absolute UTC ISO → datetime-local string in America/Caracas. */
export function utcIsoToCaracasDateTimeLocal(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SPA_BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(when);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}`;
}

/** True when two instants land on the same Caracas minute. */
export function isSameSpaMinute(
  aIso: string | null | undefined,
  bIso: string | null | undefined,
): boolean {
  if (!aIso || !bIso) return false;
  const a = new Date(aIso).getTime();
  const b = new Date(bIso).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) < 60_000;
}

/** Caracas Y-M-D / H:M parts for a given instant. */
export function caracasCalendarParts(now: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  ymd: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SPA_BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  return {
    year,
    month,
    day,
    hour: Number(map.hour),
    minute: Number(map.minute),
    ymd: `${map.year}-${map.month}-${map.day}`,
  };
}

function addDaysToYmd(ymd: string, days: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
  const d = new Date(utc);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

function foldSpaPhrase(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extract minutes-from-midnight from phrases like "9am", "9:30", "las 9", "21:00". */
export function parseSpaTimeOfDayMinutes(text: string): number | null {
  const t = foldSpaPhrase(text);
  if (!t) return null;

  const meridiemRe = '(a\\.?\\s*m\\.?|p\\.?\\s*m\\.?|am|pm)';
  // 9:30 a.m. / 9:30am / 21:00
  let m = new RegExp(
    `\\b(\\d{1,2}):(\\d{2})\\s*${meridiemRe}?\\b`,
  ).exec(t);
  let hour = 0;
  let minute = 0;
  let meridiem = '';

  if (m) {
    hour = Number(m[1]);
    minute = Number(m[2]);
    meridiem = (m[3] || '').replace(/\./g, '').replace(/\s+/g, '');
  } else {
    // 9am / 12pm (meridiem is group 2 — no minutes group)
    m = new RegExp(`\\b(\\d{1,2})\\s*${meridiemRe}\\b`).exec(t);
    if (m) {
      hour = Number(m[1]);
      minute = 0;
      meridiem = (m[2] || '').replace(/\./g, '').replace(/\s+/g, '');
    } else {
      m = /\b(?:a\s*las?|las?)\s+(\d{1,2})(?::(\d{2}))?\b/.exec(t);
      if (!m) return null;
      hour = Number(m[1]);
      minute = m[2] && /^\d{2}$/.test(m[2]) ? Number(m[2]) : 0;
      meridiem = '';
    }
  }

  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return null;
  if (!Number.isFinite(minute) || minute < 0 || minute > 59) return null;

  if (meridiem === 'am' || meridiem === 'a m') {
    if (hour === 12) hour = 0;
  } else if (meridiem === 'pm' || meridiem === 'p m') {
    if (hour < 12) hour += 12;
  }

  return hour * 60 + minute;
}

/**
 * Parse Spanish relative datetime for Spa (America/Caracas).
 * Examples: "hoy a las 9am", "mañana 10:30", "hoy 9:00".
 */
export function parseSpaRelativeDateTimePhrase(
  text: string,
  nowMs: number = Date.now(),
): { wallDate: string; minutes: number; iso: string; label: string } | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const t = foldSpaPhrase(raw);
  const nowParts = caracasCalendarParts(new Date(nowMs));

  // Natural-language only. Full ISO timestamps belong in parseSpaPreferredStartAt.
  if (/\d{4}-\d{2}-\d{2}t\d/i.test(t)) return null;

  let wallDate: string | null = null;
  if (/\bhoy\b/.test(t)) {
    wallDate = nowParts.ymd;
  } else if (/\bpasado\s+manana\b/.test(t)) {
    wallDate = addDaysToYmd(nowParts.ymd, 2);
  } else if (/\bmanana\b/.test(t)) {
    wallDate = addDaysToYmd(nowParts.ymd, 1);
  } else {
    // Bare calendar day + time: "2026-12-09 9am" (space, not ISO T).
    const isoDay = /\b(20\d{2})-(\d{2})-(\d{2})(?!\d)(?!t)/i.exec(t);
    if (isoDay) {
      wallDate = `${isoDay[1]}-${isoDay[2]}-${isoDay[3]}`;
    } else {
      // Slash dates only (08/12 or 08/12/2026) — avoid eating ISO offsets like 00-04.
      const dmy = /\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](20\d{2}))?\b/.exec(t);
      if (dmy) {
        const dd = String(dmy[1]).padStart(2, '0');
        const mm = String(dmy[2]).padStart(2, '0');
        const yyyy = dmy[3] || String(nowParts.year);
        wallDate = `${yyyy}-${mm}-${dd}`;
      }
    }
  }
  if (!wallDate) return null;

  const minutes = parseSpaTimeOfDayMinutes(t);
  if (minutes == null) return null;

  const iso = wallTimeToUtcIso(wallDate, minutes, SPA_BUSINESS_TIME_ZONE);
  if (!iso) return null;

  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const min = String(minutes % 60).padStart(2, '0');
  return {
    wallDate,
    minutes,
    iso,
    label: `${wallDate} ${hh}:${min}`,
  };
}

/**
 * Parse preferred appointment start.
 *
 * - `model` (tool args): LLMs often emit `…T10:00:00Z` meaning 10:00 *local*
 *   Venezuela. Treat Z / +00:00 / naive clock faces as America/Caracas wall time.
 *   Explicit non-UTC offsets (e.g. -04:00) are honored as absolute instants.
 *   Also accepts Spanish relative phrases ("hoy a las 9am").
 * - `absolute` (client submit of an already-sanitized draft): honor the instant
 *   as-is so we never shift 14:00Z → 18:00Z on a second pass.
 */
export function parseSpaPreferredStartAt(
  value: unknown,
  mode: 'model' | 'absolute' = 'model',
): Date | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;

  if (mode === 'absolute') {
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    return d;
  }

  const wall = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(
    raw,
  );
  const hasUtcZ = /[zZ]$/.test(raw) || /[+]0{2}:?0{2}$/.test(raw);
  const hasExplicitOffset = /[+-]\d{2}:?\d{2}$/.test(raw);
  const honorAbsolute = hasExplicitOffset && !hasUtcZ;

  if (honorAbsolute) {
    const absolute = new Date(raw);
    if (!Number.isNaN(absolute.getTime())) return absolute;
  }

  if (wall && !honorAbsolute) {
    const mins = Number(wall[4]) * 60 + Number(wall[5]);
    const iso = wallTimeToUtcIso(
      `${wall[1]}-${wall[2]}-${wall[3]}`,
      mins,
      SPA_BUSINESS_TIME_ZONE,
    );
    if (iso) return new Date(iso);
  }

  const relative = parseSpaRelativeDateTimePhrase(raw);
  if (relative?.iso) return new Date(relative.iso);

  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

/** Interactive capture prompts under a Spa chat bubble (WA-style widgets). */
export type SpaAppointmentFieldKind = 'date' | 'time' | 'name' | 'phone';

export type SpaAppointmentFieldPrompt = {
  type: 'appointment_field_prompt';
  kind: SpaAppointmentFieldKind;
  label: string;
  /** YYYY-MM-DD already chosen — time picker uses this. */
  dateHint?: string | null;
  serviceName?: string | null;
  serviceProductId?: string | null;
};

export function buildAppointmentFieldPrompt(
  kind: SpaAppointmentFieldKind,
  opts?: {
    dateHint?: string | null;
    serviceName?: string | null;
    serviceProductId?: string | null;
  },
): SpaAppointmentFieldPrompt {
  const labels: Record<SpaAppointmentFieldKind, string> = {
    date: 'Elige la fecha',
    time: 'Elige la hora',
    name: 'Tu nombre',
    phone: 'Tu teléfono',
  };
  return {
    type: 'appointment_field_prompt',
    kind,
    label: labels[kind],
    dateHint: opts?.dateHint || null,
    serviceName: opts?.serviceName || null,
    serviceProductId: opts?.serviceProductId || null,
  };
}

export function fieldPromptsForMissing(
  missing: string[],
  opts?: {
    dateHint?: string | null;
    serviceName?: string | null;
    serviceProductId?: string | null;
  },
): SpaAppointmentFieldPrompt[] {
  const out: SpaAppointmentFieldPrompt[] = [];
  const set = new Set(missing);
  if (set.has('preferredStartAt')) {
    out.push(buildAppointmentFieldPrompt('date', opts));
    out.push(buildAppointmentFieldPrompt('time', opts));
  }
  if (set.has('customerName')) {
    out.push(buildAppointmentFieldPrompt('name', opts));
  }
  if (set.has('customerPhone')) {
    out.push(buildAppointmentFieldPrompt('phone', opts));
  }
  return out;
}

function parseIsoDate(
  value: unknown,
  mode: 'model' | 'absolute' = 'model',
): Date | null {
  return parseSpaPreferredStartAt(value, mode);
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
  options?: { preferredTimeMode?: 'model' | 'absolute' },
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

  const start = parseIsoDate(
    input.preferredStartAt,
    options?.preferredTimeMode ?? 'model',
  );
  const missing: string[] = [];
  if (!serviceName) missing.push('serviceName');
  if (!customerName) missing.push('customerName');
  if (!start) missing.push('preferredStartAt');
  if (missing.length) {
    return { ok: false, error: 'missing_fields', missing };
  }

  // Must be at least ~5 minutes in the future (no past / nearly-past slots).
  if (start!.getTime() < Date.now() + 5 * 60_000) {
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

/**
 * Strip orchestration / tool-note leaks the model sometimes echoes into user text.
 * Keeps legitimate user-facing disclaimers about solicitud vs confirmación.
 */
export function stripInternalAssistantNotes(text: string): string {
  const raw = String(text || '');
  if (!raw.trim()) return '';
  const lines = raw.split(/\n/);
  const kept: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) {
      kept.push(line);
      continue;
    }
    const isNota = /^nota:\s*/i.test(t) || /^\(nota:\s*/i.test(t);
    if (/\[INTERNAL\]/i.test(t)) continue;
    const looksInternal =
      /(bot debe|esperar la selecci[oó]n|la ui (mostrar[aá]|muestra)|no olvides que el bot|herramienta|system prompt|no asumas la respuesta|no inventes los datos|espera;?\s*no inventes|pasa fields:|pasa al menos 2 choices|never echo this note)/i.test(
        t,
      );
    if (isNota && looksInternal) continue;
    if (!isNota && looksInternal && /^(nota:|la ui\b)/i.test(t)) continue;
    if (/^la ui (mostrar[aá]|muestra)\b/i.test(t)) continue;
    if (/^no olvides que el bot\b/i.test(t)) continue;
    kept.push(line);
  }
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildAppointmentRequestCopy(
  draft: SpaAppointmentDraft,
  opts?: { appointmentUrl?: string | null; businessName?: string | null },
): string {
  // Details live in the chat receipt card — keep bubble text short, never link.
  void draft;
  void opts;
  return 'Solicitud enviada (aún no confirmada). Te mandamos un WhatsApp con los detalles para que los tengas a la mano.';
}

function titleCasePersonName(name: string): string {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '';
  return trimmed
    .toLowerCase()
    .split(/\s+/)
    .map((part) =>
      part
        .split('-')
        .map((chunk) =>
          chunk ? chunk.charAt(0).toUpperCase() + chunk.slice(1) : chunk,
        )
        .join('-'),
    )
    .join(' ');
}

function formatSpaDateTimeLong(iso: string): string {
  const dateLabel = formatSpaDateLong(iso);
  const timeLabel = formatSpaTimeOnly(iso);
  if (!dateLabel || dateLabel === iso) return formatSpaDateTime(iso);
  return `${dateLabel}, ${timeLabel}`;
}

/** Alert the spa staff when a new request arrives (organizer side). */
export function buildSpaMerchantNewRequestBody(params: {
  serviceName: string;
  customerName: string;
  customerPhone?: string | null;
  whenIso: string;
  panelHint?: string | null;
  appointmentUrl?: string | null;
  businessName?: string | null;
}): string {
  const whenLabel = formatSpaDateTimeLong(params.whenIso);
  const phone = (params.customerPhone || '').trim();
  const customer = titleCasePersonName(params.customerName) || params.customerName;
  const biz = (params.businessName || '').trim();
  const url = (params.appointmentUrl || '').trim();
  const lines = [
    `🔔 Nueva solicitud de cita`,
    `⏳ Pendiente de confirmación`,
    ``,
    biz || null,
    ``,
    `✨ Servicio: ${params.serviceName}`,
    `👤 Cliente: ${customer}`,
    phone ? `📞 Teléfono: ${phone}` : null,
    `📅 Horario solicitado: ${whenLabel}`,
    ``,
    `El cliente aún no tiene la cita confirmada. Revisa la solicitud para confirmarla, rechazarla o proponer otro horario:`,
  ].filter((line): line is string => line !== null);
  if (url) lines.push(url);
  const panel = (params.panelHint || '').trim();
  if (panel) lines.push(``, panel);
  return lines.join('\n');
}

/** Alert the spa WhatsApp when a cita is created/confirmed from the panel. */
export function buildSpaMerchantConfirmedBody(params: {
  serviceName: string;
  customerName: string;
  customerPhone?: string | null;
  whenIso: string;
  appointmentUrl?: string | null;
  businessName?: string | null;
}): string {
  const whenLabel = formatSpaDateTimeLong(params.whenIso);
  const phone = (params.customerPhone || '').trim();
  const customer =
    titleCasePersonName(params.customerName) || params.customerName;
  const biz = (params.businessName || '').trim();
  const url = (params.appointmentUrl || '').trim();
  const lines = [
    `✅ Cita confirmada en la agenda`,
    ``,
    biz || null,
    ``,
    `✨ Servicio: ${params.serviceName}`,
    `👤 Cliente: ${customer}`,
    phone ? `📞 Teléfono: ${phone}` : null,
    `📅 Horario: ${whenLabel}`,
    ``,
    `Puedes verla o gestionarla aquí:`,
  ].filter((line): line is string => line !== null);
  if (url) lines.push(url);
  return lines.join('\n');
}

/** Spa-side note when a customer-facing status changes (dynamic business name). */
export function buildSpaMerchantStatusAlertBody(params: {
  status: SpaAppointmentStatus;
  serviceName: string;
  customerName: string;
  customerPhone?: string | null;
  whenIso: string;
  proposedIso?: string | null;
  appointmentUrl?: string | null;
  businessName?: string | null;
}): string {
  const whenLabel = formatSpaDateTimeLong(params.whenIso);
  const phone = (params.customerPhone || '').trim();
  const customer =
    titleCasePersonName(params.customerName) || params.customerName;
  const biz = (params.businessName || '').trim();
  const url = (params.appointmentUrl || '').trim();
  const header =
    params.status === 'confirmed'
      ? '✅ Cita confirmada'
      : params.status === 'rejected'
        ? '⚠️ Solicitud rechazada'
        : params.status === 'cancelled'
          ? '🔴 Cita cancelada'
          : params.status === 'reschedule_proposed'
            ? '🔄 Propuesta de reprogramación'
            : '🔔 Actualización de cita';
  const lines = [
    header,
    ``,
    biz || null,
    ``,
    `✨ Servicio: ${params.serviceName}`,
    `👤 Cliente: ${customer}`,
    phone ? `📞 Teléfono: ${phone}` : null,
    `📅 Horario: ${whenLabel}`,
  ].filter((line): line is string => line !== null);
  if (params.status === 'reschedule_proposed' && params.proposedIso) {
    lines.push(
      `🗓️ Nueva propuesta: ${formatSpaDateTimeLong(params.proposedIso)}`,
    );
  }
  lines.push(``, `Detalle en el panel:`);
  if (url) lines.push(url);
  return lines.join('\n');
}

export function spaCustomerEmailSubject(params: {
  status: SpaAppointmentStatus;
  businessName?: string | null;
  serviceName?: string | null;
}): string {
  const biz = (params.businessName || '').trim() || 'tu cita';
  const service = (params.serviceName || '').trim();
  switch (params.status) {
    case 'confirmed':
      return `Cita confirmada · ${biz}`.slice(0, 180);
    case 'pending':
      return `Solicitud de cita recibida · ${biz}`.slice(0, 180);
    case 'rejected':
      return `Solicitud no disponible · ${biz}`.slice(0, 180);
    case 'cancelled':
      return `Cita cancelada · ${biz}`.slice(0, 180);
    case 'reschedule_proposed':
      return `Nueva propuesta de horario · ${biz}`.slice(0, 180);
    default:
      return `Actualización de cita${service ? ` · ${service}` : ''} · ${biz}`.slice(
        0,
        180,
      );
  }
}

/** Public share page for a cita (cliente + negocio). */
export function buildSpaAppointmentPublicUrl(
  appointmentId: string,
  siteBase?: string | null,
): string {
  const id = String(appointmentId || '').trim();
  const base = String(siteBase || 'https://elmenuxfa.com')
    .trim()
    .replace(/\/$/, '');
  if (!id) return `${base}/cita`;
  return `${base}/cita/${encodeURIComponent(id)}`;
}

/** Merchant panel deep-link with the appointment selected. */
export function buildSpaAppointmentPanelUrl(params: {
  appointmentId: string;
  comercioId?: string | null;
  siteBase?: string | null;
}): string {
  const id = String(params.appointmentId || '').trim();
  const comercioId = String(params.comercioId || '').trim();
  const base = String(params.siteBase || 'https://elmenuxfa.com')
    .trim()
    .replace(/\/$/, '');
  const qs = new URLSearchParams();
  if (id) qs.set('appointmentId', id);
  if (comercioId) qs.set('comercioId', comercioId);
  const query = qs.toString();
  return query ? `${base}/panel/citas?${query}` : `${base}/panel/citas`;
}

export function buildStatusNotificationBody(params: {
  status: SpaAppointmentStatus;
  serviceName: string;
  customerName: string;
  whenIso: string;
  endIso?: string | null;
  proposedIso?: string | null;
  merchantNote?: string | null;
  appointmentUrl?: string | null;
  businessName?: string | null;
  /** Customer reminder offsets chosen by the spa (minutes before start). */
  reminderOffsetsMinutes?: number[] | null;
}): string {
  const name = params.customerName || 'hola';
  const service = params.serviceName;
  const biz = (params.businessName || '').trim();

  let body: string;
  switch (params.status) {
    case 'pending': {
      const first = firstNameFromCustomer(params.customerName) || 'hola';
      const dateLabel = formatSpaDateLong(params.whenIso);
      const timeLabel = formatSpaTimeOnly(params.whenIso);
      const url = (params.appointmentUrl || '').trim();
      const lines = [
        `📩 Solicitud de cita recibida`,
        `⏳ Pendiente de confirmación`,
        ``,
        biz || null,
        ``,
        `¡Hola, ${first}! Recibimos tu solicitud.`,
        ``,
        `✨ ${service}`,
        `📅 ${dateLabel}`,
        `🕘 ${timeLabel}`,
        ``,
        biz
          ? `${biz} aún no la confirma; te avisamos por este WhatsApp cuando la revisen.`
          : `El negocio aún no la confirma; te avisamos por este WhatsApp cuando la revisen.`,
      ].filter((line): line is string => line !== null);
      if (url) {
        lines.push(``, `Puedes consultar los detalles aquí:`, url);
      }
      lines.push(``, `_no responder este mensaje_`);
      body = lines.join('\n');
      break;
    }
    case 'confirmed': {
      const first = firstNameFromCustomer(params.customerName) || 'hola';
      const dateLabel = formatSpaDateLong(params.whenIso);
      const timeLabel = formatSpaTimeOnly(params.whenIso);
      const url = (params.appointmentUrl || '').trim();
      const offsetMinutes = Array.isArray(params.reminderOffsetsMinutes)
        ? Array.from(
            new Set(
              params.reminderOffsetsMinutes
                .map((n) => Math.floor(Number(n)))
                .filter((n) => Number.isFinite(n) && n > 0),
            ),
          )
        : [];
      const offsetsPhrase = formatReminderOffsetsPhrase(offsetMinutes);
      const reminderLine = offsetsPhrase
        ? offsetMinutes.length > 1
          ? `Te enviaremos recordatorios ${offsetsPhrase} antes de la cita. ¡Gracias por elegirnos! 💚`
          : `Te enviaremos un recordatorio ${offsetsPhrase} antes de la cita. ¡Gracias por elegirnos! 💚`
        : `¡Gracias por elegirnos! 💚`;
      const lines = [
        `¡Hola, ${first}! 🌿`,
        biz
          ? `Tu cita en ${biz} está confirmada.`
          : `Tu cita está confirmada.`,
        ``,
        `✨ ${service}`,
        `📅 ${dateLabel}`,
        `🕘 ${timeLabel}`,
      ];
      if (params.merchantNote?.trim()) {
        lines.push(``, `Nota: ${params.merchantNote.trim()}`);
      }
      lines.push(
        ``,
        `Nos encantará recibirte. Puedes consultar los detalles de tu cita aquí:`,
      );
      if (url) lines.push(url);
      lines.push(``, reminderLine, ``, `_no responder este mensaje_`);
      body = lines.join('\n');
      break;
    }
    case 'rejected': {
      const first = firstNameFromCustomer(params.customerName) || 'hola';
      const dateLabel = formatSpaDateLong(params.whenIso);
      const timeLabel = formatSpaTimeOnly(params.whenIso);
      const url = (params.appointmentUrl || '').trim();
      const headerBiz = biz ? biz.toUpperCase() : '';
      const lines = [
        headerBiz
          ? `⚠️ SOLICITUD NO DISPONIBLE — ${headerBiz}`
          : `⚠️ SOLICITUD NO DISPONIBLE`,
        ``,
        `Hola, ${first}. Tu solicitud de ${service}, pedida para el ${dateLabel} a las ${timeLabel}, no pudo aceptarse.`,
      ];
      if (params.merchantNote?.trim()) {
        lines.push(``, `Motivo: ${params.merchantNote.trim()}`);
      }
      lines.push(
        ``,
        biz
          ? `Puedes pedir otro horario con ${biz} o consultar los detalles aquí:`
          : `Puedes pedir otro horario o consultar los detalles aquí:`,
      );
      if (url) lines.push(url);
      lines.push(``, `_no responder este mensaje_`);
      body = lines.join('\n');
      break;
    }
    case 'reschedule_proposed': {
      const first = firstNameFromCustomer(params.customerName) || 'hola';
      const dateLabel = formatSpaDateLong(params.whenIso);
      const timeLabel = formatSpaTimeOnly(params.whenIso);
      const propDate = params.proposedIso
        ? formatSpaDateLong(params.proposedIso)
        : null;
      const propTime = params.proposedIso
        ? formatSpaTimeOnly(params.proposedIso)
        : null;
      const url = (params.appointmentUrl || '').trim();
      const headerBiz = biz ? biz.toUpperCase() : '';
      const propLabel =
        propDate && propTime
          ? `${propDate} a las ${propTime}`
          : 'otro horario';
      const who = biz || 'El negocio';
      const lines = [
        headerBiz
          ? `🔄 NUEVA PROPUESTA — ${headerBiz}`
          : `🔄 NUEVA PROPUESTA DE HORARIO`,
        ``,
        `Hola, ${first}. Para tu cita de ${service}:`,
        ``,
        `📅 Horario original: ${dateLabel}, ${timeLabel}`,
        `🗓️ Nueva propuesta: ${propLabel}`,
      ];
      if (params.merchantNote?.trim()) {
        lines.push(``, `Nota: ${params.merchantNote.trim()}`);
      }
      lines.push(
        ``,
        `${who} te propone este cambio. Puedes consultar los detalles y responder con el equipo aquí:`,
      );
      if (url) lines.push(url);
      lines.push(``, `_no responder este mensaje_`);
      body = lines.join('\n');
      break;
    }
    case 'cancelled': {
      const first = firstNameFromCustomer(params.customerName) || 'hola';
      const dateLabel = formatSpaDateLong(params.whenIso);
      const timeLabel = formatSpaTimeOnly(params.whenIso);
      const url = (params.appointmentUrl || '').trim();
      const headerBiz = biz ? biz.toUpperCase() : '';
      const lines = [
        headerBiz ? `🔴 CITA CANCELADA — ${headerBiz}` : `🔴 CITA CANCELADA`,
        ``,
        `Hola, ${first}. Tu cita de ${service}, programada para el ${dateLabel} a las ${timeLabel}, fue cancelada.`,
      ];
      if (params.merchantNote?.trim()) {
        lines.push(``, `Nota: ${params.merchantNote.trim()}`);
      }
      lines.push(``, `Puedes consultar los detalles aquí:`);
      if (url) lines.push(url);
      lines.push(``, `_no responder este mensaje_`);
      body = lines.join('\n');
      break;
    }
    default:
      body = `${name}, hubo una actualización de tu solicitud de “${service}”${biz ? ` en ${biz}` : ''}.`;
  }

  return body;
}

/** Ready-to-send WhatsApp text (manual handoff / fallback). */
export function buildCustomerAppointmentShareMessage(params: {
  status: SpaAppointmentStatus;
  serviceName: string;
  customerName: string;
  whenIso: string;
  appointmentUrl: string;
  businessName?: string | null;
  merchantNote?: string | null;
  reminderOffsetsMinutes?: number[] | null;
}): string {
  return buildStatusNotificationBody({
    status: params.status,
    serviceName: params.serviceName,
    customerName: params.customerName,
    whenIso: params.whenIso,
    merchantNote: params.merchantNote,
    appointmentUrl: params.appointmentUrl,
    businessName: params.businessName,
    reminderOffsetsMinutes: params.reminderOffsetsMinutes,
  }).replace(/\*/g, '');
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

export type SpaNextSlotResult = {
  slot: SpaAvailabilitySlot | null;
  /** Soft only — pending shares the window; still requestable. */
  pendingOverlap: boolean;
  scannedDays: number;
  disclaimer: string;
};

const WEEKDAY_KEYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

/** YYYY-MM-DD + weekday key in business TZ. */
export function spaLocalDayParts(
  when: Date,
  timeZone = SPA_BUSINESS_TIME_ZONE,
): { dayIso: string; weekdayKey: (typeof WEEKDAY_KEYS)[number] } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(when);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const dayIso = `${map.year}-${map.month}-${map.day}`;
  const wd = (map.weekday || '').slice(0, 3).toLowerCase();
  const weekdayKey =
    wd === 'sun'
      ? 'sunday'
      : wd === 'mon'
        ? 'monday'
        : wd === 'tue'
          ? 'tuesday'
          : wd === 'wed'
            ? 'wednesday'
            : wd === 'thu'
              ? 'thursday'
              : wd === 'fri'
                ? 'friday'
                : 'saturday';
  return { dayIso, weekdayKey };
}

function addCalendarDaysIso(dayIso: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayIso);
  if (!m) return dayIso;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days);
  const d = new Date(utc);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const da = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${da}`;
}

export function weekdayKeyForDayIso(
  dayIso: string,
  timeZone: string,
): (typeof WEEKDAY_KEYS)[number] {
  // Noon UTC is a stable probe for Caracas-friendly weekday of that calendar date.
  const probe = new Date(`${dayIso}T12:00:00.000Z`);
  return spaLocalDayParts(probe, timeZone).weekdayKey;
}

/** Treat confirmed + pending as busy for offerable pickers / hard rejects. */
export function asBusyBlockingSlots(
  confirmed: AppointmentSlot[],
  pending: AppointmentSlot[] = [],
): AppointmentSlot[] {
  return [
    ...confirmed,
    ...pending.map((p) => ({
      ...p,
      status: 'confirmed' as const,
    })),
  ];
}

/**
 * True when preferred wall time falls inside an open range for that calendar day.
 * `openRanges` are HH:MM wall times in the business timezone.
 */
export function isPreferredStartInsideOpenRanges(params: {
  preferredStartAt: string;
  durationMinutes: number;
  openRanges: Array<{ start: string; end: string }>;
  timeZone?: string;
}): boolean {
  const tz = (params.timeZone || 'America/Caracas').trim() || 'America/Caracas';
  const start = new Date(params.preferredStartAt);
  if (Number.isNaN(start.getTime())) return false;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(start);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const startMin = Number(map.hour) * 60 + Number(map.minute);
  const endMin = startMin + clampInt(params.durationMinutes, 15, 480, DEFAULT_DURATION_MIN);
  for (const range of params.openRanges) {
    const rStart = hhmmToMinutes(range.start);
    const rEnd = hhmmToMinutes(range.end);
    if (rEnd <= rStart) continue;
    if (startMin >= rStart && endMin <= rEnd) return true;
  }
  return false;
}

export type SpaSlotAvailabilityError =
  | 'preferred_in_past'
  | 'outside_business_hours'
  | 'slot_unavailable';

/**
 * Hard gate for any preferred start (UI picker, free text, tool args, POST).
 * Order: past → business hours (when configured) → busy overlap (+ buffer).
 * Pass `busy` already expanded with asBusyBlockingSlots(confirmed, pending).
 */
export function evaluateSpaPreferredSlotAvailability(params: {
  preferredStartAt: string;
  preferredEndAt: string;
  durationMinutes: number;
  bufferMinutes?: number;
  /** When false, hours check is skipped (schedule not configured). */
  scheduleConfigured: boolean;
  dayOpen: boolean;
  openRanges: Array<{ start: string; end: string }>;
  busy: AppointmentSlot[];
  timeZone?: string;
  now?: Date;
  ignoreId?: string;
}): { ok: true } | { ok: false; error: SpaSlotAvailabilityError } {
  const now = params.now || new Date();
  const start = new Date(params.preferredStartAt);
  const end = new Date(params.preferredEndAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { ok: false, error: 'preferred_in_past' };
  }
  if (start.getTime() < now.getTime() + 5 * 60_000) {
    return { ok: false, error: 'preferred_in_past' };
  }
  if (params.scheduleConfigured) {
    if (
      !params.dayOpen ||
      !params.openRanges?.length ||
      !isPreferredStartInsideOpenRanges({
        preferredStartAt: params.preferredStartAt,
        durationMinutes: params.durationMinutes,
        openRanges: params.openRanges,
        timeZone: params.timeZone,
      })
    ) {
      return { ok: false, error: 'outside_business_hours' };
    }
  }
  const buffer = clampInt(params.bufferMinutes, 0, 120, 0);
  const clash = hasConfirmedSlotConflictWithBuffer(
    {
      startAt: params.preferredStartAt,
      endAt: params.preferredEndAt,
      ignoreId: params.ignoreId,
    },
    params.busy,
    buffer,
  );
  if (clash) return { ok: false, error: 'slot_unavailable' };
  return { ok: true };
}

/**
 * First offerable slot across the next days (confirmed hard-block only).
 * Pending overlap is reported soft — does not remove the slot.
 */
export function findNextSpaOfferableSlot(params: {
  days: Record<
    string,
    { open: boolean; ranges: Array<{ start: string; end: string }> }
  >;
  timeZone?: string;
  durationMinutes: number;
  bufferMinutes?: number;
  stepMinutes?: number;
  confirmed: AppointmentSlot[];
  pending?: AppointmentSlot[];
  daysToScan?: number;
  now?: Date;
}): SpaNextSlotResult {
  const tz = (params.timeZone || SPA_BUSINESS_TIME_ZONE).trim() || SPA_BUSINESS_TIME_ZONE;
  const now = params.now || new Date();
  const scan = Math.min(21, Math.max(1, Math.floor(params.daysToScan ?? 7)));
  const startDay = spaLocalDayParts(now, tz).dayIso;
  const pending = (params.pending || []).filter((p) => p.status === 'pending');

  for (let i = 0; i < scan; i += 1) {
    const dayIso = addCalendarDaysIso(startDay, i);
    const key = weekdayKeyForDayIso(dayIso, tz);
    const daySched = params.days[key];
    if (!daySched?.open || !daySched.ranges?.length) continue;
    const slots = listSpaAvailabilitySlots({
      dayIsoDate: dayIso,
      openRanges: daySched.ranges,
      durationMinutes: params.durationMinutes,
      bufferMinutes: params.bufferMinutes,
      stepMinutes: params.stepMinutes,
      confirmed: params.confirmed,
      timeZone: tz,
      now,
    });
    const slot = slots[0] || null;
    if (!slot) continue;
    const pendingOverlap = pending.some((p) =>
      rangesOverlap(
        new Date(slot.startAt),
        new Date(slot.endAt),
        new Date(p.startAt),
        new Date(p.endAt),
      ),
    );
    return {
      slot,
      pendingOverlap,
      scannedDays: i + 1,
      disclaimer: SPA_SLOT_REQUEST_DISCLAIMER,
    };
  }

  return {
    slot: null,
    pendingOverlap: false,
    scannedDays: scan,
    disclaimer: SPA_SLOT_REQUEST_DISCLAIMER,
  };
}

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

/** Reminder design: idempotent jobs; real WA stays platform-gated (Wasender). */
export const SPA_REMINDER_TEMPLATE_KEYS = [
  'reminder_24h',
  'reminder_2h',
  'reminder_30m',
  'reminder_5m',
  'reminder_owner_24h',
  'reminder_owner_2h',
  'reminder_owner_30m',
  'reminder_owner_5m',
] as const;
export type SpaReminderTemplateKey = (typeof SPA_REMINDER_TEMPLATE_KEYS)[number];

export type SpaReminderAudience = 'customer' | 'owner';

export type SpaReminderSettings = {
  /** Master switch for enqueueing reminder jobs. */
  enabled: boolean;
  /** Prefer real WhatsApp when PLATFORM_WA_ALLOW_REAL_WASENDER + allowlist allow it. */
  realSendEnabled: boolean;
  /** Remind the customer (cita phone). */
  notifyCustomer: boolean;
  /** Remind the spa contact number. */
  notifyOwner: boolean;
  offsetsMinutes: number[];
  templates: Record<string, string>;
};

export const DEFAULT_SPA_REMINDER_SETTINGS: SpaReminderSettings = {
  enabled: true,
  // Commerce may opt in; actual send still requires Wasender platform gates.
  realSendEnabled: true,
  notifyCustomer: true,
  notifyOwner: true,
  // Single gentle default; multi-offset only when spa admin stores custom settings.
  offsetsMinutes: [30],
  templates: {
    reminder_24h:
      'Hola {{customerName}}, te recordamos tu cita de “{{serviceName}}” en {{businessName}} mañana a las {{whenLabel}}. Si no puedes asistir, avísanos.',
    reminder_2h:
      'Hola {{customerName}}, tu cita de “{{serviceName}}” en {{businessName}} es en unas 2 horas ({{whenLabel}}). Te esperamos.',
    reminder_30m:
      'Hola {{customerName}}, tu cita de “{{serviceName}}” en {{businessName}} es en 30 minutos ({{whenLabel}}).',
    reminder_5m:
      'Hola {{customerName}}, tu cita de “{{serviceName}}” en {{businessName}} es en 5 minutos ({{whenLabel}}).',
    reminder_owner_24h:
      'Recordatorio {{businessName}}: mañana a las {{whenLabel}} — “{{serviceName}}” con {{customerName}}.',
    reminder_owner_2h:
      'Recordatorio {{businessName}}: en 2 horas ({{whenLabel}}) — “{{serviceName}}” con {{customerName}}.',
    reminder_owner_30m:
      'Recordatorio {{businessName}}: en 30 min ({{whenLabel}}) — “{{serviceName}}” con {{customerName}}.',
    reminder_owner_5m:
      'Recordatorio {{businessName}}: en 5 min ({{whenLabel}}) — “{{serviceName}}” con {{customerName}}.',
  },
};

function reminderTemplateKeyForOffset(
  offsetMinutes: number,
  audience: SpaReminderAudience,
): string {
  const base =
    offsetMinutes >= 20 * 60
      ? 'reminder_24h'
      : offsetMinutes >= 90
        ? 'reminder_2h'
        : offsetMinutes >= 20
          ? 'reminder_30m'
          : offsetMinutes >= 4
            ? 'reminder_5m'
            : `reminder_${offsetMinutes}m`;
  return audience === 'owner' ? base.replace(/^reminder_/, 'reminder_owner_') : base;
}

export function parseSpaReminderSettings(raw: unknown): SpaReminderSettings {
  const base = {
    ...DEFAULT_SPA_REMINDER_SETTINGS,
    templates: { ...DEFAULT_SPA_REMINDER_SETTINGS.templates },
  };
  if (!raw || typeof raw !== 'object') return base;
  const row = raw as Record<string, unknown>;
  const offsets = Array.isArray(row.offsetsMinutes)
    ? Array.from(
        new Set(
          row.offsetsMinutes
            .map((n) => Math.floor(Number(n)))
            .filter((n) => Number.isFinite(n) && n >= 5 && n <= 7 * 24 * 60),
        ),
      ).sort((a, b) => b - a)
    : base.offsetsMinutes;
  return {
    enabled: row.enabled !== false,
    realSendEnabled: row.realSendEnabled !== false,
    notifyCustomer: row.notifyCustomer !== false,
    notifyOwner: row.notifyOwner !== false,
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
  audience: SpaReminderAudience = 'customer',
): string {
  return `reminder:${appointmentId}:${offsetMinutes}:${audience}`;
}

export function renderReminderTemplate(
  template: string,
  vars: {
    customerName: string;
    serviceName: string;
    whenLabel: string;
    businessName?: string;
  },
): string {
  return String(template || '')
    .replace(/\{\{customerName\}\}/g, vars.customerName)
    .replace(/\{\{serviceName\}\}/g, vars.serviceName)
    .replace(/\{\{whenLabel\}\}/g, vars.whenLabel)
    .replace(/\{\{businessName\}\}/g, vars.businessName || 'el negocio');
}

/** Admin UI presets. Jobs table requires offset_minutes >= 15. */
export const SPA_REMINDER_OFFSET_PRESETS = [
  15, 30, 60, 120, 24 * 60,
] as const;

export function sanitizeReminderOffsetsMinutes(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .map((n) => Math.floor(Number(n)))
        .filter((n) => Number.isFinite(n) && n >= 15 && n <= 7 * 24 * 60),
    ),
  ).sort((a, b) => b - a);
}

export function planReminderJobs(params: {
  appointmentId: string;
  preferredStartAt: string;
  settings: SpaReminderSettings;
  now?: Date;
  /** Per-audience overrides (merchant create, Google-Calendar-like). */
  customerOffsetsMinutes?: number[];
  ownerOffsetsMinutes?: number[];
}): Array<{
  appointmentId: string;
  remindAt: string;
  offsetMinutes: number;
  templateKey: string;
  idempotencyKey: string;
  audience: SpaReminderAudience;
}> {
  if (!params.settings.enabled) return [];
  const start = new Date(params.preferredStartAt);
  if (Number.isNaN(start.getTime())) return [];
  const now = params.now || new Date();
  const jobs = [];
  const pairs: Array<{ audience: SpaReminderAudience; offsets: number[] }> =
    [];
  if (params.settings.notifyCustomer) {
    pairs.push({
      audience: 'customer',
      offsets:
        params.customerOffsetsMinutes ?? params.settings.offsetsMinutes,
    });
  }
  if (params.settings.notifyOwner) {
    pairs.push({
      audience: 'owner',
      offsets: params.ownerOffsetsMinutes ?? params.settings.offsetsMinutes,
    });
  }
  for (const { audience, offsets } of pairs) {
    for (const offset of offsets) {
      // Skip sub-15 offsets: DB check + not offered in admin presets.
      if (!Number.isFinite(offset) || offset < 15) continue;
      const remindAt = new Date(start.getTime() - offset * 60_000);
      if (remindAt.getTime() <= now.getTime()) continue;
      const templateKey = reminderTemplateKeyForOffset(offset, audience);
      jobs.push({
        appointmentId: params.appointmentId,
        remindAt: remindAt.toISOString(),
        offsetMinutes: offset,
        templateKey,
        audience,
        idempotencyKey: buildReminderIdempotencyKey(
          params.appointmentId,
          offset,
          audience,
        ),
      });
    }
  }
  return jobs;
}

export function notificationEventTypeForStatus(
  status: SpaAppointmentStatus,
): string {
  return `status_${status}`;
}
