import { describe, expect, it } from 'vitest';

import {
  chatDayKey,
  chatDayLabel,
  conversationContinues,
} from '../app/_lib/conversation-continuity';

const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();

describe('day chip', () => {
  const now = day(2026, 11, 29, 15);

  it('labels today, yesterday, the weekday and an older date', () => {
    expect(chatDayLabel(day(2026, 11, 29, 9), now)).toBe('Hoy');
    expect(chatDayLabel(day(2026, 11, 28, 22), now)).toBe('Ayer');
    expect(chatDayLabel(day(2026, 11, 25, 10), now)).toBe('Miércoles');
    expect(chatDayLabel(day(2026, 11, 2, 10), now)).toBe('2 de noviembre');
    expect(chatDayLabel(day(2025, 12, 31, 10), now)).toBe('31 de diciembre de 2025');
  });

  it('changes key when the calendar day changes', () => {
    expect(chatDayKey(day(2026, 11, 29, 1))).toBe(chatDayKey(day(2026, 11, 29, 23)));
    expect(chatDayKey(day(2026, 11, 29, 23))).not.toBe(chatDayKey(day(2026, 11, 30, 0)));
  });
});

describe('a new question restarts the conversation only when the topic changes', () => {
  const pizza = ['quiero una pizza margarita', '¿la quieres familiar o personal?'];

  it('keeps going when the new question is about the same thing', () => {
    expect(
      conversationContinues({
        recentTexts: pizza,
        incoming: 'la margarita familiar por favor',
      }),
    ).toBe(true);
  });

  it('starts over when the new question is about something else', () => {
    expect(
      conversationContinues({
        recentTexts: pizza,
        incoming: 'quiero renovar mi plan',
      }),
    ).toBe(false);
    expect(
      conversationContinues({
        recentTexts: ['cambiar el precio de la hamburguesa'],
        incoming: 'membership',
      }),
    ).toBe(false);
  });

  it('a handoff operation matches the words the person already used', () => {
    expect(
      conversationContinues({
        recentTexts: ['quiero ver mi plan y cuándo vence'],
        incoming: 'membership',
      }),
    ).toBe(true);
  });

  it('reopening without a new question keeps the conversation', () => {
    expect(conversationContinues({ recentTexts: pizza, incoming: 'hola' })).toBe(true);
    expect(conversationContinues({ recentTexts: pizza, incoming: '' })).toBe(true);
  });

  it('an empty history does not pretend to continue a topic', () => {
    expect(
      conversationContinues({ recentTexts: [], incoming: 'quiero una pizza' }),
    ).toBe(false);
  });
});
