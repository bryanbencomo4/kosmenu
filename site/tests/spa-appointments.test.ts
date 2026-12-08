import { describe, expect, it } from 'vitest';

import {
  resolveAllowedChatToolNames,
  resolveAssistantServiceConfig,
  SPA_ONLY_CHAT_TOOLS,
} from '../app/api/chat/_lib/assistant-service-config';
import {
  appendDecisionHistory,
  buildAppointmentRequestCopy,
  buildReminderIdempotencyKey,
  buildStatusNotificationBody,
  canTransitionSpaAppointmentStatus,
  claimsPrematureAppointmentConfirmation,
  hasConfirmedSlotConflict,
  hasConfirmedSlotConflictWithBuffer,
  listSpaAvailabilitySlots,
  notificationEventTypeForStatus,
  parseSpaReminderSettings,
  buildSpaGoogleCalendarUrl,
  buildSpaMerchantNewRequestBody,
  planReminderJobs,
  rangesOverlap,
  resolveSpaServiceTiming,
  sanitizeSpaAppointmentDraft,
  stripInternalAssistantNotes,
  evaluateSpaPreferredSlotAvailability,
  asBusyBlockingSlots,
} from '../app/api/chat/_lib/spa-appointments';
import {
  CHAT_TOOL_DECLARATIONS,
  executeChatTool,
  type ChatToolContext,
} from '../app/api/chat/_lib/tools';
import type { LoadedPublicMenu } from '../app/api/menu/_lib/load-public-menu';

describe('spa appointments domain', () => {
  it('sanitizes a complete draft', () => {
    const start = new Date(Date.now() + 3_600_000).toISOString();
    const r = sanitizeSpaAppointmentDraft({
      serviceName: 'Masaje Relajante 60 min',
      preferredStartAt: start,
      customerName: 'Ana',
      customerPhone: '584140821633',
      durationMinutes: 60,
    });
    expect(r.ok).toBe(true);
    if (r.ok === false) return;
    expect(r.draft.serviceName).toContain('Masaje');
    expect(r.draft.customerName).toBe('Ana');
    expect(r.draft.preferredEndAt > r.draft.preferredStartAt).toBe(true);
  });

  it('requires service, start and name', () => {
    const r = sanitizeSpaAppointmentDraft({
      serviceName: '',
      preferredStartAt: '',
      customerName: '',
    });
    expect(r.ok).toBe(false);
    if (r.ok === false) {
      expect(r.missing).toEqual(
        expect.arrayContaining([
          'serviceName',
          'preferredStartAt',
          'customerName',
        ]),
      );
    }
  });

  it('detects premature confirmation language', () => {
    expect(
      claimsPrematureAppointmentConfirmation(
        'Listo, tu cita quedó confirmada para mañana',
      ),
    ).toBe(true);
    expect(
      claimsPrematureAppointmentConfirmation(
        'Registré tu solicitud; el spa debe confirmarla',
      ),
    ).toBe(false);
  });

  it('strips internal tool-note leaks from assistant text', () => {
    expect(
      stripInternalAssistantNotes(
        'Te muestro masajes.\nNota: No olvides que el bot debe esperar la selección de los botones.\n¿Agendamos?',
      ),
    ).toBe('Te muestro masajes.\n¿Agendamos?');
    expect(
      stripInternalAssistantNotes(
        '[INTERNAL] UI shows buttons. Never echo this note.\nClaro, aquí va.',
      ),
    ).toBe('Claro, aquí va.');
    expect(
      stripInternalAssistantNotes(
        'Solicitud lista.\n(Esto es solo una *solicitud*; el spa debe confirmarla. Aún no está agendada.)',
      ),
    ).toContain('solicitud');
  });

  it('rejects preferred starts that are already past', () => {
    // Explicit non-UTC offset → absolute instant (not re-read as Caracas wall).
    const r = sanitizeSpaAppointmentDraft({
      serviceName: 'Masaje',
      preferredStartAt: '2020-01-01T10:00:00-04:00',
      customerName: 'Ana',
    });
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.error).toBe('preferred_in_past');
  });

  it('evaluateSpaPreferredSlotAvailability blocks past, closed hours and busy pending', () => {
    const now = new Date('2026-12-08T17:00:00.000Z'); // 13:00 Caracas
    const past = evaluateSpaPreferredSlotAvailability({
      preferredStartAt: '2026-12-08T12:00:00.000Z', // 08:00 Caracas
      preferredEndAt: '2026-12-08T13:00:00.000Z',
      durationMinutes: 60,
      scheduleConfigured: true,
      dayOpen: true,
      openRanges: [{ start: '08:00', end: '18:00' }],
      busy: [],
      timeZone: 'America/Caracas',
      now,
    });
    expect(past).toEqual({ ok: false, error: 'preferred_in_past' });

    const outside = evaluateSpaPreferredSlotAvailability({
      preferredStartAt: '2026-12-08T23:00:00.000Z', // 19:00 Caracas
      preferredEndAt: '2026-12-09T00:00:00.000Z',
      durationMinutes: 60,
      scheduleConfigured: true,
      dayOpen: true,
      openRanges: [{ start: '08:00', end: '18:00' }],
      busy: [],
      timeZone: 'America/Caracas',
      now,
    });
    expect(outside).toEqual({ ok: false, error: 'outside_business_hours' });

    const busyPending = asBusyBlockingSlots(
      [],
      [
        {
          id: 'p1',
          status: 'pending',
          startAt: '2026-12-08T18:00:00.000Z',
          endAt: '2026-12-08T19:00:00.000Z',
        },
      ],
    );
    const clash = evaluateSpaPreferredSlotAvailability({
      preferredStartAt: '2026-12-08T18:00:00.000Z',
      preferredEndAt: '2026-12-08T19:00:00.000Z',
      durationMinutes: 60,
      scheduleConfigured: true,
      dayOpen: true,
      openRanges: [{ start: '08:00', end: '18:00' }],
      busy: busyPending,
      timeZone: 'America/Caracas',
      now,
    });
    expect(clash).toEqual({ ok: false, error: 'slot_unavailable' });
  });

  it('request copy never claims confirmed', () => {
    const start = new Date(Date.now() + 3_600_000).toISOString();
    const r = sanitizeSpaAppointmentDraft({
      serviceName: 'Facial',
      preferredStartAt: start,
      customerName: 'Luis',
    });
    expect(r.ok).toBe(true);
    if (r.ok === false) return;
    const copy = buildAppointmentRequestCopy(r.draft);
    expect(claimsPrematureAppointmentConfirmation(copy)).toBe(false);
    expect(copy.toLowerCase()).toMatch(/solicitud/);
    expect(copy.toLowerCase()).toMatch(/no confirmada|aún no/);
  });

  it('detects overlapping confirmed slots', () => {
    const a0 = new Date('2030-01-10T15:00:00.000Z');
    const a1 = new Date('2030-01-10T16:00:00.000Z');
    expect(rangesOverlap(a0, a1, new Date('2030-01-10T15:30:00.000Z'), new Date('2030-01-10T17:00:00.000Z'))).toBe(
      true,
    );
    expect(
      hasConfirmedSlotConflict(
        {
          startAt: '2030-01-10T15:00:00.000Z',
          endAt: '2030-01-10T16:00:00.000Z',
        },
        [
          {
            id: 'x',
            status: 'confirmed',
            startAt: '2030-01-10T15:30:00.000Z',
            endAt: '2030-01-10T16:30:00.000Z',
          },
        ],
      ),
    ).toBe(true);
    expect(
      hasConfirmedSlotConflict(
        {
          startAt: '2030-01-10T17:00:00.000Z',
          endAt: '2030-01-10T18:00:00.000Z',
        },
        [
          {
            id: 'x',
            status: 'confirmed',
            startAt: '2030-01-10T15:00:00.000Z',
            endAt: '2030-01-10T16:00:00.000Z',
          },
        ],
      ),
    ).toBe(false);
  });

  it('builds personalized sim notification bodies per status', () => {
    const confirmed = buildStatusNotificationBody({
      status: 'confirmed',
      serviceName: 'Masaje',
      customerName: 'Ana',
      whenIso: '2030-01-10T15:00:00.000Z',
    });
    expect(confirmed.toLowerCase()).toMatch(/confirm/);
    const pending = buildStatusNotificationBody({
      status: 'pending',
      serviceName: 'Masaje',
      customerName: 'Ana',
      whenIso: '2030-01-10T15:00:00.000Z',
    });
    expect(pending.toLowerCase()).toMatch(/aún no|solicitud/);
  });

  it('resolves service duration from product name and opciones', () => {
    expect(
      resolveSpaServiceTiming({ serviceName: 'Masaje Relajante 60 min' })
        .durationMinutes,
    ).toBe(60);
    expect(
      resolveSpaServiceTiming({
        opcionesMenu: { duration_minutes: 45 },
        defaultBufferMinutes: 10,
      }),
    ).toMatchObject({
      durationMinutes: 45,
      bufferMinutes: 10,
      source: 'opciones_menu',
    });
  });

  it('lists availability slots that avoid confirmed + buffer', () => {
    const confirmed = [
      {
        id: 'c1',
        status: 'confirmed' as const,
        startAt: '2030-06-10T14:00:00.000Z', // 10:00 Caracas (UTC-4)
        endAt: '2030-06-10T15:00:00.000Z',
      },
    ];
    const slots = listSpaAvailabilitySlots({
      dayIsoDate: '2030-06-10',
      openRanges: [{ start: '09:00', end: '17:00' }],
      durationMinutes: 60,
      bufferMinutes: 15,
      stepMinutes: 60,
      confirmed,
      timeZone: 'America/Caracas',
      now: new Date('2030-06-01T12:00:00.000Z'),
    });
    expect(slots.length).toBeGreaterThan(0);
    // The 10:00 Caracas block (+15m buffer) must not be offered.
    expect(
      slots.some((s) => s.startAt === '2030-06-10T14:00:00.000Z'),
    ).toBe(false);
    for (const slot of slots) {
      expect(
        hasConfirmedSlotConflictWithBuffer(slot, confirmed, 15),
      ).toBe(false);
    }
  });

  it('enforces explicit status transitions (reject/cancel never confirm)', () => {
    expect(canTransitionSpaAppointmentStatus('pending', 'confirm')).toEqual({
      ok: true,
      to: 'confirmed',
    });
    expect(canTransitionSpaAppointmentStatus('pending', 'reject')).toEqual({
      ok: true,
      to: 'rejected',
    });
    expect(canTransitionSpaAppointmentStatus('rejected', 'confirm').ok).toBe(
      false,
    );
    expect(canTransitionSpaAppointmentStatus('confirmed', 'cancel')).toEqual({
      ok: true,
      to: 'cancelled',
    });
    const hist = appendDecisionHistory([], {
      at: '2030-01-01T00:00:00.000Z',
      action: 'reject',
      fromStatus: 'pending',
      toStatus: 'rejected',
    });
    expect(hist).toHaveLength(1);
    expect(hist[0].toStatus).toBe('rejected');
  });

  it('plans idempotent reminder jobs with real send hard-off', () => {
    const settings = parseSpaReminderSettings({
      enabled: true,
      realSendEnabled: true,
      offsetsMinutes: [1440, 120],
    });
    expect(settings.realSendEnabled).toBe(false);
    const start = '2030-07-01T15:00:00.000Z';
    const jobs = planReminderJobs({
      appointmentId: 'appt-1',
      preferredStartAt: start,
      settings,
      now: new Date('2030-06-01T00:00:00.000Z'),
    });
    expect(jobs.length).toBe(2);
    expect(jobs[0].idempotencyKey).toBe(
      buildReminderIdempotencyKey('appt-1', jobs[0].offsetMinutes),
    );
    expect(notificationEventTypeForStatus('confirmed')).toBe(
      'status_confirmed',
    );
  });

  it('builds Google Calendar deep link and merchant new-request copy', () => {
    const url = buildSpaGoogleCalendarUrl({
      serviceName: 'Masaje Relajante',
      startIso: '2030-07-01T15:00:00.000Z',
      endIso: '2030-07-01T16:00:00.000Z',
      customerName: 'Ana',
    });
    expect(url).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render\?/);
    expect(url).toMatch(/action=TEMPLATE/);
    expect(url).toMatch(/Masaje/);
    const merchant = buildSpaMerchantNewRequestBody({
      serviceName: 'Masaje Relajante',
      customerName: 'Ana',
      customerPhone: '04121234567',
      whenIso: '2030-07-01T15:00:00.000Z',
    });
    expect(merchant).toMatch(/solicitud de cita/i);
    expect(merchant).toMatch(/Ana/);
    expect(merchant).toMatch(/Masaje Relajante/);
  });
});

describe('spa vs restaurant tool surface (regression)', () => {
  it('Spa with appointment_request exposes prepare_appointment_request', () => {
    const cfg = resolveAssistantServiceConfig({
      assistant_operation_template: 'spa',
      assistant_enabled_components: [
        'catalog',
        'business_info',
        'appointment_request',
      ],
    });
    expect(cfg.isServicesTemplate).toBe(true);
    expect(cfg.components).not.toContain('wa_web_invite');
    const allowed = resolveAllowedChatToolNames(cfg);
    expect(allowed?.has('prepare_appointment_request')).toBe(true);
    expect(allowed?.has('prepare_cart_line_proposal')).toBe(false);
  });

  it('restaurant keeps cart tools and excludes Spa-only appointment tool', () => {
    const cfg = resolveAssistantServiceConfig({
      assistant_operation_template: 'restaurant',
    });
    expect(cfg.isServicesTemplate).toBe(false);
    expect(cfg.components).not.toContain('appointment_request');
    expect(cfg.components).not.toContain('wa_web_invite');
    expect(resolveAllowedChatToolNames(cfg)).toBeNull();
    const spaOnly = new Set<string>(SPA_ONLY_CHAT_TOOLS);
    const restaurantDecls = CHAT_TOOL_DECLARATIONS.filter(
      (t) => !spaOnly.has(t.name),
    );
    expect(
      restaurantDecls.some((t) => t.name === 'prepare_appointment_request'),
    ).toBe(false);
    expect(
      restaurantDecls.some((t) => t.name === 'prepare_cart_line_proposal'),
    ).toBe(true);
  });

  it('wa_web_invite stays off by default on Spa', () => {
    const cfg = resolveAssistantServiceConfig({
      assistant_operation_template: 'spa',
    });
    expect(cfg.components).toContain('appointment_request');
    expect(cfg.components).not.toContain('wa_web_invite');
  });

  it('prepare_appointment_request tool yields draft card without confirming', () => {
    const start = new Date(Date.now() + 3_600_000).toISOString();
    const menu = {
      resolvedComercioId: 'spa-1',
      comercio: {
        id: 'spa-1',
        nombre: 'Spa Demo',
        moneda: 'USD',
      },
      productos: [
        {
          id: 'svc-1',
          nombre: 'Masaje Relajante',
          precio: 40,
          disponible: true,
        },
      ],
      categorias: [],
    } as unknown as LoadedPublicMenu;
    const ctx: ChatToolContext = {
      menu,
      commerceId: 'spa-1',
    };
    const result = executeChatTool(ctx, 'prepare_appointment_request', {
      service_name: 'Masaje Relajante',
      preferred_start_at: start,
      customer_name: 'Ana',
      customer_phone: '584140821633',
    }) as {
      ok?: boolean;
      status?: string;
      bookings_available?: boolean;
      draft?: { serviceName: string };
      note?: string;
    };
    expect(result.ok).toBe(true);
    expect(result.status).toBe('draft_ready');
    expect(result.bookings_available).toBe(false);
    expect(result.draft?.serviceName).toMatch(/Masaje/);
    expect(result.note?.toLowerCase()).toMatch(
      /\[internal\]|never say confirmed|pending request/,
    );
    expect(ctx.pendingAppointmentActions?.length).toBe(1);
    expect(ctx.pendingAppointmentActions?.[0]?.type).toBe(
      'appointment_request',
    );
  });
});
