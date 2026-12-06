import { describe, expect, it } from 'vitest';

import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';
import {
  canManageCatalog,
  canManageSettings,
  denied,
} from '../app/api/asistente-negocio/_lib/permissions';

const baseShop: BusinessShop = {
  comercioId: 'c1',
  nombre: 'Test',
  slug: 'test',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
  logoUrl: null,
};

describe('core propose/apply role gates', () => {
  it('cocina cannot manage catalog (price/stock)', () => {
    const cook = { ...baseShop, role: 'cocina' };
    expect(canManageCatalog(cook)).toBe(false);
    expect(denied('cambiar precios', cook)).toMatch(/no puede cambiar precios/i);
  });

  it('caja cannot manage settings (open/close/hours)', () => {
    const cashier = { ...baseShop, role: 'caja' };
    expect(canManageSettings(cashier)).toBe(false);
    expect(denied('abrir o cerrar el local', cashier)).toMatch(/no puede abrir o cerrar/i);
  });

  it('owner can manage catalog and settings', () => {
    expect(canManageCatalog(baseShop)).toBe(true);
    expect(canManageSettings(baseShop)).toBe(true);
  });
});
