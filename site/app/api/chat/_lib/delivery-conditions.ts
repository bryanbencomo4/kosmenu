/**
 * Deterministic delivery conditions from the restaurant's real config.
 * Never invents a customer-specific fee without destination coordinates.
 * Keeps tariff currency separate from menu currency (no improvised FX).
 */
import {
  extractDeliveryConfigSource,
  parseDeliveryConfig,
  type DeliveryConfig,
} from '../../../_lib/delivery-config';
import type { LoadedPublicMenu } from '../../menu/_lib/load-public-menu';

function moneyLabel(amount: number, currency: string) {
  const code = (currency || '').trim();
  const n = Math.round(Math.max(0, amount) * 100) / 100;
  return code ? `${n} ${code}` : `${n}`;
}

export type DeliveryConditionsResult = {
  delivery_enabled: boolean;
  pickup_available: boolean;
  dine_in_available: boolean;
  menu_currency: string;
  tariff_currency: string;
  currencies_match: boolean;
  pricing_type: DeliveryConfig['pricingType'] | null;
  requires_customer_address: boolean;
  can_quote_exact_fee_now: boolean;
  exact_fee: number | null;
  exact_fee_label: string | null;
  /** Human-readable ranges — amounts stay in tariff_currency. */
  fee_overview: string[];
  /** Outer radius from zones / included km when known (informational). */
  coverage_max_km: number | null;
  /** Policy text for the model: never affirm a city by name. */
  coverage_policy: string;
  min_order: number | null;
  min_order_label: string | null;
  estimated_delivery_minutes: number | null;
  estimated_preparation_minutes: number | null;
  free_delivery: { enabled: boolean; minimum_order: number; minimum_order_label: string | null } | null;
  custom_message: string | null;
  warning: string;
  note: string;
};

/** Fee lines + outer radius for chat UI / tools (no city affirmations). */
export function buildDeliveryFeeOverview(
  config: DeliveryConfig,
  tariffCurrency: string,
): {
  fee_overview: string[];
  coverage_max_km: number | null;
  exact_fee: number | null;
  requires_customer_address: boolean;
  can_quote_exact_fee_now: boolean;
} {
  const feeOverview: string[] = [];
  let exactFee: number | null = null;
  let requiresAddress = true;
  let canQuoteExact = false;

  switch (config.pricingType) {
    case 'fixed':
      exactFee = config.fixedPrice;
      requiresAddress = false;
      canQuoteExact = true;
      feeOverview.push(`Tarifa fija: ${moneyLabel(config.fixedPrice, tariffCurrency)}`);
      break;
    case 'free':
      exactFee = 0;
      requiresAddress = false;
      canQuoteExact = true;
      feeOverview.push(`Delivery gratis (${tariffCurrency})`);
      break;
    case 'zones':
      for (const z of config.zones.slice(0, 12)) {
        feeOverview.push(
          `${z.name}: ${moneyLabel(z.price, tariffCurrency)} (${z.minDistance}–${z.maxDistance} km)`,
        );
      }
      requiresAddress = true;
      canQuoteExact = false;
      break;
    case 'distance':
      feeOverview.push(
        `Base ${moneyLabel(config.distance.basePrice, tariffCurrency)} + ${moneyLabel(config.distance.extraPricePerKm, tariffCurrency)}/km extra (incluye ${config.distance.includedKm} km)`,
      );
      requiresAddress = true;
      canQuoteExact = false;
      break;
    case 'area_zones':
      for (const z of config.areaZones.slice(0, 12)) {
        feeOverview.push(`${z.name}: ${moneyLabel(z.price, tariffCurrency)}`);
      }
      requiresAddress = true;
      canQuoteExact = false;
      break;
    default:
      requiresAddress = true;
      canQuoteExact = false;
  }

  let coverageMaxKm: number | null = null;
  if (config.pricingType === 'zones' && config.zones.length) {
    coverageMaxKm = Math.max(...config.zones.map((z) => z.maxDistance));
  }
  // Distance "includedKm" is the free/base allowance, NOT the coverage radius.
  // Leave coverage_max_km null so we never say “radio hasta N km” for included km.

  return {
    fee_overview: feeOverview,
    coverage_max_km: coverageMaxKm,
    exact_fee: exactFee,
    requires_customer_address: requiresAddress,
    can_quote_exact_fee_now: canQuoteExact,
  };
}

export function getDeliveryConditions(menu: LoadedPublicMenu): DeliveryConditionsResult {
  const comercio = menu.comercio as Record<string, unknown>;
  const menuCurrency = String(comercio.moneda || 'COP').trim().toUpperCase() || 'COP';
  const branding = menu.comercioRow?.branding_ia ?? null;
  const inicio =
    (branding as { config_negocio?: { inicio_menu?: Record<string, boolean> } } | null)
      ?.config_negocio?.inicio_menu ?? {};

  const deliveryFlag =
    comercio.permite_delivery === true || inicio.delivery === true;
  const pickup = inicio.para_llevar !== false;
  const dineIn = inicio.comer_aqui !== false;

  const source = extractDeliveryConfigSource(menu.comercioRow ?? { branding_ia: branding });
  const config = parseDeliveryConfig(source);
  const enabled = deliveryFlag && config.enabled;
  const tariffCurrency = (config.currency || '').trim() || menuCurrency;
  const currenciesMatch =
    tariffCurrency.toUpperCase() === menuCurrency.toUpperCase();

  if (!enabled) {
    return {
      delivery_enabled: false,
      pickup_available: pickup,
      dine_in_available: dineIn,
      menu_currency: menuCurrency,
      tariff_currency: tariffCurrency,
      currencies_match: currenciesMatch,
      pricing_type: null,
      requires_customer_address: false,
      can_quote_exact_fee_now: false,
      exact_fee: null,
      exact_fee_label: null,
      fee_overview: [],
      coverage_max_km: null,
      coverage_policy:
        'Delivery no activo. No inventes cobertura por ciudad.',
      min_order: null,
      min_order_label: null,
      estimated_delivery_minutes: null,
      estimated_preparation_minutes: null,
      free_delivery: null,
      custom_message: null,
      warning:
        'Delivery no está habilitado o no hay tarifa configurada. No inventes un precio.',
      note: 'Ofrece pickup / menú tradicional si el cliente insiste.',
    };
  }

  const overview = buildDeliveryFeeOverview(config, tariffCurrency);
  const feeOverview = overview.fee_overview;
  const exactFee = overview.exact_fee;
  const requiresAddress = overview.requires_customer_address;
  const canQuoteExact = overview.can_quote_exact_fee_now;
  const coverageMaxKm = overview.coverage_max_km;

  const warningParts = [
    'No inventes una tarifa exacta sin la dirección/zona del cliente.',
    'NUNCA asegures cobertura por nombre de ciudad (San Cristóbal, Palmira, etc.) sin coordenadas o checkout. Si asks “¿llega a X?”, responde con el radio/zonas configurados y pide dirección o pin.',
    !currenciesMatch
      ? `La tarifa de delivery está en ${tariffCurrency} y el menú en ${menuCurrency}: no los sumes ni conviertas sin tasa oficial del checkout.`
      : null,
  ].filter(Boolean);

  return {
    delivery_enabled: true,
    pickup_available: pickup,
    dine_in_available: dineIn,
    menu_currency: menuCurrency,
    tariff_currency: tariffCurrency,
    currencies_match: currenciesMatch,
    pricing_type: config.pricingType,
    requires_customer_address: requiresAddress,
    can_quote_exact_fee_now: canQuoteExact,
    exact_fee: canQuoteExact ? exactFee : null,
    exact_fee_label:
      canQuoteExact && exactFee != null
        ? moneyLabel(exactFee, tariffCurrency)
        : null,
    fee_overview: feeOverview,
    coverage_max_km: coverageMaxKm,
    coverage_policy:
      'No confirmes ciudades por nombre. Pide dirección/ubicación; el checkout valida el radio/zonas.',
    min_order: config.minOrder > 0 ? config.minOrder : null,
    min_order_label:
      config.minOrder > 0 ? moneyLabel(config.minOrder, tariffCurrency) : null,
    estimated_delivery_minutes: config.estimatedTimes.deliveryMinutes || null,
    estimated_preparation_minutes: config.estimatedTimes.preparationMinutes || null,
    free_delivery: config.freeDelivery.enabled
      ? {
          enabled: true,
          minimum_order: config.freeDelivery.minimumOrder,
          minimum_order_label: moneyLabel(
            config.freeDelivery.minimumOrder,
            tariffCurrency,
          ),
        }
      : { enabled: false, minimum_order: 0, minimum_order_label: null },
    custom_message: config.customMessage?.trim() || null,
    warning: warningParts.join(' '),
    note: requiresAddress
      ? [
          coverageMaxKm != null
            ? `Tope de distancia en tarifa ~${coverageMaxKm} km (NO digas “sí cubrimos hasta X km” como si fuera cobertura a una ciudad).`
            : 'Hay zonas o distancia configuradas.',
          'Si preguntan por un barrio/ciudad (Catia, Caracas, etc.), pide dirección o pin; no inventes cobertura ni cotices COP/USD de envío sin datos.',
          'El cargo definitivo se confirma en checkout con la ubicación.',
        ].join(' ')
      : 'Puedes indicar la tarifa fija verificada. El checkout sigue siendo la fuente final.',
  };
}
