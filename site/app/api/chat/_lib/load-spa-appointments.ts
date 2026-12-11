import 'server-only';

import {
  isScheduleConfigured,
  parseBusinessSchedule,
} from '../../_lib/business-hours';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import {
  appendDecisionHistory,
  asBusyBlockingSlots,
  buildCustomerAppointmentShareMessage,
  buildSpaAppointmentPanelUrl,
  buildSpaAppointmentPublicUrl,
  buildSpaMerchantConfirmedBody,
  buildSpaMerchantNewRequestBody,
  buildSpaMerchantStatusAlertBody,
  buildStatusNotificationBody,
  canTransitionSpaAppointmentStatus,
  evaluateSpaPreferredSlotAvailability,
  formatSpaDateTime,
  hasConfirmedSlotConflictWithBuffer,
  isSameSpaMinute,
  notificationEventTypeForStatus,
  parseSpaPreferredStartAt,
  parseSpaReminderSettings,
  planReminderJobs,
  renderReminderTemplate,
  resolveSpaServiceTiming,
  sanitizeReminderOffsetsMinutes,
  sanitizeSpaAppointmentDraft,
  spaCustomerEmailSubject,
  spaLocalDayParts,
  weekdayKeyForDayIso,
  type AppointmentSlot,
  type SpaAppointmentDraft,
  type SpaAppointmentDraftInput,
  type SpaAppointmentMerchantAction,
  type SpaAppointmentRecord,
  type SpaAppointmentStatus,
  type SpaDecisionEvent,
  type SpaReminderSettings,
} from './spa-appointments';
import { publicSiteUrl } from '../../_lib/public-site-url';
import { sendSpaAppointmentEmail } from '../../_lib/send-spa-appointment-email';
import { resolveSupervisionNotifyDestination } from './supervision-shared';

export type SpaCustomerNotifyMode = 'auto' | 'manual' | 'none';

export type SpaCustomerNotifyResult = {
  mode: SpaCustomerNotifyMode;
  deliveryStatus: 'sent' | 'failed' | 'skipped' | 'none' | 'manual';
  channel: 'whatsapp' | 'sim' | 'email' | null;
  reason?: string | null;
  /** Open WhatsApp (or WA Business) with prefilled text — manual or auto fallback. */
  openWhatsApp: boolean;
  whatsappText: string;
  customerPhoneDigits: string;
  appointmentUrl: string;
};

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

/** VE-local 0414… → 58414… so Wasender gets a real E.164 destination. */
function toWasenderDigits(value: string | null | undefined): string {
  const trimmed = String(value || '').trim();
  const digits = digitsOnly(trimmed);
  if (!digits) return '';
  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    return digits.replace(/^00/, '');
  }
  if (/^0\d{10}$/.test(digits)) return `58${digits.slice(1)}`;
  if (/^4\d{9}$/.test(digits) || /^2\d{9}$/.test(digits)) return `58${digits}`;
  return digits;
}

/**
 * Spa cita transactional WhatsApp (client + spa owner / any business).
 *
 * Always goes through the global `wasender_message_queue` (same path as
 * order notifications) so many comercios sending at once are serialized
 * ~1 msg / 5.2s by `process-wasender-queue`, with retries on 429.
 * Intentionally does NOT use PLATFORM_WA_ALLOWLIST.
 */
async function deliverSpaWhatsAppOrSim(params: {
  body: string;
  recipient?: string | null;
  comercioId?: string | null;
  appointmentId?: string | null;
  eventType?: string | null;
}): Promise<{
  channel: 'sim' | 'whatsapp';
  deliveryStatus: 'queued' | 'sent' | 'failed' | 'skipped';
  meta: Record<string, unknown>;
}> {
  const recipient = params.recipient || null;
  const digits = toWasenderDigits(recipient);
  if (!digits) {
    return {
      channel: 'sim',
      deliveryStatus: 'skipped',
      meta: {
        simulated: true,
        whatsapp_real: false,
        reason: 'missing_recipient',
      },
    };
  }

  try {
    const { loadWaEntryConfig } = await import('../../wa-entry/_lib/config');
    const cfg = loadWaEntryConfig();
    if (!cfg.allowRealWasender) {
      return {
        channel: 'sim',
        deliveryStatus: 'sent',
        meta: {
          simulated: true,
          whatsapp_real: false,
          reason: 'platform_real_wasender_off',
          recipient_digits: digits,
        },
      };
    }

    const { sendWhatsappText } = await import('../../_lib/send-order-whatsapp');
    const plain = params.body.replace(/\*/g, '');
    const e164 = digits.startsWith('+') ? digits : `+${digits}`;
    const dedupeKey =
      params.appointmentId && params.eventType
        ? `spa:${params.appointmentId}:${params.eventType}:${digits}`
        : undefined;
    const queued = await sendWhatsappText(e164, plain, {
      source: 'spa-appointments',
      comercioId: params.comercioId || null,
      dedupeKey,
    });
    const queueId =
      queued.response &&
      typeof queued.response === 'object' &&
      queued.response !== null &&
      'queueId' in queued.response
        ? String((queued.response as { queueId?: unknown }).queueId || '')
        : '';
    return {
      channel: 'whatsapp',
      deliveryStatus: queued.queued ? 'queued' : 'sent',
      meta: {
        simulated: false,
        whatsapp_real: true,
        via: 'wasender_message_queue',
        queue_id: queueId || null,
        recipient_digits: digits,
        already_processed: !queued.queued,
      },
    };
  } catch (err) {
    return {
      channel: 'whatsapp',
      deliveryStatus: 'failed',
      meta: {
        simulated: false,
        whatsapp_real: true,
        via: 'wasender_message_queue',
        recipient_digits: digits,
        error:
          err instanceof Error ? err.message.slice(0, 200) : 'wa_queue_failed',
      },
    };
  }
}

async function insertSpaNotificationRow(params: {
  appointmentId: string;
  comercioId: string;
  eventType: string;
  body: string;
  recipient?: string | null;
  metaExtra?: Record<string, unknown>;
  /** When false, only persist a skipped/manual row — do not call Wasender. */
  attemptDelivery?: boolean;
  /** Persist channel override (e.g. email) instead of WhatsApp/sim delivery. */
  channelOverride?: 'email' | 'sim' | 'whatsapp';
  deliveryStatusOverride?: 'queued' | 'sent' | 'failed' | 'skipped';
}): Promise<{
  channel: 'sim' | 'whatsapp' | 'email';
  deliveryStatus: 'queued' | 'sent' | 'failed' | 'skipped';
  meta: Record<string, unknown>;
}> {
  const attempt = params.attemptDelivery !== false;
  const delivered = params.channelOverride
    ? {
        channel: params.channelOverride,
        deliveryStatus: params.deliveryStatusOverride || ('skipped' as const),
        meta: {} as Record<string, unknown>,
      }
    : attempt
      ? await deliverSpaWhatsAppOrSim({
          body: params.body,
          recipient: params.recipient,
          comercioId: params.comercioId,
          appointmentId: params.appointmentId,
          eventType: params.eventType,
        })
      : {
          channel: 'sim' as const,
          deliveryStatus: 'skipped' as const,
          meta: {
            simulated: true,
            whatsapp_real: false,
            reason: 'delivery_skipped_by_mode',
          },
        };
  try {
    const sb = getServiceSupabaseClient();
    // One row per event + channel (customer WA, spa WA, and email can coexist).
    const { data: existing } = await sb
      .from('spa_appointment_notifications')
      .select('id')
      .eq('appointment_id', params.appointmentId)
      .eq('event_type', params.eventType)
      .eq('channel', delivered.channel)
      .limit(1)
      .maybeSingle();
    if (existing?.id) return delivered;

    await sb.from('spa_appointment_notifications').insert({
      appointment_id: params.appointmentId,
      comercio_id: params.comercioId,
      channel: delivered.channel,
      event_type: params.eventType,
      status: delivered.deliveryStatus,
      recipient: params.recipient || null,
      body: params.body,
      meta: { ...delivered.meta, ...(params.metaExtra || {}) },
    });
  } catch {
    /* notifications must not break the decision path */
  }
  return delivered;
}

async function resolveCustomerReminderOffsetsMinutes(
  comercioId: string,
  explicit?: number[] | null,
): Promise<number[]> {
  if (Array.isArray(explicit)) {
    return sanitizeReminderOffsetsMinutes(explicit);
  }
  try {
    const sb = getServiceSupabaseClient();
    const { data: shop } = await sb
      .from('comercios')
      .select('spa_reminder_settings')
      .eq('id', comercioId)
      .maybeSingle();
    const settings = parseSpaReminderSettings(shop?.spa_reminder_settings);
    if (!settings.enabled || !settings.notifyCustomer) return [];
    return settings.offsetsMinutes.slice();
  } catch {
    return [];
  }
}

async function enqueueAppointmentNotification(params: {
  appointmentId: string;
  comercioId: string;
  status: SpaAppointmentStatus;
  serviceName: string;
  customerName: string;
  whenIso: string;
  endIso?: string | null;
  proposedIso?: string | null;
  merchantNote?: string | null;
  recipient?: string | null;
  appointmentUrl?: string | null;
  businessName?: string | null;
  attemptDelivery?: boolean;
  metaExtra?: Record<string, unknown>;
  reminderOffsetsMinutes?: number[] | null;
}): Promise<{
  body: string;
  channel: 'sim' | 'whatsapp' | 'email';
  deliveryStatus: 'queued' | 'sent' | 'failed' | 'skipped';
  meta: Record<string, unknown>;
}> {
  const reminderOffsetsMinutes =
    params.status === 'confirmed'
      ? await resolveCustomerReminderOffsetsMinutes(
          params.comercioId,
          params.reminderOffsetsMinutes,
        )
      : undefined;
  const appointmentUrl =
    (params.appointmentUrl || '').trim() ||
    buildSpaAppointmentPublicUrl(params.appointmentId, publicSiteUrl);
  const body = buildStatusNotificationBody({
    status: params.status,
    serviceName: params.serviceName,
    customerName: params.customerName,
    whenIso: params.whenIso,
    endIso: params.endIso,
    proposedIso: params.proposedIso,
    merchantNote: params.merchantNote,
    appointmentUrl: appointmentUrl || null,
    businessName: params.businessName,
    reminderOffsetsMinutes,
  });
  const phoneRecipient = digitsOnly(params.recipient)
    ? params.recipient
    : null;
  const delivered = await insertSpaNotificationRow({
    appointmentId: params.appointmentId,
    comercioId: params.comercioId,
    eventType: notificationEventTypeForStatus(params.status),
    body,
    recipient: phoneRecipient,
    attemptDelivery: params.attemptDelivery,
    metaExtra: params.metaExtra,
  });
  return { body, ...delivered };
}

async function resolveSpaMerchantPhone(comercioId: string): Promise<{
  phone: string | null;
  source: string | null;
  businessName: string | null;
}> {
  const sb = getServiceSupabaseClient();
  const { data: row } = await sb
    .from('comercios')
    .select('nombre,whatsapp,branding_ia')
    .eq('id', comercioId)
    .maybeSingle();
  const branding = (row?.branding_ia || null) as {
    config_negocio?: Record<string, unknown>;
  } | null;
  const resolved = resolveSupervisionNotifyDestination({
    configNegocio: branding?.config_negocio || null,
    registeredWhatsapp: row?.whatsapp == null ? null : String(row.whatsapp),
  });
  return {
    phone: resolved?.phone || null,
    source: resolved?.source || null,
    businessName:
      row?.nombre == null ? null : String(row.nombre).trim() || null,
  };
}

async function enqueueCustomerAppointmentEmail(params: {
  appointmentId: string;
  comercioId: string;
  status: SpaAppointmentStatus;
  serviceName: string;
  customerName: string;
  customerEmail?: string | null;
  whenIso: string;
  endIso?: string | null;
  proposedIso?: string | null;
  merchantNote?: string | null;
  appointmentUrl?: string | null;
  businessName?: string | null;
  reminderOffsetsMinutes?: number[] | null;
}): Promise<{
  sent: boolean;
  deliveryStatus: 'sent' | 'failed' | 'skipped' | 'none';
  reason?: string | null;
}> {
  const email = (params.customerEmail || '').trim().toLowerCase();
  if (!email) {
    return { sent: false, deliveryStatus: 'none', reason: 'missing_email' };
  }
  const appointmentUrl =
    (params.appointmentUrl || '').trim() ||
    buildSpaAppointmentPublicUrl(params.appointmentId, publicSiteUrl);
  const reminderOffsetsMinutes =
    params.status === 'confirmed'
      ? Array.isArray(params.reminderOffsetsMinutes)
        ? params.reminderOffsetsMinutes
        : await resolveCustomerReminderOffsetsMinutes(params.comercioId)
      : undefined;
  const body = buildStatusNotificationBody({
    status: params.status,
    serviceName: params.serviceName,
    customerName: params.customerName,
    whenIso: params.whenIso,
    endIso: params.endIso,
    proposedIso: params.proposedIso,
    merchantNote: params.merchantNote,
    appointmentUrl,
    businessName: params.businessName,
    reminderOffsetsMinutes,
  });
  const subject = spaCustomerEmailSubject({
    status: params.status,
    businessName: params.businessName,
    serviceName: params.serviceName,
  });
  const result = await sendSpaAppointmentEmail({
    clientEmail: email,
    clientName: params.customerName,
    businessName: params.businessName,
    subject,
    textBody: body,
    appointmentUrl,
  });
  const deliveryStatus = result.ok
    ? ('sent' as const)
    : result.skipped
      ? ('skipped' as const)
      : ('failed' as const);
  const failReason = result.ok ? null : result.reason || null;
  await insertSpaNotificationRow({
    appointmentId: params.appointmentId,
    comercioId: params.comercioId,
    // Distinct from WA event_type — DB unique is (appointment_id, event_type).
    eventType: `email_${notificationEventTypeForStatus(params.status)}`,
    body,
    recipient: email,
    attemptDelivery: false,
    channelOverride: 'email',
    deliveryStatusOverride: deliveryStatus,
    metaExtra: {
      audience: 'customer',
      channel: 'email',
      reason: failReason,
      resend_id: result.ok ? result.id || null : null,
    },
  });
  return {
    sent: result.ok,
    deliveryStatus,
    reason: failReason,
  };
}

/** Organizer alert: spa admin WhatsApp (supervision / comercio.whatsapp). */
async function enqueueMerchantNewAppointmentAlert(params: {
  appointmentId: string;
  comercioId: string;
  serviceName: string;
  customerName: string;
  customerPhone?: string | null;
  whenIso: string;
  appointmentUrl?: string | null;
  businessName?: string | null;
}): Promise<{
  sent: boolean;
  recipientDigits: string | null;
  deliveryStatus: 'sent' | 'failed' | 'skipped' | 'none';
}> {
  try {
    const resolved = await resolveSpaMerchantPhone(params.comercioId);
    if (!resolved.phone) {
      return { sent: false, recipientDigits: null, deliveryStatus: 'none' };
    }

    const businessName = params.businessName || resolved.businessName;
    const appointmentUrl =
      params.appointmentUrl ||
      buildSpaAppointmentPanelUrl({
        appointmentId: params.appointmentId,
        comercioId: params.comercioId,
        siteBase: publicSiteUrl,
      });
    const body = buildSpaMerchantNewRequestBody({
      serviceName: params.serviceName,
      customerName: params.customerName,
      customerPhone: params.customerPhone,
      whenIso: params.whenIso,
      appointmentUrl,
      businessName,
    });
    const delivered = await insertSpaNotificationRow({
      appointmentId: params.appointmentId,
      comercioId: params.comercioId,
      eventType: 'merchant_new_request',
      body,
      recipient: resolved.phone,
      metaExtra: { audience: 'merchant', notify_source: resolved.source },
    });
    return {
      sent: delivered.deliveryStatus === 'sent',
      recipientDigits: digitsOnly(resolved.phone) || null,
      deliveryStatus:
        delivered.deliveryStatus === 'queued'
          ? 'sent'
          : delivered.deliveryStatus,
    };
  } catch {
    return { sent: false, recipientDigits: null, deliveryStatus: 'failed' };
  }
}

/** Spa WhatsApp when merchant creates a confirmed cita from the agenda. */
async function enqueueMerchantConfirmedAppointmentAlert(params: {
  appointmentId: string;
  comercioId: string;
  serviceName: string;
  customerName: string;
  customerPhone?: string | null;
  whenIso: string;
  appointmentUrl?: string | null;
  businessName?: string | null;
}): Promise<{
  sent: boolean;
  recipientDigits: string | null;
  deliveryStatus: 'sent' | 'failed' | 'skipped' | 'none';
}> {
  try {
    const resolved = await resolveSpaMerchantPhone(params.comercioId);
    if (!resolved.phone) {
      return { sent: false, recipientDigits: null, deliveryStatus: 'none' };
    }
    const businessName = params.businessName || resolved.businessName;
    const appointmentUrl =
      params.appointmentUrl ||
      buildSpaAppointmentPanelUrl({
        appointmentId: params.appointmentId,
        comercioId: params.comercioId,
        siteBase: publicSiteUrl,
      });
    const body = buildSpaMerchantConfirmedBody({
      serviceName: params.serviceName,
      customerName: params.customerName,
      customerPhone: params.customerPhone,
      whenIso: params.whenIso,
      appointmentUrl,
      businessName,
    });
    const delivered = await insertSpaNotificationRow({
      appointmentId: params.appointmentId,
      comercioId: params.comercioId,
      eventType: 'merchant_confirmed',
      body,
      recipient: resolved.phone,
      metaExtra: { audience: 'merchant', notify_source: resolved.source },
    });
    return {
      sent: delivered.deliveryStatus === 'sent',
      recipientDigits: digitsOnly(resolved.phone) || null,
      deliveryStatus:
        delivered.deliveryStatus === 'queued'
          ? 'sent'
          : delivered.deliveryStatus,
    };
  } catch {
    return { sent: false, recipientDigits: null, deliveryStatus: 'failed' };
  }
}

/** Spa WhatsApp copy of status changes (cancel / reject / reschedule / confirm). */
async function enqueueMerchantStatusAlert(params: {
  appointment: SpaAppointmentRecord;
  businessName?: string | null;
}): Promise<void> {
  try {
    const resolved = await resolveSpaMerchantPhone(params.appointment.comercioId);
    if (!resolved.phone) return;
    const appointmentUrl = buildSpaAppointmentPanelUrl({
      appointmentId: params.appointment.id,
      comercioId: params.appointment.comercioId,
      siteBase: publicSiteUrl,
    });
    const body = buildSpaMerchantStatusAlertBody({
      status: params.appointment.status,
      serviceName: params.appointment.serviceName,
      customerName: params.appointment.customerName,
      customerPhone: params.appointment.customerPhone,
      whenIso: params.appointment.preferredStartAt,
      proposedIso: params.appointment.proposedStartAt,
      appointmentUrl,
      businessName: params.businessName || resolved.businessName,
    });
    await insertSpaNotificationRow({
      appointmentId: params.appointment.id,
      comercioId: params.appointment.comercioId,
      eventType: `merchant_status_${params.appointment.status}`,
      body,
      recipient: resolved.phone,
      metaExtra: { audience: 'merchant', notify_source: resolved.source },
    });
  } catch {
    /* fail soft */
  }
}

/** Customer WA + email + spa WA after a status change. */
async function notifyAppointmentStatusChange(params: {
  appointment: SpaAppointmentRecord;
  businessName?: string | null;
  notifyMerchant?: boolean;
}): Promise<void> {
  const appointmentUrl = buildSpaAppointmentPublicUrl(
    params.appointment.id,
    publicSiteUrl,
  );
  let businessName = params.businessName || null;
  if (!businessName) {
    try {
      const resolved = await resolveSpaMerchantPhone(params.appointment.comercioId);
      businessName = resolved.businessName;
    } catch {
      /* ignore */
    }
  }
  await enqueueAppointmentNotification({
    appointmentId: params.appointment.id,
    comercioId: params.appointment.comercioId,
    status: params.appointment.status,
    serviceName: params.appointment.serviceName,
    customerName: params.appointment.customerName,
    whenIso: params.appointment.preferredStartAt,
    endIso: params.appointment.preferredEndAt,
    proposedIso: params.appointment.proposedStartAt,
    merchantNote: params.appointment.merchantNote,
    recipient: params.appointment.customerPhone,
    appointmentUrl,
    businessName,
    attemptDelivery: true,
    metaExtra: { notify_audience: 'customer' },
  });
  if (params.appointment.customerEmail) {
    await enqueueCustomerAppointmentEmail({
      appointmentId: params.appointment.id,
      comercioId: params.appointment.comercioId,
      status: params.appointment.status,
      serviceName: params.appointment.serviceName,
      customerName: params.appointment.customerName,
      customerEmail: params.appointment.customerEmail,
      whenIso: params.appointment.preferredStartAt,
      endIso: params.appointment.preferredEndAt,
      proposedIso: params.appointment.proposedStartAt,
      merchantNote: params.appointment.merchantNote,
      appointmentUrl,
      businessName,
    });
  }
  if (params.notifyMerchant !== false) {
    await enqueueMerchantStatusAlert({
      appointment: params.appointment,
      businessName,
    });
  }
}

/** Cancel pending reminder jobs (cancel / reject / time change). */
async function cancelPendingReminderJobs(params: {
  appointmentId: string;
  reason: string;
}): Promise<void> {
  try {
    const sb = getServiceSupabaseClient();
    await sb
      .from('spa_appointment_reminder_jobs')
      .update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
        meta: { reason: params.reason },
      })
      .eq('appointment_id', params.appointmentId)
      .eq('status', 'pending');
  } catch {
    /* fail soft */
  }
}

/**
 * Schedule reminder jobs after confirm (default: 30m; custom offsets if spa admin set them).
 * Real Wasender only when platform gates allow; otherwise jobs stay pending
 * until due and then skip with an explicit reason (never fake “sent”).
 */
async function enqueueReminderJobsForConfirmed(params: {
  appointment: SpaAppointmentRecord;
  reminderOverride?: {
    notifyCustomer?: boolean;
    notifyOwner?: boolean;
    customerOffsetsMinutes?: number[];
    ownerOffsetsMinutes?: number[];
  };
}): Promise<void> {
  try {
    const sb = getServiceSupabaseClient();
    await cancelPendingReminderJobs({
      appointmentId: params.appointment.id,
      reason: 'reschedule_or_reconfirm',
    });
    const { data: shop } = await sb
      .from('comercios')
      .select('nombre,whatsapp,spa_reminder_settings,branding_ia')
      .eq('id', params.appointment.comercioId)
      .maybeSingle();
    const base = parseSpaReminderSettings(shop?.spa_reminder_settings);
    const override = params.reminderOverride;
    const settings: SpaReminderSettings = {
      ...base,
      notifyCustomer:
        override?.notifyCustomer !== undefined
          ? override.notifyCustomer
          : base.notifyCustomer,
      notifyOwner:
        override?.notifyOwner !== undefined
          ? override.notifyOwner
          : base.notifyOwner,
    };
    const planned = planReminderJobs({
      appointmentId: params.appointment.id,
      preferredStartAt: params.appointment.preferredStartAt,
      settings,
      customerOffsetsMinutes: override?.customerOffsetsMinutes,
      ownerOffsetsMinutes: override?.ownerOffsetsMinutes,
    });
    if (planned.length === 0) return;

    const whenLabel = formatSpaDateTime(params.appointment.preferredStartAt);
    const businessName = String(shop?.nombre || 'el spa').trim() || 'el spa';
    const branding = (shop?.branding_ia || null) as {
      config_negocio?: Record<string, unknown>;
    } | null;
    const ownerPhone =
      resolveSupervisionNotifyDestination({
        configNegocio: branding?.config_negocio || null,
        registeredWhatsapp:
          shop?.whatsapp == null ? null : String(shop.whatsapp),
      })?.phone || null;

    for (const job of planned) {
      const { data: existingJob } = await sb
        .from('spa_appointment_reminder_jobs')
        .select('id,status')
        .eq('idempotency_key', job.idempotencyKey)
        .maybeSingle();
      // Never re-queue a reminder that already delivered.
      if (existingJob && String(existingJob.status) === 'sent') continue;

      const template =
        settings.templates[job.templateKey] ||
        (job.audience === 'owner'
          ? settings.templates.reminder_owner_2h
          : settings.templates.reminder_24h) ||
        '';
      const body = renderReminderTemplate(template, {
        customerName: params.appointment.customerName,
        serviceName: params.appointment.serviceName,
        whenLabel,
        businessName,
      });
      await sb.from('spa_appointment_reminder_jobs').upsert(
        {
          appointment_id: job.appointmentId,
          comercio_id: params.appointment.comercioId,
          remind_at: job.remindAt,
          offset_minutes: job.offsetMinutes,
          template_key: job.templateKey,
          idempotency_key: job.idempotencyKey,
          channel: 'whatsapp',
          status: 'pending',
          body,
          updated_at: new Date().toISOString(),
          meta: {
            real_send_enabled: settings.realSendEnabled,
            audience: job.audience,
            owner_phone: job.audience === 'owner' ? ownerPhone : null,
            preferred_start_at: params.appointment.preferredStartAt,
          },
        },
        { onConflict: 'idempotency_key' },
      );
    }
  } catch {
    /* reminder table may be missing until P0 migration — fail soft */
  }
}

/**
 * Reminder delivery: same Wasender queue as confirmation messages (rate-limited).
 * Any valid client/spa recipient (not gated by PLATFORM_WA_ALLOWLIST).
 */
async function deliverSpaReminderWhatsApp(params: {
  body: string;
  recipient?: string | null;
  preferReal: boolean;
  comercioId?: string | null;
  appointmentId?: string | null;
  eventType?: string | null;
}): Promise<{
  channel: 'sim' | 'whatsapp';
  deliveryStatus: 'queued' | 'sent' | 'failed' | 'skipped';
  meta: Record<string, unknown>;
}> {
  if (!params.preferReal) {
    return {
      channel: 'sim',
      deliveryStatus: 'skipped',
      meta: {
        simulated: false,
        whatsapp_real: false,
        reason: 'commerce_real_send_disabled',
      },
    };
  }
  return deliverSpaWhatsAppOrSim({
    body: params.body,
    recipient: params.recipient,
    comercioId: params.comercioId,
    appointmentId: params.appointmentId,
    eventType: params.eventType,
  });
}

/**
 * Process due reminder jobs (cron). Real Wasender when armed.
 * Skips without pretending delivery when real send is unavailable.
 * Retries only `failed` (not `sent` / `skipped`).
 */
export async function processDueSpaReminderJobs(params?: {
  limit?: number;
  now?: Date;
}): Promise<{ processed: number; sent: number; skipped: number; failed: number }> {
  const out = { processed: 0, sent: 0, skipped: 0, failed: 0 };
  try {
    const sb = getServiceSupabaseClient();
    const now = (params?.now || new Date()).toISOString();
    const limit = Math.min(50, Math.max(1, params?.limit || 20));
    const { data: due, error } = await sb
      .from('spa_appointment_reminder_jobs')
      .select(
        'id,appointment_id,comercio_id,body,meta,idempotency_key,status',
      )
      .in('status', ['pending', 'failed'])
      .lte('remind_at', now)
      .order('remind_at', { ascending: true })
      .limit(limit);
    if (error || !due?.length) return out;

    for (const row of due) {
      out.processed += 1;
      const metaPrev =
        typeof row.meta === 'object' && row.meta
          ? (row.meta as Record<string, unknown>)
          : {};
      const { data: appt } = await sb
        .from('spa_appointment_requests')
        .select('id,status,customer_phone,customer_name,preferred_start_at')
        .eq('id', row.appointment_id)
        .maybeSingle();
      if (!appt || String(appt.status) !== 'confirmed') {
        await sb
          .from('spa_appointment_reminder_jobs')
          .update({
            status: 'cancelled',
            updated_at: new Date().toISOString(),
            meta: {
              ...metaPrev,
              reason: 'appointment_not_confirmed',
            },
          })
          .eq('id', row.id);
        out.skipped += 1;
        continue;
      }

      const preferredStartRaw =
        (typeof metaPrev.preferred_start_at === 'string'
          ? metaPrev.preferred_start_at
          : null) ||
        (typeof appt.preferred_start_at === 'string'
          ? appt.preferred_start_at
          : null);
      const preferredStartMs = preferredStartRaw
        ? Date.parse(preferredStartRaw)
        : NaN;
      // Never send a late “en 30 minutos” after the cita already started.
      if (Number.isFinite(preferredStartMs) && preferredStartMs <= Date.now()) {
        await sb
          .from('spa_appointment_reminder_jobs')
          .update({
            status: 'skipped',
            updated_at: new Date().toISOString(),
            meta: {
              ...metaPrev,
              reason: 'appointment_already_started',
              skipped_at: new Date().toISOString(),
            },
          })
          .eq('id', row.id);
        out.skipped += 1;
        continue;
      }

      const audience =
        metaPrev.audience === 'owner' ? 'owner' : 'customer';
      let recipient: string | null = null;
      if (audience === 'owner') {
        recipient =
          typeof metaPrev.owner_phone === 'string'
            ? metaPrev.owner_phone
            : null;
        if (!recipient) {
          const { data: shop } = await sb
            .from('comercios')
            .select('whatsapp,branding_ia')
            .eq('id', row.comercio_id)
            .maybeSingle();
          const branding = (shop?.branding_ia || null) as {
            config_negocio?: Record<string, unknown>;
          } | null;
          recipient =
            resolveSupervisionNotifyDestination({
              configNegocio: branding?.config_negocio || null,
              registeredWhatsapp:
                shop?.whatsapp == null ? null : String(shop.whatsapp),
            })?.phone || null;
        }
      } else {
        recipient = (appt.customer_phone as string | null) || null;
      }

      const preferReal = metaPrev.real_send_enabled !== false;
      const delivered = await deliverSpaReminderWhatsApp({
        body: String(row.body || ''),
        recipient,
        preferReal,
        comercioId: String(row.comercio_id || ''),
        appointmentId: String(row.appointment_id || ''),
        eventType: String(row.idempotency_key || `reminder:${row.id}`),
      });
      const nextStatus =
        delivered.deliveryStatus === 'sent' ||
        delivered.deliveryStatus === 'queued'
          ? 'sent'
          : delivered.deliveryStatus === 'failed'
            ? 'failed'
            : 'skipped';
      if (nextStatus === 'sent') out.sent += 1;
      else if (nextStatus === 'failed') out.failed += 1;
      else out.skipped += 1;

      await sb
        .from('spa_appointment_reminder_jobs')
        .update({
          status: nextStatus,
          channel: delivered.channel,
          updated_at: new Date().toISOString(),
          meta: {
            ...metaPrev,
            ...delivered.meta,
            audience,
            last_attempt_at: new Date().toISOString(),
          },
        })
        .eq('id', row.id);

      // Ledger only when something was attempted or skipped with a reason.
      try {
        const sb2 = getServiceSupabaseClient();
        const { data: existing } = await sb2
          .from('spa_appointment_notifications')
          .select('id')
          .eq('appointment_id', row.appointment_id)
          .eq('event_type', String(row.idempotency_key || `reminder:${row.id}`))
          .limit(1)
          .maybeSingle();
        if (!existing?.id) {
          await sb2.from('spa_appointment_notifications').insert({
            appointment_id: String(row.appointment_id),
            comercio_id: String(row.comercio_id),
            channel: delivered.channel,
            event_type: String(row.idempotency_key || `reminder:${row.id}`),
            status: nextStatus,
            recipient: recipient || null,
            body: String(row.body || ''),
            meta: {
              ...delivered.meta,
              audience,
              from_reminder_job: row.id,
            },
          });
        }
      } catch {
        /* ledger best-effort */
      }
    }
  } catch {
    /* cron must never throw into callers */
  }
  return out;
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
  | {
      ok: true;
      appointment: SpaAppointmentRecord;
      appointmentUrl: string;
      businessName: string | null;
    }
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
      .select('horarios,nombre')
      .eq('id', params.comercioId)
      .maybeSingle();
    const businessName =
      shopRow?.nombre == null ? null : String(shopRow.nombre).trim() || null;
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
          customer_phone:
            toWasenderDigits(draft.customerPhone) || draft.customerPhone,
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
            customer_phone:
              toWasenderDigits(draft.customerPhone) || draft.customerPhone,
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
    const appointmentUrl = buildSpaAppointmentPublicUrl(
      appointment.id,
      publicSiteUrl,
    );

    // Both WA go through the global wasender queue (serialized ~5.2s apart).
    await enqueueAppointmentNotification({
      appointmentId: appointment.id,
      comercioId: appointment.comercioId,
      status: 'pending',
      serviceName: appointment.serviceName,
      customerName: appointment.customerName,
      whenIso: appointment.preferredStartAt,
      endIso: appointment.preferredEndAt,
      recipient: appointment.customerPhone,
      appointmentUrl,
      businessName,
      attemptDelivery: true,
      metaExtra: { source: 'chatbot_request', notify_audience: 'customer' },
    });
    await enqueueMerchantNewAppointmentAlert({
      appointmentId: appointment.id,
      comercioId: appointment.comercioId,
      serviceName: appointment.serviceName,
      customerName: appointment.customerName,
      customerPhone: appointment.customerPhone,
      whenIso: appointment.preferredStartAt,
      businessName,
    });
    if (appointment.customerEmail) {
      await enqueueCustomerAppointmentEmail({
        appointmentId: appointment.id,
        comercioId: appointment.comercioId,
        status: 'pending',
        serviceName: appointment.serviceName,
        customerName: appointment.customerName,
        customerEmail: appointment.customerEmail,
        whenIso: appointment.preferredStartAt,
        endIso: appointment.preferredEndAt,
        appointmentUrl,
        businessName,
      });
    }
    return { ok: true, appointment, appointmentUrl, businessName };
  } catch {
    return { ok: false, error: 'save_failed', status: 502 };
  }
}

type CancelSpaAppointmentAuth =
  | {
      mode: 'session';
      comercioId: string;
      appointmentId: string;
      consumerSessionId: string;
    }
  | {
      /** Public /cita UUID link is the capability token. */
      mode: 'public_link';
      appointmentId: string;
    };

async function cancelSpaAppointmentShared(
  params: CancelSpaAppointmentAuth,
): Promise<
  | { ok: true; appointment: SpaAppointmentRecord; businessName: string | null }
  | { ok: false; error: string; status: number }
> {
  const appointmentId = String(params.appointmentId || '').trim();
  if (!appointmentId) {
    return { ok: false, error: 'missing_fields', status: 400 };
  }
  if (params.mode === 'session' && !String(params.consumerSessionId || '').trim()) {
    return { ok: false, error: 'missing_fields', status: 400 };
  }

  const cancelNote =
    params.mode === 'public_link'
      ? 'Cancelada por el cliente desde el enlace de la cita.'
      : 'Cancelada por el cliente desde el chat.';

  try {
    const sb = getServiceSupabaseClient();
    let query = sb
      .from('spa_appointment_requests')
      .select(SELECT_COLS)
      .eq('id', appointmentId);
    if (params.mode === 'session') {
      query = query.eq('comercio_id', params.comercioId);
    }
    const { data: row, error } = await query.maybeSingle();
    if (error) {
      if (isMissingTable(error.message)) {
        return { ok: false, error: 'migration_pending', status: 503 };
      }
      return { ok: false, error: 'load_failed', status: 502 };
    }
    if (!row) return { ok: false, error: 'not_found', status: 404 };
    const current = mapRow(row as DbRow);
    const comercioId = current.comercioId;

    if (params.mode === 'session') {
      const sessionId = String(params.consumerSessionId || '').trim();
      if (
        !current.consumerSessionId ||
        current.consumerSessionId !== sessionId
      ) {
        return { ok: false, error: 'forbidden', status: 403 };
      }
    }

    if (current.status === 'cancelled') {
      const { data: shop } = await sb
        .from('comercios')
        .select('nombre')
        .eq('id', comercioId)
        .maybeSingle();
      return {
        ok: true,
        appointment: current,
        businessName:
          shop?.nombre == null ? null : String(shop.nombre).trim() || null,
      };
    }
    if (current.status !== 'pending' && current.status !== 'reschedule_proposed') {
      return { ok: false, error: 'invalid_transition', status: 400 };
    }

    // decided_by is uuid (staff auth id) — never write labels like "consumer".
    const { data: updated, error: updErr } = await sb
      .from('spa_appointment_requests')
      .update({
        status: 'cancelled',
        decided_at: new Date().toISOString(),
        decided_by: null,
        merchant_note: cancelNote,
        updated_at: new Date().toISOString(),
        decision_history: appendDecisionHistory(current.decisionHistory, {
          at: new Date().toISOString(),
          action: 'cancel',
          fromStatus: current.status,
          toStatus: 'cancelled',
          by: 'consumer',
          note: cancelNote,
        }),
      })
      .eq('id', appointmentId)
      .eq('comercio_id', comercioId)
      .select(SELECT_COLS)
      .maybeSingle();

    if (updErr || !updated) {
      // Legacy / schema mismatch — fall back to a minimal cancel write.
      if (
        updErr &&
        /decision_history|decided_by|decided_at|invalid input syntax|column .* does not exist/i.test(
          updErr.message,
        )
      ) {
        const legacy = await sb
          .from('spa_appointment_requests')
          .update({
            status: 'cancelled',
            merchant_note: cancelNote,
            updated_at: new Date().toISOString(),
          })
          .eq('id', appointmentId)
          .eq('comercio_id', comercioId)
          .select(SELECT_COLS_LEGACY)
          .maybeSingle();
        if (legacy.error || !legacy.data) {
          return { ok: false, error: 'save_failed', status: 502 };
        }
        const appointment = mapRow(legacy.data as DbRow);
        await cancelPendingReminderJobs({
          appointmentId: appointment.id,
          reason: 'status_cancelled',
        });
        await notifyAppointmentStatusChange({ appointment });
        const { data: shop } = await sb
          .from('comercios')
          .select('nombre')
          .eq('id', comercioId)
          .maybeSingle();
        return {
          ok: true,
          appointment,
          businessName:
            shop?.nombre == null ? null : String(shop.nombre).trim() || null,
        };
      }
      return { ok: false, error: 'save_failed', status: 502 };
    }

    const appointment = mapRow(updated as DbRow);
    await cancelPendingReminderJobs({
      appointmentId: appointment.id,
      reason: 'status_cancelled',
    });
    await notifyAppointmentStatusChange({ appointment });
    const { data: shop } = await sb
      .from('comercios')
      .select('nombre')
      .eq('id', comercioId)
      .maybeSingle();
    return {
      ok: true,
      appointment,
      businessName:
        shop?.nombre == null ? null : String(shop.nombre).trim() || null,
    };
  } catch {
    return { ok: false, error: 'save_failed', status: 502 };
  }
}

/** Consumer cancels their own pending request (session-bound). */
export async function cancelSpaAppointmentByConsumer(params: {
  comercioId: string;
  appointmentId: string;
  consumerSessionId: string;
}): Promise<
  | { ok: true; appointment: SpaAppointmentRecord; businessName: string | null }
  | { ok: false; error: string; status: number }
> {
  return cancelSpaAppointmentShared({
    mode: 'session',
    comercioId: params.comercioId,
    appointmentId: params.appointmentId,
    consumerSessionId: params.consumerSessionId,
  });
}

/** Cancel via public /cita UUID link (capability token). */
export async function cancelSpaAppointmentByPublicLink(params: {
  appointmentId: string;
}): Promise<
  | { ok: true; appointment: SpaAppointmentRecord; businessName: string | null }
  | { ok: false; error: string; status: number }
> {
  return cancelSpaAppointmentShared({
    mode: 'public_link',
    appointmentId: params.appointmentId,
  });
}

function parseCustomerNotifyMode(raw: unknown): SpaCustomerNotifyMode {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (v === 'manual' || v === 'none' || v === 'auto') return v;
  return 'auto';
}

/**
 * Merchant/admin creates a cita already confirmed (agenda block), with
 * WhatsApp/email contact + custom reminder offsets (Google-Calendar-like).
 */
export async function createMerchantSpaAppointment(params: {
  comercioId: string;
  input: SpaAppointmentDraftInput;
  decidedBy?: string | null;
  merchantNote?: string | null;
  /** Immediate WA on create: auto (Wasender), manual (open WA), none. */
  customerNotifyMode?: unknown;
  /** Scheduled customer reminders (independent of immediate mode). */
  notifyCustomer?: boolean;
  notifyOwner?: boolean;
  customerOffsetsMinutes?: unknown;
  ownerOffsetsMinutes?: unknown;
}): Promise<
  | {
      ok: true;
      appointment: SpaAppointmentRecord;
      remindersQueued: number;
      customerNotify: SpaCustomerNotifyResult;
    }
  | { ok: false; error: string; status: number; missing?: string[] }
> {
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
  const customerNotifyMode: SpaCustomerNotifyMode =
    params.customerNotifyMode != null
      ? parseCustomerNotifyMode(params.customerNotifyMode)
      : params.notifyCustomer === false
        ? 'none'
        : 'auto';
  const notifyCustomerReminders = params.notifyCustomer !== false;
  const notifyOwner = params.notifyOwner !== false;
  const customerOffsets = sanitizeReminderOffsetsMinutes(
    params.customerOffsetsMinutes,
  );
  const ownerOffsets = sanitizeReminderOffsetsMinutes(
    params.ownerOffsetsMinutes,
  );

  const phoneDigits = digitsOnly(draft.customerPhone);
  if (customerNotifyMode === 'auto' || customerNotifyMode === 'manual') {
    if (!phoneDigits) {
      return { ok: false, error: 'customer_phone_required', status: 400 };
    }
  }
  if (notifyCustomerReminders) {
    const hasEmail = Boolean(draft.customerEmail);
    if (!phoneDigits && !hasEmail) {
      return { ok: false, error: 'customer_contact_required', status: 400 };
    }
    if (customerOffsets.length === 0) {
      return { ok: false, error: 'customer_reminder_required', status: 400 };
    }
  }
  if (notifyOwner && ownerOffsets.length === 0) {
    return { ok: false, error: 'owner_reminder_required', status: 400 };
  }

  const timing = resolveSpaServiceTiming({
    durationMinutes: draft.durationMinutes,
    serviceName: draft.serviceName,
  });
  const note = String(params.merchantNote || '')
    .trim()
    .slice(0, 500) || null;

  try {
    const sb = getServiceSupabaseClient();
    const { data: shopRow } = await sb
      .from('comercios')
      .select('horarios,nombre')
      .eq('id', params.comercioId)
      .maybeSingle();
    const businessName =
      shopRow?.nombre == null ? null : String(shopRow.nombre).trim() || null;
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

    const nowIso = new Date().toISOString();
    const history: SpaDecisionEvent[] = [
      {
        at: nowIso,
        action: 'created',
        fromStatus: null,
        toStatus: 'confirmed',
        note: 'Cita creada y confirmada por el negocio.',
      },
    ];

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
          consumer_session_id: null,
          status: 'confirmed',
          merchant_note: note,
          decided_at: nowIso,
          decided_by: params.decidedBy || null,
          decision_history: history,
        })
        .select(SELECT_COLS)
        .maybeSingle();
      data = (inserted.data as DbRow | null) || null;
      error = inserted.error;
      if (
        error &&
        /buffer_minutes|decision_history|decided_at|decided_by|column .* does not exist/i.test(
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
            status: 'confirmed',
            merchant_note: note,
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
    const appointmentUrl = buildSpaAppointmentPublicUrl(
      appointment.id,
      publicSiteUrl,
    );
    const reminderOffsetsForMessage = notifyCustomerReminders
      ? customerOffsets
      : [];
    const whatsappText = buildCustomerAppointmentShareMessage({
      status: 'confirmed',
      serviceName: appointment.serviceName,
      customerName: appointment.customerName,
      whenIso: appointment.preferredStartAt,
      appointmentUrl,
      businessName,
      merchantNote: note,
      reminderOffsetsMinutes: reminderOffsetsForMessage,
    });

    let customerNotify: SpaCustomerNotifyResult = {
      mode: customerNotifyMode,
      deliveryStatus: 'none',
      channel: null,
      openWhatsApp: false,
      whatsappText,
      customerPhoneDigits: phoneDigits,
      appointmentUrl,
    };

    if (customerNotifyMode === 'auto') {
      const delivered = await enqueueAppointmentNotification({
        appointmentId: appointment.id,
        comercioId: appointment.comercioId,
        status: 'confirmed',
        serviceName: appointment.serviceName,
        customerName: appointment.customerName,
        whenIso: appointment.preferredStartAt,
        endIso: appointment.preferredEndAt,
        merchantNote: note,
        recipient: appointment.customerPhone,
        appointmentUrl,
        businessName,
        attemptDelivery: true,
        metaExtra: { notify_mode: 'auto' },
        reminderOffsetsMinutes: reminderOffsetsForMessage,
      });
      const sent = delivered.deliveryStatus === 'sent';
      const reason =
        typeof delivered.meta.reason === 'string'
          ? delivered.meta.reason
          : typeof delivered.meta.error === 'string'
            ? delivered.meta.error
            : null;
      customerNotify = {
        mode: 'auto',
        deliveryStatus: sent
          ? 'sent'
          : delivered.deliveryStatus === 'failed'
            ? 'failed'
            : 'skipped',
        channel:
          delivered.channel === 'whatsapp' || delivered.channel === 'sim'
            ? delivered.channel
            : null,
        reason,
        // Fail open to manual WhatsApp when Wasender cannot deliver.
        openWhatsApp: !sent && Boolean(phoneDigits),
        whatsappText,
        customerPhoneDigits: phoneDigits,
        appointmentUrl,
      };
    } else if (customerNotifyMode === 'manual') {
      await insertSpaNotificationRow({
        appointmentId: appointment.id,
        comercioId: appointment.comercioId,
        eventType: notificationEventTypeForStatus('confirmed'),
        body: buildStatusNotificationBody({
          status: 'confirmed',
          serviceName: appointment.serviceName,
          customerName: appointment.customerName,
          whenIso: appointment.preferredStartAt,
          endIso: appointment.preferredEndAt,
          merchantNote: note,
          appointmentUrl,
          businessName,
          reminderOffsetsMinutes: reminderOffsetsForMessage,
        }),
        recipient: appointment.customerPhone,
        attemptDelivery: false,
        metaExtra: { notify_mode: 'manual', open_whatsapp: true },
      });
      customerNotify = {
        mode: 'manual',
        deliveryStatus: 'manual',
        channel: null,
        openWhatsApp: true,
        whatsappText,
        customerPhoneDigits: phoneDigits,
        appointmentUrl,
      };
    } else {
      await insertSpaNotificationRow({
        appointmentId: appointment.id,
        comercioId: appointment.comercioId,
        eventType: notificationEventTypeForStatus('confirmed'),
        body: buildStatusNotificationBody({
          status: 'confirmed',
          serviceName: appointment.serviceName,
          customerName: appointment.customerName,
          whenIso: appointment.preferredStartAt,
          endIso: appointment.preferredEndAt,
          merchantNote: note,
          appointmentUrl,
          businessName,
          reminderOffsetsMinutes: reminderOffsetsForMessage,
        }),
        recipient: appointment.customerPhone || appointment.customerEmail,
        attemptDelivery: false,
        metaExtra: { notify_mode: 'none' },
      });
      customerNotify = {
        mode: 'none',
        deliveryStatus: 'none',
        channel: null,
        openWhatsApp: false,
        whatsappText,
        customerPhoneDigits: phoneDigits,
        appointmentUrl,
      };
    }

    // Always notify the spa WhatsApp when a confirmed cita is created.
    await enqueueMerchantConfirmedAppointmentAlert({
      appointmentId: appointment.id,
      comercioId: appointment.comercioId,
      serviceName: appointment.serviceName,
      customerName: appointment.customerName,
      customerPhone: appointment.customerPhone,
      whenIso: appointment.preferredStartAt,
      appointmentUrl,
      businessName,
    });

    // Email the client when an address was provided (independent of WA mode).
    if (appointment.customerEmail) {
      await enqueueCustomerAppointmentEmail({
        appointmentId: appointment.id,
        comercioId: appointment.comercioId,
        status: 'confirmed',
        serviceName: appointment.serviceName,
        customerName: appointment.customerName,
        customerEmail: appointment.customerEmail,
        whenIso: appointment.preferredStartAt,
        endIso: appointment.preferredEndAt,
        merchantNote: note,
        appointmentUrl,
        businessName,
        reminderOffsetsMinutes: reminderOffsetsForMessage,
      });
    }

    await enqueueReminderJobsForConfirmed({
      appointment,
      reminderOverride: {
        notifyCustomer: notifyCustomerReminders,
        notifyOwner,
        customerOffsetsMinutes: customerOffsets,
        ownerOffsetsMinutes: ownerOffsets,
      },
    });

    const planned = planReminderJobs({
      appointmentId: appointment.id,
      preferredStartAt: appointment.preferredStartAt,
      settings: {
        ...parseSpaReminderSettings(null),
        notifyCustomer: notifyCustomerReminders,
        notifyOwner,
      },
      customerOffsetsMinutes: customerOffsets,
      ownerOffsetsMinutes: ownerOffsets,
    });

    return {
      ok: true,
      appointment,
      remindersQueued: planned.length,
      customerNotify,
    };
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
        await notifyAppointmentStatusChange({ appointment });
        if (appointment.status === 'confirmed') {
          await enqueueReminderJobsForConfirmed({ appointment });
        }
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
    if (
      appointment.status === 'cancelled' ||
      appointment.status === 'rejected' ||
      appointment.status === 'reschedule_proposed'
    ) {
      await cancelPendingReminderJobs({
        appointmentId: appointment.id,
        reason: `status_${appointment.status}`,
      });
    }
    await notifyAppointmentStatusChange({ appointment });
    if (appointment.status === 'confirmed') {
      await enqueueReminderJobsForConfirmed({ appointment });
    }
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
