import { describe, expect, it } from 'vitest';
import { EXPECTED_TOTAL, computeStatus, loadInventory, validateMatrix } from './matrix.mjs';

describe('matriz de referencia inventario-503 (permanente)', () => {
  it('tiene exactamente 503 acciones, todas mapeadas a asistente, canal y expectativa válidos', () => {
    expect(loadInventory().actions).toHaveLength(EXPECTED_TOTAL);
    expect(validateMatrix()).toEqual([]);
  });

  it('cada acción del inventario resuelve a un asistente y a un canal (sin huecos)', () => {
    const { rows } = computeStatus();
    expect(rows).toHaveLength(EXPECTED_TOTAL);
    for (const r of rows) {
      expect(r.assistant, r.id).toBeTruthy();
      expect(r.channel, r.id).toBeTruthy();
      expect(r.expected, r.id).toBeTruthy();
    }
  });

  it('el estado de cada acción es uno de pendiente/cubierta/probada y las cifras cuadran', () => {
    const { rows, figures, summary } = computeStatus();
    for (const r of rows) expect(['pendiente', 'cubierta', 'probada']).toContain(r.state);
    expect(summary.pendiente + summary.cubierta + summary.probada).toBe(figures.inventariadas);
    expect(figures.verificadas).toBeLessThanOrEqual(figures.implementadas);
    expect(figures.implementadas).toBeLessThanOrEqual(figures.inventariadas);
  });
});
