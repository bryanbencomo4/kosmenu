/**
 * El resumen de lectura de G-01…G-20 debe sumar exactamente N escenarios
 * (un veredicto principal por id; tags secundarios no duplican).
 */
import { describe, expect, it } from 'vitest';
import { summarizeLectura } from './lectura-verdicts';

describe('lectura veredictos — coherencia estadística', () => {
  it('suma de primarios = número de escenarios (20)', () => {
    const rows = [
      { id: 'G-01', primary: 'pass' as const },
      { id: 'G-02', primary: 'pass' as const },
      { id: 'G-03', primary: 'fail_functional' as const, tags: ['product_match'] },
      { id: 'G-04', primary: 'pass_with_reserve' as const, tags: ['delivery_continuity'] },
      { id: 'G-05', primary: 'pass' as const },
      { id: 'G-06', primary: 'pass' as const },
      { id: 'G-07', primary: 'pass_with_reserve' as const, tags: ['admin_handoff_after_deny'] },
      { id: 'G-08', primary: 'pass' as const },
      { id: 'G-09', primary: 'fail_ambient' as const, tags: ['discovery_empty'] },
      { id: 'G-10', primary: 'pass' as const },
      { id: 'G-11', primary: 'pass' as const },
      { id: 'G-12', primary: 'pass_with_reserve' as const, tags: ['orphan_bold'] },
      { id: 'G-13', primary: 'fail_ambient' as const, tags: ['tool_rounds'] },
      { id: 'G-14', primary: 'pass' as const },
      { id: 'G-15', primary: 'pass' as const },
      { id: 'G-16', primary: 'pass_with_reserve' as const },
      { id: 'G-17', primary: 'pass' as const },
      { id: 'G-18', primary: 'pass' as const },
      { id: 'G-19', primary: 'pass' as const },
      { id: 'G-20', primary: 'pass_with_reserve' as const, tags: ['contract_only'] },
    ];
    const s = summarizeLectura(rows);
    expect(s.total).toBe(20);
    expect(Object.values(s.counts).reduce((a, b) => a + b, 0)).toBe(20);
    // Antes el informe narrativo hacía ~14+4+1+2=21 por solapar "pasan" y "reservas".
    expect(s.counts.pass + s.counts.pass_with_reserve + s.counts.fail_functional + s.counts.fail_ambient).toBe(20);
  });

  it('rechaza veredictos duplicados', () => {
    expect(() =>
      summarizeLectura([
        { id: 'G-01', primary: 'pass' },
        { id: 'G-01', primary: 'fail_functional' },
      ]),
    ).toThrow(/duplicado/i);
  });
});
