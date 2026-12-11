/**
 * Explicit public DTOs for menu surfaces.
 * Never include owner_id, private notes, tokens, or admin flags.
 */

import { toPublicDeliveryConfig } from '../../_lib/delivery-config';
import { toPublicKioskHomeConfig } from '../../_lib/kiosk-home-config';
import {
  formatVenezuelaOperatingStates,
  sanitizeVenezuelaStateSlugs,
} from '../../_lib/venezuela-states';

const PUBLIC_COMERCIO_KEYS = [
  'id',
  'slug',
  'nombre',
  'logo_url',
  'whatsapp',
  'direccion',
  'latitud',
  'longitud',
  'permite_delivery',
  'recibe_pedidos_whatsapp',
  'negocio_virtual',
  'estados_operacion',
  'en_linea',
  'menu_palette',
  'menu_palette_primary',
  'menu_palette_accent',
  'menu_palette_surface',
  'menu_palette_text',
  'menu_theme_mode',
  'color_principal',
  'menu_layout',
  'menu_footer',
  'menu_font',
  'moneda',
  'tasa_cambio_pesos',
  'exchange_rate_value',
  'exchange_rate_mode',
  'exchange_rate_source',
  'exchange_rate_quote_currency',
  'horario',
  'horarios',
  'assistant_operation_template',
  'assistant_welcome_message',
  'assistant_enabled_components',
] as const;

const PUBLIC_METODO_PAGO_KEYS = [
  'id',
  'comercio_id',
  'nombre',
  'tipo',
  'descripcion',
  'detalles',
] as const;

const SENSITIVE_COMERCIO_KEYS = [
  'owner_id',
  'email',
  'correo',
  'user_id',
  'branding_ia',
  'onboarding_completed',
  'creado_por_ia',
  'confianza_ia',
  'stripe_customer_id',
  'api_key',
  'token',
  'secret',
  'credentials',
  'notas_internas',
  'internal_notes',
  'upsell_config',
  'rif',
  'nit',
  'documento_fiscal',
  'direccion_fiscal',
  'telefono_interno',
  'assistant_custom_instructions',
] as const;

const PRIVATE_METODO_PAGO_KEYS = [
  'notas',
  'notas_internas',
  'internal_notes',
  'owner_id',
  'verificado',
  'verification_status',
  'metadata',
  'admin_flags',
  'cuenta_completa',
  'banco_cuenta_privada',
] as const;

function pickKeys(source: Record<string, unknown>, keys: readonly string[]) {
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined) {
      out[key] = source[key];
    }
  }
  return out;
}

function omitKeys(source: Record<string, unknown>, keys: readonly string[]) {
  const blocked = new Set(keys.map((k) => k.toLowerCase()));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (blocked.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  return out;
}

export function toPublicComercioDto(row: Record<string, unknown> | null | undefined) {
  if (!row) return null;
  const picked = pickKeys(row, PUBLIC_COMERCIO_KEYS);
  const estadosOperacion = sanitizeVenezuelaStateSlugs(picked.estados_operacion);
  picked.estados_operacion = estadosOperacion;
  picked.negocio_virtual = row.negocio_virtual === true;
  if (picked.negocio_virtual === true && estadosOperacion.length > 0) {
    picked.zona_operacion = formatVenezuelaOperatingStates(estadosOperacion);
  }
  // Virtual shops must not leak a stale street address in the public menu.
  if (picked.negocio_virtual === true) {
    picked.direccion = null;
    picked.latitud = null;
    picked.longitud = null;
  }
  const branding = row.branding_ia;
  const brandingRecord =
    branding && typeof branding === 'object' && !Array.isArray(branding)
      ? (branding as Record<string, unknown>)
      : null;
  // `branding_ia->config_negocio` may arrive as config_negocio, nested branding, or
  // branding_ia already equal to the config_negocio object (has encargo at top level).
  const brandingConfig =
    brandingRecord?.config_negocio ??
    (brandingRecord?.encargo != null || brandingRecord?.inicio_menu != null
      ? brandingRecord
      : null);
  const config = row.config_negocio ?? brandingConfig;
  if (config && typeof config === 'object') {
    const configRecord = config as Record<string, unknown>;
    const socialLinks = configRecord.social_links;
    if (socialLinks && typeof socialLinks === 'object' && !Array.isArray(socialLinks)) {
      picked.social_links = Object.fromEntries(
        Object.entries(socialLinks)
          .filter(([key, value]) => ['instagram', 'facebook', 'youtube', 'tiktok'].includes(key) && typeof value === 'string' && value.trim())
          .map(([key, value]) => [key, String(value).trim()]),
      );
    }
    picked.inicio_menu = toPublicKioskHomeConfig(
      configRecord.inicio_menu ?? configRecord.kiosk_home ?? configRecord,
    );
    picked.delivery_tarifas = toPublicDeliveryConfig(
      configRecord.delivery_config ?? configRecord.delivery_tarifas,
    );
    const encargoRaw = configRecord.encargo;
    if (encargoRaw && typeof encargoRaw === 'object' && !Array.isArray(encargoRaw)) {
      const encargo = encargoRaw as Record<string, unknown>;
      if (encargo.activo === true || encargo.enabled === true) {
        const antelacion = Number(encargo.antelacion_dias ?? encargo.lead_days ?? 2);
        const capacidad = Number(encargo.capacidad_diaria ?? encargo.daily_capacity);
        const cobroRaw = String(encargo.cobro ?? 'total').trim().toLowerCase();
        const cobro =
          cobroRaw === 'adelanto' || cobroRaw === 'despues' || cobroRaw === 'total'
            ? cobroRaw
            : 'total';
        const adelanto = Number(encargo.adelanto_porcentaje ?? 50);
        const slot = Number(encargo.slot_minutos ?? 30);
        picked.encargo = {
          activo: true,
          antelacion_dias: Number.isFinite(antelacion)
            ? Math.min(90, Math.max(0, Math.round(antelacion)))
            : 2,
          capacidad_diaria:
            Number.isFinite(capacidad) && capacidad > 0
              ? Math.min(9999, Math.round(capacidad))
              : null,
          cobro,
          adelanto_porcentaje: Number.isFinite(adelanto)
            ? Math.min(100, Math.max(1, Math.round(adelanto)))
            : 50,
          slot_minutos: [10, 15, 30, 60].includes(Math.round(slot))
            ? Math.round(slot)
            : 30,
        };
      }
    }
  } else {
    picked.inicio_menu = toPublicKioskHomeConfig(null);
    picked.delivery_tarifas = toPublicDeliveryConfig(null);
  }
  // Defense in depth: strip known sensitive keys even if allow-list drifts.
  return omitKeys(picked, SENSITIVE_COMERCIO_KEYS);
}

export function toPublicMetodoPagoDto(row: Record<string, unknown> | null | undefined) {
  if (!row) return null;
  if (row.visible_menu === false || row.activo === false) {
    return null;
  }
  const picked = pickKeys(row, PUBLIC_METODO_PAGO_KEYS);
  // Public menu needs payment labels; bank details stay available after method selection
  // via `detalles` / `descripcion` already shown in the web checkout. Strip private keys only.
  return omitKeys(picked, PRIVATE_METODO_PAGO_KEYS);
}

export function toPublicMetodosPagoDto(rows: unknown) {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => toPublicMetodoPagoDto((row ?? null) as Record<string, unknown>))
    .filter((row): row is Record<string, unknown> => row != null);
}

export function assertNoSensitivePublicComercioFields(dto: Record<string, unknown>) {
  for (const key of SENSITIVE_COMERCIO_KEYS) {
    if (Object.prototype.hasOwnProperty.call(dto, key)) {
      throw new Error(`Public comercio DTO leaked field: ${key}`);
    }
  }
}

export const PUBLIC_MENU_DTO_META = {
  comercioPublicKeys: PUBLIC_COMERCIO_KEYS,
  metodoPagoPublicKeys: PUBLIC_METODO_PAGO_KEYS,
  comercioSensitiveKeys: SENSITIVE_COMERCIO_KEYS,
  metodoPagoPrivateKeys: PRIVATE_METODO_PAGO_KEYS,
} as const;
