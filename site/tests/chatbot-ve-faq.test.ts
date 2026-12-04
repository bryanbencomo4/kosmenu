import { describe, expect, it } from 'vitest';

import { getDeliveryConditions } from '../app/api/chat/_lib/delivery-conditions';
import { buildChatSystemPrompt } from '../app/api/chat/_lib/prompt';
import type { LoadedPublicMenu } from '../app/api/menu/_lib/load-public-menu';
import {
  buildDeliveryCoverageReplyText,
  matchDeliveryCoverageIntent,
  matchFulfillmentIntent,
} from '../app/v/[id]/_components/chat/chat-contact';
import {
  buildCancelPolicyReplyText,
  buildComprobanteReplyText,
  buildPaymentFaqReplyText,
  detectPaymentFaqFocus,
  matchCancelPolicyIntent,
  matchPaymentIntent,
  toChatPaymentMethods,
} from '../app/v/[id]/_components/chat/chat-payments';

function menuWithZones(): LoadedPublicMenu {
  const commerceId = '11111111-1111-4111-8111-111111111111';
  return {
    resolvedComercioId: commerceId,
    ownerId: 'o',
    isOnline: true,
    comercioRow: {
      branding_ia: {
        config_negocio: {
          inicio_menu: { delivery: true, para_llevar: true },
          delivery_config: {
            enabled: true,
            version: 1,
            currency: 'COP',
            pricing_type: 'zones',
            zones: [
              { name: 'Zona 1', price: 5000, min_distance: 0, max_distance: 5 },
              { name: 'Zona 2', price: 10000, min_distance: 5, max_distance: 10 },
            ],
            fixed_price: 0,
            min_order: 0,
            free_delivery: { enabled: false, minimum_order: 0 },
            estimated_times: { delivery_minutes: 30, preparation_minutes: 20 },
          },
        },
      },
    },
    comercio: {
      nombre: 'Trueno',
      moneda: 'USD',
      permite_delivery: true,
      en_linea: true,
    } as any,
    categorias: [],
    productos: [],
  } as unknown as LoadedPublicMenu;
}

describe('VE FAQ: coverage, payments, cancel', () => {
  it('routes city coverage away from generic fulfillment and refuses city yes', () => {
    const q = '¿Hacen delivery a San Cristóbal?';
    expect(matchDeliveryCoverageIntent(q)).toBe(true);
    expect(matchFulfillmentIntent(q)).toBe(false);
    const reply = buildDeliveryCoverageReplyText({
      deliveryEnabled: true,
      pickupAvailable: true,
      coverageMaxKm: 10,
      feeOverview: ['Zona 2: 10000 COP (5–10 km)'],
      tariffCurrency: 'COP',
    });
    expect(reply).toMatch(/no confirmo ciudades/i);
    expect(reply).not.toMatch(/toda la zona|incluido San/i);
    expect(reply).toMatch(/10 km|Zona 2/i);
  });

  it('delivery conditions expose coverage_max_km and city policy', () => {
    const d = getDeliveryConditions(menuWithZones());
    expect(d.delivery_enabled).toBe(true);
    expect(d.coverage_max_km).toBe(10);
    expect(d.coverage_policy).toMatch(/No confirmes ciudades/i);
    expect(d.warning).toMatch(/San Cristóbal|ciudad/i);
  });

  it('distance includedKm is not sold as coverage radius', () => {
    const commerceId = '11111111-1111-4111-8111-111111111111';
    const m = {
      resolvedComercioId: commerceId,
      ownerId: 'o',
      isOnline: true,
      comercioRow: {
        branding_ia: {
          config_negocio: {
            inicio_menu: { delivery: true },
            delivery_config: {
              enabled: true,
              version: 1,
              currency: 'USD',
              pricing_type: 'distance',
              distance_config: {
                base_price: 2,
                included_km: 3,
                extra_price_per_km: 0.5,
              },
              fixed_price: 0,
              zones: [],
              min_order: 0,
              free_delivery: { enabled: false, minimum_order: 0 },
              estimated_times: { delivery_minutes: 30, preparation_minutes: 20 },
            },
          },
        },
      },
      comercio: {
        nombre: 'Trueno',
        moneda: 'USD',
        permite_delivery: true,
        en_linea: true,
      } as any,
      categorias: [],
      productos: [],
    } as unknown as LoadedPublicMenu;
    const d = getDeliveryConditions(m);
    expect(d.delivery_enabled).toBe(true);
    expect(d.coverage_max_km).toBeNull();
    expect((d.fee_overview || []).join(' ')).toMatch(/incluye 3 km/i);
  });

  it('answers Pago Móvil + cash FAQs with rate caveat and vuelto honesty', () => {
    expect(matchPaymentIntent('¿Puedo pagar por Pago Móvil en bolívares?')).toBe(
      true,
    );
    expect(matchPaymentIntent('¿Puedo pagar en efectivo al retirar?')).toBe(true);
    const methods = toChatPaymentMethods([
      {
        id: '1',
        nombre: 'Pago móvil',
        tipo: 'pago_movil',
        moneda_codigo: 'VES',
        banco: 'Banesco',
        telefono: '04121234567',
      },
      {
        id: '2',
        nombre: 'Efectivo',
        tipo: 'efectivo',
        moneda_codigo: 'USD',
      },
      {
        id: '3',
        nombre: 'Efectivo Bs',
        tipo: 'efectivo',
        moneda_codigo: 'VES',
      },
    ]);
    const focusPm = detectPaymentFaqFocus('pago móvil en bolívares');
    expect(focusPm.askPagoMovil).toBe(true);
    const pm = buildPaymentFaqReplyText(methods, {
      askPagoMovil: true,
      rateLabel: '1 USD = Bs 1.200',
    });
    expect(pm).toMatch(/Pago Móvil/i);
    expect(pm).toMatch(/Puede cambiar|puede variar/i);
    expect(pm).toMatch(/comprobante|capture/i);

    const cash = buildPaymentFaqReplyText(methods, { askCash: true });
    expect(cash).toMatch(/efectivo/i);
    expect(cash).toMatch(/USD|VES/);
    expect(cash).toMatch(/vuelto/i);

    const cashWithNote = buildPaymentFaqReplyText(
      [
        {
          id: 'c1',
          label: 'Efectivo',
          kind: 'cash',
          currency: 'USD',
          summary: 'Vuelto en billetes locales según caja',
        },
      ],
      { askCash: true },
    );
    expect(cashWithNote).toMatch(/Vuelto en billetes locales/i);
  });

  it('cancel policy does not invent oven rules', () => {
    expect(matchCancelPolicyIntent('¿Puedo cambiar o cancelar después?')).toBe(
      true,
    );
    const t = buildCancelPolicyReplyText(true);
    expect(t).toMatch(/WhatsApp/i);
    expect(t).not.toMatch(/entra al horno/);
    expect(buildComprobanteReplyText(true)).toMatch(/WhatsApp/i);
  });

  it('system prompt encodes coverage and payment honesty', () => {
    const p = buildChatSystemPrompt({ businessName: 'Trueno', currency: 'USD' });
    expect(p).toMatch(/coverage_policy|San Cristóbal/i);
    expect(p).toMatch(/referencial y puede cambiar/i);
    expect(p).toMatch(/NO inventes reglas de .*horno/i);
  });
});
