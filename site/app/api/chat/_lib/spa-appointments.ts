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
