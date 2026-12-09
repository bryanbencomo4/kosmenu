import { describe, expect, it } from 'vitest';

import {
  formatPaymentMethodDetails,
  isCashPaymentMethodLabel,
  isCasheaAvailableForTotal,
  isCasheaPaymentMethod,
  parseCasheaPaymentConfig,
  parsePaymentMethodFields,
  paymentBrandLogoSrc,
  paymentClipboardValue,
  paymentMethodIconKindFromText,
  paymentMethodLabelFromRow,
  resolvePaymentBrandLogoId,
} from '../app/_lib/payment-method-display';

describe('paymentMethodLabelFromRow', () => {
  it('drops the redundant Pago digital prefix', () => {
    expect(paymentMethodLabelFromRow({ nombre: 'Pago digital: Pago Móvil' })).toBe('Pago Móvil');
    expect(paymentMethodLabelFromRow({ nombre: 'Pago digital: BNC' })).toBe('BNC');
    expect(paymentMethodLabelFromRow({ nombre: 'Efectivo VES' })).toBe('Efectivo VES');
  });
});

describe('formatPaymentMethodDetails', () => {
  it('formats transfer account JSON from Flutter setup', () => {
    const details = formatPaymentMethodDetails({
      descripcion: 'Cuenta de pago digital',
      detalles: JSON.stringify({
        name: 'Nequi',
        fields: [{ type: 'telefono', label: 'Numero de telefono', value: '+573019101507' }],
      }),
    });

    expect(details).toEqual(['Numero de telefono: +573019101507']);
    expect(details.join(' ')).not.toContain('{');
  });

  it('exposes structured fields for copy UI', () => {
    expect(
      parsePaymentMethodFields({
        descripcion: 'Cuenta de pago digital',
        detalles: JSON.stringify({
          name: 'Binance',
          fields: [
            { type: 'texto', label: 'ID', value: '1225317379' },
            { type: 'texto', label: 'Usuario', value: 'Maicol-666' },
          ],
        }),
      }),
    ).toEqual({
      fields: [
        { label: 'ID', value: '1225317379', type: 'texto', kind: 'text' },
        { label: 'Usuario', value: 'Maicol-666', type: 'texto', kind: 'text' },
      ],
      note: null,
    });
  });

  it('formats Bre-B style keys', () => {
    const details = formatPaymentMethodDetails({
      descripcion: 'Cuenta de pago digital',
      detalles: JSON.stringify({
        name: 'Bre-B',
        fields: [{ type: 'texto', label: 'Llave', value: '@bencomo811' }],
      }),
    });

    expect(details).toEqual(['Llave: @bencomo811']);
  });

  it('keeps legacy flat columns', () => {
    expect(
      formatPaymentMethodDetails({
        banco: 'Banesco',
        titular: 'Maria Perez',
        numero: '0134-1234-56-7890123456',
      }),
    ).toEqual([
      'Banco: Banesco',
      'Titular: Maria Perez',
      'Número: 0134-1234-56-7890123456',
    ]);
  });
});

describe('Cashea payment helpers', () => {
  const casheaDetalles = JSON.stringify({
    provider: 'cashea',
    kind: 'bnpl',
    currency: 'USD',
    min_amount: 15,
    min_amount_currency: 'USD',
    note: 'El vendedor te enviará las instrucciones para pagar en cuotas.',
    requires_proof: false,
  });

  it('detects Cashea by tipo and parses min amount', () => {
    expect(isCasheaPaymentMethod({ tipo: 'cashea__usd', nombre: 'Cashea' })).toBe(true);
    expect(parseCasheaPaymentConfig(casheaDetalles)).toEqual({
      minAmount: 15,
      minAmountCurrency: 'USD',
      note: 'El vendedor te enviará las instrucciones para pagar en cuotas.',
      requiresProof: false,
    });
    expect(paymentMethodIconKindFromText('Cashea', 'cashea__usd')).toBe('cashea');
  });

  it('does not treat Cashea as cash (substring trap)', () => {
    expect(isCashPaymentMethodLabel('Cashea')).toBe(false);
    expect(isCashPaymentMethodLabel('Efectivo')).toBe(true);
    expect(isCashPaymentMethodLabel('Cash')).toBe(true);
  });

  it('gates availability by minimum total', () => {
    const method = { tipo: 'cashea__usd', nombre: 'Cashea', detalles: casheaDetalles };
    expect(isCasheaAvailableForTotal({ method, total: 14.99, currency: 'USD' })).toBe(false);
    expect(isCasheaAvailableForTotal({ method, total: 15, currency: 'USD' })).toBe(true);
  });

  it('shows Cashea note without copyable bank fields', () => {
    const parsed = parsePaymentMethodFields({
      nombre: 'Cashea',
      tipo: 'cashea__usd',
      descripcion: 'Paga en cuotas.',
      detalles: casheaDetalles,
    });
    expect(parsed.fields).toEqual([]);
    expect(parsed.note).toBe(
      'El vendedor te enviará las instrucciones para pagar en cuotas.',
    );
  });
});

describe('payment brand logos', () => {
  it('matches brands case/accent insensitive on name and bank', () => {
    expect(resolvePaymentBrandLogoId({ nombre: 'NÉQUI' })).toBe('nequi');
    expect(resolvePaymentBrandLogoId({ nombre: 'Binance Pay' })).toBe('binance');
    expect(resolvePaymentBrandLogoId({ banco: 'Bancolombia' })).toBe('bancolombia');
    expect(resolvePaymentBrandLogoId({ banco: 'Banesco' })).toBe('banesco');
    expect(resolvePaymentBrandLogoId({ nombre: 'Bancamiga' })).toBe('bancamiga');
    expect(resolvePaymentBrandLogoId({ nombre: 'PayPal' })).toBe('paypal');
    expect(resolvePaymentBrandLogoId({ nombre: 'Efectivo' })).toBe('efectivo');
    expect(resolvePaymentBrandLogoId({ nombre: 'Cash' })).toBe('efectivo');
    expect(resolvePaymentBrandLogoId({ nombre: 'Zelle' })).toBe('zelle');
    expect(resolvePaymentBrandLogoId({ nombre: 'Zinli' })).toBe('zinli');
    expect(resolvePaymentBrandLogoId({ nombre: 'BBVA Provincial' })).toBe('provincial');
    expect(resolvePaymentBrandLogoId({ nombre: 'Pago Móvil', banco: 'Provincial' })).toBe(
      'provincial',
    );
    expect(resolvePaymentBrandLogoId({ nombre: 'Banco de Venezuela' })).toBe(
      'banco_de_venezuela',
    );
    expect(resolvePaymentBrandLogoId({ nombre: 'Venezuela' })).toBe('banco_de_venezuela');
    expect(resolvePaymentBrandLogoId({ nombre: 'Pago Móvil BDV' })).toBe(
      'banco_de_venezuela',
    );
  });

  it('matches bank from structured fields even when title is Pago Móvil N', () => {
    expect(
      resolvePaymentBrandLogoId({
        nombre: 'Pago Móvil 2',
        label: 'Pago Móvil 2',
        fields: [
          { label: 'Telf', value: '04145805027', type: 'telefono' },
          { label: 'Banco', value: 'Venezuela' },
          { label: 'Cédula', value: '17072698', type: 'cedula' },
        ],
      }),
    ).toBe('banco_de_venezuela');

    expect(
      resolvePaymentBrandLogoId({
        nombre: 'Pago Móvil 1',
        fields: [{ label: 'Banco', value: 'Banesco' }],
      }),
    ).toBe('banesco');

    expect(
      resolvePaymentBrandLogoId({
        label: 'Pago Móvil',
        detalles: 'Banco: Venezuela · Telf: 04141234567',
      }),
    ).toBe('banco_de_venezuela');

    expect(
      resolvePaymentBrandLogoId({
        nombre: 'Pago Móvil',
        detalles: JSON.stringify({
          name: 'Pago Móvil',
          fields: [{ type: 'texto', label: 'Banco', value: 'Provincial' }],
        }),
      }),
    ).toBe('provincial');
  });

  it('does not treat address text as Banco de Venezuela', () => {
    expect(
      resolvePaymentBrandLogoId({
        nombre: 'Pago Móvil',
        detalles: 'Entregar en Caracas, Venezuela',
      }),
    ).toBeNull();
  });

  it('keeps Cashea ahead of cash substring and returns logo paths', () => {
    expect(resolvePaymentBrandLogoId({ nombre: 'Cashea' })).toBe('cashea');
    expect(paymentBrandLogoSrc({ nombre: 'Nequi' })).toBe('/payments/nequi.png');
    expect(paymentBrandLogoSrc({ nombre: 'Efectivo' })).toBe('/payments/efectivo.png');
    expect(paymentBrandLogoSrc({ nombre: 'Banesco' })).toBe('/payments/banesco.png');
    // Mercantil matches as a bank name but has no bundled mark yet.
    expect(paymentBrandLogoSrc({ fields: [{ label: 'Banco', value: 'Mercantil' }] })).toBeNull();
  });
});

describe('paymentClipboardValue', () => {
  it('strips VE country code and adds leading 0 for bank paste', () => {
    expect(
      paymentClipboardValue({ label: 'TELF', value: '+584126159179', type: 'telefono' }),
    ).toBe('04126159179');
    expect(
      paymentClipboardValue({ label: 'Teléfono', value: '0412-6159179' }),
    ).toBe('04126159179');
    expect(
      paymentClipboardValue({ label: 'Teléfono', value: '4126159179' }),
    ).toBe('04126159179');
  });

  it('strips document letter prefixes for bank paste', () => {
    expect(
      paymentClipboardValue({ label: 'DOCUMENTO', value: 'J-503354356', type: 'cedula' }),
    ).toBe('503354356');
    expect(paymentClipboardValue({ label: 'Cédula', value: 'V12345678' })).toBe('12345678');
  });

  it('leaves bank names and free text unchanged', () => {
    expect(paymentClipboardValue({ label: 'BANCO', value: 'BANESCO' })).toBe('BANESCO');
    expect(paymentClipboardValue({ label: 'Usuario', value: 'Maicol-666' })).toBe('Maicol-666');
  });
});
