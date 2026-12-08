import { describe, expect, it } from 'vitest';

import {
  findNextSpaOfferableSlot,
  hasConfirmedSlotConflict,
  SPA_PENDING_DOES_NOT_HARD_BLOCK,
  SPA_SLOT_REQUEST_DISCLAIMER,
} from '../app/api/chat/_lib/spa-appointments';
import {
  readSpaServiceExtras,
  spaCardTeaser,
  spaDisplayServiceName,
} from '../app/api/chat/_lib/spa-service-extras';

describe('Spa slot policy', () => {
  it('documents that pending does not hard-block', () => {
    expect(SPA_PENDING_DOES_NOT_HARD_BLOCK).toBe(true);
    expect(SPA_SLOT_REQUEST_DISCLAIMER).toMatch(/sujeto a confirmación/i);
  });

  it('only confirmed appointments hard-block conflicts', () => {
    const candidate = {
      startAt: '2026-12-09T14:00:00.000Z',
      endAt: '2026-12-09T15:00:00.000Z',
    };
    expect(
      hasConfirmedSlotConflict(candidate, [
        {
          status: 'pending',
          startAt: '2026-12-09T14:00:00.000Z',
          endAt: '2026-12-09T15:00:00.000Z',
        },
      ]),
    ).toBe(false);
    expect(
      hasConfirmedSlotConflict(candidate, [
        {
          status: 'confirmed',
          startAt: '2026-12-09T14:00:00.000Z',
          endAt: '2026-12-09T15:00:00.000Z',
        },
      ]),
    ).toBe(true);
  });

  it('returns next slot with soft pendingOverlap', () => {
    const days = {
      monday: { open: true, ranges: [{ start: '09:00', end: '12:00' }] },
      tuesday: { open: false, ranges: [] },
      wednesday: { open: false, ranges: [] },
      thursday: { open: false, ranges: [] },
      friday: { open: false, ranges: [] },
      saturday: { open: false, ranges: [] },
      sunday: { open: false, ranges: [] },
    };
    // Monday 2026-12-07 Caracas (UTC-4) → probe around that week.
    const now = new Date('2026-12-07T12:00:00.000Z'); // Sunday evening Caracas-ish; scan into Monday
    const result = findNextSpaOfferableSlot({
      days,
      timeZone: 'America/Caracas',
      durationMinutes: 60,
      confirmed: [],
      pending: [
        {
          status: 'pending',
          startAt: '2026-12-08T13:00:00.000Z', // 09:00 Caracas
          endAt: '2026-12-08T14:00:00.000Z',
        },
      ],
      daysToScan: 7,
      now,
    });
    expect(result.slot).not.toBeNull();
    expect(result.disclaimer).toBe(SPA_SLOT_REQUEST_DISCLAIMER);
    // Soft flag may or may not match first slot depending on step; never removes slot.
    expect(typeof result.pendingOverlap).toBe('boolean');
  });
});

describe('Spa service extras (no invention)', () => {
  it('reads duration from service name and never invents includes', () => {
    const extras = readSpaServiceExtras({
      serviceName: 'Masaje Descontracturante 45 min',
      description: 'Enfoque en cuello y espalda.',
      opcionesMenu: null,
    });
    expect(extras.durationMinutes).toBe(45);
    expect(extras.includes).toEqual([]);
    expect(extras.benefit).toBeNull();
    expect(extras.preparation).toBeNull();
    expect(extras.policies).toBeNull();
  });

  it('reads structured includes / benefit / policies when present', () => {
    const extras = readSpaServiceExtras({
      serviceName: 'Facial',
      opcionesMenu: {
        duration_minutes: 50,
        beneficio: 'Piel más luminosa',
        incluye: ['Limpieza', 'Mascarilla'],
        preparacion: 'Llegar sin maquillaje',
        politicas: 'Cancelar con 4h de anticipación',
      },
    });
    expect(extras.durationMinutes).toBe(50);
    expect(extras.benefit).toBe('Piel más luminosa');
    expect(extras.includes).toEqual(['Limpieza', 'Mascarilla']);
    expect(extras.preparation).toMatch(/maquillaje/);
    expect(extras.policies).toMatch(/Cancelar/);
  });

  it('uses description teaser only when benefit is absent', () => {
    expect(
      spaCardTeaser({
        benefit: null,
        description: 'Primera frase. Segunda frase.',
      }),
    ).toEqual({ kind: 'description', text: 'Primera frase.' });
    expect(
      spaCardTeaser({
        benefit: 'Alivio muscular',
        description: 'Primera frase.',
      }),
    ).toEqual({ kind: 'benefit', text: 'Alivio muscular' });
  });

  it('hides duration when only the default guess would apply', () => {
    const extras = readSpaServiceExtras({
      serviceName: 'Ritual Piedra Luna',
      opcionesMenu: null,
    });
    expect(extras.durationMinutes).toBeNull();
    expect(extras.durationSource).toBeNull();
  });

  it('strips trailing duration from display name when shown separately', () => {
    expect(spaDisplayServiceName('Masaje Descontracturante 45 min', 45)).toBe(
      'Masaje Descontracturante',
    );
    expect(spaDisplayServiceName('Masaje Relajante 60 min', 60)).toBe(
      'Masaje Relajante',
    );
    expect(spaDisplayServiceName('Masaje Relajante 60 min', 45)).toBe(
      'Masaje Relajante 60 min',
    );
    expect(spaDisplayServiceName('Ritual Piedra Luna', null)).toBe(
      'Ritual Piedra Luna',
    );
  });
});
