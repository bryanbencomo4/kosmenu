import { parseBusinessSchedule } from '../../_lib/business-hours';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import { loadPublicMenuByIdentifier } from '../../menu/_lib/load-public-menu';
import {
  asBusyBlockingSlots,
  findNextSpaOfferableSlot,
  listSpaAvailabilitySlots,
  resolveSpaServiceTiming,
  SPA_SLOT_REQUEST_DISCLAIMER,
  weekdayKeyForDayIso,
  type AppointmentSlot,
  type SpaAvailabilitySlot,
} from './spa-appointments';

export type SpaNextSlotResponse =
  | {
      ok: true;
      state: 'ok' | 'none' | 'unavailable_service';
      productId: string;
      serviceName: string;
      durationMinutes: number;
      nextStartAt: string | null;
      nextEndAt: string | null;
      pendingOverlap: boolean;
      disclaimer: string;
      /** Never a guaranteed cup count. */
      guaranteedCups: null;
    }
  | { ok: false; error: string; state: 'error' };

/**
 * Public next-slot hint for Spa chat cards / details.
 * Confirmed (+buffer) hard-block; pending is soft-only.
 */
export async function loadSpaNextOfferableSlot(params: {
  comercioId: string;
  productId: string;
  daysToScan?: number;
}): Promise<SpaNextSlotResponse> {
  const comercioId = String(params.comercioId || '').trim();
  const productId = String(params.productId || '').trim();
  if (!comercioId || !productId) {
    return { ok: false, error: 'missing_params', state: 'error' };
  }

  try {
    const menu = await loadPublicMenuByIdentifier(comercioId);
    if (!menu?.resolvedComercioId) {
      return { ok: false, error: 'comercio_not_found', state: 'error' };
    }
    const resolvedId = menu.resolvedComercioId;
    type CatalogProduct = {
      id?: string;
      nombre?: string | null;
      opciones_menu?: unknown;
      disponible?: boolean | null;
    };
    const products: CatalogProduct[] = Array.isArray(menu.productos)
      ? (menu.productos as CatalogProduct[])
      : [];
    const product = products.find((p) => String(p.id) === productId);
    if (!product) {
      return {
        ok: true,
        state: 'unavailable_service',
        productId,
        serviceName: '',
        durationMinutes: 60,
        nextStartAt: null,
        nextEndAt: null,
        pendingOverlap: false,
        disclaimer: SPA_SLOT_REQUEST_DISCLAIMER,
        guaranteedCups: null,
      };
    }
    if (product.disponible === false) {
      return {
        ok: true,
        state: 'unavailable_service',
        productId,
        serviceName: String(product.nombre || '').trim(),
        durationMinutes: 60,
        nextStartAt: null,
        nextEndAt: null,
        pendingOverlap: false,
        disclaimer: SPA_SLOT_REQUEST_DISCLAIMER,
        guaranteedCups: null,
      };
    }

    const serviceName = String(product.nombre || '').trim();
    const timing = resolveSpaServiceTiming({
      serviceName,
      opcionesMenu: product.opciones_menu,
    });

    const sb = getServiceSupabaseClient();
    const { data: comercio, error: shopErr } = await sb
      .from('comercios')
      .select('horarios')
      .eq('id', resolvedId)
      .maybeSingle();
    if (shopErr) {
      return { ok: false, error: shopErr.message || 'schedule_load_failed', state: 'error' };
    }
    const schedule = parseBusinessSchedule(comercio?.horarios);

    const since = new Date();
    since.setUTCDate(since.getUTCDate() - 1);
    const until = new Date();
    until.setUTCDate(until.getUTCDate() + Math.min(21, params.daysToScan ?? 7) + 1);

    const { data: rows, error: apptErr } = await sb
      .from('spa_appointment_requests')
      .select('id,status,preferred_start_at,preferred_end_at')
      .eq('comercio_id', resolvedId)
      .in('status', ['confirmed', 'pending'])
      .gte('preferred_start_at', since.toISOString())
      .lte('preferred_start_at', until.toISOString());

    if (apptErr) {
      // Missing table → treat as no appointments rather than inventing cups.
      if (/spa_appointment_requests|does not exist|schema cache/i.test(apptErr.message)) {
        const empty = findNextSpaOfferableSlot({
          days: schedule.days,
          timeZone: schedule.timezone,
          durationMinutes: timing.durationMinutes,
          bufferMinutes: timing.bufferMinutes,
          confirmed: [],
          pending: [],
          daysToScan: params.daysToScan,
        });
        return {
          ok: true,
          state: empty.slot ? 'ok' : 'none',
          productId,
          serviceName,
          durationMinutes: timing.durationMinutes,
          nextStartAt: empty.slot?.startAt ?? null,
          nextEndAt: empty.slot?.endAt ?? null,
          pendingOverlap: false,
          disclaimer: empty.disclaimer,
          guaranteedCups: null,
        };
      }
      return { ok: false, error: apptErr.message || 'appointments_load_failed', state: 'error' };
    }

    const confirmed: AppointmentSlot[] = [];
    const pending: AppointmentSlot[] = [];
    for (const row of rows || []) {
      const slot: AppointmentSlot = {
        id: String((row as { id?: string }).id || ''),
        status: (row as { status?: string }).status as AppointmentSlot['status'],
        startAt: String((row as { preferred_start_at?: string }).preferred_start_at || ''),
        endAt: String((row as { preferred_end_at?: string }).preferred_end_at || ''),
      };
      if (!slot.startAt || !slot.endAt) continue;
      if (slot.status === 'confirmed') confirmed.push(slot);
      else if (slot.status === 'pending') pending.push(slot);
    }

    const next = findNextSpaOfferableSlot({
      days: schedule.days,
      timeZone: schedule.timezone,
      durationMinutes: timing.durationMinutes,
      bufferMinutes: timing.bufferMinutes,
      confirmed,
      pending,
      daysToScan: params.daysToScan,
    });

    return {
      ok: true,
      state: next.slot ? 'ok' : 'none',
      productId,
      serviceName,
      durationMinutes: timing.durationMinutes,
      nextStartAt: next.slot?.startAt ?? null,
      nextEndAt: next.slot?.endAt ?? null,
      pendingOverlap: next.pendingOverlap,
      disclaimer: next.disclaimer,
      guaranteedCups: null,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'load_failed',
      state: 'error',
    };
  }
}

export type SpaDaySlotsResponse =
  | {
      ok: true;
      state: 'ok' | 'none' | 'closed' | 'unavailable_service';
      productId: string;
      serviceName: string;
      durationMinutes: number;
      dayIsoDate: string;
      timeZone: string;
      slots: Array<{ startAt: string; endAt: string; wallTime: string }>;
      disclaimer: string;
    }
  | { ok: false; error: string; state: 'error' };

function wallHhmmFromIso(iso: string, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      hour12: false,
    }).formatToParts(new Date(iso));
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const hour = String(map.hour || '').replace(/\D/g, '');
    const minute = String(map.minute || '').replace(/\D/g, '');
    if (!hour || !minute) return '';
    // Some engines ignore 2-digit hour; always pad so UI filters stay stable.
    return `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
  } catch {
    return '';
  }
}

/**
 * Public day slots for Spa time picker: business hours only, no past,
 * no confirmed/pending overlap (+ buffer).
 */
export async function loadSpaDayAvailabilitySlots(params: {
  comercioId: string;
  productId: string;
  dayIsoDate: string;
}): Promise<SpaDaySlotsResponse> {
  const comercioId = String(params.comercioId || '').trim();
  const productId = String(params.productId || '').trim();
  const dayIsoDate = String(params.dayIsoDate || '').trim();
  if (!comercioId || !productId) {
    return { ok: false, error: 'missing_params', state: 'error' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayIsoDate)) {
    return { ok: false, error: 'invalid_date', state: 'error' };
  }

  try {
    const menu = await loadPublicMenuByIdentifier(comercioId);
    if (!menu?.resolvedComercioId) {
      return { ok: false, error: 'comercio_not_found', state: 'error' };
    }
    const resolvedId = menu.resolvedComercioId;
    type CatalogProduct = {
      id?: string;
      nombre?: string | null;
      opciones_menu?: unknown;
      disponible?: boolean | null;
    };
    const products: CatalogProduct[] = Array.isArray(menu.productos)
      ? (menu.productos as CatalogProduct[])
      : [];
    const product = products.find((p) => String(p.id) === productId);
    if (!product || product.disponible === false) {
      return {
        ok: true,
        state: 'unavailable_service',
        productId,
        serviceName: String(product?.nombre || '').trim(),
        durationMinutes: 60,
        dayIsoDate,
        timeZone: 'America/Caracas',
        slots: [],
        disclaimer: SPA_SLOT_REQUEST_DISCLAIMER,
      };
    }

    const serviceName = String(product.nombre || '').trim();
    const timing = resolveSpaServiceTiming({
      serviceName,
      opcionesMenu: product.opciones_menu,
    });

    const sb = getServiceSupabaseClient();
    const { data: comercio, error: shopErr } = await sb
      .from('comercios')
      .select('horarios')
      .eq('id', resolvedId)
      .maybeSingle();
    if (shopErr) {
      return { ok: false, error: shopErr.message || 'schedule_load_failed', state: 'error' };
    }
    const schedule = parseBusinessSchedule(comercio?.horarios);
    const tz = schedule.timezone || 'America/Caracas';
    const key = weekdayKeyForDayIso(dayIsoDate, tz);
    const daySched = schedule.days[key];
    if (!daySched?.open || !daySched.ranges?.length) {
      return {
        ok: true,
        state: 'closed',
        productId,
        serviceName,
        durationMinutes: timing.durationMinutes,
        dayIsoDate,
        timeZone: tz,
        slots: [],
        disclaimer: SPA_SLOT_REQUEST_DISCLAIMER,
      };
    }

    const since = new Date(`${dayIsoDate}T00:00:00.000Z`);
    since.setUTCDate(since.getUTCDate() - 1);
    const until = new Date(`${dayIsoDate}T00:00:00.000Z`);
    until.setUTCDate(until.getUTCDate() + 2);

    const { data: rows, error: apptErr } = await sb
      .from('spa_appointment_requests')
      .select('id,status,preferred_start_at,preferred_end_at')
      .eq('comercio_id', resolvedId)
      .in('status', ['confirmed', 'pending'])
      .gte('preferred_start_at', since.toISOString())
      .lte('preferred_start_at', until.toISOString());

    const confirmed: AppointmentSlot[] = [];
    const pending: AppointmentSlot[] = [];
    if (!apptErr || /spa_appointment_requests|does not exist|schema cache/i.test(apptErr.message)) {
      for (const row of rows || []) {
        const slot: AppointmentSlot = {
          id: String((row as { id?: string }).id || ''),
          status: (row as { status?: string }).status as AppointmentSlot['status'],
          startAt: String((row as { preferred_start_at?: string }).preferred_start_at || ''),
          endAt: String((row as { preferred_end_at?: string }).preferred_end_at || ''),
        };
        if (!slot.startAt || !slot.endAt) continue;
        if (slot.status === 'confirmed') confirmed.push(slot);
        else if (slot.status === 'pending') pending.push(slot);
      }
    } else if (apptErr) {
      return { ok: false, error: apptErr.message || 'appointments_load_failed', state: 'error' };
    }

    const raw: SpaAvailabilitySlot[] = listSpaAvailabilitySlots({
      dayIsoDate,
      openRanges: daySched.ranges,
      durationMinutes: timing.durationMinutes,
      bufferMinutes: timing.bufferMinutes,
      confirmed: asBusyBlockingSlots(confirmed, pending),
      timeZone: tz,
    });

    const slots = raw
      .map((s) => ({
        startAt: s.startAt,
        endAt: s.endAt,
        wallTime: wallHhmmFromIso(s.startAt, tz),
      }))
      .filter((s) => /^\d{2}:\d{2}$/.test(s.wallTime));

    return {
      ok: true,
      state: slots.length ? 'ok' : 'none',
      productId,
      serviceName,
      durationMinutes: timing.durationMinutes,
      dayIsoDate,
      timeZone: tz,
      slots,
      disclaimer: SPA_SLOT_REQUEST_DISCLAIMER,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'load_failed',
      state: 'error',
    };
  }
}
