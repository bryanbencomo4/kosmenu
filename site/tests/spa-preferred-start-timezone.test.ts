import { describe, expect, it } from 'vitest';

import {
  caracasDateTimeLocalToUtcIso,
  formatSpaDateTime,
  isSameSpaMinute,
  parseSpaPreferredStartAt,
  sanitizeSpaAppointmentDraft,
  utcIsoToCaracasDateTimeLocal,
} from '../app/api/chat/_lib/spa-appointments';

describe('Spa preferred start timezone (America/Caracas)', () => {
  it('treats Z / +00:00 clock face as Caracas wall time', () => {
    const a = parseSpaPreferredStartAt('2026-12-09T10:00:00Z');
    const b = parseSpaPreferredStartAt('2026-12-09T10:00:00+00:00');
    const c = parseSpaPreferredStartAt('2026-12-09T10:00:00');
    expect(a?.toISOString()).toBe('2026-12-09T14:00:00.000Z');
    expect(b?.toISOString()).toBe('2026-12-09T14:00:00.000Z');
    expect(c?.toISOString()).toBe('2026-12-09T14:00:00.000Z');
  });

  it('honors explicit -04:00 offset', () => {
    const d = parseSpaPreferredStartAt('2026-12-09T10:00:00-04:00');
    expect(d?.toISOString()).toBe('2026-12-09T14:00:00.000Z');
  });

  it('formats labels in Caracas so card matches 10:00 local', () => {
    expect(formatSpaDateTime('2026-12-09T14:00:00.000Z')).toMatch(/10:00/);
  });

  it('sanitizeSpaAppointmentDraft stores Caracas wall as UTC', () => {
    const future = sanitizeSpaAppointmentDraft({
      serviceName: 'Masaje Relajante 60 min',
      customerName: 'Cliente QA',
      preferredStartAt: '2026-12-09T10:00:00Z',
      durationMinutes: 60,
    });
    expect(future.ok).toBe(true);
    if (future.ok) {
      expect(future.draft.preferredStartAt).toBe('2026-12-09T14:00:00.000Z');
      expect(formatSpaDateTime(future.draft.preferredStartAt)).toMatch(/10:00/);
    }
  });

  it('absolute mode does not double-shift an already-sanitized UTC instant', () => {
    const secondPass = sanitizeSpaAppointmentDraft(
      {
        serviceName: 'Masaje Relajante 60 min',
        customerName: 'Cliente QA',
        preferredStartAt: '2026-12-09T14:00:00.000Z',
        durationMinutes: 60,
      },
      { preferredTimeMode: 'absolute' },
    );
    expect(secondPass.ok).toBe(true);
    if (secondPass.ok) {
      expect(secondPass.draft.preferredStartAt).toBe('2026-12-09T14:00:00.000Z');
      expect(formatSpaDateTime(secondPass.draft.preferredStartAt)).toMatch(
        /10:00/,
      );
    }
  });

  it('merchant reschedule: 12:30 Caracas → 16:30Z → label 12:30', () => {
    const iso = caracasDateTimeLocalToUtcIso('2026-12-10T12:30');
    expect(iso).toBe('2026-12-10T16:30:00.000Z');
    expect(formatSpaDateTime(iso!)).toMatch(/12:30/);
    expect(utcIsoToCaracasDateTimeLocal(iso!)).toBe('2026-12-10T12:30');
    expect(
      parseSpaPreferredStartAt('2026-12-10T16:30:00Z', 'absolute')?.toISOString(),
    ).toBe('2026-12-10T16:30:00.000Z');
  });

  it('rejects proposing the same Caracas minute', () => {
    expect(
      isSameSpaMinute('2026-12-10T15:00:00.000Z', '2026-12-10T15:00:00.000Z'),
    ).toBe(true);
    expect(
      isSameSpaMinute('2026-12-10T15:00:00.000Z', '2026-12-10T16:30:00.000Z'),
    ).toBe(false);
  });
});
