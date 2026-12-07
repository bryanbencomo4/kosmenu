import { describe, expect, it } from 'vitest';

import { formatMembershipText } from '../app/api/asistente-negocio/_lib/membership-format';
import {
  membershipModeFromText,
  parseBusinessIntent,
} from '../app/api/asistente-negocio/_lib/intents';
import type { BusinessShop } from '../app/api/asistente-negocio/_lib/auth';

const owner: BusinessShop = {
  comercioId: 'c1',
  nombre: 'Qrolls',
  slug: 'qrolls',
  role: 'owner',
  moneda: 'USD',
  tasa: null,
  enLinea: true,
  horarios: null,
  logoUrl: null,
};

describe('membership renew from assistant', () => {
  it('detects renew vs status from text', () => {
    expect(membershipModeFromText('renovar mi membresía')).toBe('renew');
    expect(membershipModeFromText('pagar mi plan')).toBe('renew');
    expect(membershipModeFromText('activar mi membresía')).toBe('renew');
    expect(membershipModeFromText('enviar mi comprobante')).toBe('renew');
    expect(membershipModeFromText('mi membresía')).toBe('status');
    expect(membershipModeFromText('cuándo vence mi plan')).toBe('status');
    expect(membershipModeFromText('cuánto me toca pagar')).toBe('status');
  });

  it('intent carries renew mode for pay/renew phrases', () => {
    expect(parseBusinessIntent('renovar mi membresía')).toEqual({
      kind: 'membership',
      mode: 'renew',
    });
    expect(parseBusinessIntent('quiero pagar mi plan')).toEqual({
      kind: 'membership',
      mode: 'renew',
    });
    expect(parseBusinessIntent('mi membresía')).toEqual({
      kind: 'membership',
      mode: 'status',
    });
  });

  it('active membership with renew mode opens payment card', () => {
    const end = new Date();
    end.setDate(end.getDate() + 60);
    const out = formatMembershipText(
      owner,
      {
        id: 'sub1',
        status: 'active',
        current_period_end: end.toISOString(),
        cancel_at_period_end: false,
      },
      { name: 'Pro', price_amount: 10, price_currency: 'USD', billing_interval: 'month' },
      'renew',
    );
    expect(out.showPlanPayment).toEqual({
      comercioId: 'c1',
      nombre: 'Qrolls',
      slug: 'qrolls',
      purpose: 'renew',
    });
    expect(out.text).toMatch(/renovar|extender/i);
  });

  it('active membership far from cutoff does not auto-open card on status', () => {
    const end = new Date();
    end.setDate(end.getDate() + 60);
    const out = formatMembershipText(
      owner,
      {
        id: 'sub1',
        status: 'active',
        current_period_end: end.toISOString(),
        cancel_at_period_end: false,
      },
      { name: 'Pro', price_amount: 10, price_currency: 'USD', billing_interval: 'month' },
      'status',
    );
    expect(out.showPlanPayment).toBeUndefined();
    expect(out.text).toMatch(/renovar mi membresía/i);
  });

  it('active membership within 14 days offers renew card on status', () => {
    const end = new Date();
    end.setDate(end.getDate() + 7);
    const out = formatMembershipText(
      owner,
      {
        id: 'sub1',
        status: 'active',
        current_period_end: end.toISOString(),
        cancel_at_period_end: false,
      },
      { name: 'Pro', price_amount: 10, price_currency: 'USD', billing_interval: 'month' },
      'status',
    );
    expect(out.showPlanPayment?.purpose).toBe('renew');
  });

  it('inactive membership opens activate card', () => {
    const out = formatMembershipText(
      owner,
      {
        id: 'sub1',
        status: 'past_due',
        current_period_end: new Date().toISOString(),
        cancel_at_period_end: false,
      },
      { name: 'Pro', price_amount: 10, price_currency: 'USD', billing_interval: 'month' },
      'status',
    );
    expect(out.showPlanPayment?.purpose).toBe('activate');
  });
});
