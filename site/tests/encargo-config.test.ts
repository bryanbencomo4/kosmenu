import { describe, expect, it } from 'vitest';

import {
  computeEncargoPaymentSplit,
  countEncargoLinesForFecha,
  formatEncargoHoraAmPm,
  formatEncargoLineLabel,
  getEncargoCommerceConfig,
  isProductPorEncargo,
  listEncargoAvailableFechas,
  listEncargoTimeSlots,
  minEncargoFecha,
  parseEncargoCommerceConfig,
  resolveCartEncargoCobro,
  sanitizeEncargoLineSelection,
  validateEncargoSelection,
} from '../app/_lib/encargo-config';
import {
  buildCartLineKey,
  parseProductMenuOptions,
  sanitizeCartLineSelection,
} from '../app/_lib/menu-product-options';

const openHorarios = {
  timezone: 'America/Caracas',
  days: {
    monday: { open: true, ranges: [{ start: '09:00', end: '18:00' }] },
    tuesday: { open: true, ranges: [{ start: '09:00', end: '18:00' }] },
    wednesday: { open: true, ranges: [{ start: '09:00', end: '18:00' }] },
    thursday: { open: true, ranges: [{ start: '09:00', end: '18:00' }] },
    friday: { open: true, ranges: [{ start: '09:00', end: '18:00' }] },
    saturday: { open: true, ranges: [{ start: '09:00', end: '18:00' }] },
    sunday: { open: true, ranges: [{ start: '09:00', end: '18:00' }] },
  },
};

describe('encargo-config', () => {
  it('honors panel slot_minutos instead of forcing 10', async () => {
    const { resolveEncargoPickerSlotMinutes } = await import('../app/_lib/encargo-config');
    expect(resolveEncargoPickerSlotMinutes(15)).toBe(15);
    expect(resolveEncargoPickerSlotMinutes(30)).toBe(30);
    expect(resolveEncargoPickerSlotMinutes(60)).toBe(60);
    expect(resolveEncargoPickerSlotMinutes(10)).toBe(10);
    expect(resolveEncargoPickerSlotMinutes(7)).toBe(30);
  });

  it('reads encargo when branding_ia is flattened config_negocio', async () => {
    const { getEncargoCommerceConfig } = await import('../app/_lib/encargo-config');
    const cfg = getEncargoCommerceConfig({
      branding_ia: {
        encargo: {
          activo: true,
          antelacion_dias: 3,
          cobro: 'adelanto',
          adelanto_porcentaje: 40,
          slot_minutos: 60,
        },
      },
    });
    expect(cfg.activo).toBe(true);
    expect(cfg.antelacion_dias).toBe(3);
    expect(cfg.cobro).toBe('adelanto');
    expect(cfg.adelanto_porcentaje).toBe(40);
    expect(cfg.slot_minutos).toBe(60);
  });

  it('feature off when config missing', () => {
    expect(parseEncargoCommerceConfig(null).activo).toBe(false);
    expect(getEncargoCommerceConfig({}).activo).toBe(false);
    expect(
      isProductPorEncargo(
        {},
        { opciones_menu: { encargo: { activo: true } } },
      ),
    ).toBe(false);
  });

  it('parses commerce + product flags', () => {
    const commerce = {
      branding_ia: {
        config_negocio: {
          encargo: {
            activo: true,
            antelacion_dias: 3,
            capacidad_diaria: 10,
            cobro: 'adelanto',
            adelanto_porcentaje: 40,
            slot_minutos: 30,
          },
        },
      },
    };
    expect(getEncargoCommerceConfig(commerce)).toMatchObject({
      activo: true,
      antelacion_dias: 3,
      capacidad_diaria: 10,
      cobro: 'adelanto',
      adelanto_porcentaje: 40,
    });
    expect(
      isProductPorEncargo(commerce, {
        opciones_menu: { encargo: { activo: true } },
      }),
    ).toBe(true);
    expect(
      parseProductMenuOptions({ encargo: { activo: true } })?.encargo?.activo,
    ).toBe(true);
  });

  it('sanitizes line selection and cart key', () => {
    const selection = sanitizeCartLineSelection({
      encargo: { fecha: '2026-12-20', hora: '16:30' },
    });
    expect(selection.encargo).toEqual({ fecha: '2026-12-20', hora: '16:30' });
    expect(sanitizeEncargoLineSelection({ fecha: 'bad', hora: '99:99' })).toBeUndefined();
    const keyA = buildCartLineKey('p1', {
      encargo: { fecha: '2026-12-20', hora: '16:30' },
    });
    const keyB = buildCartLineKey('p1', {
      encargo: { fecha: '2026-12-21', hora: '16:30' },
    });
    expect(keyA).not.toEqual(keyB);
    expect(formatEncargoLineLabel(selection.encargo)).toContain('20/12/2026');
    expect(formatEncargoLineLabel(selection.encargo)).toContain('4:30 PM');
    expect(formatEncargoHoraAmPm('09:00')).toBe('9:00 AM');
    expect(formatEncargoHoraAmPm('12:00')).toBe('12:00 PM');
    expect(formatEncargoHoraAmPm('00:30')).toBe('12:30 AM');
  });

  it('lists only open fechas after lead time', () => {
    const closedSunday = {
      timezone: 'America/Caracas',
      days: {
        ...openHorarios.days,
        sunday: { open: false, ranges: [] },
      },
    };
    const now = new Date('2026-12-10T15:00:00-04:00'); // Thursday
    const fechas = listEncargoAvailableFechas({
      horarios: closedSunday,
      antelacionDias: 1,
      slotMinutos: 30,
      daysAhead: 10,
      now,
    });
    expect(fechas[0]).toBe('2026-12-11'); // Friday (min +1 day)
    expect(fechas).not.toContain('2026-12-10'); // today blocked by lead
    expect(fechas).not.toContain('2026-12-13'); // Sunday closed
    expect(fechas).toContain('2026-12-12'); // Saturday open
  });

  it('validates lead time and hours', () => {
    const commerce = {
      encargo: { activo: true, antelacion_dias: 2, slot_minutos: 30, cobro: 'total' },
    };
    const product = { opciones_menu: { encargo: { activo: true } } };
    const now = new Date('2026-12-10T15:00:00-04:00');
    const min = minEncargoFecha(2, now);
    expect(min).toBe('2026-12-12');

    const slots = listEncargoTimeSlots({
      horarios: openHorarios,
      fecha: min,
      slotMinutos: 30,
      antelacionDias: 2,
      now,
    });
    expect(slots.length).toBeGreaterThan(0);
    expect(slots).toContain('09:00');

    expect(
      validateEncargoSelection({
        commerce,
        product,
        selection: {},
        horarios: openHorarios,
        now,
      }),
    ).toMatch(/fecha y hora/i);

    expect(
      validateEncargoSelection({
        commerce,
        product,
        selection: { encargo: { fecha: min, hora: slots[0] } },
        horarios: openHorarios,
        now,
      }),
    ).toBeNull();
  });

  it('resolves cobro priority and payment split', () => {
    const commerce = {
      encargo: { activo: true, cobro: 'total', adelanto_porcentaje: 50 },
    };
    const items = [
      {
        product: { opciones_menu: { encargo: { activo: true, cobro: 'adelanto', adelanto_porcentaje: 30 } } },
        selection: { encargo: { fecha: '2026-12-20', hora: '10:00' } },
      },
      {
        product: { opciones_menu: { encargo: { activo: true, cobro: 'despues' } } },
        selection: { encargo: { fecha: '2026-12-21', hora: '11:00' } },
      },
    ];
    const cobro = resolveCartEncargoCobro(commerce, items);
    expect(cobro.cobro).toBe('despues');
    expect(
      computeEncargoPaymentSplit({
        encargoSubtotal: 100,
        readySubtotal: 20,
        cobro: 'adelanto',
        adelanto_porcentaje: 50,
      }),
    ).toEqual({
      pagar_ahora: 70,
      adelanto: 50,
      saldo: 50,
      cobro: 'adelanto',
    });
    expect(
      computeEncargoPaymentSplit({
        encargoSubtotal: 100,
        readySubtotal: 20,
        cobro: 'despues',
        adelanto_porcentaje: 50,
      }).pagar_ahora,
    ).toBe(20);

    // Delivery / packaging belong in readySubtotal (due now), not in encargo saldo.
    // Mirrors checkout + POST /api/orders: readySubtotal + delivery + surcharge.
    expect(
      computeEncargoPaymentSplit({
        encargoSubtotal: 8.76,
        readySubtotal: 0 + 1.44,
        cobro: 'adelanto',
        adelanto_porcentaje: 50,
      }),
    ).toEqual({
      pagar_ahora: 5.82,
      adelanto: 4.38,
      saldo: 4.38,
      cobro: 'adelanto',
    });

    // Mixed cart: 50% only on encargo lines; ready products pay 100% now.
    expect(
      computeEncargoPaymentSplit({
        encargoSubtotal: 20,
        readySubtotal: 8,
        cobro: 'adelanto',
        adelanto_porcentaje: 50,
      }),
    ).toEqual({
      pagar_ahora: 18, // 8 listos + 10 adelanto
      adelanto: 10,
      saldo: 10,
      cobro: 'adelanto',
    });
  });

  it('counts encargo lines in order details', () => {
    const detalles = {
      items: [
        {
          product_id: 'a',
          cantidad: 2,
          seleccion: { encargo: { fecha: '2026-12-20', hora: '10:00' } },
        },
        {
          product_id: 'b',
          cantidad: 1,
          seleccion: { encargo: { fecha: '2026-12-21', hora: '10:00' } },
        },
      ],
    };
    expect(countEncargoLinesForFecha(detalles, '2026-12-20')).toBe(2);
    expect(countEncargoLinesForFecha(detalles, '2026-12-20', 'a')).toBe(2);
    expect(countEncargoLinesForFecha(detalles, '2026-12-20', 'b')).toBe(0);
  });
});

describe('encargo whatsapp lines', () => {
  it('includes need-by date and adelanto split', async () => {
    const { buildDetailedMerchantWhatsappText } = await import(
      '../app/_lib/whatsapp-order-format'
    );
    const message = buildDetailedMerchantWhatsappText({
      orderId: 'EMXFA-TEST',
      appOrderUrl: 'https://example.com/o/1',
      customerName: 'Ana',
      customerWhatsapp: '+584120000000',
      details: {
        moneda_base: 'USD',
        moneda_checkout: 'USD',
        total_moneda_checkout: 40,
        tasa_cambio_snapshot: 1,
        items: [
          {
            nombre: 'Torta',
            producto: 'Torta',
            cantidad: 1,
            precio: 40,
            seleccion: { encargo: { fecha: '2026-12-20', hora: '16:30' } },
          },
        ],
        delivery: { mode: 'pickup' },
        metodo_pago: { nombre: 'Pago móvil' },
        encargo_pago: {
          cobro: 'adelanto',
          adelanto: 20,
          saldo: 20,
          pagar_ahora: 20,
        },
      },
    });
    expect(message).toContain('Para: 20/12/2026 4:30 PM');
    expect(message).toContain('Adelanto encargos');
    expect(message).toContain('Pagar ahora');
    expect(message).not.toContain('Subtotal productos');
  });

  it('falls back to encargo_lineas when item.seleccion lacks encargo', async () => {
    const { buildDetailedMerchantWhatsappText } = await import(
      '../app/_lib/whatsapp-order-format'
    );
    const message = buildDetailedMerchantWhatsappText({
      orderId: 'EMXFA-TEST2',
      appOrderUrl: 'https://example.com/o/2',
      customerName: 'Ana',
      customerWhatsapp: '+584120000000',
      details: {
        moneda_base: 'COP',
        moneda_checkout: 'COP',
        total_moneda_checkout: 45109,
        tasa_cambio_snapshot: 1,
        items: [
          {
            product_id: 'p-encargo',
            nombre: 'Especial Nápoles',
            producto: 'Especial Nápoles',
            cantidad: 1,
            precio: 14630,
            selecciones: [{ grupo: 'Tamaño', opcion: 'Normal' }],
          },
        ],
        delivery: { mode: 'pickup' },
        metodo_pago: { nombre: 'Efectivo' },
        encargo_lineas: [
          {
            product_id: 'p-encargo',
            fecha: '2026-12-11',
            hora: '17:00',
            label: 'Para: 11/12/2026 5:00 PM',
          },
        ],
        encargo_pago: {
          cobro: 'adelanto',
          adelanto_porcentaje: 50,
          adelanto: 7315,
          saldo: 7315,
          pagar_ahora: 37794,
        },
      },
    });
    expect(message).toContain('Para: 11/12/2026 5:00 PM');
    expect(message).toContain('Adelanto encargos (50%)');
    expect(message).toContain('Al entregar');
    expect(message).toContain('Pagar ahora');
  });

  it('WA mixed cart shows listos 100% and adelanto only on encargos', async () => {
    const { buildDetailedMerchantWhatsappText } = await import(
      '../app/_lib/whatsapp-order-format'
    );
    const message = buildDetailedMerchantWhatsappText({
      orderId: 'EMXFA-MIX',
      appOrderUrl: 'https://example.com/o/mix',
      customerName: 'Ana',
      customerWhatsapp: '+584120000000',
      details: {
        moneda_base: 'USD',
        moneda_checkout: 'USD',
        total_moneda_checkout: 28,
        tasa_cambio_snapshot: 1,
        items: [
          {
            nombre: 'Pizza listo',
            producto: 'Pizza listo',
            cantidad: 1,
            precio: 8,
          },
          {
            nombre: 'Torta encargo',
            producto: 'Torta encargo',
            cantidad: 1,
            precio: 20,
            seleccion: { encargo: { fecha: '2026-12-20', hora: '16:30' } },
          },
        ],
        delivery: { mode: 'pickup' },
        metodo_pago: { nombre: 'Pago móvil' },
        encargo_pago: {
          cobro: 'adelanto',
          adelanto_porcentaje: 50,
          encargo_subtotal: 20,
          listos_subtotal: 8,
          adelanto: 10,
          saldo: 10,
          pagar_ahora: 18,
        },
      },
    });
    expect(message).toMatch(/Pagar ahora:.*18/);
    expect(message).toMatch(/· Listos:.*8/);
    expect(message).toMatch(/· Adelanto encargos \(50%\):.*10/);
    expect(message).toMatch(/Al entregar:.*10/);
    expect(message).toMatch(/Total:.*28/);
    expect(message).not.toContain('Subtotal productos');
    expect(message).not.toMatch(/Adelanto encargos \(50%\):.*14/);
  });

  it('WA PAGAR AHORA includes delivery extras (checkout↔merchant sync)', async () => {
    const { buildDetailedMerchantWhatsappText } = await import(
      '../app/_lib/whatsapp-order-format'
    );
    // Same numbers as EMXFA-000423: pizza 8.76 + delivery 1.44, 50% adelanto.
    // Server now sets pagar_ahora = adelanto + delivery = 5.82.
    const message = buildDetailedMerchantWhatsappText({
      orderId: 'EMXFA-SYNC',
      appOrderUrl: 'https://example.com/o/sync',
      customerName: 'Bryan',
      customerWhatsapp: '+584140821633',
      details: {
        moneda_base: 'USD',
        moneda_checkout: 'USD',
        total_moneda_checkout: 10.2,
        tasa_cambio_snapshot: 1,
        items: [
          {
            nombre: 'Jamón y Queso',
            producto: 'Jamón y Queso',
            cantidad: 1,
            precio: 8.76,
            seleccion: { encargo: { fecha: '2026-12-11', hora: '09:00' } },
          },
        ],
        costo_delivery: 1.44,
        delivery: {
          mode: 'delivery',
          address: 'Palmira',
        },
        metodo_pago: { nombre: 'Efectivo' },
        pago_con: 6,
        cambio_de: 0.18,
        encargo_pago: {
          cobro: 'adelanto',
          adelanto_porcentaje: 50,
          encargo_subtotal: 8.76,
          listos_subtotal: 0,
          extras_ahora: 1.44,
          adelanto: 4.38,
          saldo: 4.38,
          pagar_ahora: 5.82,
        },
      },
    });
    expect(message).toMatch(/· Delivery:.*1[,.]44/);
    expect(message).toMatch(/· Adelanto encargos \(50%\):.*4[,.]38/);
    expect(message).toMatch(/Pagar ahora:.*5[,.]82/);
    expect(message).toMatch(/Total:.*10[,.]20/);
    expect(message).not.toContain('Costo de delivery');
    expect(message).toMatch(/Paga con:.*6/);
    expect(message).toMatch(/Cambio:.*0[,.]18/);
  });
});
