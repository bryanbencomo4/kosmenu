import { describe, expect, it } from 'vitest';

import {
  buildAppointmentFieldPrompt,
  fieldPromptsForMissing,
  formatSpaWallTimeAmPm,
  parseSpaPreferredStartAt,
  parseSpaRelativeDateTimePhrase,
  parseSpaTimeOfDayMinutes,
} from '../app/api/chat/_lib/spa-appointments';
import {
  CHAT_TOOL_DECLARATIONS,
  executeChatTool,
  type ChatToolContext,
} from '../app/api/chat/_lib/tools';

/** Fixed Caracas wall: 2026-12-08 15:00 local → 19:00Z (UTC-4). */
const FIXED_NOW = Date.parse('2026-12-08T19:00:00.000Z');

describe('parseSpaRelativeDateTimePhrase (Caracas)', () => {
  it('parses “hoy a las 9am” as today 09:00 Caracas', () => {
    const r = parseSpaRelativeDateTimePhrase('hoy a las 9am', FIXED_NOW);
    expect(r).not.toBeNull();
    expect(r!.wallDate).toBe('2026-12-08');
    expect(r!.minutes).toBe(9 * 60);
    expect(r!.iso).toBe('2026-12-08T13:00:00.000Z');
    expect(r!.label).toBe('2026-12-08 09:00');
  });

  it('parses “mañana 10:30”', () => {
    const r = parseSpaRelativeDateTimePhrase('mañana 10:30', FIXED_NOW);
    expect(r).not.toBeNull();
    expect(r!.wallDate).toBe('2026-12-09');
    expect(r!.minutes).toBe(10 * 60 + 30);
    expect(r!.iso).toBe('2026-12-09T14:30:00.000Z');
  });

  it('parses “hoy 9:00” without meridiem', () => {
    const r = parseSpaRelativeDateTimePhrase('hoy 9:00', FIXED_NOW);
    expect(r).not.toBeNull();
    expect(r!.wallDate).toBe('2026-12-08');
    expect(r!.minutes).toBe(9 * 60);
  });

  it('returns null without a day anchor', () => {
    expect(parseSpaRelativeDateTimePhrase('a las 9am', FIXED_NOW)).toBeNull();
  });

  it('feeds parseSpaPreferredStartAt via wall label', () => {
    const fixed = parseSpaRelativeDateTimePhrase('hoy a las 9am', FIXED_NOW);
    expect(fixed).not.toBeNull();
    expect(parseSpaPreferredStartAt(fixed!.label)?.toISOString()).toBe(
      fixed!.iso,
    );
    expect(
      parseSpaPreferredStartAt('mañana 10:30')?.toISOString(),
    ).toBe(
      parseSpaRelativeDateTimePhrase('mañana 10:30')!.iso,
    );
  });

  it('does not hijack ISO timestamps with offsets', () => {
    expect(
      parseSpaRelativeDateTimePhrase('2026-12-09T10:00:00-04:00', FIXED_NOW),
    ).toBeNull();
  });
});

describe('parseSpaTimeOfDayMinutes', () => {
  it('handles am/pm and bare “a las”', () => {
    expect(parseSpaTimeOfDayMinutes('9am')).toBe(9 * 60);
    expect(parseSpaTimeOfDayMinutes('9:30 pm')).toBe(21 * 60 + 30);
    expect(parseSpaTimeOfDayMinutes('a las 9')).toBe(9 * 60);
    expect(parseSpaTimeOfDayMinutes('12pm')).toBe(12 * 60);
    expect(parseSpaTimeOfDayMinutes('12am')).toBe(0);
  });
});

describe('formatSpaWallTimeAmPm', () => {
  it('formats 24h slots for everyday VE speech', () => {
    expect(formatSpaWallTimeAmPm('09:00')).toBe('9:00 am');
    expect(formatSpaWallTimeAmPm('12:00')).toBe('12:00 pm');
    expect(formatSpaWallTimeAmPm('00:30')).toBe('12:30 am');
    expect(formatSpaWallTimeAmPm('15:30')).toBe('3:30 pm');
  });
});

describe('appointment field prompts', () => {
  it('builds date+time for missing preferredStartAt', () => {
    const prompts = fieldPromptsForMissing(['preferredStartAt', 'customerName']);
    expect(prompts.map((p) => p.kind)).toEqual(['date', 'time', 'name']);
    expect(prompts.every((p) => p.type === 'appointment_field_prompt')).toBe(
      true,
    );
  });

  it('buildAppointmentFieldPrompt labels', () => {
    expect(buildAppointmentFieldPrompt('phone').label).toMatch(/teléfono/i);
    expect(buildAppointmentFieldPrompt('date').label).toMatch(/fecha/i);
  });
});

describe('ask_appointment_fields tool', () => {
  it('is declared for the model', () => {
    expect(
      CHAT_TOOL_DECLARATIONS.some((d) => d.name === 'ask_appointment_fields'),
    ).toBe(true);
  });

  it('queues UI prompts on the tool context', () => {
    const ctx: ChatToolContext = {
      commerceId: 'spa-1',
      menu: {
        resolvedComercioId: 'spa-1',
        comercio: { id: 'spa-1', nombre: 'Spa Demo', moneda: 'USD' },
        productos: [],
        categorias: [],
      } as ChatToolContext['menu'],
      pendingAppointmentFieldPrompts: [],
    };
    const result = executeChatTool(ctx, 'ask_appointment_fields', {
      fields: ['date', 'time', 'name', 'phone'],
      service_name: 'Masaje Relajante',
    });
    expect(result).toMatchObject({ ok: true });
    expect(ctx.pendingAppointmentFieldPrompts?.map((p) => p.kind)).toEqual([
      'date',
      'time',
      'name',
      'phone',
    ]);
    expect(ctx.pendingAppointmentFieldPrompts?.[0]?.serviceName).toBe(
      'Masaje Relajante',
    );
  });
});

describe('ChatAppointmentFieldCapture UI smoke', () => {
  it('exports stepper capture module', async () => {
    const mod = await import(
      '../app/v/[id]/_components/chat/ChatAppointmentFieldCapture'
    );
    expect(typeof mod.ChatAppointmentFieldCapture).toBe('function');
  });
});

describe('ask_choice tool', () => {
  it('is declared and queues WA-style buttons', () => {
    expect(CHAT_TOOL_DECLARATIONS.some((d) => d.name === 'ask_choice')).toBe(
      true,
    );
    const ctx: ChatToolContext = {
      commerceId: 'spa-1',
      menu: {
        resolvedComercioId: 'spa-1',
        comercio: { id: 'spa-1', nombre: 'Spa Demo', moneda: 'USD' },
        productos: [],
        categorias: [],
      } as ChatToolContext['menu'],
    };
    const result = executeChatTool(ctx, 'ask_choice', {
      choices: [
        { label: 'Sí, solicitar cita', text: 'Sí, quiero solicitar una cita' },
        { label: 'Ahora no', text: 'Ahora no, gracias' },
      ],
    });
    expect(result).toMatchObject({ ok: true });
    expect(ctx.pendingChoiceButtons?.map((c) => c.label)).toEqual([
      'Sí, solicitar cita',
      'Ahora no',
    ]);
  });
});
