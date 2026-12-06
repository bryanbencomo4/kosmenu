import { describe, expect, it } from 'vitest';

import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';

import {
  publicMenuPlainUrl,
  publicMenuQrUrl,
} from '../app/api/asistente-negocio/_lib/menu-asset-urls';
import { MenuCartaDocument } from '../app/api/asistente-negocio/_lib/menu-pdf-docs';
import {
  isDeterministicBusinessIntent,
  parseBusinessIntent,
} from '../app/api/asistente-negocio/_lib/intents';
import { BUSINESS_ALLOWED_OPS } from '../app/api/asistente-negocio/_lib/config';
import {
  kioskHomeConfigToJson,
  parseKioskHomeConfig,
} from '../app/_lib/kiosk-home-config';

describe('asistente round-2: menu assets + kiosk', () => {
  it('QR URL matches Flutter ?src=qr', () => {
    expect(publicMenuQrUrl('pizzas-el-trueno')).toBe(
      'https://elmenuxfa.com/v/pizzas-el-trueno?src=qr',
    );
    expect(publicMenuPlainUrl('pizzas-el-trueno')).toBe(
      'https://elmenuxfa.com/v/pizzas-el-trueno',
    );
  });

  it('set_kiosk_home is an allowed write op', () => {
    expect(BUSINESS_ALLOWED_OPS).toContain('set_kiosk_home');
  });

  it('parses kiosk toggle intents without treating consult as write', () => {
    const write = parseBusinessIntent('activa delivery en el kiosk');
    expect(write.kind).toBe('set_kiosk_home');
    if (write.kind !== 'set_kiosk_home') return;
    expect(write.patch.delivery).toBe(true);

    const off = parseBusinessIntent('quita comer aquí de la pantalla de inicio');
    expect(off.kind).toBe('set_kiosk_home');
    if (off.kind !== 'set_kiosk_home') return;
    expect(off.patch.comerAqui).toBe(false);

    const mixed = parseBusinessIntent(
      'activa delivery y quita comer aquí en el kiosk',
    );
    expect(mixed.kind).toBe('set_kiosk_home');
    if (mixed.kind === 'set_kiosk_home') {
      expect(mixed.patch.delivery).toBe(true);
      expect(mixed.patch.comerAqui).toBe(false);
    }

    const catalog = parseBusinessIntent('activa el catálogo en el kiosk');
    expect(catalog.kind).toBe('set_kiosk_home');
    if (catalog.kind === 'set_kiosk_home') {
      expect(catalog.patch.catalogo).toBe(true);
      expect(
        isDeterministicBusinessIntent(catalog, 'activa el catálogo en el kiosk'),
      ).toBe(true);
    }

    const read = parseBusinessIntent('cómo está el kiosk');
    expect(read.kind).toBe('read_kiosk');
  });

  it('kiosk merge keeps unrelated branding keys shape', () => {
    const prev = parseKioskHomeConfig({
      ver_menu: false,
      comer_aqui: true,
      para_llevar: true,
      delivery: false,
      catalogo: false,
      calificacion: true,
      ubicacion: true,
      redes: true,
      ver_metodos_pago: false,
    });
    const next = { ...prev, delivery: true, comerAqui: false };
    const json = kioskHomeConfigToJson(next);
    expect(json.delivery).toBe(true);
    expect(json.comer_aqui).toBe(false);
    expect(json.para_llevar).toBe(true);
  });

  it('PDF intents stay on read_menu_pdf (carta + kit)', () => {
    expect(parseBusinessIntent('PDF del menú').kind).toBe('read_menu_pdf');
    expect(parseBusinessIntent('exportar menú en pdf').kind).toBe('read_menu_pdf');
    expect(parseBusinessIntent('descargar carta en pdf').kind).toBe('read_menu_pdf');
    expect(parseBusinessIntent('descargar el pdf del menú').kind).toBe('read_menu_pdf');
    expect(parseBusinessIntent('menú en pdf').kind).toBe('read_menu_pdf');
  });

  it('QR download phrases stay on share_menu', () => {
    expect(parseBusinessIntent('descargar QR').kind).toBe('share_menu');
    expect(parseBusinessIntent('QR del menú').kind).toBe('share_menu');
    expect(parseBusinessIntent('código QR').kind).toBe('share_menu');
  });

  it('buy/reload AI credits intents stay on honest read_ai_credits (no purchase)', () => {
    expect(parseBusinessIntent('cuántos créditos IA tengo').kind).toBe(
      'read_ai_credits',
    );
    expect(parseBusinessIntent('quiero comprar créditos').kind).toBe(
      'read_ai_credits',
    );
    expect(parseBusinessIntent('comprar más créditos').kind).toBe(
      'read_ai_credits',
    );
    expect(parseBusinessIntent('recargar créditos de IA').kind).toBe(
      'read_ai_credits',
    );
    expect(parseBusinessIntent('paquetes de créditos').kind).toBe(
      'read_ai_credits',
    );
    expect(parseBusinessIntent('¿cuánto valen los créditos?').kind).toBe(
      'read_ai_credits',
    );
    expect(parseBusinessIntent('necesito créditos IA').kind).toBe(
      'read_ai_credits',
    );
    expect(parseBusinessIntent('créditos IA').kind).toBe('read_ai_credits');
    expect(parseBusinessIntent('solo consultar créditos').kind).toBe(
      'read_ai_credits',
    );
    expect(parseBusinessIntent('solo quiero consultar mis créditos de IA').kind).toBe(
      'read_ai_credits',
    );
    // Payment slang / product price must NOT become AI credits.
    expect(parseBusinessIntent('cobré a crédito').kind).not.toBe(
      'read_ai_credits',
    );
  });

  it('bare “llevar” does not toggle para llevar on kiosk', () => {
    const bogus = parseBusinessIntent(
      'quita el catálogo del kiosk, vamos a llevar solo fotos',
    );
    expect(bogus.kind).toBe('set_kiosk_home');
    if (bogus.kind === 'set_kiosk_home') {
      expect(bogus.patch.catalogo).toBe(false);
      expect(bogus.patch.paraLlevar).toBeUndefined();
    }
  });

  it('kiosk keepers and “pon atención” do not flip the wrong button', () => {
    const keep = parseBusinessIntent(
      'desactiva el catálogo del kiosk, el delivery déjalo',
    );
    expect(keep.kind).toBe('set_kiosk_home');
    if (keep.kind === 'set_kiosk_home') {
      expect(keep.patch.catalogo).toBe(false);
      expect(keep.patch.delivery).toBeUndefined();
    }

    const attn = parseBusinessIntent(
      'pon atención al delivery del kiosk y desactiva el catálogo',
    );
    expect(attn.kind).toBe('set_kiosk_home');
    if (attn.kind === 'set_kiosk_home') {
      expect(attn.patch.catalogo).toBe(false);
      expect(attn.patch.delivery).toBeUndefined();
    }
  });

  it('react-pdf carta renders a real PDF buffer with wrap-friendly rows', async () => {
    const bytes = await renderToBuffer(
      React.createElement(MenuCartaDocument, {
        businessName: 'Pizzas El Trueno',
        currency: 'USD',
        menuUrl: publicMenuQrUrl('pizzas-el-trueno'),
        plainUrl: publicMenuPlainUrl('pizzas-el-trueno'),
        products: [
          {
            name: 'Jamón y Queso con nombre bastante largo para wrap',
            priceLabel: 'USD 3.51',
            available: true,
            category: 'Pizzas',
          },
          {
            name: 'Hawaiana',
            priceLabel: 'USD 3.50',
            available: false,
            category: 'Pizzas',
          },
          {
            name: 'Refresco de 2 Lt.',
            priceLabel: 'USD 1.75',
            available: true,
            category: 'Bebidas',
          },
        ],
      }),
    );
    const buf = Buffer.from(bytes);
    expect(buf.subarray(0, 4).toString('utf8')).toBe('%PDF');
    expect(buf.length).toBeGreaterThan(500);
  }, 20000);
});
