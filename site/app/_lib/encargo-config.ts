/**
 * Pedidos por encargo (made-to-order): date+time on cart lines.
 * Feature is opt-in via config_negocio.encargo.activo + opciones_menu.encargo.activo.
 */
import {
  parseBusinessSchedule,
  type BusinessSchedule,
} from '../api/_lib/business-hours';
import {
  parseProductEncargoConfig,
  parseProductMenuOptions,
  type CartLineSelection,
  type ProductEncargoConfig,
  type ProductMenuOptions,
} from './menu-product-options';

export type { ProductEncargoConfig };

export type EncargoCobro = 'total' | 'adelanto' | 'despues';

export type EncargoCommerceConfig = {
  activo: boolean;
  antelacion_dias: number;
  /** null = unlimited */
  capacidad_diaria: number | null;
  cobro: EncargoCobro;
  adelanto_porcentaje: number;
  slot_minutos: number;
};

export type EncargoProductConfig = ProductEncargoConfig;

export type EncargoLineSelection = {
  fecha: string;
  hora: string;
};

export type ResolvedEncargoRules = {
  antelacion_dias: number;
  capacidad_diaria: number | null;
  cobro: EncargoCobro;
  adelanto_porcentaje: number;
  slot_minutos: number;
};

const FECHA_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HORA_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_KEYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

const COBRO_RANK: Record<EncargoCobro, number> = {
  despues: 0,
  adelanto: 1,
  total: 2,
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value.trim().replaceAll(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function readBool(value: unknown, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  return fallback;
}

function parseCobro(raw: unknown): EncargoCobro | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (value === 'total' || value === 'adelanto' || value === 'despues') return value;
  return null;
}

export const DEFAULT_ENCARGO_COMMERCE: EncargoCommerceConfig = {
  activo: false,
  antelacion_dias: 2,
  capacidad_diaria: null,
  cobro: 'total',
  adelanto_porcentaje: 50,
  slot_minutos: 30,
};

/** Parse comercio-level encargo config. Missing/invalid → inactive defaults. */
export function parseEncargoCommerceConfig(raw: unknown): EncargoCommerceConfig {
  const row = asRecord(raw);
  if (!row) return { ...DEFAULT_ENCARGO_COMMERCE };
  const activo = readBool(row.activo ?? row.enabled, false);
  const antelacionRaw = toNumber(row.antelacion_dias ?? row.lead_days ?? row.antelacion);
  const antelacion_dias =
    antelacionRaw == null
      ? DEFAULT_ENCARGO_COMMERCE.antelacion_dias
      : Math.min(90, Math.max(0, Math.round(antelacionRaw)));
  const capacidadRaw = toNumber(row.capacidad_diaria ?? row.daily_capacity ?? row.capacidad);
  const capacidad_diaria =
    capacidadRaw == null || capacidadRaw <= 0 ? null : Math.min(9999, Math.round(capacidadRaw));
  const cobro = parseCobro(row.cobro ?? row.payment_mode) ?? DEFAULT_ENCARGO_COMMERCE.cobro;
  const adelantoRaw = toNumber(row.adelanto_porcentaje ?? row.deposit_percent);
  const adelanto_porcentaje =
    adelantoRaw == null
      ? DEFAULT_ENCARGO_COMMERCE.adelanto_porcentaje
      : Math.min(100, Math.max(1, Math.round(adelantoRaw)));
  const slotRaw = toNumber(row.slot_minutos ?? row.slot_minutes);
  const slot_minutos =
    slotRaw == null
      ? DEFAULT_ENCARGO_COMMERCE.slot_minutos
      : [10, 15, 30, 60].includes(Math.round(slotRaw))
        ? Math.round(slotRaw)
        : DEFAULT_ENCARGO_COMMERCE.slot_minutos;
  return {
    activo,
    antelacion_dias,
    capacidad_diaria,
    cobro,
    adelanto_porcentaje,
    slot_minutos,
  };
}

/** Read encargo block from branding_ia.config_negocio or public comercio DTO. */
export function getEncargoCommerceConfig(commerce: unknown): EncargoCommerceConfig {
  const row = asRecord(commerce);
  if (!row) return { ...DEFAULT_ENCARGO_COMMERCE };
  if (row.encargo != null) return parseEncargoCommerceConfig(row.encargo);
  const branding = asRecord(row.branding_ia);
  // PostgREST `branding_ia->config_negocio` may return:
  // - { config_negocio: {...} }
  // - { branding_ia: { config_negocio: {...} } }
  // - { branding_ia: { encargo: {...}, ... } }  (config_negocio content itself)
  const config =
    asRecord(row.config_negocio) ??
    asRecord(branding?.config_negocio) ??
    (branding?.encargo != null ? branding : null);
  return parseEncargoCommerceConfig(config?.encargo);
}

export function parseEncargoProductConfig(raw: unknown): EncargoProductConfig | null {
  return parseProductEncargoConfig(raw);
}

export function getProductEncargoConfig(product: {
  opciones_menu?: unknown;
}): EncargoProductConfig | null {
  const options = parseProductMenuOptions(product.opciones_menu);
  return options?.encargo ?? parseProductEncargoConfig(asRecord(product.opciones_menu)?.encargo);
}

export function isProductPorEncargo(
  commerce: unknown,
  product: { opciones_menu?: unknown },
): boolean {
  const commerceCfg = getEncargoCommerceConfig(commerce);
  if (!commerceCfg.activo) return false;
  return getProductEncargoConfig(product)?.activo === true;
}

export function resolveEncargoRules(
  commerce: unknown,
  product: { opciones_menu?: unknown },
): ResolvedEncargoRules | null {
  const commerceCfg = getEncargoCommerceConfig(commerce);
  if (!commerceCfg.activo) return null;
  const productCfg = getProductEncargoConfig(product);
  if (!productCfg?.activo) return null;
  return {
    antelacion_dias: productCfg.antelacion_dias ?? commerceCfg.antelacion_dias,
    capacidad_diaria:
      productCfg.capacidad_diaria != null
        ? productCfg.capacidad_diaria
        : commerceCfg.capacidad_diaria,
    cobro: productCfg.cobro ?? commerceCfg.cobro,
    adelanto_porcentaje: productCfg.adelanto_porcentaje ?? commerceCfg.adelanto_porcentaje,
    slot_minutos: commerceCfg.slot_minutos,
  };
}

export function sanitizeEncargoLineSelection(raw: unknown): EncargoLineSelection | undefined {
  const row = asRecord(raw);
  if (!row) return undefined;
  const fecha = String(row.fecha ?? row.date ?? '')
    .trim()
    .slice(0, 10);
  const hora = String(row.hora ?? row.time ?? '')
    .trim()
    .slice(0, 5);
  if (!FECHA_PATTERN.test(fecha) || !HORA_PATTERN.test(hora)) return undefined;
  return { fecha, hora };
}

/** Display `16:30` as `4:30 PM` (24h stays internal). */
export function formatEncargoHoraAmPm(hora: string): string {
  const minutes = parseHm(hora);
  if (minutes == null) return hora.trim();
  const h24 = Math.floor(minutes / 60);
  const mins = minutes % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
}

export function formatEncargoLineLabel(encargo: EncargoLineSelection | undefined | null) {
  if (!encargo) return '';
  const [y, m, d] = encargo.fecha.split('-');
  const timeLabel = formatEncargoHoraAmPm(encargo.hora);
  if (!y || !m || !d) return `Para: ${encargo.fecha} ${timeLabel}`;
  return `Para: ${d}/${m}/${y} ${timeLabel}`;
}

/** Calendar fechas (YYYY-MM-DD) the customer may pick: lead time + open days with slots. */
export function listEncargoAvailableFechas(input: {
  horarios: unknown;
  antelacionDias: number;
  slotMinutos: number;
  /** How many calendar days to scan after the min fecha (default 60). */
  daysAhead?: number;
  now?: Date;
}): string[] {
  const minFecha = minEncargoFecha(input.antelacionDias, input.now);
  const ahead = Math.min(120, Math.max(7, Math.round(input.daysAhead ?? 60)));
  const start = new Date(`${minFecha}T12:00:00-04:00`);
  if (Number.isNaN(start.getTime())) return [];
  const fechas: string[] = [];
  for (let i = 0; i < ahead; i += 1) {
    const probe = new Date(start);
    probe.setDate(start.getDate() + i);
    const fecha = caracasParts(probe).fecha;
    const slots = listEncargoTimeSlots({
      horarios: input.horarios,
      fecha,
      slotMinutos: input.slotMinutos,
      antelacionDias: input.antelacionDias,
      now: input.now,
    });
    if (slots.length > 0) fechas.push(fecha);
  }
  return fechas;
}

/** Chip labels for a selectable fecha (Caracas). */
export function formatEncargoFechaChip(fecha: string): {
  weekday: string;
  day: string;
  month: string;
} {
  if (!FECHA_PATTERN.test(fecha)) {
    return { weekday: '', day: fecha, month: '' };
  }
  const probe = new Date(`${fecha}T12:00:00-04:00`);
  const weekday = new Intl.DateTimeFormat('es-VE', {
    weekday: 'short',
    timeZone: 'America/Caracas',
  })
    .format(probe)
    .replace(/\.$/, '');
  const day = new Intl.DateTimeFormat('es-VE', {
    day: 'numeric',
    timeZone: 'America/Caracas',
  }).format(probe);
  const month = new Intl.DateTimeFormat('es-VE', {
    month: 'short',
    timeZone: 'America/Caracas',
  })
    .format(probe)
    .replace(/\.$/, '');
  return {
    weekday: weekday.charAt(0).toUpperCase() + weekday.slice(1),
    day,
    month: month.charAt(0).toUpperCase() + month.slice(1),
  };
}

function caracasParts(now: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekday = get('weekday').toLowerCase();
  const weekdayMap: Record<string, (typeof DAY_KEYS)[number]> = {
    sun: 'sunday',
    mon: 'monday',
    tue: 'tuesday',
    wed: 'wednesday',
    thu: 'thursday',
    fri: 'friday',
    sat: 'saturday',
  };
  return {
    fecha: `${get('year')}-${get('month')}-${get('day')}`,
    hour: Number(get('hour') === '24' ? '0' : get('hour')) || 0,
    minute: Number(get('minute')) || 0,
    dayKey: weekdayMap[weekday.slice(0, 3)] ?? 'monday',
  };
}

function parseHm(value: string) {
  const match = HORA_PATTERN.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function dayKeyForFecha(fecha: string, schedule: BusinessSchedule): (typeof DAY_KEYS)[number] | null {
  if (!FECHA_PATTERN.test(fecha)) return null;
  // Interpret fecha as Caracas calendar day noon UTC-ish via Date in Caracas.
  const probe = new Date(`${fecha}T12:00:00-04:00`);
  if (Number.isNaN(probe.getTime())) return null;
  return caracasParts(probe).dayKey;
}

export function minEncargoFecha(antelacionDias: number, now = new Date()): string {
  const parts = caracasParts(now);
  const base = new Date(`${parts.fecha}T12:00:00-04:00`);
  base.setDate(base.getDate() + Math.max(0, antelacionDias));
  return caracasParts(base).fecha;
}

/** Time slots (HH:mm) open on that calendar day per horarios. */
export function listEncargoTimeSlots(input: {
  horarios: unknown;
  fecha: string;
  slotMinutos: number;
  now?: Date;
  antelacionDias: number;
}): string[] {
  const schedule = parseBusinessSchedule(input.horarios);
  const dayKey = dayKeyForFecha(input.fecha, schedule);
  if (!dayKey) return [];
  const anyDayConfigured = Object.values(schedule.days).some(
    (entry) => entry?.open && (entry.ranges?.length ?? 0) > 0,
  );
  const configuredDay = schedule.days[dayKey];
  // No weekly hours at all → default 09:00–21:00. Explicit closed day → no slots.
  if (!anyDayConfigured) {
    // fall through with default ranges below
  } else if (!configuredDay?.open || configuredDay.ranges.length === 0) {
    return [];
  }
  const day =
    anyDayConfigured && configuredDay?.open && configuredDay.ranges.length > 0
      ? configuredDay
      : { open: true, ranges: [{ start: '09:00', end: '21:00' }] };

  const step = [10, 15, 30, 60].includes(input.slotMinutos) ? input.slotMinutos : 30;
  const minFecha = minEncargoFecha(input.antelacionDias, input.now);
  const nowParts = caracasParts(input.now ?? new Date());
  const slots: string[] = [];

  for (const range of day.ranges) {
    const start = parseHm(range.start);
    const end = parseHm(range.end);
    if (start == null || end == null || end <= start) continue;
    for (let m = start; m + step <= end || m === start; m += step) {
      if (m >= end) break;
      const hh = String(Math.floor(m / 60)).padStart(2, '0');
      const mm = String(m % 60).padStart(2, '0');
      const hora = `${hh}:${mm}`;
      if (input.fecha < minFecha) continue;
      if (input.fecha === minFecha && input.fecha === nowParts.fecha) {
        const nowMinutes = nowParts.hour * 60 + nowParts.minute;
        if (m <= nowMinutes) continue;
      }
      slots.push(hora);
    }
  }
  return slots;
}

/** Allowed customer picker steps (must match panel “Intervalo de horas”). */
export const ENCARGO_PICKER_SLOT_MINUTES = 30;

export function resolveEncargoPickerSlotMinutes(configured: number): number {
  const step = Math.round(Number(configured));
  // Honor comercio config from panel (15 / 30 / 60, plus legacy 10).
  if ([10, 15, 30, 60].includes(step)) return step;
  return ENCARGO_PICKER_SLOT_MINUTES;
}

export function isEncargoSlotValid(input: {
  horarios: unknown;
  fecha: string;
  hora: string;
  antelacionDias: number;
  slotMinutos: number;
  now?: Date;
}): boolean {
  const slots = listEncargoTimeSlots({
    horarios: input.horarios,
    fecha: input.fecha,
    slotMinutos: input.slotMinutos,
    antelacionDias: input.antelacionDias,
    now: input.now,
  });
  return slots.includes(input.hora);
}

export function validateEncargoSelection(input: {
  commerce: unknown;
  product: { opciones_menu?: unknown };
  selection: CartLineSelection | null | undefined;
  horarios: unknown;
  now?: Date;
}): string | null {
  const rules = resolveEncargoRules(input.commerce, input.product);
  if (!rules) {
    if (input.selection?.encargo) {
      return 'Este producto no admite fecha de encargo.';
    }
    return null;
  }
  const encargo = sanitizeEncargoLineSelection(input.selection?.encargo);
  if (!encargo) return 'Elige fecha y hora de entrega para este encargo.';
  if (
    !isEncargoSlotValid({
      horarios: input.horarios,
      fecha: encargo.fecha,
      hora: encargo.hora,
      antelacionDias: rules.antelacion_dias,
      slotMinutos: resolveEncargoPickerSlotMinutes(rules.slot_minutos),
      now: input.now,
    })
  ) {
    return 'La fecha u hora de encargo no está disponible.';
  }
  return null;
}

/** Most restrictive cobro among encargo lines in the cart. */
export function resolveCartEncargoCobro(
  commerce: unknown,
  items: Array<{ product: { opciones_menu?: unknown }; selection?: CartLineSelection | null }>,
): { cobro: EncargoCobro; adelanto_porcentaje: number; hasEncargo: boolean } {
  const commerceCfg = getEncargoCommerceConfig(commerce);
  let hasEncargo = false;
  let cobro: EncargoCobro = commerceCfg.cobro;
  let adelanto = commerceCfg.adelanto_porcentaje;
  let rank = COBRO_RANK[cobro];

  for (const item of items) {
    const rules = resolveEncargoRules(commerce, item.product);
    if (!rules) continue;
    hasEncargo = true;
    const itemRank = COBRO_RANK[rules.cobro];
    if (itemRank < rank) {
      cobro = rules.cobro;
      adelanto = rules.adelanto_porcentaje;
      rank = itemRank;
    } else if (itemRank === rank && rules.cobro === 'adelanto') {
      adelanto = Math.min(adelanto, rules.adelanto_porcentaje);
    }
  }

  if (!hasEncargo) {
    return { cobro: 'total', adelanto_porcentaje: 100, hasEncargo: false };
  }
  return { cobro, adelanto_porcentaje: adelanto, hasEncargo: true };
}

export function computeEncargoPaymentSplit(input: {
  encargoSubtotal: number;
  readySubtotal: number;
  cobro: EncargoCobro;
  adelanto_porcentaje: number;
}) {
  const encargo = Math.max(0, input.encargoSubtotal);
  const ready = Math.max(0, input.readySubtotal);
  if (input.cobro === 'despues') {
    return {
      pagar_ahora: ready,
      adelanto: 0,
      saldo: encargo,
      cobro: input.cobro as EncargoCobro,
    };
  }
  if (input.cobro === 'adelanto') {
    const pct = Math.min(100, Math.max(1, input.adelanto_porcentaje));
    const adelanto = Math.round(((encargo * pct) / 100) * 100) / 100;
    return {
      pagar_ahora: Math.round((ready + adelanto) * 100) / 100,
      adelanto,
      saldo: Math.round((encargo - adelanto) * 100) / 100,
      cobro: input.cobro as EncargoCobro,
    };
  }
  return {
    pagar_ahora: Math.round((ready + encargo) * 100) / 100,
    adelanto: 0,
    saldo: 0,
    cobro: 'total' as EncargoCobro,
  };
}

/** Count encargo line units for a calendar fecha inside order detalles JSON. */
export function countEncargoLinesForFecha(detalles: unknown, fecha: string, productId?: string) {
  const details = asRecord(detalles);
  const items = Array.isArray(details?.items) ? details!.items : [];
  let count = 0;
  for (const raw of items) {
    const item = asRecord(raw);
    if (!item) continue;
    const selection = asRecord(item.seleccion) ?? asRecord(item.opciones);
    const encargo = sanitizeEncargoLineSelection(selection?.encargo);
    if (!encargo || encargo.fecha !== fecha) continue;
    if (productId) {
      const id = String(item.product_id ?? item.producto_id ?? '').trim();
      if (id && id !== productId) continue;
    }
    const qty = toNumber(item.cantidad) ?? 1;
    count += Math.max(1, Math.round(qty));
  }
  return count;
}

export function toPublicEncargoConfig(raw: unknown): EncargoCommerceConfig | null {
  const parsed = parseEncargoCommerceConfig(raw);
  if (!parsed.activo) return null;
  return parsed;
}

/** Merge encargo into ProductMenuOptions parse result helpers. */
export function attachEncargoToMenuOptions(
  options: ProductMenuOptions | null,
  rawEncargo: unknown,
): ProductMenuOptions | null {
  const encargo = parseEncargoProductConfig(rawEncargo);
  if (!encargo) return options;
  if (!options) return { encargo };
  return { ...options, encargo };
}
