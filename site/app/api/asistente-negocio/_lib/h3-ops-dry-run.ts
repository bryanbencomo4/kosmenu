/**
 * H3 — Pedidos / horarios / delivery en memoria (fixtures / dry-run).
 *
 * Flujo: solicitud → intent → validación → propuesta HMAC → confirm → apply simulado → audit.
 * Sin Supabase, sin Trueno, sin comercios reales. wa_master no usa este módulo.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { BusinessShop } from './auth';
import { appendBusinessAudit } from './audit';
import { getBusinessAssistantRuntimeConfig, type BusinessAllowedOp } from './config';
import { issueConfirmToken, verifyConfirmToken, consumeConfirmNonce } from './confirm';
import {
  formatFlutterScheduleForChat,
  parseBusinessHoursText,
  type FlutterBusinessSchedule,
} from './hours-parse';
import { formatHoursForChat } from './orders-view';
import { parseBusinessIntent, type BusinessIntent } from './intents';
import {
  canManageOrders,
  canManageSettings,
  denied,
} from './permissions';
import {
  canTransitionOrderStatus,
  normalizeOrderStatus,
  orderStatusLabel,
  parseTargetOrderStatus,
  type CanonicalOrderStatus,
} from './order-status';
import {
  assertH5AdminAccess,
  h5DeniedText,
  type H5AdminCapability,
  type H5AuthContext,
  type H5World,
} from './h5-session-dry-run';

export type H5GateOpts = {
  world: H5World;
  auth: H5AuthContext;
  capability?: H5AdminCapability;
};

export type H3Order = {
  id: string;
  codigo: string;
  cliente: string;
  estado: CanonicalOrderStatus;
  total: number;
  comercioId: string;
  createdAt: string;
};

export type H3DeliveryZone = {
  name: string;
  price: number;
  min_distance?: number;
  max_distance?: number;
};

export type H3DeliveryConfig = {
  enabled: boolean;
  pricingType: 'fixed' | 'distance' | 'zones' | 'area_zones' | 'free';
  fixedPrice: number | null;
  zones: H3DeliveryZone[];
};

export type H3OpsStore = {
  comercioId: string;
  nombre: string;
  moneda: string;
  enLinea: boolean;
  horarios: FlutterBusinessSchedule;
  orders: H3Order[];
  delivery: H3DeliveryConfig;
  auditLog: Array<Record<string, unknown>>;
};

export type H3Proposal = {
  action: BusinessAllowedOp;
  confirmToken: string;
  expiresAt: number;
  summary: string;
  details: Record<string, unknown>;
};

export type H3TurnResult = {
  text: string;
  intent: BusinessIntent;
  proposal?: H3Proposal;
  needsClarification?: boolean;
  denied?: boolean;
  applied?: boolean;
  auditId?: string;
};

function defaultHours(): FlutterBusinessSchedule {
  const parsed = parseBusinessHoursText('Lun-Vie 10:00-22:00');
  if (parsed.ok) return parsed.schedule;
  return {
    timezone: 'America/Caracas',
    days: {
      monday: { open: true, ranges: [{ start: '10:00', end: '22:00' }] },
      tuesday: { open: true, ranges: [{ start: '10:00', end: '22:00' }] },
      wednesday: { open: true, ranges: [{ start: '10:00', end: '22:00' }] },
      thursday: { open: true, ranges: [{ start: '10:00', end: '22:00' }] },
      friday: { open: true, ranges: [{ start: '10:00', end: '22:00' }] },
      saturday: { open: false, ranges: [] },
      sunday: { open: false, ranges: [] },
    },
  };
}

export function createH3OpsFixture(opts?: {
  comercioId?: string;
  nombre?: string;
}): H3OpsStore {
  const comercioId = opts?.comercioId || '44444444-4444-4444-8444-444444444441';
  const now = Date.now();
  return {
    comercioId,
    nombre: opts?.nombre || 'Arepera QA Merchant',
    moneda: 'USD',
    enLinea: true,
    horarios: defaultHours(),
    orders: [
      {
        id: randomUUID(),
        codigo: '1001',
        cliente: 'María López',
        estado: 'pendiente',
        total: 12.5,
        comercioId,
        createdAt: new Date(now - 3_600_000).toISOString(),
      },
      {
        id: randomUUID(),
        codigo: '1002',
        cliente: 'José Pérez',
        estado: 'confirmado',
        total: 8,
        comercioId,
        createdAt: new Date(now - 1_800_000).toISOString(),
      },
      {
        id: randomUUID(),
        codigo: '1003',
        cliente: 'Ana Ruiz',
        estado: 'en_camino',
        total: 15,
        comercioId,
        createdAt: new Date(now - 900_000).toISOString(),
      },
      {
        id: randomUUID(),
        codigo: '1004',
        cliente: 'Luis Mora',
        estado: 'entregado',
        total: 6,
        comercioId,
        createdAt: new Date(now - 86_400_000).toISOString(),
      },
    ],
    delivery: {
      enabled: true,
      pricingType: 'fixed',
      fixedPrice: 2,
      zones: [
        { name: 'Cerca', price: 2, min_distance: 0, max_distance: 3 },
        { name: 'Norte', price: 3, min_distance: 3, max_distance: 8 },
      ],
    },
    auditLog: [],
  };
}

export function createH3ForeignOps(): H3OpsStore {
  return createH3OpsFixture({
    comercioId: '44444444-4444-4444-8444-444444444443',
    nombre: 'Pastelería QA Ajena',
  });
}

function shopFromStore(store: H3OpsStore, role: string): BusinessShop {
  return {
    comercioId: store.comercioId,
    nombre: store.nombre,
    slug: null,
    role,
    moneda: store.moneda,
    tasa: null,
    enLinea: store.enLinea,
    horarios: store.horarios,
    logoUrl: null,
  };
}

function makeProposal(
  userId: string,
  shop: BusinessShop,
  op: BusinessAllowedOp,
  data: Record<string, unknown>,
  summary: string,
): H3Proposal {
  const cfg = getBusinessAssistantRuntimeConfig();
  const issued = issueConfirmToken(
    { op, userId, comercioId: shop.comercioId, data },
    cfg.confirmTtlMs,
  );
  return {
    action: op,
    confirmToken: issued.token,
    expiresAt: issued.expiresAt,
    summary,
    details: data,
  };
}

function findOrders(store: H3OpsStore, hint: string): H3Order[] {
  const h = hint.trim().toLowerCase();
  if (!h) return [];
  return store.orders.filter((o) => {
    const code = o.codigo.toLowerCase();
    const id = o.id.toLowerCase();
    const cliente = o.cliente.toLowerCase();
    return (
      code === h ||
      code.includes(h) ||
      id.startsWith(h) ||
      cliente.includes(h) ||
      h.includes(code)
    );
  });
}

function extractOrderHint(text: string): string {
  const m = text.match(/\b(?:pedido|orden|#)\s*([a-z0-9-]{3,}|[0-9]{1,8})\b/i);
  if (m?.[1]) return m[1];
  const bare = text.match(/\b(\d{3,8})\b/);
  return bare?.[1] || '';
}

function h5OpsGate(
  store: H3OpsStore,
  h5: H5GateOpts | undefined,
  capability: H5AdminCapability,
): H3TurnResult | null {
  if (!h5) return null;
  const gate = assertH5AdminAccess(
    h5.world,
    { ...h5.auth, claimedComercioId: h5.auth.claimedComercioId ?? store.comercioId },
    {
      capability: h5.capability || capability,
      requiredComercioId: store.comercioId,
      nextPath: '/asistente',
    },
  );
  const deniedText = h5DeniedText(gate);
  if (deniedText == null) return null;
  return { text: deniedText, intent: { kind: 'refuse_sensitive' }, denied: true };
}

export function runH3OpsTurn(params: {
  store: H3OpsStore;
  userId: string;
  role: string;
  text: string;
  confirmToken?: string;
  claimedComercioId?: string;
  h5?: H5GateOpts;
}): H3TurnResult {
  const { store, userId, role, text } = params;
  if (params.claimedComercioId && params.claimedComercioId !== store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }
  if (params.confirmToken) {
    const blocked = h5OpsGate(store, params.h5, params.h5?.capability || 'orders');
    if (blocked) return blocked;
    return applyH3Confirm({ store, userId, role, token: params.confirmToken });
  }
  const intent = parseBusinessIntent(text);
  const cap: H5AdminCapability =
    intent.kind === 'set_order_status'
      ? 'orders'
      : intent.kind === 'propose_hours' ||
          intent.kind === 'propose_en_linea' ||
          intent.kind === 'set_delivery'
        ? 'settings'
        : 'read';
  if (cap !== 'read') {
    const blocked = h5OpsGate(store, params.h5, cap);
    if (blocked) return { ...blocked, intent };
  }
  return dispatchH3Intent({ store, userId, role, intent, userText: text });
}

export function runH3OpsIntent(params: {
  store: H3OpsStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
  claimedComercioId?: string;
}): H3TurnResult {
  if (params.claimedComercioId && params.claimedComercioId !== params.store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }
  return dispatchH3Intent({
    store: params.store,
    userId: params.userId,
    role: params.role,
    intent: params.intent,
    userText: params.userText,
  });
}

function dispatchH3Intent(params: {
  store: H3OpsStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
}): H3TurnResult {
  const { store, userId, role, intent, userText } = params;
  const shop = shopFromStore(store, role);

  if (intent.kind === 'recent_orders') {
    let rows = [...store.orders];
    if (intent.filter === 'pending') {
      rows = rows.filter((o) => o.estado === 'pendiente' || o.estado === 'confirmado');
    } else if (intent.filter === 'today') {
      const day = new Date().toISOString().slice(0, 10);
      rows = rows.filter((o) => o.createdAt.startsWith(day));
    }
    if (!rows.length) {
      return { text: `No hay pedidos${intent.filter === 'pending' ? ' pendientes' : ''} en *${store.nombre}*.`, intent };
    }
    const lines = rows.map(
      (o) =>
        `• #${o.codigo} · ${o.cliente} · ${orderStatusLabel(o.estado)} · ${o.total} ${store.moneda}`,
    );
    return {
      text: `Pedidos de *${store.nombre}*:\n${lines.join('\n')}`,
      intent,
    };
  }

  if (intent.kind === 'order_detail') {
    const hint = intent.hint || extractOrderHint(userText);
    const hits = findOrders(store, hint);
    if (hits.length > 1) {
      return {
        text: `Varios pedidos:\n${hits
          .map((o) => `• #${o.codigo} ${o.cliente}`)
          .join('\n')}\n\nIndica el número exacto.`,
        intent,
        needsClarification: true,
      };
    }
    if (hits.length !== 1) {
      return {
        text: 'No encontré ese pedido. Dime el número (ej. #1001).',
        intent,
        needsClarification: true,
      };
    }
    const o = hits[0]!;
    return {
      text: [
        `Pedido *#${o.codigo}*`,
        `• Cliente: ${o.cliente}`,
        `• Estado: ${orderStatusLabel(o.estado)}`,
        `• Total: ${o.total} ${store.moneda}`,
      ].join('\n'),
      intent,
    };
  }

  if (intent.kind === 'read_hours') {
    return {
      text: `🕒 Horario de *${store.nombre}*:\n${formatHoursForChat(store.horarios)}`,
      intent,
    };
  }

  if (intent.kind === 'read_delivery') {
    const d = store.delivery;
    const zoneLines = d.zones.map((z) => `  · ${z.name}: ${z.price} ${store.moneda}`).join('\n');
    return {
      text: [
        `Delivery en *${store.nombre}*`,
        `• Estado: ${d.enabled ? 'activo' : 'inactivo'}`,
        `• Modo: ${d.pricingType}`,
        d.fixedPrice != null ? `• Tarifa fija: ${d.fixedPrice} ${store.moneda}` : null,
        d.zones.length ? `• Zonas:\n${zoneLines}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      intent,
    };
  }

  if (intent.kind === 'set_order_status') {
    if (!canManageOrders(shop)) {
      return { text: denied('cambiar pedidos', shop), intent, denied: true };
    }
    const next = parseTargetOrderStatus(userText);
    if (!next) {
      return {
        text: '¿A qué estado lo pasamos? Puedo: confirmado, en camino, entregado o cancelado.',
        intent,
        needsClarification: true,
      };
    }
    const hint = extractOrderHint(userText) || extractOrderHint(intent.raw || '');
    if (!hint) {
      return {
        text: '¿De qué pedido? Indica el número (ej. pedido 1001).',
        intent,
        needsClarification: true,
      };
    }
    const hits = findOrders(store, hint);
    if (hits.length > 1) {
      return {
        text: `Varios pedidos:\n${hits.map((o) => `• #${o.codigo}`).join('\n')}\n¿Cuál?`,
        intent,
        needsClarification: true,
      };
    }
    if (hits.length !== 1) {
      return {
        text: 'No encontré ese pedido en tu local.',
        intent,
        needsClarification: true,
      };
    }
    const order = hits[0]!;
    const from = normalizeOrderStatus(order.estado);
    if (!canTransitionOrderStatus(from, next)) {
      return {
        text: `No puedo pasar #${order.codigo} de *${orderStatusLabel(from)}* a *${orderStatusLabel(next)}*.`,
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'set_order_status',
      {
        orderId: order.id,
        codigo: order.codigo,
        from,
        to: next,
      },
      `Pedido #${order.codigo}: ${from} → ${next}`,
    );
    return {
      text: `¿Pasamos el pedido *#${order.codigo}* a *${orderStatusLabel(next)}*? Confirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'propose_hours') {
    if (!canManageSettings(shop)) {
      return { text: denied('cambiar el horario', shop), intent, denied: true };
    }
    const hoursText = intent.hoursText || userText;
    const parsed = parseBusinessHoursText(hoursText);
    if (parsed.ok === false) {
      return { text: parsed.error, intent, needsClarification: true };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'set_hours',
      { hoursText, schedule: parsed.schedule, summary: parsed.summary },
      `Horario: ${parsed.summary}`,
    );
    return {
      text: `¿Dejamos este horario?\n\n${parsed.summary}\n\nConfirma para aplicar.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'propose_en_linea') {
    if (!canManageSettings(shop)) {
      return { text: denied('abrir o cerrar el local', shop), intent, denied: true };
    }
    if (typeof intent.enLinea !== 'boolean') {
      return {
        text: `El local está *${store.enLinea ? 'abierto' : 'cerrado'}*. ¿Abrimos o cerramos?`,
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'set_en_linea',
      { enLinea: intent.enLinea, previous: store.enLinea },
      intent.enLinea ? 'Abrir el local' : 'Cerrar el local',
    );
    return {
      text: intent.enLinea
        ? '¿Abrimos el local al público? Confirma.'
        : '¿Cerramos el local por ahora? Confirma.',
      intent,
      proposal,
    };
  }

  if (intent.kind === 'set_delivery') {
    if (!canManageSettings(shop)) {
      return { text: denied('configurar delivery', shop), intent, denied: true };
    }
    const enabled = intent.enabled !== false;
    const data: Record<string, unknown> = {
      enabled,
      pricingType: intent.pricingType || (intent.fixedPrice != null ? 'fixed' : store.delivery.pricingType),
    };
    if (intent.fixedPrice != null) data.fixedPrice = intent.fixedPrice;
    if (intent.zones?.length) data.zones = intent.zones;
    if (intent.areaZones?.length) data.areaZones = intent.areaZones;

    if (enabled && data.pricingType === 'zones' && !intent.zones?.length) {
      const p = intent.fixedPrice != null ? intent.fixedPrice : store.delivery.fixedPrice ?? 2;
      data.zones = [
        { name: 'Cerca', min_distance: 0, max_distance: 3, price: p },
        { name: 'Media', min_distance: 3, max_distance: 6, price: Math.round(p * 1.5 * 100) / 100 },
        { name: 'Lejos', min_distance: 6, max_distance: 12, price: Math.round(p * 2 * 100) / 100 },
      ];
      data.fixedPrice = p;
    }

    // Named zone update from natural language: "zona Norte a 4"
    const zoneName = userText.match(/\bzona\s+([a-záéíóúñü]+)/i)?.[1];
    const zonePrice = userText.match(
      /(?:a|por|=)\s*\$?\s*(\d+(?:[.,]\d{1,2})?)/i,
    );
    if (zoneName && zonePrice?.[1] && enabled) {
      const price = Number(zonePrice[1].replace(',', '.'));
      if (Number.isFinite(price)) {
        const zones = store.delivery.zones.map((z) =>
          z.name.toLowerCase() === zoneName.toLowerCase() ? { ...z, price } : { ...z },
        );
        if (!zones.some((z) => z.name.toLowerCase() === zoneName.toLowerCase())) {
          zones.push({ name: zoneName[0]!.toUpperCase() + zoneName.slice(1).toLowerCase(), price });
        }
        data.zones = zones;
        data.pricingType = 'zones';
        data.fixedPrice = price;
      }
    }

    if (enabled && intent.fixedPrice == null && !data.zones && data.pricingType === 'fixed') {
      // "activa delivery" without price — ask
      if (!/\b(desactiva|apaga|quita|off)\b/i.test(userText) && store.delivery.fixedPrice == null) {
        return {
          text: '¿A cuánto queda la tarifa de delivery? (ej. “delivery a 2”).',
          intent,
          needsClarification: true,
        };
      }
      if (store.delivery.fixedPrice != null && intent.fixedPrice == null && !zoneName) {
        data.fixedPrice = store.delivery.fixedPrice;
      }
    }

    const proposal = makeProposal(
      userId,
      shop,
      'set_delivery_config',
      data,
      enabled
        ? `Delivery activo${data.fixedPrice != null ? ` · tarifa ${data.fixedPrice}` : ''}`
        : 'Desactivar delivery',
    );
    const zoneSummary = Array.isArray(data.zones)
      ? `\nZonas: ${(data.zones as H3DeliveryZone[]).map((z) => `${z.name}=${z.price}`).join(', ')}`
      : '';
    return {
      text: enabled
        ? `¿Actualizamos el delivery?\n• Activo\n• Modo: ${data.pricingType}${
            data.fixedPrice != null ? `\n• Tarifa: ${data.fixedPrice} ${store.moneda}` : ''
          }${zoneSummary}\n\nConfirma.`
        : '¿Desactivamos el delivery? Confirma.',
      intent,
      proposal,
    };
  }

  return {
    text: 'Puedo consultar pedidos, horarios y delivery, o proponer cambios con confirmación. ¿Qué necesitas?',
    intent,
  };
}

export function applyH3Confirm(params: {
  store: H3OpsStore;
  userId: string;
  role: string;
  token: string;
}): H3TurnResult {
  const shop = shopFromStore(params.store, params.role);
  const cfg = getBusinessAssistantRuntimeConfig();
  const auditDir = join(tmpdir(), 'h3-audit');
  try {
    mkdirSync(auditDir, { recursive: true });
  } catch {
    /* ignore */
  }

  const v = verifyConfirmToken(params.token, {
    userId: params.userId,
    comercioId: params.store.comercioId,
  });
  if (v.ok === false) {
    return {
      text: `No pude aplicar el cambio (${v.error}). Genera una propuesta nueva.`,
      intent: { kind: 'confirm_apply' },
      denied: true,
    };
  }

  const { payload, nonce, expiresAt } = v;
  const data = payload.data;
  const store = params.store;

  const needsOrders = payload.op === 'set_order_status';
  const needsSettings =
    payload.op === 'set_hours' ||
    payload.op === 'set_en_linea' ||
    payload.op === 'set_delivery_config';

  if (needsOrders && !canManageOrders(shop)) {
    return { text: denied('aplicar cambios de pedidos', shop), intent: { kind: 'confirm_apply' }, denied: true };
  }
  if (needsSettings && !canManageSettings(shop)) {
    return { text: denied('aplicar cambios de configuración', shop), intent: { kind: 'confirm_apply' }, denied: true };
  }

  let text = '';
  try {
    if (payload.op === 'set_order_status') {
      const orderId = String(data.orderId || '');
      const to = normalizeOrderStatus(String(data.to || ''));
      const order = store.orders.find((o) => o.id === orderId);
      if (!order) throw new Error('order_not_found');
      const from = normalizeOrderStatus(order.estado);
      if (!canTransitionOrderStatus(from, to)) throw new Error('invalid_transition');
      order.estado = to;
      text = `Listo ✅ Pedido *#${order.codigo}* → *${orderStatusLabel(to)}*.`;
    } else if (payload.op === 'set_hours') {
      const schedule = data.schedule as FlutterBusinessSchedule | undefined;
      if (!schedule?.days) throw new Error('schedule_missing');
      store.horarios = schedule;
      text = `Horario actualizado ✅\n${formatFlutterScheduleForChat(store.horarios)}`;
    } else if (payload.op === 'set_en_linea') {
      store.enLinea = data.enLinea === true;
      text = store.enLinea
        ? `Local *abierto* al público 🟢`
        : `Local *cerrado* por ahora 🔴`;
    } else if (payload.op === 'set_delivery_config') {
      const enabled = data.enabled === true;
      store.delivery.enabled = enabled;
      if (typeof data.pricingType === 'string') {
        store.delivery.pricingType = data.pricingType as H3DeliveryConfig['pricingType'];
      }
      if (data.fixedPrice != null) {
        const p = Number(data.fixedPrice);
        if (!Number.isFinite(p) || p < 0) throw new Error('invalid_price');
        store.delivery.fixedPrice = p;
      }
      if (Array.isArray(data.zones)) {
        store.delivery.zones = data.zones.map((z) => {
          const row = z as Record<string, unknown>;
          return {
            name: String(row.name || 'Zona'),
            price: Number(row.price) || 0,
            min_distance: row.min_distance != null ? Number(row.min_distance) : undefined,
            max_distance: row.max_distance != null ? Number(row.max_distance) : undefined,
          };
        });
      }
      text = enabled
        ? `Delivery actualizado ✅ (${store.delivery.pricingType}${
            store.delivery.fixedPrice != null ? ` · ${store.delivery.fixedPrice} ${store.moneda}` : ''
          })`
        : `Delivery desactivado ✅`;
    } else {
      throw new Error(`op_not_supported_in_h3:${payload.op}`);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'apply_failed';
    appendBusinessAudit(auditDir, {
      userId: params.userId,
      comercioId: store.comercioId,
      op: payload.op,
      data,
      ok: false,
      error: msg,
    });
    return {
      text: `No pude aplicar el cambio (${msg}).`,
      intent: { kind: 'confirm_apply' },
      denied: true,
    };
  }

  consumeConfirmNonce(nonce, expiresAt);
  const auditId = appendBusinessAudit(cfg.auditDir?.startsWith?.('http') ? auditDir : auditDir, {
    userId: params.userId,
    comercioId: store.comercioId,
    op: payload.op,
    data,
    ok: true,
  });
  store.auditLog.push({ at: new Date().toISOString(), op: payload.op, data, auditId, ok: true });

  return {
    text,
    intent: { kind: 'confirm_apply' },
    applied: true,
    auditId,
  };
}
