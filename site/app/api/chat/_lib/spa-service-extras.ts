/**
 * Optional Spa service extras read from real product fields / opciones_menu.
 * Never invents benefits, includes, reviews, or popularity.
 */

import {
  resolveSpaServiceTiming,
  type SpaServiceTiming,
} from './spa-appointments';

export type SpaServiceExtras = {
  /** Shown only when duration is known from name/opciones/explicit (not default guess). */
  durationMinutes: number | null;
  durationSource: SpaServiceTiming['source'] | null;
  /** Explicit benefit text from opciones_menu only. */
  benefit: string | null;
  includes: string[];
  preparation: string | null;
  policies: string | null;
  /** True when priced via real configuration variants (show “desde”). */
  priceFrom: boolean;
};

function asTrimmedString(value: unknown, max = 280): string | null {
  if (typeof value !== 'string') return null;
  const t = value.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.slice(0, max);
}

function asStringList(value: unknown, maxItems = 8): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => asTrimmedString(item, 120))
      .filter((item): item is string => Boolean(item))
      .slice(0, maxItems);
  }
  const single = asTrimmedString(value, 400);
  if (!single) return [];
  return single
    .split(/\n|•|;|\|/)
    .map((part) => part.replace(/^[-–—]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

function readSpaBag(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const nested =
    (row.spa && typeof row.spa === 'object'
      ? (row.spa as Record<string, unknown>)
      : null) ||
    (row.cita && typeof row.cita === 'object'
      ? (row.cita as Record<string, unknown>)
      : null) ||
    (row.appointment && typeof row.appointment === 'object'
      ? (row.appointment as Record<string, unknown>)
      : null);
  return nested ? { ...row, ...nested } : row;
}

/**
 * Extract only fields that exist on the product. Missing keys → null/[].
 */
export function readSpaServiceExtras(input: {
  serviceName?: unknown;
  description?: unknown;
  opcionesMenu?: unknown;
  durationMinutes?: unknown;
  requiresConfiguration?: boolean;
  /** When min configured price is below base list price. */
  hasPriceVariants?: boolean;
}): SpaServiceExtras {
  const timing = resolveSpaServiceTiming({
    durationMinutes: input.durationMinutes,
    serviceName: input.serviceName,
    opcionesMenu: input.opcionesMenu,
  });
  const bag = readSpaBag(input.opcionesMenu);

  const benefit =
    asTrimmedString(bag?.beneficio) ||
    asTrimmedString(bag?.benefit) ||
    asTrimmedString(bag?.beneficio_concreto) ||
    null;

  const includes = asStringList(
    bag?.incluye ??
      bag?.includes ??
      bag?.que_incluye ??
      bag?.what_includes ??
      bag?.inclusiones,
  );

  const preparation =
    asTrimmedString(bag?.preparacion) ||
    asTrimmedString(bag?.preparation) ||
    asTrimmedString(bag?.preparacion_necesaria) ||
    asTrimmedString(bag?.prep) ||
    null;

  const policies =
    asTrimmedString(bag?.politicas, 500) ||
    asTrimmedString(bag?.policies, 500) ||
    asTrimmedString(bag?.politica_cancelacion, 500) ||
    asTrimmedString(bag?.cancellation_policy, 500) ||
    null;

  const durationKnown = timing.source !== 'default';

  return {
    durationMinutes: durationKnown ? timing.durationMinutes : null,
    durationSource: durationKnown ? timing.source : null,
    benefit,
    includes,
    preparation,
    policies,
    priceFrom: Boolean(
      input.hasPriceVariants || input.requiresConfiguration,
    ),
  };
}

/**
 * Title for Spa cards/details: drop trailing duration when it is already shown
 * as a separate datum (avoids “45 min” twice).
 */
export function spaDisplayServiceName(
  name: string | null | undefined,
  durationMinutes: number | null | undefined,
): string {
  const raw = String(name || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  if (durationMinutes == null || !Number.isFinite(durationMinutes)) return raw;
  const n = Math.floor(Number(durationMinutes));
  const re = new RegExp(
    `(?:[\\s\\-–—(/]*)\\b${n}\\s*(?:min|mins|minuto|minutos)\\b\\s*[)\\.]?\\s*$`,
    'i',
  );
  const stripped = raw.replace(re, '').replace(/[\s\-–—(/]+$/g, '').trim();
  return stripped || raw;
}

/** Card teaser: prefer explicit benefit; else first sentence of description. */
export function spaCardTeaser(input: {
  benefit: string | null;
  description: string | null;
  maxLen?: number;
}): { kind: 'benefit' | 'description' | null; text: string | null } {
  const max = input.maxLen ?? 110;
  if (input.benefit) {
    return { kind: 'benefit', text: input.benefit.slice(0, max) };
  }
  const desc = (input.description || '').replace(/\s+/g, ' ').trim();
  if (!desc) return { kind: null, text: null };
  const sentence = desc.split(/(?<=[.!?])\s+/)[0] || desc;
  return { kind: 'description', text: sentence.slice(0, max) };
}
