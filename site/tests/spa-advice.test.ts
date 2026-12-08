import { describe, expect, it } from 'vitest';

import type { LoadedPublicMenu } from '../app/api/menu/_lib/load-public-menu';
import {
  buildSpaAdviceReplyFromCards,
  collectSpaAdviceCards,
  ensureSpaAdviceText,
  isSpaWaitingOnlyReply,
  matchSpaAdviceIntent,
} from '../app/api/chat/_lib/spa-advice';

function menuFixture(): LoadedPublicMenu {
  return {
    resolvedComercioId: 'spa-1',
    comercio: { nombre: 'Piedra Luna Calm', moneda: 'USD' },
    productos: [
      {
        id: 'p-desc',
        nombre: 'Masaje Descontracturante',
        descripcion: 'Cuello, espalda y hombros',
        disponible: true,
        precio: 40,
        opciones_menu: { duracion_minutos: 45 },
      },
      {
        id: 'p-rel',
        nombre: 'Masaje Relajante',
        descripcion: 'Suave y largo',
        disponible: true,
        precio: 35,
        opciones_menu: { duracion_minutos: 60 },
      },
      {
        id: 'p-fac',
        nombre: 'Facial Hidratante',
        disponible: true,
        precio: 30,
        opciones_menu: { duracion_minutos: 50 },
      },
    ],
  } as unknown as LoadedPublicMenu;
}

const GIFT_QUERY =
  'Hola, estoy buscando regalarle algo a mi mamá. Tiene mucho estrés en la espalda y nunca se ha hecho un masaje. ¿Qué me recomiendas y cuánto cuesta?';

describe('matchSpaAdviceIntent', () => {
  it('matches gift / back stress / recommend / price', () => {
    expect(matchSpaAdviceIntent(GIFT_QUERY)).toBe(true);
  });

  it('skips mid-booking turns', () => {
    expect(matchSpaAdviceIntent('Sí, quiero solicitar una cita')).toBe(false);
    expect(matchSpaAdviceIntent('hoy a las 14:00')).toBe(false);
  });
});

describe('isSpaWaitingOnlyReply', () => {
  it('flags awaiting-choice copy without price/duration', () => {
    expect(isSpaWaitingOnlyReply('Aguardando tu elección… 🌿')).toBe(true);
    expect(isSpaWaitingOnlyReply('Elige una opción en los botones')).toBe(true);
  });

  it('keeps replies that already cite price or duration', () => {
    expect(
      isSpaWaitingOnlyReply(
        'Te recomiendo el Masaje Relajante (60 min · US$ 35). Aguardando tu elección…',
      ),
    ).toBe(false);
  });
});

describe('collectSpaAdviceCards + ensureSpaAdviceText', () => {
  it('prefers descontracturante for back tension gift queries', () => {
    const cards = collectSpaAdviceCards(menuFixture(), GIFT_QUERY, 2);
    expect(cards.length).toBe(2);
    expect(cards[0]!.name).toMatch(/Descontracturante/i);
    expect(cards[1]!.name).toMatch(/Relajante/i);
  });

  it('replaces waiting-only soft asks with real recommendation + prices', () => {
    const cards = collectSpaAdviceCards(menuFixture(), GIFT_QUERY, 2);
    const text = ensureSpaAdviceText({
      text: 'Aguardando tu elección… 🌿',
      cards,
      askAppointment: true,
    });
    expect(text).not.toMatch(/aguardando tu elecci/i);
    expect(text).toMatch(/Descontracturante/i);
    expect(text).toMatch(/Relajante/i);
    expect(text).toMatch(/40|35|min/i);
    expect(text).toMatch(/solicitar una cita/i);
  });

  it('buildSpaAdviceReplyFromCards compares two services', () => {
    const cards = collectSpaAdviceCards(menuFixture(), GIFT_QUERY, 2);
    const built = buildSpaAdviceReplyFromCards(cards, { askAppointment: true });
    expect(built.split('\n').length).toBeGreaterThanOrEqual(3);
    expect(built).toMatch(/espalda|cuello|suave/i);
  });
});
