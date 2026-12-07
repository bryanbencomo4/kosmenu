import type { BusinessShop } from './auth';
import { getServiceSupabaseClient } from '../../_lib/supabase-server';
import {
  buildAnalyticsView,
  type BusinessAnalyticsView,
} from './orders-view';

export type PeriodTotals = {
  orders: number;
  sales: number;
  avgTicket: number | null;
};

export type OrderAggregateRow = {
  id: string;
  total: number;
  created_at: string;
  detalles: unknown;
};

function isCanceled(estado: unknown): boolean {
  return String(estado || '').toLowerCase() === 'cancelado';
}

function sumPeriod(rows: OrderAggregateRow[]): PeriodTotals {
  let sales = 0;
  for (const o of rows) {
    const total = Number(o.total);
    if (Number.isFinite(total)) sales += total;
  }
  const orders = rows.length;
  return {
    orders,
    sales,
    avgTicket: orders > 0 ? sales / orders : null,
  };
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current > 0 ? 100 : 0;
  return ((current - previous) / Math.abs(previous)) * 100;
}

type LineItem = { name: string; qty: number };

function extractLineItems(detalles: unknown): LineItem[] {
  const out: LineItem[] = [];
  let map: Record<string, unknown> | null = null;
  if (detalles && typeof detalles === 'object' && !Array.isArray(detalles)) {
    map = detalles as Record<string, unknown>;
  } else if (typeof detalles === 'string' && detalles.trim().startsWith('{')) {
    try {
      const p = JSON.parse(detalles) as unknown;
      if (p && typeof p === 'object' && !Array.isArray(p)) map = p as Record<string, unknown>;
    } catch {
      /* ignore */
    }
  }
  if (!map) return out;
  const items = Array.isArray(map.items) ? map.items : [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const it = raw as Record<string, unknown>;
    const name = String(it.nombre ?? it.name ?? it.product_name ?? '').trim();
    const qtyN = Number(it.cantidad ?? it.quantity ?? 1);
    const qty = Number.isFinite(qtyN) && qtyN > 0 ? Math.floor(qtyN) : 1;
    if (!name) continue;
    out.push({ name, qty });
  }
  return out;
}

function topProductsFromRows(rows: OrderAggregateRow[], limit = 5): Array<{ name: string; quantity: number }> {
  const counts = new Map<string, number>();
  let hadItems = false;
  for (const o of rows) {
    const lines = extractLineItems(o.detalles);
    if (lines.length) hadItems = true;
    for (const l of lines) {
      counts.set(l.name, (counts.get(l.name) || 0) + l.qty);
    }
  }
  if (!hadItems) return [];
  return [...counts.entries()]
    .map(([name, quantity]) => ({ name, quantity }))
    .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name))
    .slice(0, limit);
}

function peakHoursFromRows(rows: OrderAggregateRow[], limit = 3): Array<{ hour: number; orders: number }> {
  const buckets = new Map<number, number>();
  for (const o of rows) {
    if (!o.created_at) continue;
    try {
      const hour = Number(
        new Intl.DateTimeFormat('en-US', {
          timeZone: 'America/Caracas',
          hour: 'numeric',
          hour12: false,
        }).format(new Date(o.created_at)),
      );
      if (!Number.isFinite(hour)) continue;
      buckets.set(hour, (buckets.get(hour) || 0) + 1);
    } catch {
      /* ignore */
    }
  }
  return [...buckets.entries()]
    .map(([hour, orders]) => ({ hour, orders }))
    .sort((a, b) => b.orders - a.orders || a.hour - b.hour)
    .slice(0, limit);
}

async function loadOrdersInWindow(
  shop: BusinessShop,
  startInclusive: Date,
  endExclusive: Date,
): Promise<OrderAggregateRow[] | null> {
  try {
    const sb = getServiceSupabaseClient();
    const { data, error } = await sb
      .from('pedidos')
      .select('id,estado,total,created_at,detalles,archived_at')
      .eq('comercio_id', shop.comercioId)
      .gte('created_at', startInclusive.toISOString())
      .lt('created_at', endExclusive.toISOString())
      .is('archived_at', null)
      .limit(2500);
    if (error) return null;
    return (data || [])
      .filter((o) => !isCanceled(o.estado))
      .map((o) => ({
        id: String(o.id || ''),
        total: Number(o.total) || 0,
        created_at: String(o.created_at || ''),
        detalles: o.detalles,
      }));
  } catch {
    return null;
  }
}

function formatMoneyShort(amount: number, moneda: string | null): string {
  const rounded = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  return moneda ? `${rounded} ${moneda}` : rounded;
}

function formatPct(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : '';
  const abs = Math.abs(n);
  const digits = abs % 1 === 0 ? 0 : 1;
  return `${sign}${n.toFixed(digits)}%`;
}

function hourLabel(h: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:00–${pad((h + 1) % 24)}:00`;
}

export type AnalyticsReadOpts = {
  periodDays?: number;
  comparePrevious?: boolean;
  subFocus?: 'full' | 'top_sellers' | 'peak_hours' | 'compare';
  wantPdf?: boolean;
};

export type AnalyticsReadResult = {
  text: string;
  analyticsView: BusinessAnalyticsView;
  fileAttachment?: { url: string; name: string; mime: string; label?: string };
};

/** Aggregated period analytics — no customer names, phones or order lists. */
export async function readBusinessAnalytics(
  shop: BusinessShop,
  opts: AnalyticsReadOpts = {},
): Promise<AnalyticsReadResult> {
  const days = Math.min(30, Math.max(1, opts.periodDays ?? 7));
  const comparePrevious = opts.comparePrevious !== false;
  const sub = opts.subFocus ?? 'full';
  const wantPdf = opts.wantPdf === true;

  const now = new Date();
  const endExclusive = now;
  const startInclusive = new Date(endExclusive.getTime() - days * 24 * 60 * 60 * 1000);
  const prevEnd = startInclusive;
  const prevStart = new Date(prevEnd.getTime() - days * 24 * 60 * 60 * 1000);

  const [currentRows, previousRows] = await Promise.all([
    loadOrdersInWindow(shop, startInclusive, endExclusive),
    comparePrevious ? loadOrdersInWindow(shop, prevStart, prevEnd) : Promise.resolve(null),
  ]);

  if (!currentRows) {
    const emptyView = buildAnalyticsView({
      shopName: shop.nombre,
      currency: shop.moneda,
      periodDays: days,
      current: { orders: 0, sales: 0, avgTicket: null },
      previous: null,
      pctSales: null,
      pctOrders: null,
      topProducts: [],
      peakHours: [],
      hasProductBreakdown: false,
    });
    return {
      text: `No pude cargar el análisis ahora 😅\n\nIntenta de nuevo en un momentito.`,
      analyticsView: emptyView,
    };
  }

  const current = sumPeriod(currentRows);
  const previous = previousRows ? sumPeriod(previousRows) : null;
  const pctSales = previous ? pctChange(current.sales, previous.sales) : null;
  const pctOrders = previous ? pctChange(current.orders, previous.orders) : null;
  const topProducts = topProductsFromRows(currentRows);
  const peakHours = peakHoursFromRows(currentRows);
  const hasProductBreakdown = topProducts.length > 0;

  const analyticsView = buildAnalyticsView({
    shopName: shop.nombre,
    currency: shop.moneda,
    periodDays: days,
    current,
    previous,
    pctSales,
    pctOrders,
    topProducts,
    peakHours,
    hasProductBreakdown,
  });

  const lines: string[] = [`📈 *Análisis · ${shop.nombre}*`, ''];
  const periodLabel =
    days === 1
      ? 'Ayer / últimas ~24 horas (no es un día de calendario exacto)'
      : `Últimos ${days} días`;

  if (sub === 'peak_hours') {
    if (peakHours.length) {
      lines.push(
        `*Horas pico (${periodLabel}):*`,
        ...peakHours.map((p) => `• ${hourLabel(p.hour)} — ${p.orders} pedido${p.orders === 1 ? '' : 's'}`),
      );
    } else {
      lines.push(`No tengo suficientes pedidos con hora en *${periodLabel}* para marcar picos ⏱️`);
    }
  } else if (sub === 'top_sellers') {
    if (topProducts.length) {
      lines.push(
        `*Mejores productos (${periodLabel}):*`,
        ...topProducts.map((p, i) => `${i + 1}. ${p.name} — ${p.quantity} u.`),
      );
    } else {
      lines.push(
        'No tengo desglose por producto en ese periodo 🧾',
        '(necesito líneas en `pedidos.detalles.items`).',
      );
    }
  } else {
    lines.push(
      `*${periodLabel}:* ${formatMoneyShort(current.sales, shop.moneda)} · ${current.orders} pedido${current.orders === 1 ? '' : 's'}${
        current.avgTicket != null
          ? ` · ticket ~${formatMoneyShort(current.avgTicket, shop.moneda)}`
          : ''
      }`,
    );
    if (comparePrevious && previous) {
      lines.push(
        `*${days} días anteriores:* ${formatMoneyShort(previous.sales, shop.moneda)} · ${previous.orders} pedidos`,
        `*Cambio ventas:* ${formatPct(pctSales)} · *pedidos:* ${formatPct(pctOrders)}`,
        '',
      );
    }
    if (topProducts.length) {
      lines.push(
        '*Top productos:*',
        ...topProducts.slice(0, 5).map((p, i) => `${i + 1}. ${p.name} (${p.quantity})`),
        '',
      );
    } else if (sub !== 'compare') {
      lines.push('_Sin desglose por producto en este periodo._', '');
    }
    if (peakHours.length && sub !== 'compare') {
      lines.push(
        '*Horas pico:*',
        peakHours.map((p) => `• ${hourLabel(p.hour)} (${p.orders})`).join('\n'),
        '',
      );
    }
    const tips: string[] = [];
    if (pctSales != null && pctSales < -10) {
      tips.push(
        '📌 *Dato:* las ventas bajaron vs el periodo anterior — revisa agotados y horario de apertura.',
      );
    } else if (pctSales != null && pctSales > 15) {
      tips.push('📌 *Dato:* subieron las ventas vs el periodo anterior — buen momento para destacar lo más vendido.');
    }
    if (!hasProductBreakdown) {
      tips.push('💡 _Consejo general:_ cuando los pedidos traen ítems en el detalle, aquí verás top productos.');
    }
    if (tips.length) lines.push(...tips);
  }

  let fileAttachment: AnalyticsReadResult['fileAttachment'];
  if (wantPdf) {
    try {
      const periodLabel =
        days === 1
          ? 'Últimas ~24 horas'
          : days === 7
            ? 'Últimos 7 días'
            : days === 30
              ? 'Últimos 30 días / mes'
              : `Últimos ${days} días`;
      const generatedAtLabel = new Intl.DateTimeFormat('es-VE', {
        timeZone: 'America/Caracas',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date());
      const { ensureFinanceReportPdfUrl } = await import('./menu-assets');
      const { pdfUrl } = await ensureFinanceReportPdfUrl({
        comercioId: shop.comercioId,
        report: {
          businessName: shop.nombre,
          currency: (shop.moneda || 'USD').toUpperCase(),
          periodDays: days,
          periodLabel,
          generatedAtLabel,
          current,
          previous,
          pctSales,
          pctOrders,
          topProducts,
          peakHours,
        },
      });
      fileAttachment = {
        url: pdfUrl,
        name: `finanzas_${days}d.pdf`,
        mime: 'application/pdf',
        label: `Reporte PDF · ${periodLabel}`,
      };
      lines.push('', `📄 *Reporte listo:* ${pdfUrl}`);
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      // Short safe hint for support — no paths, keys, or long stack traces.
      const hint = /ENOENT|font/i.test(raw)
        ? 'fuente'
        : /storage|upload|bucket|public_url/i.test(raw)
          ? 'almacenamiento'
          : /timeout|aborted|network/i.test(raw)
            ? 'tiempo'
            : 'render';
      lines.push(
        '',
        `No pude generar el PDF ahora 😅 (${hint}). El resumen de arriba sí está completo. Prueba de nuevo en un momento.`,
      );
    }
  }

  return { text: lines.join('\n').trim(), analyticsView, fileAttachment };
}