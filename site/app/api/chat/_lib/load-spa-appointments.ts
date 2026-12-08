import 'server-only';

import {
  isScheduleConfigured,
  parseBusinessSchedule,
} from '../../_lib/business-hours';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import {
  appendDecisionHistory,
  asBusyBlockingSlots,
  buildStatusNotificationBody,
  canTransitionSpaAppointmentStatus,
  evaluateSpaPreferredSlotAvailability,
  hasConfirmedSlotConflictWithBuffer,
  isSameSpaMinute,
  notificationEventTypeForStatus,
  parseSpaPreferredStartAt,
  resolveSpaServiceTiming,
  sanitizeSpaAppointmentDraft,
  spaLocalDayParts,
  weekdayKeyForDayIso,
  type AppointmentSlot,
  type SpaAppointmentDraft,
  type SpaAppointmentDraftInput,
  type SpaAppointmentMerchantAction,
  type SpaAppointmentRecord,
  type SpaAppointmentStatus,
  type SpaDecisionEvent,
} from './spa-appointments';

type DbRow = {
  id: string;
  comercio_id: string;
  service_product_id: string | null;
  service_name: string;
  preferred_start_at: string;
  preferred_end_at: string | null;
  duration_minutes: number | null;
  buffer_minutes?: number | null;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  customer_notes: string | null;
  consumer_session_id: string | null;
  status: SpaAppointmentStatus;
  proposed_start_at: string | null;
  proposed_end_at: string | null;
  merchant_note: string | null;
  decision_history?: SpaDecisionEvent[] | null;
  created_at: string;
  updated_at: string;
};

function mapRow(row: DbRow): SpaAppointmentRecord {
  return {
    id: row.id,
    comercioId: row.comercio_id,
    serviceProductId: row.service_product_id,
    serviceName: row.service_name,
    preferredStartAt: row.preferred_start_at,
    preferredEndAt:
      row.preferred_end_at ||
      new Date(
        new Date(row.preferred_start_at).getTime() +
          (row.duration_minutes || 60) * 60_000,
      ).toISOString(),
    durationMinutes: row.duration_minutes || 60,
    bufferMinutes: row.buffer_minutes ?? 0,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email,
    customerNotes: row.customer_notes,
    consumerSessionId: row.consumer_session_id,
    status: row.status,
    proposedStartAt: row.proposed_start_at,
    proposedEndAt: row.proposed_end_at,
    merchantNote: row.merchant_note,
    decisionHistory: Array.isArray(row.decision_history)
      ? row.decision_history
      : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_COLS =
  'id,comercio_id,service_product_id,service_name,preferred_start_at,preferred_end_at,duration_minutes,buffer_minutes,customer_name,customer_phone,customer_email,customer_notes,consumer_session_id,status,proposed_start_at,proposed_end_at,merchant_note,decision_history,created_at,updated_at';

const SELECT_COLS_LEGACY =
  'id,comercio_id,service_product_id,service_name,preferred_start_at,preferred_end_at,duration_minutes,customer_name,customer_phone,customer_email,customer_notes,consumer_session_id,status,proposed_start_at,proposed_end_at,merchant_note,created_at,updated_at';

function isMissingTable(message: string): boolean {
  return /spa_appointment_requests|spa_appointment_notifications|does not exist|schema cache/i.test(
    message,
  );
}

function digitsOnly(value: string | null | undefined): string {
  return String(value || '').replace(/\D+/g, '');
}

/**
 * Prefer real WhatsApp when Wasender is armed AND recipient is allowlisted.
 * Everyone else stays on channel=sim (fail-closed; no blast to random customers).
 */
async function enqueueAppointmentNotification(params: {
  appointmentId: string;
  comercioId: string;
  status: SpaAppointmentStatus;
  serviceName: string;
  customerName: string;
  whenIso: string;
  proposedIso?: string | null;
  merchantNote?: string | null;
  recipient?: string | null;
}): Promise<void> {
  const body = buildStatusNotificationBody({
    status: params.status,
    serviceName: params.serviceName,
    customerName: params.customerName,
    whenIso: params.whenIso,
    proposedIso: params.proposedIso,
    merchantNote: params.merchantNote,
  });
  const recipient = params.recipient || null;
  const digits = digitsOnly(recipient);

  let channel: 'sim' | 'whatsapp' = 'sim';
  let deliveryStatus: 'queued' | 'sent' | 'failed' | 'skipped' = 'sent';
  let meta: Record<string, unknown> = {
    simulated: true,
    whatsapp_real: false,
  };

  try {
    const { isAllowlisted, loadWaEntryConfig } = await import(
      '../../wa-entry/_lib/config'
    );
    const { sendWasenderDirect } = await import(
      '../../wa-entry/_lib/wasender-direct'
    );
    const cfg = loadWaEntryConfig();
    if (cfg.allowRealWasender && digits && isAllowlisted(cfg, digits)) {
      const plain = body.replace(/\*/g, '');
      const sent = await sendWasenderDirect({
        toDigits: digits,
        text: plain,
      });
      channel = 'whatsapp';
      if (sent.ok) {
        deliveryStatus = 'sent';
        meta = {
          simulated: false,
          whatsapp_real: true,
          msgId: sent.msgId ?? null,
        };
      } else {
        deliveryStatus = 'failed';
        meta = {
          simulated: false,
          whatsapp_real: true,
          error: sent.error || 'wasender_send_failed',
        };
      }
    } else if (cfg.allowRealWasender && digits && cfg.enforceAllowlist) {
      deliveryStatus = 'skipped';
      meta = {
        simulated: true,
        whatsapp_real: false,
        reason: 'recipient_not_allowlisted',
      };
    }
  } catch (err) {
    meta = {
      ...meta,
      wa_attempt_error:
        err instanceof Error ? err.message.slice(0, 200) : 'wa_attempt_failed',
    };
  }

  const eventType = notificationEventTypeForStatus(params.status);
  try {
    const sb = getServiceSupabaseClient();
    // Idempotency: never enqueue the same status event twice for one appointment.
    const { data: existing } = await sb
      .from('spa_appointment_notifications')
      .select('id')
      .eq('appointment_id', params.appointmentId)
      .eq('event_type', eventType)
      .limit(1)
      .maybeSingle();
    if (existing?.id) return;

    await sb.from('spa_appointment_notifications').insert({
      appointment_id: params.appointmentId,
      comercio_id: params.comercioId,
      channel,
      event_type: eventType,
      status: deliveryStatus,
      recipient,
      body,
      meta,
    });
  } catch {
    /* notifications must not break the decision path */
  }
}

/** Confirmed + pending windows for overlap checks (public create / tools). */
export async function loadSpaBusyAppointmentSlots(
  comercioId: string,
): Promise<
  | { ok: true; slots: AppointmentSlot[] }
  | { ok: false; error: string; status: number }
> {
  try {
    const sb = getServiceSupabaseClient();
    const { data: busyRows, error: confErr } = await sb
      .from('spa_appointment_requests')
      .select(
        'id,preferred_start_at,preferred_end_at,duration_minutes,status,buffer_minutes',
      )
      .eq('comercio_id', comercioId)
      .in('status', ['confirmed', 'pending']);
    if (confErr && isMissingTable(confErr.message)) {
      return { ok: false, error: 'migration_pending', status: 503 };
    }
    if (confErr) return { ok: false, error: 'load_failed', status: 502 };

    const mapped: AppointmentSlot[] = (busyRows || []).map((r) => ({
      id: String(r.id),
      status: String(r.status || 'pending') as AppointmentSlot['status'],
      startAt: String(r.preferred_start_at),
      endAt:
        (r.preferred_end_at as string) ||
        new Date(
          new Date(String(r.preferred_start_at)).getTime() +
            (Number(r.duration_minutes) || 60) * 60_000,
        ).toISOString(),
    }));
    const confirmed = mapped.filter((r) => r.status === 'confirmed');
    const pending = mapped.filter((r) => r.status === 'pending');
    return { ok: true, slots: asBusyBlockingSlots(confirmed, pending) };
  } catch {
    return { ok: false, error: 'load_failed', status: 502 };
  }
}

export async function createSpaAppointmentRequest(params: {
  comercioId: string;
  input: SpaAppointmentDraftInput;
}): Promise<
  | { ok: true; appointment: SpaAppointmentRecord }
  | { ok: false; error: string; status: number; missing?: string[] }
> {
  // Client submits an already-sanitized draft ISO — parse absolute (no 2nd Caracas shift).
  const sanitized = sanitizeSpaAppointmentDraft(params.input, {
    preferredTimeMode: 'absolute',
  });
  if (sanitized.ok === false) {
    return {
      ok: false,
      error: sanitized.error,
      status: 400,
      missing: sanitized.missing,
    };
  }
  const draft = sanitized.draft;
  const timing = resolveSpaServiceTiming({
    durationMinutes: draft.durationMinutes,
    serviceName: draft.serviceName,
  });

  try {
    const sb = getServiceSupabaseClient();

    const { data: shopRow } = await sb
      .from('comercios')
      .select('horarios')
      .eq('id', params.comercioId)
      .maybeSingle();
    const schedule = parseBusinessSchedule(shopRow?.horarios);
    const configured = isScheduleConfigured(schedule);
    const tz = schedule.timezone || 'America/Caracas';
    const dayIso = spaLocalDayParts(
      new Date(draft.preferredStartAt),
      tz,
    ).dayIso;
    const dayKey = weekdayKeyForDayIso(dayIso, tz);
    const daySched = schedule.days[dayKey];

    const busy = await loadSpaBusyAppointmentSlots(params.comercioId);
    if (busy.ok === false) {
      return { ok: false, error: busy.error, status: busy.status };
    }

    const gate = evaluateSpaPreferredSlotAvailability({
      preferredStartAt: draft.preferredStartAt,
      preferredEndAt: draft.preferredEndAt,
      durationMinutes: timing.durationMinutes,
      bufferMinutes: timing.bufferMinutes,
      scheduleConfigured: configured,
      dayOpen: Boolean(daySched?.open),
      openRanges: daySched?.ranges || [],
      busy: busy.slots,
      timeZone: tz,
    });
    if (gate.ok === false) {
      return {
        ok: false,
        error: gate.error,
        status: gate.error === 'slot_unavailable' ? 409 : 400,
      };
    }
    const createdEvent: SpaDecisionEvent = {
      at: new Date().toISOString(),
      action: 'created',
      fromStatus: null,
      toStatus: 'pending',
      note: 'Solicitud creada por el cliente (aún no confirmada).',
    };

    let data: DbRow | null = null;
    let error: { message: string } | null = null;
    {
      const inserted = await sb
        .from('spa_appointment_requests')
        .insert({
          comercio_id: params.comercioId,
          service_product_id: draft.serviceProductId,
          service_name: draft.serviceName,
          preferred_start_at: draft.preferredStartAt,
          preferred_end_at: draft.preferredEndAt,
          duration_minutes: timing.durationMinutes,
          buffer_minutes: timing.bufferMinutes,
          customer_name: draft.customerName,
          customer_phone: draft.customerPhone,
          customer_email: draft.customerEmail,
          customer_notes: draft.customerNotes,
          consumer_session_id: draft.consumerSessionId,
          status: 'pending',
          decision_history: [createdEvent],
        })
        .select(SELECT_COLS)
        .maybeSingle();
      data = (inserted.data as DbRow | null) || null;
      error = inserted.error;
      // Migration P0 columns may be missing — retry without them.
      if (
        error &&
        /buffer_minutes|decision_history|column .* does not exist/i.test(
          error.message,
        )
      ) {
        const legacy = await sb
          .from('spa_appointment_requests')
          .insert({
            comercio_id: params.comercioId,
            service_product_id: draft.serviceProductId,
            service_name: draft.serviceName,
            preferred_start_at: draft.preferredStartAt,
            preferred_end_at: draft.preferredEndAt,
            duration_minutes: timing.durationMinutes,
            customer_name: draft.customerName,
            customer_phone: draft.customerPhone,
            customer_email: draft.customerEmail,
            customer_notes: draft.customerNotes,
            consumer_session_id: draft.consumerSessionId,
            status: 'pending',
          })
          .select(SELECT_COLS_LEGACY)
          .maybeSingle();
        data = (legacy.data as DbRow | null) || null;
        error = legacy.error;
      }
    }

    if (error) {
      if (isMissingTable(error.message)) {
        return { ok: false, error: 'migration_pending', status: 503 };
      }
      return { ok: false, error: 'save_failed', status: 502 };
    }
    if (!data) return { ok: false, error: 'save_failed', status: 502 };

    const appointment = mapRow(data as DbRow);
    await enqueueAppointmentNotification({
      appointmentId: appointment.id,
      comercioId: appointment.comercioId,
      status: 'pending',
      serviceName: appointment.serviceName,
      customerName: appointment.customerName,
      whenIso: appointment.preferredStartAt,
      recipient: appointment.customerPhone || appointment.customerEmail,
    });
    return { ok: true, appointment };
  } catch {
    return { ok: false, error: 'save_failed', status: 502 };
  }
}

export async function listSpaAppointmentRequests(params: {
  comercioId: string;
  status?: SpaAppointmentStatus | null;
  limit?: number;
}): Promise<
  | { ok: true; appointments: SpaAppointmentRecord[] }
  | { ok: false; error: string; status: number }
> {
  try {
    const sb = getServiceSupabaseClient();
    const limit = Math.min(100, Math.max(1, params.limit || 40));
    let q = sb
      .from('spa_appointment_requests')
      .select(SELECT_COLS)
      .eq('comercio_id', params.comercioId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (params.status) q = q.eq('status', params.status);
    const first = await q;
    let rows: DbRow[] | null = (first.data as DbRow[] | null) || null;
    let error = first.error;
    if (
      error &&
      /buffer_minutes|decision_history|column .* does not exist/i.test(
        error.message,
      )
    ) {
      let q2 = sb
        .from('spa_appointment_requests')
        .select(SELECT_COLS_LEGACY)
        .eq('comercio_id', params.comercioId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (params.status) q2 = q2.eq('status', params.status);
      const legacy = await q2;
      rows = (legacy.data as DbRow[] | null) || null;
      error = legacy.error;
    }
    if (error) {
      if (isMissingTable(error.message)) {
        return { ok: false, error: 'migration_pending', status: 503 };
      }
      return { ok: false, error: 'load_failed', status: 502 };
    }
    return {
      ok: true,
      appointments: (rows || []).map((row) => mapRow(row)),
    };
  } catch {
    return { ok: false, error: 'load_failed', status: 502 };
  }
}

export async function decideSpaAppointmentRequest(params: {
  comercioId: string;
  appointmentId: string;
  action: SpaAppointmentMerchantAction;
  proposedStartAt?: string | null;
  durationMinutes?: number | null;
  merchantNote?: string | null;
  decidedBy?: string | null;
}): Promise<
  | { ok: true; appointment: SpaAppointmentRecord }
  | { ok: false; error: string; status: number }
> {
  try {
    const sb = getServiceSupabaseClient();
    let existing: DbRow | null = null;
    let loadErr: { message: string } | null = null;
    {
      const loaded = await sb
        .from('spa_appointment_requests')
        .select(SELECT_COLS)
        .eq('id', params.appointmentId)
        .eq('comercio_id', params.comercioId)
        .maybeSingle();
      existing = (loaded.data as DbRow | null) || null;
      loadErr = loaded.error;
      if (
        loadErr &&
        /buffer_minutes|decision_history|column .* does not exist/i.test(
          loadErr.message,
        )
      ) {
        const legacy = await sb
          .from('spa_appointment_requests')
          .select(SELECT_COLS_LEGACY)
          .eq('id', params.appointmentId)
          .eq('comercio_id', params.comercioId)
          .maybeSingle();
        existing = (legacy.data as DbRow | null) || null;
        loadErr = legacy.error;
      }
    }
    if (loadErr) {
      if (isMissingTable(loadErr.message)) {
        return { ok: false, error: 'migration_pending', status: 503 };
      }
      return { ok: false, error: 'load_failed', status: 502 };
    }
    if (!existing) return { ok: false, error: 'not_found', status: 404 };

    const current = mapRow(existing as DbRow);
    const transition = canTransitionSpaAppointmentStatus(
      current.status,
      params.action,
    );
    if (transition.ok === false) {
      return {
        ok: false,
        error: transition.error,
        status: transition.error === 'already_cancelled' ? 409 : 400,
      };
    }

    let nextStatus: SpaAppointmentStatus = transition.to;
    let proposedStartAt: string | null = current.proposedStartAt;
    let proposedEndAt: string | null = current.proposedEndAt;
    const preferredStartAt = current.preferredStartAt;
    const preferredEndAt = current.preferredEndAt;

    if (params.action === 'confirm') {
      // Atomic path (advisory lock + overlap inside one transaction).
      const note =
        typeof params.merchantNote === 'string'
          ? params.merchantNote.trim().slice(0, 500) || null
          : null;
      const { data: rpcRaw, error: rpcErr } = await sb.rpc(
        'spa_confirm_appointment_request',
        {
          p_appointment_id: params.appointmentId,
          p_comercio_id: params.comercioId,
          p_merchant_note: note,
          p_decided_by: params.decidedBy || null,
        },
      );
      if (rpcErr) {
        if (isMissingTable(rpcErr.message) || /spa_confirm_appointment_request|function .* does not exist/i.test(rpcErr.message)) {
          // Fallback only when RPC not applied yet (non-atomic; preview should apply 21-*.sql).
          const { data: confirmedRows, error: confErr } = await sb
            .from('spa_appointment_requests')
            .select(
              'id,preferred_start_at,preferred_end_at,duration_minutes,status',
            )
            .eq('comercio_id', params.comercioId)
            .eq('status', 'confirmed');
          if (confErr) {
            if (isMissingTable(confErr.message)) {
              return { ok: false, error: 'migration_pending', status: 503 };
            }
            return { ok: false, error: 'load_failed', status: 502 };
          }
          const clash = hasConfirmedSlotConflictWithBuffer(
            {
              startAt: preferredStartAt,
              endAt: preferredEndAt,
              ignoreId: current.id,
            },
            (confirmedRows || []).map((r) => ({
              id: String(r.id),
              status: 'confirmed' as const,
              startAt: String(r.preferred_start_at),
              endAt:
                (r.preferred_end_at as string) ||
                new Date(
                  new Date(String(r.preferred_start_at)).getTime() +
                    (Number(r.duration_minutes) || 60) * 60_000,
                ).toISOString(),
            })),
            current.bufferMinutes || 0,
          );
          if (clash) {
            return { ok: false, error: 'slot_unavailable', status: 409 };
          }
          nextStatus = 'confirmed';
        } else {
          return { ok: false, error: 'load_failed', status: 502 };
        }
      } else {
        const payload =
          rpcRaw && typeof rpcRaw === 'object'
            ? (rpcRaw as { ok?: boolean; error?: string; appointment?: DbRow })
            : null;
        if (!payload || payload.ok === false) {
          const err = payload?.error || 'confirm_failed';
          const status = err === 'slot_unavailable' ? 409 : err === 'not_found' ? 404 : 400;
          return { ok: false, error: err, status };
        }
        if (!payload.appointment) {
          return { ok: false, error: 'save_failed', status: 502 };
        }
        const appointment = mapRow(payload.appointment as DbRow);
        await enqueueAppointmentNotification({
          appointmentId: appointment.id,
          comercioId: appointment.comercioId,
          status: appointment.status,
          serviceName: appointment.serviceName,
          customerName: appointment.customerName,
          whenIso: appointment.preferredStartAt,
          proposedIso: appointment.proposedStartAt,
          merchantNote: appointment.merchantNote,
          recipient: appointment.customerPhone || appointment.customerEmail,
        });
        return { ok: true, appointment };
      }
    } else if (params.action === 'propose_reschedule') {
      // Merchant panel sends absolute UTC ISO (Caracas wall already converted).
      // Honor Z / offsets as-is — never re-apply model wall-clock shifting.
      const start = params.proposedStartAt
        ? parseSpaPreferredStartAt(params.proposedStartAt, 'absolute')
        : null;
      if (!start || Number.isNaN(start.getTime())) {
        return { ok: false, error: 'proposed_start_required', status: 400 };
      }
      if (isSameSpaMinute(start.toISOString(), current.preferredStartAt)) {
        return { ok: false, error: 'same_slot', status: 400 };
      }
      const duration =
        params.durationMinutes &&
        Number.isFinite(params.durationMinutes) &&
        params.durationMinutes >= 15
          ? Math.floor(params.durationMinutes)
          : current.durationMinutes;
      proposedStartAt = start.toISOString();
      proposedEndAt = new Date(
        start.getTime() + duration * 60_000,
      ).toISOString();

      const { data: shopRow } = await sb
        .from('comercios')
        .select('horarios')
        .eq('id', params.comercioId)
        .maybeSingle();
      const schedule = parseBusinessSchedule(shopRow?.horarios);
      const configured = isScheduleConfigured(schedule);
      const tz = schedule.timezone || 'America/Caracas';
      const dayIso = spaLocalDayParts(start, tz).dayIso;
      const dayKey = weekdayKeyForDayIso(dayIso, tz);
      const daySched = schedule.days[dayKey];
      const busy = await loadSpaBusyAppointmentSlots(params.comercioId);
      if (busy.ok === false) {
        return { ok: false, error: busy.error, status: busy.status };
      }
      const gate = evaluateSpaPreferredSlotAvailability({
        preferredStartAt: proposedStartAt,
        preferredEndAt: proposedEndAt,
        durationMinutes: duration,
        bufferMinutes: current.bufferMinutes || 0,
        scheduleConfigured: configured,
        dayOpen: Boolean(daySched?.open),
        openRanges: daySched?.ranges || [],
        busy: busy.slots,
        timeZone: tz,
        ignoreId: current.id,
      });
      if (gate.ok === false) {
        return {
          ok: false,
          error: gate.error,
          status: gate.error === 'slot_unavailable' ? 409 : 400,
        };
      }
    }

    const note =
      typeof params.merchantNote === 'string'
        ? params.merchantNote.trim().slice(0, 500) || null
        : null;

    const historyEvent: SpaDecisionEvent = {
      at: new Date().toISOString(),
      action: params.action,
      fromStatus: current.status,
      toStatus: nextStatus,
      by: params.decidedBy || null,
      note,
      proposedStartAt,
    };
    const decisionHistory = appendDecisionHistory(
      current.decisionHistory,
      historyEvent,
    );

    let updated: DbRow | null = null;
    let updErr: { message: string } | null = null;
    {
      const res = await sb
        .from('spa_appointment_requests')
        .update({
          status: nextStatus,
          proposed_start_at: proposedStartAt,
          proposed_end_at: proposedEndAt,
          preferred_start_at: preferredStartAt,
          preferred_end_at: preferredEndAt,
          merchant_note: note,
          decision_history: decisionHistory,
          decided_at: new Date().toISOString(),
          decided_by: params.decidedBy || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', current.id)
        .eq('comercio_id', params.comercioId)
        .select(SELECT_COLS)
        .maybeSingle();
      updated = (res.data as DbRow | null) || null;
      updErr = res.error;
      if (
        updErr &&
        /decision_history|buffer_minutes|column .* does not exist/i.test(
          updErr.message,
        )
      ) {
        const legacy = await sb
          .from('spa_appointment_requests')
          .update({
            status: nextStatus,
            proposed_start_at: proposedStartAt,
            proposed_end_at: proposedEndAt,
            preferred_start_at: preferredStartAt,
            preferred_end_at: preferredEndAt,
            merchant_note: note,
            decided_at: new Date().toISOString(),
            decided_by: params.decidedBy || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', current.id)
          .eq('comercio_id', params.comercioId)
          .select(SELECT_COLS_LEGACY)
          .maybeSingle();
        updated = (legacy.data as DbRow | null) || null;
        updErr = legacy.error;
      }
    }

    if (updErr) return { ok: false, error: 'save_failed', status: 502 };
    if (!updated) return { ok: false, error: 'save_failed', status: 502 };

    const appointment = mapRow(updated as DbRow);
    await enqueueAppointmentNotification({
      appointmentId: appointment.id,
      comercioId: appointment.comercioId,
      status: appointment.status,
      serviceName: appointment.serviceName,
      customerName: appointment.customerName,
      whenIso: appointment.preferredStartAt,
      proposedIso: appointment.proposedStartAt,
      merchantNote: appointment.merchantNote,
      recipient: appointment.customerPhone || appointment.customerEmail,
    });
    return { ok: true, appointment };
  } catch {
    return { ok: false, error: 'save_failed', status: 502 };
  }
}

export async function listSpaAppointmentNotifications(params: {
  comercioId: string;
  appointmentId?: string;
  limit?: number;
}): Promise<
  | {
      ok: true;
      notifications: Array<{
        id: string;
        appointmentId: string;
        channel: string;
        eventType: string;
        status: string;
        body: string;
        recipient: string | null;
        createdAt: string;
      }>;
    }
  | { ok: false; error: string; status: number }
> {
  try {
    const sb = getServiceSupabaseClient();
    const limit = Math.min(100, Math.max(1, params.limit || 40));
    let q = sb
      .from('spa_appointment_notifications')
      .select(
        'id,appointment_id,channel,event_type,status,body,recipient,created_at',
      )
      .eq('comercio_id', params.comercioId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (params.appointmentId) q = q.eq('appointment_id', params.appointmentId);
    const { data, error } = await q;
    if (error) {
      if (isMissingTable(error.message)) {
        return { ok: false, error: 'migration_pending', status: 503 };
      }
      return { ok: false, error: 'load_failed', status: 502 };
    }
    return {
      ok: true,
      notifications: (data || []).map((row) => ({
        id: String(row.id),
        appointmentId: String(row.appointment_id),
        channel: String(row.channel),
        eventType: String(row.event_type),
        status: String(row.status),
        body: String(row.body || ''),
        recipient:
          typeof row.recipient === 'string' ? row.recipient : null,
        createdAt: String(row.created_at),
      })),
    };
  } catch {
    return { ok: false, error: 'load_failed', status: 502 };
  }
}

export type { SpaAppointmentDraft };
