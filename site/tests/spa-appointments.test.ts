import { describe, expect, it } from 'vitest';

import {
  resolveAllowedChatToolNames,
  resolveAssistantServiceConfig,
  SPA_ONLY_CHAT_TOOLS,
} from '../app/api/chat/_lib/assistant-service-config';
import {
  buildAppointmentRequestCopy,
  buildStatusNotificationBody,
  claimsPrematureAppointmentConfirmation,
  hasConfirmedSlotConflict,
  rangesOverlap,
  sanitizeSpaAppointmentDraft,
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
    expect(result.note?.toLowerCase()).toMatch(/prohibido|confirmada/);
    expect(ctx.pendingAppointmentActions?.length).toBe(1);
    expect(ctx.pendingAppointmentActions?.[0]?.type).toBe(
      'appointment_request',
    );
  });
});
