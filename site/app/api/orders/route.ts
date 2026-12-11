import { createHash, randomBytes } from 'node:crypto';

import { NextResponse } from 'next/server';
import { z } from 'zod';

import {
  hashOrderIdempotencyPayload,
  lookupOrderIdempotency,
  normalizeIdempotencyKey,
  storeOrderIdempotency,
} from '../_lib/order-idempotency';
import { allocateOrderDisplayId } from '../_lib/allocate-order-display-id';
import { publicSiteUrl } from '../_lib/public-site-url';
import {
  generatePublicTrackingToken,
  hashPublicTrackingToken,
} from '../_lib/order-tracking-token';
import {
  consumeRateLimit,
  getClientIp,
} from '../_lib/rate-limit';
import { canSendOrderEmail, sendOrderEmail } from '../_lib/send-order-email';
import { getServiceSupabaseClient } from '../_lib/supabase-server';
import { evaluateBusinessOrdering } from '../_lib/business-hours';
import { convertOrderAmount, normalizeOrderCurrency } from '../_lib/order-currency';
import { extractPublicCheckoutExchange } from '../_lib/checkout-exchange-config';
import {
  convertAmountBetweenCurrencies,
  parseExchangeRate,
  type MarketRatesInput,
} from '../../_lib/checkout-exchange-rate';
import { isComprobanteStorageRef } from '../_lib/comprobante-path';
import { createOrderShortLink } from '../_lib/order-short-links';
import {
  buildOrderItemSnapshots,
  type SnapshotCategoryRow,
  type SnapshotProductRow,
} from '../_lib/order-item-snapshots';
import {
  isProductExcludedFromDelivery,
  sanitizeCartLineSelection,
  summarizeProductDeliverySurcharges,
} from '../../_lib/menu-product-options';
import {
  computeEncargoPaymentSplit,
  countEncargoLinesForFecha,
  formatEncargoLineLabel,
  isProductPorEncargo,
  resolveCartEncargoCobro,
  resolveEncargoRules,
  sanitizeEncargoLineSelection,
  validateEncargoSelection,
} from '../../_lib/encargo-config';
import { optionalMerchantComanda } from '../../_lib/whatsapp-order-format';
import { merchantOrderShareHref } from '../../_lib/public-site-config';
import { resolveCommerceManagementMode } from '../../_lib/order-management-mode';
import { extractDeliveryConfigSource, parseDeliveryConfig, quoteDeliveryFee } from '../../_lib/delivery-config';
import {
  createCustomerRatingKey,
  loadOrderServiceRatingSummary,
} from '../_lib/order-service-rating';
import {
  isTransientSupabaseFailure,
  supabaseWriteCircuit,
} from '../_lib/supabase-circuit';
import {
  parsePromoAttributionCookie,
  PROMO_ATTR_COOKIE,
  recordDirectoryPromoEvents,
} from '../_lib/directory-promo-events';
import {
  appCorsPreflight,
  withAppCors,
} from '../_lib/app-cors';
import { userCanOperateComercio } from '../_lib/comercio-staff-access';
import { getUserFromBearerRequest } from '../_lib/supabase-user-auth';

export const maxDuration = 10;

const ORDERS_CORS = {
  methods: 'POST, OPTIONS',
  headers:
    'authorization, content-type, accept, x-idempotency-key',
} as const;

export async function OPTIONS(request: Request) {
  return appCorsPreflight(request, ORDERS_CORS);
}

export async function POST(request: Request) {
  // Server-side staging / chatbot smoke block (not only Playwright interceptors).
  const { isChatbotOrdersBlocked } = await import('../_lib/staging-guards');
  if (isChatbotOrdersBlocked()) {
    return withAppCors(
      request,
      NextResponse.json(
        {
          ok: false,
          error: 'orders_blocked_staging',
          message:
            'La creación de pedidos está bloqueada en modo staging del chatbot.',
        },
        { status: 403 },
      ),
      ORDERS_CORS,
    );
  }
  return withAppCors(request, await postOrder(request), ORDERS_CORS);
}

function hashCustomerAccessToken(token: string) {
  return createHash('sha256').update(token.trim(), 'utf8').digest('hex');
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WHATSAPP_DIGITS_PATTERN = /^(?:\d{10,15}|(?:58)?4\d{9}|0?4\d{9})$/;

function isUuid(value: string) {
  return UUID_PATTERN.test(value);
}

type CreateOrderPayload = {
  comercioId?: string;
  clientEmail?: string;
  clientName?: string;
  clientWhatsapp?: string;
  /** Table number for dine-in / waiter-assisted orders. */
  mesa?: string;
  /** Waiter-assisted checkout from the public menu (?mode=assisted). */
  assisted?: boolean;
  currency?: string;
  exchangeRate?: number;
  comercioNombre?: string;
  items?: unknown;
  detalles?: Record<string, unknown>;
  costoDelivery?: number;
  delivery?: {
    mode?: 'pickup' | 'delivery';
    address?: string;
    reference?: string;
    instructions?: string;
    coordinates?: { lat?: number; lng?: number } | null;
  };
  paymentMethod?: {
    id?: string;
    nombre?: string;
    datos?: string[];
  } | null;
  paymentReferenceLast4?: string;
  paymentProofUrl?: string;
  /** One or more opaque storage refs (`storage://comprobantes/...`). */
  paymentProofUrls?: string[];
  cashPaymentAmount?: number | null;
  cashChangeAmount?: number | null;
  orderNotes?: string;
};

type CreateOrderItemInput = {
  product_id?: unknown;
  productId?: unknown;
  nombre?: unknown;
  cantidad?: unknown;
  precio?: unknown;
  opciones?: unknown;
};

type NotificationsInput = {
  whatsapp_enabled?: boolean;
};

const ItemSchema = z.object({
  product_id: z.string().min(1, 'items[].product_id es requerido.'),
  nombre: z.string().trim().optional(),
  cantidad: z.number().finite().positive('items[].cantidad debe ser mayor a 0.'),
  precio: z.number().finite().min(0, 'items[].precio debe ser >= 0.'),
  /** Present only for weight-sold products (price is per kg; cantidad is kg). */
  unidad: z.enum(['kg']).optional(),
  venta_por_peso: z.boolean().optional(),
});

const DeliverySchema = z
  .object({
    mode: z.enum(['pickup', 'delivery']),
    address: z.string().trim().optional(),
    reference: z.string().trim().optional(),
    instructions: z.string().trim().optional(),
    /** Out-of-zone delivery: fee TBD with customer (not free). */
    fee_pending: z.boolean().optional(),
    coordinates: z
      .object({
        lat: z.number().finite(),
        lng: z.number().finite(),
      })
      .nullable()
      .optional(),
  })
  .superRefine((delivery, ctx) => {
    if (delivery.mode !== 'delivery') return;

    if (!delivery.address || delivery.address.trim().length < 6) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['address'],
        message: 'delivery.address es requerido para pedidos delivery.',
      });
    }

    if (!delivery.coordinates) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['coordinates'],
        message: 'delivery.coordinates es requerido para pedidos delivery.',
      });
    }
  });

const OrderSchema = z.object({
  comercioId: z.string().min(1, 'comercioId es requerido.'),
  cliente_nombre: z.string().min(3, 'cliente_nombre es requerido.'),
  telefono_cliente: z
    .string()
    .min(10, 'telefono_cliente es requerido.')
    .regex(
      WHATSAPP_DIGITS_PATTERN,
      'telefono_cliente debe tener un formato numerico valido (internacional o local VE).',
    ),
  moneda_checkout: z.string().min(1, 'moneda_checkout es requerida.'),
  tasa_cambio_snapshot: z.number().finite().positive('tasa_cambio_snapshot debe ser mayor a 0.'),
  costo_delivery: z.number().finite().min(0),
  items: z.array(ItemSchema).min(1, 'items[] es requerido.'),
  delivery: DeliverySchema,
});

function normalizeText(value: unknown) {
  return (value ?? '').toString().trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function normalizeDigits(value: unknown) {
  return normalizeText(value).replace(/\D/g, '');
}

function normalizeStringArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => normalizeText(entry))
    .filter((entry) => entry.length > 0);
}

function normalizePaymentMethod(value: unknown) {
  const raw = (value ?? null) as {
    id?: unknown;
    nombre?: unknown;
    datos?: unknown;
  } | null;
  if (!raw) return null;

  const id = normalizeText(raw.id);
  const nombre = normalizeText(raw.nombre);
  const datos = normalizeStringArray(raw.datos);

  if (!id && !nombre && datos.length === 0) return null;

  return {
    id: id || undefined,
    nombre: nombre || undefined,
    datos,
  };
}

function normalizeDelivery(value: unknown) {
  const raw = (value ?? null) as {
    mode?: unknown;
    address?: unknown;
    reference?: unknown;
    instructions?: unknown;
    fee_pending?: unknown;
    coordinates?: { lat?: unknown; lng?: unknown } | null;
  } | null;
  if (!raw) return { mode: 'pickup' as const };

  const mode = normalizeText(raw.mode).toLowerCase() === 'delivery' ? 'delivery' : 'pickup';
  const address = normalizeText(raw.address);
  const reference = normalizeText(raw.reference);
  const instructions = normalizeText(raw.instructions);
  const feePending = raw.fee_pending === true;
  const lat = Number(raw.coordinates?.lat);
  const lng = Number(raw.coordinates?.lng);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

  return {
    mode,
    address,
    reference,
    instructions,
    ...(feePending ? { fee_pending: true as const } : {}),
    coordinates: hasCoords ? { lat, lng } : null,
  };
}

async function postOrder(request: Request): Promise<NextResponse> {
  try {
    const ip = getClientIp(request);
    const rate = consumeRateLimit(`orders:ip:${ip}`, 20, 60_000);
    if (rate.ok === false) {
      return NextResponse.json(
        { ok: false, error: 'rate_limited' },
        {
          status: 429,
          headers: { 'Retry-After': String(rate.retryAfterSec) },
        },
      );
    }

    if (!supabaseWriteCircuit.allow()) {
      return NextResponse.json(
        {
          ok: false,
          error: 'service_unavailable',
          message: 'Estamos actualizando el sistema. Intenta el pedido de nuevo en unos segundos.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }

    const body = (await request.json()) as CreateOrderPayload;

    const incomingDetalles = (body.detalles ?? {}) as Record<string, unknown>;
    const rawComercioId = decodeURIComponent(body.comercioId ?? '').trim();
    const rawClientEmail = (body.clientEmail ?? '').trim().toLowerCase();
    const rawClientName = normalizeText(body.clientName ?? incomingDetalles.cliente_nombre);
    const rawClientWhatsapp = normalizeDigits(body.clientWhatsapp ?? incomingDetalles.telefono_cliente);
    const rawMesa = normalizeText(body.mesa ?? incomingDetalles.mesa);
    const rawCurrency = normalizeOrderCurrency(body.currency ?? incomingDetalles.moneda_checkout?.toString());
    const rawExchangeRate = Number(body.exchangeRate ?? incomingDetalles.tasa_cambio_snapshot);
    const rawCostDelivery = Number(body.costoDelivery ?? incomingDetalles.costo_delivery ?? 0);
    const rawDelivery = normalizeDelivery(body.delivery ?? incomingDetalles.delivery);
    // Waiter-assisted checkout may omit phone; placeholder satisfies schema until verified.
    const staffUserEarly = await getUserFromBearerRequest(request);
    const ASSISTED_PHONE_PLACEHOLDER = '0000000000';
    const assistedFlag = body.assisted === true || incomingDetalles.order_source === 'assisted_waiter';
    const assistedDineIn =
      assistedFlag &&
      rawMesa.length > 0 &&
      (rawDelivery.mode === 'pickup' || !rawDelivery.mode);
    const optionalAssistedPhone =
      rawClientWhatsapp.length < 10 &&
      (Boolean(staffUserEarly?.id) || assistedDineIn);
    const phoneForValidation = optionalAssistedPhone
      ? ASSISTED_PHONE_PLACEHOLDER
      : rawClientWhatsapp;
    const rawItems = Array.isArray(body.items)
      ? body.items.map((item) => ({
          product_id: normalizeText((item as CreateOrderItemInput)?.product_id ?? (item as CreateOrderItemInput)?.productId),
          nombre: normalizeText((item as CreateOrderItemInput)?.nombre),
          cantidad: Number((item as CreateOrderItemInput)?.cantidad),
          precio: Number((item as CreateOrderItemInput)?.precio),
        }))
      : [];
    // Kept outside `items` so the idempotency payload hash is unchanged.
    const rawItemSelections = Array.isArray(body.items)
      ? body.items.map((item) => {
          const raw = (item as CreateOrderItemInput)?.opciones;
          return raw === undefined || raw === null ? null : sanitizeCartLineSelection(raw);
        })
      : [];

    const validationResult = OrderSchema.safeParse({
      comercioId: rawComercioId,
      cliente_nombre: rawClientName,
      telefono_cliente: phoneForValidation,
      moneda_checkout: rawCurrency,
      tasa_cambio_snapshot: rawExchangeRate,
      costo_delivery: Number.isFinite(rawCostDelivery) ? Math.max(rawCostDelivery, 0) : 0,
      items: rawItems,
      delivery: rawDelivery,
    });

    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: 'Bad Request',
          details: validationResult.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 },
      );
    }

    const validated = validationResult.data;
    if (rawItemSelections.some((selection) => selection?.combinacion && !isUuid(selection.combinacion.productId))) {
      return NextResponse.json(
        { ok: false, code: 'INVALID_OPTIONS', error: 'Esta combinación no está permitida.' },
        { status: 400 },
      );
    }
    const rawIdempotencyHeader = request.headers.get('x-idempotency-key');
    const idempotencyKey = normalizeIdempotencyKey(rawIdempotencyHeader);
    if (rawIdempotencyHeader && rawIdempotencyHeader.trim() && !idempotencyKey) {
      return NextResponse.json(
        { ok: false, error: 'invalid_idempotency_key' },
        { status: 400 },
      );
    }

    const idempotencyPayload = {
      comercioId: validated.comercioId,
      cliente_nombre: validated.cliente_nombre,
      telefono_cliente: validated.telefono_cliente,
      moneda_checkout: validated.moneda_checkout,
      tasa_cambio_snapshot: validated.tasa_cambio_snapshot,
      costo_delivery: validated.costo_delivery,
      items: validated.items,
      delivery: validated.delivery,
      paymentMethod: normalizePaymentMethod(body.paymentMethod ?? incomingDetalles.metodo_pago),
      paymentProofUrl: normalizeText(body.paymentProofUrl ?? incomingDetalles.comprobante_url),
      orderNotes: normalizeText(body.orderNotes ?? incomingDetalles.order_notes),
      ...(rawItemSelections.some((selection) => selection?.combinacion || selection?.exclusionesIds?.length)
        ? { personalizacion: rawItemSelections } : {}),
      ...(rawItemSelections.some((selection) => selection?.encargo)
        ? { encargo: rawItemSelections.map((selection) => selection?.encargo ?? null) }
        : {}),
    };
    const requestHash = hashOrderIdempotencyPayload(idempotencyPayload);

    if (idempotencyKey) {
      const existing = await lookupOrderIdempotency({
        key: idempotencyKey,
        requestHash,
      });
      if (existing.status === 'conflict') {
        return NextResponse.json(
          { ok: false, error: 'idempotency_key_reuse_with_different_payload' },
          { status: 409 },
        );
      }
      if (existing.status === 'hit') {
        const cached = existing.response as {
          data?: { orderId?: string; comercioId?: string };
        };
        const cachedOrderId = (cached.data?.orderId ?? '').toString().trim();
        const cachedComercioId = (cached.data?.comercioId ?? '').toString().trim();
        if (cachedOrderId && cachedComercioId) {
          const supabase = getServiceSupabaseClient();
          const currency = validated.moneda_checkout;
          const { data: replayCommerce } = await supabase
            .from('comercios')
            .select('moneda')
            .eq('id', cachedComercioId)
            .maybeSingle();
          const replayBaseCurrency = normalizeOrderCurrency(replayCommerce?.moneda);
          const replayTotal = validated.items.reduce((sum, item) => sum + item.cantidad * item.precio, 0)
            + (Number.isFinite(validated.costo_delivery) ? Math.max(validated.costo_delivery, 0) : 0);
          const replayTotalCheckout = convertOrderAmount(
            replayTotal,
            replayBaseCurrency,
            currency,
            validated.tasa_cambio_snapshot,
          ) ?? replayTotal;
        }
        return NextResponse.json(existing.response, { status: 200 });
      }
    }

    const comercioId = validated.comercioId;
    const clientEmail = rawClientEmail;
    const clientName = validated.cliente_nombre;
    // Cleared below when a verified waiter omits the optional phone.
    let clientWhatsapp = validated.telefono_cliente;
    const comercioNombre = (body.comercioNombre ?? 'Kosmenu').trim() || 'Kosmenu';
    let costoDelivery = validated.costo_delivery;
    const currency = validated.moneda_checkout;
    const exchangeRate = validated.tasa_cambio_snapshot;
    let delivery = validated.delivery;
    const items = validated.items.map((item) => ({
      product_id: item.product_id,
      nombre: item.nombre || 'Producto',
      cantidad: item.cantidad,
      precio: item.precio,
      ...(item.venta_por_peso === true || item.unidad === 'kg'
        ? { unidad: 'kg' as const, venta_por_peso: true as const }
        : {}),
    }));
    const paymentMethod = normalizePaymentMethod(body.paymentMethod ?? incomingDetalles.metodo_pago);
    const orderNotes = normalizeText(body.orderNotes ?? incomingDetalles.order_notes);
    const notifications = asRecord(incomingDetalles.notifications) as NotificationsInput;
    const whatsappNotificationsEnabled =
      typeof notifications.whatsapp_enabled === 'boolean' ? notifications.whatsapp_enabled : true;
    const paymentReferenceLast4 = normalizeDigits(body.paymentReferenceLast4 ?? incomingDetalles.referencia_pago).slice(-4);
    const paymentProofUrls: string[] = [];
    const pushProofUrl = (value: unknown) => {
      const ref = normalizeText(value);
      if (!ref || paymentProofUrls.includes(ref)) return;
      if (!isComprobanteStorageRef(ref)) return;
      if (paymentProofUrls.length >= 3) return;
      paymentProofUrls.push(ref);
    };
    if (Array.isArray(body.paymentProofUrls)) {
      for (const entry of body.paymentProofUrls) pushProofUrl(entry);
    }
    if (Array.isArray(incomingDetalles.comprobantes)) {
      for (const entry of incomingDetalles.comprobantes) pushProofUrl(entry);
    }
    pushProofUrl(body.paymentProofUrl);
    pushProofUrl(incomingDetalles.comprobante_url);
    const paymentProofUrl = paymentProofUrls[0] || '';
    const cashPaymentAmount = Number(body.cashPaymentAmount ?? incomingDetalles.pago_con ?? 0);
    const cashChangeAmount = Number(body.cashChangeAmount ?? incomingDetalles.cambio_de ?? 0);

    let subtotal = items.reduce((sum, item) => sum + item.cantidad * item.precio, 0);
    let total = subtotal + (Number.isFinite(costoDelivery) ? Math.max(costoDelivery, 0) : 0);
    const supabase = getServiceSupabaseClient();

    async function loadComercioRow() {
      const selects = [
        'id,slug,moneda,en_linea,horarios,latitud,longitud,exchange_rate_value,exchange_rate_source,exchange_rate_mode,exchange_rate_quote_currency,branding_ia->config_negocio',
        'id,slug,moneda,en_linea,horarios,latitud,longitud,branding_ia->config_negocio',
        'id,slug,moneda,en_linea,horarios,latitud,longitud,branding_ia',
        'id,slug,moneda,en_linea,horarios',
        'id,slug,moneda',
      ];
      let last: { data: unknown; error: { message?: string } | null } | null = null;
      for (const select of selects) {
        const query = supabase.from('comercios').select(select).limit(1);
        const result = isUuid(comercioId)
          ? await query.eq('id', comercioId)
          : await query.eq('slug', comercioId);
        last = result;
        if (!result.error) return result;
        console.warn('[orders] comercio select fallback', { select, message: result.error.message });
      }
      return last ?? { data: null, error: { message: 'Comercio not found.' } };
    }

    const { data: comercios, error: comercioError } = await loadComercioRow();

    if (comercioError) {
      throw new Error(comercioError.message);
    }

    const comercioRow = (comercios ?? [])[0] as
      | {
          id?: string;
          slug?: string;
          moneda?: string | null;
          en_linea?: boolean | null;
          horarios?: unknown;
          latitud?: number | string | null;
          longitud?: number | string | null;
          exchange_rate_value?: number | string | null;
          exchange_rate_source?: string | null;
          exchange_rate_mode?: string | null;
          exchange_rate_quote_currency?: string | null;
          branding_ia?: unknown;
          config_negocio?: unknown;
        }
      | undefined;
    const resolvedComercioId = comercioRow?.id?.toString().trim() ?? '';
    const resolvedComercioSlug = comercioRow?.slug?.toString().trim() ?? '';
    const baseCurrency = normalizeOrderCurrency(comercioRow?.moneda);
    if (!resolvedComercioId) {
      return NextResponse.json({ error: 'Comercio not found.' }, { status: 404 });
    }

    let snapshotProducts: SnapshotProductRow[] = [];
    const snapshotResult = await buildOrderItemSnapshots({
      items,
      selections: rawItemSelections,
      comercioId: resolvedComercioId,
      loadProducts: async (productIds) => {
        const { data, error } = await supabase
          .from('productos')
          .select('id,comercio_id,disponible,categoria_id,nombre,imagen_url,precio,opciones_menu')
          .eq('comercio_id', resolvedComercioId)
          .in('id', productIds);
        if (error) throw new Error(error.message);
        snapshotProducts = (data ?? []) as SnapshotProductRow[];
        return snapshotProducts;
      },
      loadCategories: async (categoryIds) => {
        const { data, error } = await supabase
          .from('categorias')
          .select('id,nombre,opciones_menu')
          .eq('comercio_id', resolvedComercioId)
          .in('id', categoryIds);
        if (error) throw new Error(error.message);
        return (data ?? []) as SnapshotCategoryRow[];
      },
    });
    let productDeliverySurcharge = 0;
    let productDeliverySurchargeLines: Array<{
      productId: string;
      productName: string;
      label: string;
      unitSurcharge: number;
      quantity: number;
      total: number;
    }> = [];
    if (snapshotResult.ok === true) {
      subtotal = snapshotResult.items.reduce((sum, item) => sum + item.cantidad * item.precio, 0);
      {
        const productById = new Map(snapshotProducts.map((row) => [row.id, row]));
        const fechaCounts = new Map<string, number>();
        for (let index = 0; index < snapshotResult.items.length; index += 1) {
          const item = snapshotResult.items[index];
          const product = productById.get(item.product_id);
          if (!product) continue;
          const selection = rawItemSelections[index] ?? {};
          const encargoError = validateEncargoSelection({
            commerce: comercioRow,
            product,
            selection,
            horarios: comercioRow?.horarios,
          });
          if (encargoError) {
            return NextResponse.json(
              {
                ok: false,
                error: 'invalid_encargo_datetime',
                message: `"${product.nombre ?? item.nombre}": ${encargoError}`,
              },
              { status: 400 },
            );
          }
          if (!isProductPorEncargo(comercioRow, product)) continue;
          const encargo = sanitizeEncargoLineSelection(selection.encargo);
          if (!encargo) continue;
          const rules = resolveEncargoRules(comercioRow, product);
          const qty = Math.max(1, Math.round(Number(item.cantidad) || 1));
          const key =
            rules?.capacidad_diaria != null && product.id
              ? `${encargo.fecha}::${product.id}`
              : encargo.fecha;
          fechaCounts.set(key, (fechaCounts.get(key) ?? 0) + qty);
        }
        for (const [key, adding] of fechaCounts) {
          const [fecha, productId] = key.split('::');
          const sampleProduct = productId
            ? productById.get(productId)
            : snapshotProducts.find((row) => isProductPorEncargo(comercioRow, row));
          if (!sampleProduct) continue;
          const rules = resolveEncargoRules(comercioRow, sampleProduct);
          const limit = rules?.capacidad_diaria;
          if (limit == null) continue;
          const { data: recentOrders, error: capacityError } = await supabase
            .from('pedidos')
            .select('id,detalles,created_at')
            .eq('comercio_id', resolvedComercioId)
            .gte('created_at', new Date(Date.now() - 1000 * 60 * 60 * 24 * 120).toISOString())
            .limit(500);
          if (capacityError) {
            console.warn('[orders] encargo capacity lookup failed', capacityError.message);
          } else {
            let used = 0;
            for (const order of recentOrders ?? []) {
              used += countEncargoLinesForFecha(order.detalles, fecha, productId || undefined);
            }
            if (used + adding > limit) {
              return NextResponse.json(
                {
                  ok: false,
                  error: 'encargo_capacity_full',
                  message: `No hay cupo de encargos para el ${fecha}. Elige otra fecha.`,
                },
                { status: 400 },
              );
            }
          }
        }
      }
      if (delivery.mode === 'delivery') {
        const productById = new Map(snapshotProducts.map((row) => [row.id, row]));
        for (const item of snapshotResult.items) {
          const product = productById.get(item.product_id);
          if (product && isProductExcludedFromDelivery(product)) {
            return NextResponse.json(
              {
                ok: false,
                error: 'product_not_available_for_delivery',
                message: `"${product.nombre ?? item.nombre}" no está disponible para delivery. Quítalo del carrito o elige retiro.`,
              },
              { status: 400 },
            );
          }
        }
        const surchargeSummary = summarizeProductDeliverySurcharges(
          snapshotResult.items.map((item, index) => ({
            product: productById.get(item.product_id) ?? {
              id: item.product_id,
              nombre: item.nombre,
              opciones_menu: null,
            },
            quantity: item.cantidad,
            selection: rawItemSelections[index] ?? null,
          })),
          true,
        );
        productDeliverySurcharge = surchargeSummary.total;
        productDeliverySurchargeLines = surchargeSummary.lines;
      }
      total =
        subtotal +
        productDeliverySurcharge +
        (Number.isFinite(costoDelivery) ? Math.max(costoDelivery, 0) : 0);
    }

    const originLat = Number(comercioRow?.latitud);
    const originLng = Number(comercioRow?.longitud);
    const destLat = Number(delivery.coordinates?.lat);
    const destLng = Number(delivery.coordinates?.lng);
    const deliveryConfigSource = extractDeliveryConfigSource(comercioRow);
    const deliveryConfig = parseDeliveryConfig(deliveryConfigSource);
    const brandingRecord = asRecord(comercioRow?.branding_ia);
    const configFromColumn = asRecord(comercioRow?.config_negocio);
    const configNegocio = Object.keys(configFromColumn).length > 0
      ? configFromColumn
      : asRecord(brandingRecord.config_negocio);
    const checkoutExchange = extractPublicCheckoutExchange(
      brandingRecord.config_negocio ? brandingRecord : { config_negocio: configNegocio },
    );
    const tariffCurrency = normalizeOrderCurrency(
      deliveryConfig.currency || baseCurrency,
      baseCurrency,
    );
    let marketRates: MarketRatesInput | null = null;
    try {
      const { data: marketRow } = await supabase
        .from('global_market_rates')
        .select('bcv_rate, p2p_binance_rate, payload')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (marketRow && typeof marketRow === 'object') {
        marketRates = marketRow as MarketRatesInput;
      }
    } catch (error) {
      console.warn('[orders] market rates unavailable for delivery conversion', error);
    }
    const convertDeliveryToBase = (amount: number) =>
      convertAmountBetweenCurrencies(amount, tariffCurrency, baseCurrency, {
        baseCurrency,
        checkoutExchange,
        businessExchangeRate:
          parseExchangeRate(comercioRow?.exchange_rate_value) ??
          parseExchangeRate(configNegocio.exchange_rate_value) ??
          parseExchangeRate(configNegocio.tasa_cambio_pesos),
        businessQuoteCurrency:
          (comercioRow?.exchange_rate_quote_currency ??
            configNegocio.exchange_rate_quote_currency ??
            '')
            .toString()
            .trim() || null,
        businessExchangeSource: (
          comercioRow?.exchange_rate_source ??
          configNegocio.exchange_rate_source ??
          'google'
        )
          .toString()
          .trim()
          .toLowerCase(),
        businessExchangeMode: (
          comercioRow?.exchange_rate_mode ??
          configNegocio.exchange_rate_mode ??
          'auto'
        )
          .toString()
          .trim()
          .toLowerCase(),
        marketRates,
      });
    const deliveryQuote = quoteDeliveryFee({
      config: deliveryConfigSource,
      isDelivery: delivery.mode === 'delivery',
      subtotal,
      origin: Number.isFinite(originLat) && Number.isFinite(originLng)
        ? { lat: originLat, lng: originLng }
        : null,
      destination: Number.isFinite(destLat) && Number.isFinite(destLng)
        ? { lat: destLat, lng: destLng }
        : null,
      fallbackFee: costoDelivery,
      convertToBase: convertDeliveryToBase,
    });
    if (deliveryQuote.blocked) {
      return NextResponse.json(
        {
          ok: false,
          error: 'delivery_not_available',
          message: deliveryQuote.blockReason ?? 'Delivery no disponible para este pedido.',
        },
        { status: 400 },
      );
    }
    if (deliveryQuote.applied) {
      costoDelivery = deliveryQuote.fee;
      total = subtotal + productDeliverySurcharge + costoDelivery;
      if (deliveryQuote.outOfZone) {
        delivery = { ...delivery, fee_pending: true };
      }
    }

    const customerRatingSummary = await loadOrderServiceRatingSummary(
      supabase,
      resolvedComercioId,
      await createCustomerRatingKey(clientWhatsapp),
    );

    const staffUser = staffUserEarly;
    const staffAssisted =
      staffUser?.id != null
        ? await userCanOperateComercio(staffUser.id, resolvedComercioId)
        : false;

    if (optionalAssistedPhone && !staffAssisted && !assistedDineIn) {
      return NextResponse.json(
        {
          error: 'Bad Request',
          details: [
            {
              path: 'telefono_cliente',
              message: 'telefono_cliente es requerido.',
            },
          ],
        },
        { status: 400 },
      );
    }
    if (optionalAssistedPhone && (staffAssisted || assistedDineIn)) {
      clientWhatsapp = '';
    }
    // Waiters only take dine-in ("comer aquí") — never delivery.
    if ((staffAssisted || assistedDineIn) && delivery.mode === 'delivery') {
      delivery = { mode: 'pickup' };
      costoDelivery = 0;
      productDeliverySurcharge = 0;
      productDeliverySurchargeLines = [];
      total = subtotal;
    }

    const ordering = evaluateBusinessOrdering({
      enLinea: comercioRow?.en_linea,
      horarios: comercioRow?.horarios,
    });
    const hasEncargoLines = rawItemSelections.some((selection, index) => {
      const product = snapshotProducts.find((row) => row.id === validated.items[index]?.product_id);
      return product ? isProductPorEncargo(comercioRow, product) : Boolean(selection?.encargo);
    });
    // Staff / mesero taking assisted orders from the app may operate offline.
    // Encargo (future need-by) may also be placed while the shop is closed.
    if (ordering.allowed === false && !staffAssisted && !hasEncargoLines) {
      return NextResponse.json(
        { error: ordering.error, message: ordering.message },
        { status: 403 },
      );
    }

    if (snapshotResult.ok === false) {
      return NextResponse.json(
        { ok: false, error: snapshotResult.message, code: snapshotResult.code },
        { status: snapshotResult.status },
      );
    }
    const storedItems = snapshotResult.items;
    const subtotalCheckout = convertOrderAmount(subtotal, baseCurrency, currency, exchangeRate);
    const costoDeliveryCheckout = convertOrderAmount(
      Number.isFinite(costoDelivery) ? Math.max(costoDelivery, 0) : 0,
      baseCurrency,
      currency,
      exchangeRate,
    );
    const productDeliverySurchargeCheckout = convertOrderAmount(
      productDeliverySurcharge,
      baseCurrency,
      currency,
      exchangeRate,
    );
    const totalCheckout = convertOrderAmount(total, baseCurrency, currency, exchangeRate);
    if (
      subtotalCheckout === null ||
      costoDeliveryCheckout === null ||
      productDeliverySurchargeCheckout === null ||
      totalCheckout === null
    ) {
      throw new Error('Invalid exchange rate for the selected checkout currency.');
    }

    const orderId = await allocateOrderDisplayId(supabase);
    const publicTrackingToken = generatePublicTrackingToken();
    const publicTrackingTokenHash = hashPublicTrackingToken(publicTrackingToken);
    const customerAccessToken = randomBytes(32).toString('base64url');
    const customerAccessTokenHash = hashCustomerAccessToken(customerAccessToken);
    const trackingPath = resolvedComercioSlug
      ? `${publicSiteUrl}/v/${encodeURIComponent(resolvedComercioSlug)}/orders/${encodeURIComponent(orderId)}`
      : `${publicSiteUrl}/orders/${encodeURIComponent(orderId)}`;
    const trackingUrl = `${trackingPath}?t=${encodeURIComponent(publicTrackingToken)}`;

    const detalles = {
      management_mode: resolveCommerceManagementMode(comercioRow),
      order_id: orderId,
      tracking_url: trackingUrl,
      public_tracking_token_hash: publicTrackingTokenHash,
      customer_access_token_hash: customerAccessTokenHash,
      cliente_nombre: clientName,
      cliente_email: clientEmail || null,
      telefono_cliente: clientWhatsapp,
      mesa: rawMesa || null,
      order_source:
        staffAssisted || assistedDineIn
          ? 'assisted_waiter'
          : incomingDetalles.order_source === 'catalog'
            ? 'catalog'
            : null,
      moneda_base: baseCurrency,
      moneda_checkout: currency,
      tasa_cambio_snapshot: exchangeRate,
      exchange_rate_source: normalizeText(incomingDetalles.exchange_rate_source) || null,
      metodo_pago: paymentMethod,
      notifications: {
        whatsapp_enabled: whatsappNotificationsEnabled,
        updated_at: new Date().toISOString(),
      },
      referencia_pago: paymentReferenceLast4 || null,
      comprobante_url: paymentProofUrl || null,
      ...(paymentProofUrls.length > 0 ? { comprobantes: paymentProofUrls } : {}),
      delivery,
      order_notes: orderNotes,
      pago_con: Number.isFinite(cashPaymentAmount) && cashPaymentAmount > 0 ? cashPaymentAmount : null,
      cambio_de: Number.isFinite(cashChangeAmount) && cashChangeAmount > 0 ? cashChangeAmount : 0,
      subtotal,
      subtotal_moneda_checkout: subtotalCheckout,
      costo_delivery: Number.isFinite(costoDelivery) ? Math.max(costoDelivery, 0) : 0,
      costo_delivery_moneda_checkout: costoDeliveryCheckout,
      ...(productDeliverySurcharge > 0
        ? {
            recargo_delivery_productos: productDeliverySurcharge,
            recargo_delivery_productos_moneda_checkout: productDeliverySurchargeCheckout,
            recargo_delivery_productos_detalle: productDeliverySurchargeLines,
          }
        : {}),
      ...(delivery.mode === 'delivery'
        ? {
            delivery_estimate_minutes:
              deliveryConfig.estimatedTimes.preparationMinutes +
              deliveryConfig.estimatedTimes.deliveryMinutes,
          }
        : {}),
      items: storedItems,
      total,
      total_moneda_checkout: totalCheckout,
      ...(() => {
        const productById = new Map(snapshotProducts.map((row) => [row.id, row]));
        let encargoSubtotal = 0;
        let readySubtotal = 0;
        const lineItems = storedItems.map((item, index) => {
          const product = productById.get(item.product_id);
          const selection = rawItemSelections[index] ?? item.seleccion ?? {};
          const lineTotal = Number(item.cantidad) * Number(item.precio);
          const isEncargo = product ? isProductPorEncargo(comercioRow, product) : false;
          if (isEncargo) encargoSubtotal += lineTotal;
          else readySubtotal += lineTotal;
          const encargo = sanitizeEncargoLineSelection(
            (selection as { encargo?: unknown })?.encargo,
          );
          return encargo
            ? { product_id: item.product_id, ...encargo, label: formatEncargoLineLabel(encargo) }
            : null;
        }).filter(Boolean);
        if (lineItems.length === 0) return {};
        const cobroInfo = resolveCartEncargoCobro(
          comercioRow,
          storedItems.map((item, index) => ({
            product: productById.get(item.product_id) ?? { opciones_menu: null },
            selection: rawItemSelections[index],
          })),
        );
        // Same as checkout UI: delivery + product packaging fees are due now
        // (not deferred with the encargo saldo).
        const dueNowExtras =
          (Number.isFinite(costoDelivery) ? Math.max(costoDelivery, 0) : 0) +
          (Number.isFinite(productDeliverySurcharge)
            ? Math.max(productDeliverySurcharge, 0)
            : 0);
        const split = computeEncargoPaymentSplit({
          encargoSubtotal,
          readySubtotal: readySubtotal + dueNowExtras,
          cobro: cobroInfo.cobro,
          adelanto_porcentaje: cobroInfo.adelanto_porcentaje,
        });
        return {
          encargo_lineas: lineItems,
          encargo_pago: {
            cobro: split.cobro,
            adelanto_porcentaje: cobroInfo.adelanto_porcentaje,
            encargo_subtotal: Math.round(encargoSubtotal * 100) / 100,
            listos_subtotal: Math.round(readySubtotal * 100) / 100,
            extras_ahora: Math.round(dueNowExtras * 100) / 100,
            pagar_ahora: split.pagar_ahora,
            adelanto: split.adelanto,
            saldo: split.saldo,
          },
        };
      })(),
      customer_rating_summary: customerRatingSummary.customer,
      ...(deliveryQuote.applied
        ? {
            delivery_fee: deliveryQuote.fee,
            delivery_method: deliveryQuote.method,
            delivery_tariff_currency: tariffCurrency,
            delivery_config_snapshot: deliveryQuote.snapshot,
          }
        : {}),
    };

    const payload = {
      comercio_id: resolvedComercioId,
      estado: 'pendiente',
      total,
      costo_delivery: Number.isFinite(costoDelivery) ? Math.max(costoDelivery, 0) : 0,
      nombre_cliente: clientName,
      telefono_cliente: clientWhatsapp,
      detalles,
      cliente_email: clientEmail,
      public_tracking_token_hash: publicTrackingTokenHash,
    };

    let insertedOrder: Record<string, unknown> | null = null;

    const insertResult = await supabase.from('pedidos').insert(payload).select('*').maybeSingle();
    const insertError = insertResult.error;

    if (insertError) {
      const missingTrackingColumn =
        (insertError.message ?? '').toLowerCase().includes('public_tracking_token_hash');
      const missingDeliveryColumn =
        (insertError.message ?? '').toLowerCase().includes('costo_delivery');
      if (!missingTrackingColumn && !missingDeliveryColumn) {
        throw new Error(insertError.message ?? 'Failed to create order.');
      }

      const legacyPayload = { ...payload } as Record<string, unknown>;
      if (missingTrackingColumn) delete legacyPayload.public_tracking_token_hash;
      if (missingDeliveryColumn) delete legacyPayload.costo_delivery;
      const retry = await supabase.from('pedidos').insert(legacyPayload).select('*').maybeSingle();
      if (retry.error) {
        throw new Error(retry.error.message ?? 'Failed to create order.');
      }
      insertedOrder = (retry.data ?? null) as Record<string, unknown> | null;
    } else {
      insertedOrder = (insertResult.data ?? null) as Record<string, unknown> | null;
    }

    if (!insertedOrder) {
      throw new Error('Failed to create order.');
    }

    let publicOrderUrl = trackingUrl;
    let publicShortCode = '';
    try {
      const shortLink = await createOrderShortLink({
        supabase,
        pedidoId: (insertedOrder.id ?? '').toString().trim(),
        orderId,
        comercioId: resolvedComercioId,
        trackingTokenHash: publicTrackingTokenHash,
      });
      publicShortCode = shortLink.code;
      publicOrderUrl = `${publicSiteUrl}/o/${encodeURIComponent(shortLink.code)}`;
      const shortLinkDetalles = {
        ...detalles,
        tracking_url: publicOrderUrl,
        ...(paymentProofUrl
          ? {
              comprobante_public_url: `${publicSiteUrl}/p/${encodeURIComponent(shortLink.code)}`,
            }
          : {}),
      };
      await supabase
        .from('pedidos')
        .update({ detalles: shortLinkDetalles })
        .eq('id', insertedOrder.id);
    } catch (error) {
      console.error('[orders] short link creation failed; using long tracking URL', {
        orderId,
        message: error instanceof Error ? error.message : 'unknown',
      });
    }

    let emailStatus: 'queued' | 'skipped' = 'skipped';
    const whatsappStatus = 'client_link' as const;

    if (clientEmail && canSendOrderEmail()) {
      emailStatus = 'queued';
      const tipoMatch = orderNotes.match(/^Tipo:\s*(Comer aqu[ií]|Para llevar|Delivery)(?=\s|$|\.)/i);
      const fulfillmentLabel =
        tipoMatch?.[1]?.replace(/aqui$/i, 'aquí') ||
        (delivery.mode === 'delivery' ? 'Delivery' : 'Retiro / para llevar');
      const packagingEmailLabel = (() => {
        if (productDeliverySurcharge <= 0) return null;
        const labels = [
          ...new Set(
            productDeliverySurchargeLines
              .map((line) => (line.label ?? '').toString().trim())
              .filter(Boolean),
          ),
        ];
        if (labels.length === 1) return labels[0];
        if (labels.length > 1) return 'Recargos de delivery';
        return 'Empaque / delivery';
      })();
      void sendOrderEmail({
        clientEmail,
        clientName,
        comercioNombre,
        orderId,
        orderTrackingUrl: publicOrderUrl,
        comercioSlug: resolvedComercioSlug,
        currency,
        subtotal: subtotalCheckout,
        packagingFee:
          productDeliverySurcharge > 0 ? productDeliverySurchargeCheckout : null,
        packagingLabel: packagingEmailLabel,
        deliveryFee: costoDeliveryCheckout,
        total: totalCheckout,
        fulfillmentLabel,
        managementMode: detalles.management_mode,
        items: storedItems.map((item) => {
          const unitBase = Number(item.precio_final ?? item.precio) || 0;
          const rawQty = Number(item.cantidad) || 1;
          const qty = Math.max(
            0.01,
            Math.round((Number.isFinite(rawQty) ? rawQty : 1) * 1000) / 1000,
          );
          const lineBase = unitBase * qty;
          const lineCheckout =
            convertOrderAmount(lineBase, baseCurrency, currency, exchangeRate) ?? lineBase;
          return {
            name: (item.nombre || item.producto || 'Producto').toString(),
            quantity: qty,
            lineTotal: lineCheckout,
          };
        }),
      }).catch(() => {
        // Keep response fast; email failures are handled asynchronously.
      });
    }

    const appOrderUrl = merchantOrderShareHref(orderId, publicOrderUrl);
    const merchantWhatsappText = optionalMerchantComanda(comercioRow, {
      orderId,
      appOrderUrl,
      customerName: clientName,
      customerWhatsapp: clientWhatsapp,
      paymentProofUrl: publicShortCode
        ? `${publicSiteUrl}/p/${encodeURIComponent(publicShortCode)}`
        : undefined,
      details: detalles,
    });

    const responseBody = {
      ok: true as const,
      data: {
        orderId,
        comercioId: resolvedComercioId,
        estado: 'pendiente' as const,
        managementMode: detalles.management_mode,
        confirmation: 'Pedido confirmado' as const,
        subtotal,
        costoDelivery: Number.isFinite(costoDelivery) ? Math.max(costoDelivery, 0) : 0,
        total,
        ...(storedItems.some((item) => item.personalizacion) ? { customizationTotalCheckout: totalCheckout } : {}),
        trackingUrl: publicOrderUrl,
        ...(merchantWhatsappText ? { merchantWhatsappText } : {}),
        emailStatus,
        whatsappStatus,
      },
    };

    if (idempotencyKey) {
      await storeOrderIdempotency({
        key: idempotencyKey,
        requestHash,
        orderId,
        response: responseBody,
      });
    }

    supabaseWriteCircuit.recordSuccess();

    // Attribute order to directory promo click (24h window) when present.
    try {
      const cookieHeader = request.headers.get('cookie') ?? '';
      const match = cookieHeader
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${PROMO_ATTR_COOKIE}=`));
      const rawAttr = match ? match.slice(PROMO_ATTR_COOKIE.length + 1) : null;
      const attribution = parsePromoAttributionCookie(rawAttr);
      if (attribution && attribution.comercioId === resolvedComercioId) {
        const pedidoId = (insertedOrder.id ?? '').toString().trim();
        void recordDirectoryPromoEvents([
          {
            comercioId: resolvedComercioId,
            eventType: 'order',
            visitorId: `order:${pedidoId || orderId}`,
            sessionId: `order:${orderId}`,
            placement: 'promoted_carousel',
            orderId: pedidoId || null,
          },
        ]).catch(() => {
          // Never block checkout on analytics.
        });
      }
    } catch {
      // ignore attribution failures
    }

      const response = NextResponse.json(responseBody, { status: 201 });
      if (publicShortCode) {
        response.cookies.set({
          name: `elmenuxfa_order_${publicShortCode}`,
          value: customerAccessToken,
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          path: '/',
          maxAge: 60 * 60 * 24 * 90,
        });
      }
      return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create order.';
    if (isTransientSupabaseFailure(error)) {
      supabaseWriteCircuit.recordFailure();
      return NextResponse.json(
        {
          ok: false,
          error: 'service_unavailable',
          message: 'Estamos actualizando el sistema. Intenta el pedido de nuevo en unos segundos.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    if (message.includes('Missing environment variable: SUPABASE_SERVICE_ROLE_KEY')) {
      console.error('[orders] privileged supabase client unavailable');
      return NextResponse.json({ ok: false, error: 'unavailable' }, { status: 503 });
    }
    console.error('[orders] create failed', message);
    return NextResponse.json(
      {
        ok: false,
        error: 'order_create_failed',
        message: 'No se pudo guardar el pedido. Intenta de nuevo.',
      },
      { status: 500 },
    );
  }
}
