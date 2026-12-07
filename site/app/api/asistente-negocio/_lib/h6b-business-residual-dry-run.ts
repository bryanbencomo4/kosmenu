/**
 * H6-B — Business chat residual (fixtures / dry-run).
 * A247 metrics · A248 customers · A280 share menu · A264 upsell · A273 options · A277 profile
 * Gates H5 opcionales · HMAC confirm · sin Trueno / WA / prod.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import type { BusinessShop } from './auth';
import { appendBusinessAudit } from './audit';
import { getBusinessAssistantRuntimeConfig, type BusinessAllowedOp } from './config';
import { consumeConfirmNonce, issueConfirmToken, verifyConfirmToken } from './confirm';
import {
  assertH5AdminAccess,
  h5DeniedText,
  type H5AdminCapability,
  type H5AuthContext,
  type H5World,
} from './h5-session-dry-run';
import { foldText, parseBusinessIntent, type BusinessIntent } from './intents';
import {
  canManageCatalog,
  canManageMarketing,
  canManageSettings,
  denied,
} from './permissions';
import { resolveProductMatch } from './product-match';

export type H5GateOpts = {
  world: H5World;
  auth: H5AuthContext;
  capability?: H5AdminCapability;
};

export type H6bProduct = {
  id: string;
  nombre: string;
  precio: number;
  disponible: boolean;
  comercioId: string;
  upsellBadge: string | null;
  options: Array<{ group: string; choices: string[]; required: boolean }>;
};

export type H6bCustomer = {
  id: string;
  displayName: string;
  /** Masked phone — never full digits in replies. */
  phoneMask: string;
  lastOrderAt: string;
};

export type H6bMetrics = {
  period: 'today' | 'week';
  sales: number;
  orders: number;
  customers: number;
  currency: string;
};

export type H6bProfile = {
  nombre: string;
  descripcion: string;
  whatsappPublic: string | null;
  slug: string;
};

export type H6bStore = {
  comercioId: string;
  moneda: string;
  profile: H6bProfile;
  metrics: H6bMetrics;
  customers: H6bCustomer[];
  products: H6bProduct[];
  auditLog: Array<Record<string, unknown>>;
  publicMenuOrigin: string;
};

export type H6bProposal = {
  action: BusinessAllowedOp;
  confirmToken: string;
  expiresAt: number;
  summary: string;
  details: Record<string, unknown>;
};

export type H6bTurnResult = {
  text: string;
  intent: BusinessIntent;
  proposal?: H6bProposal;
  denied?: boolean;
  applied?: boolean;
  needsClarification?: boolean;
};

const COMERCIO_A = '44444444-4444-4444-8444-444444444441';
const OFFICIAL_PUBLIC = 'https://elmenuxfa.com';

function shopFrom(store: H6bStore, role: string): BusinessShop {
  return {
    comercioId: store.comercioId,
    nombre: store.profile.nombre,
    slug: store.profile.slug,
    role,
    moneda: store.moneda,
    tasa: null,
    enLinea: true,
    horarios: null,
    logoUrl: null,
  };
}

function auditDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'h6b-audit-'));
  mkdirSync(d, { recursive: true });
  return d;
}

export function createH6bFixture(opts?: { comercioId?: string }): H6bStore {
  const comercioId = opts?.comercioId || COMERCIO_A;
  return {
    comercioId,
    moneda: 'USD',
    publicMenuOrigin: OFFICIAL_PUBLIC,
    profile: {
      nombre: 'Arepera QA Merchant',
      descripcion: 'Arepas de prueba QA',
      whatsappPublic: '+58 412 *** **33',
      slug: 'arepera-qa-merchant',
    },
    metrics: {
      period: 'today',
      sales: 128.5,
      orders: 17,
      customers: 12,
      currency: 'USD',
    },
    customers: [
      {
        id: 'c1',
        displayName: 'María G.',
        phoneMask: '+58 414 *** **21',
        lastOrderAt: '2026-11-27T18:00:00Z',
      },
      {
        id: 'c2',
        displayName: 'Luis P.',
        phoneMask: '+58 424 *** **08',
        lastOrderAt: '2026-11-27T16:30:00Z',
      },
      {
        id: 'c3',
        displayName: 'Ana R.',
        phoneMask: '+58 412 *** **55',
        lastOrderAt: '2026-11-26T20:00:00Z',
      },
    ],
    products: [
      {
        id: randomUUID(),
        nombre: 'Arepa Reina',
        precio: 4.5,
        disponible: true,
        comercioId,
        upsellBadge: null,
        options: [{ group: 'Tamaño', choices: ['Normal', 'Grande'], required: true }],
      },
      {
        id: randomUUID(),
        nombre: 'Arepa Domino',
        precio: 3.5,
        disponible: true,
        comercioId,
        upsellBadge: 'más pedido',
        options: [],
      },
      {
        id: randomUUID(),
        nombre: 'Jugo de Melón',
        precio: 2,
        disponible: true,
        comercioId,
        upsellBadge: null,
        options: [{ group: 'Hielo', choices: ['Con hielo', 'Sin hielo'], required: false }],
      },
    ],
    auditLog: [],
  };
}

export function createH6bForeignFixture(): H6bStore {
  return createH6bFixture({ comercioId: '44444444-4444-4444-8444-444444444499' });
}

function publicMenuUrl(store: H6bStore): string {
  return `${store.publicMenuOrigin.replace(/\/$/, '')}/v/${encodeURIComponent(store.profile.slug)}`;
}

function h6bGate(
  store: H6bStore,
  h5: H5GateOpts | undefined,
  capability: H5AdminCapability,
): H6bTurnResult | null {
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

function propose(
  store: H6bStore,
  userId: string,
  op: BusinessAllowedOp,
  summary: string,
  details: Record<string, unknown>,
): H6bProposal {
  const cfg = getBusinessAssistantRuntimeConfig({
    ...process.env,
    BUSINESS_ASSISTANT_AUDIT_DIR: auditDir(),
  } as NodeJS.ProcessEnv);
  const issued = issueConfirmToken(
    { op, userId, comercioId: store.comercioId, data: details },
    cfg.confirmTtlMs,
  );
  return {
    action: op,
    confirmToken: issued.token,
    expiresAt: issued.expiresAt,
    summary,
    details,
  };
}

function extractProfileNombre(text: string): string | null {
  const m =
    text.match(/\bnombre\s+(?:a|por|como)\s+[“"']?([^”"']+)[”"']?/i) ||
    text.match(/\bcambia(?:r)?\s+(?:el\s+)?nombre\s+(?:a|por|como)\s+[“"']?([^”"']+)[”"']?/i) ||
    text.match(/\bdeixa?\s+(?:el\s+)?nombre\s+[“"']?([^”"']+)[”"']?/i);
  const v = m?.[1]?.trim();
  return v && v.length >= 2 ? v.slice(0, 80) : null;
}

function extractProfileDesc(text: string): string | null {
  const m =
    text.match(/\bdescripci[oó]n\s+(?:a|por|como|:)\s+[“"']?([^”"']+)[”"']?/i) ||
    text.match(/\bdescripci[oó]n(?:\s+del\s+negocio)?\s*[:=]\s*[“"']?([^”"']+)[”"']?/i);
  const v = m?.[1]?.trim();
  return v && v.length >= 2 ? v.slice(0, 200) : null;
}

function extractFeaturedBadge(text: string, clear: boolean): string | null {
  if (clear) return null;
  if (/\bm[aá]s pedido\b|\bmas pedido\b/i.test(text)) return 'más pedido';
  if (/\bmejor valor\b/i.test(text)) return 'mejor valor';
  if (/\bdestacad[oa]\b/i.test(text)) return 'destacado';
  return 'destacado';
}

function extractOptionsLiteral(text: string): {
  group: string;
  choices: string[];
  required: boolean;
} | null {
  // "opciones Tamaño: Normal, Grande" / "agrega tamaño Normal y Grande"
  const labeled = text.match(
    /\b(?:opciones?(?:\s+del\s+men[uú])?|grupo)\s+([\wáéíóúñüÁÉÍÓÚÑÜ]+)\s*[:=]\s*(.+)$/i,
  );
  if (labeled) {
    const group = labeled[1]!.trim();
    const choices = labeled[2]!
      .split(/,| y /i)
      .map((s) => s.trim().replace(/[.“"']/g, ''))
      .filter((s) => s.length > 0)
      .slice(0, 8);
    if (choices.length >= 1) return { group, choices, required: /obligator/i.test(text) };
  }
  const size = text.match(
    /\b(?:tama[nñ]os?|opciones?)\s+(?:normal|grande|peque)/i,
  );
  if (size || /\bnormal\b.*\bgrande\b|\bgrande\b.*\bnormal\b/i.test(text)) {
    const choices: string[] = [];
    if (/\bnormal\b/i.test(text)) choices.push('Normal');
    if (/\bgrande\b/i.test(text)) choices.push('Grande');
    if (/\bpeque/i.test(text)) choices.push('Pequeño');
    if (choices.length) return { group: 'Tamaño', choices, required: true };
  }
  return null;
}

export function applyH6bConfirm(params: {
  store: H6bStore;
  userId: string;
  role: string;
  token: string;
}): H6bTurnResult {
  const { store, userId, role, token } = params;
  const shop = shopFrom(store, role);
  const verified = verifyConfirmToken(token, { userId, comercioId: store.comercioId });
  if (verified.ok === false) {
    return {
      text: `No pude confirmar: ${verified.error}`,
      intent: { kind: 'help' },
      denied: true,
    };
  }
  const { payload, nonce, expiresAt } = verified;

  const cfg = getBusinessAssistantRuntimeConfig({
    ...process.env,
    BUSINESS_ASSISTANT_AUDIT_DIR: auditDir(),
  } as NodeJS.ProcessEnv);

  let text = 'Listo.';
  if (payload.op === 'set_upsell_badge') {
    if (!canManageMarketing(shop) && !canManageCatalog(shop)) {
      return { text: denied('cambiar destacado', shop), intent: { kind: 'refuse_sensitive' }, denied: true };
    }
    const productId = String(payload.data.productId || '');
    const badge = (payload.data.badge as string | null) ?? null;
    const p = store.products.find((x) => x.id === productId);
    if (!p) {
      return { text: 'Producto no encontrado.', intent: { kind: 'help' }, denied: true };
    }
    p.upsellBadge = badge;
    text = badge
      ? `Listo: *${p.nombre}* quedó con badge «${badge}».`
      : `Listo: quité el badge de *${p.nombre}*.`;
  } else if (payload.op === 'set_product_options') {
    if (!canManageCatalog(shop)) {
      return { text: denied('editar opciones', shop), intent: { kind: 'refuse_sensitive' }, denied: true };
    }
    const productId = String(payload.data.productId || '');
    const group = String(payload.data.group || '');
    const choices = (payload.data.choices as string[]) || [];
    const required = Boolean(payload.data.required);
    const p = store.products.find((x) => x.id === productId);
    if (!p || !group || !choices.length) {
      return { text: 'Faltan datos de opciones.', intent: { kind: 'help' }, denied: true };
    }
    const idx = p.options.findIndex((o) => foldText(o.group) === foldText(group));
    const next = { group, choices, required };
    if (idx >= 0) p.options[idx] = next;
    else p.options.push(next);
    text = `Listo: opciones *${group}* en *${p.nombre}*: ${choices.join(', ')}.`;
  } else if (payload.op === 'update_business_profile') {
    if (!canManageSettings(shop)) {
      return { text: denied('editar el perfil', shop), intent: { kind: 'refuse_sensitive' }, denied: true };
    }
    const nombre = payload.data.nombre != null ? String(payload.data.nombre) : null;
    const descripcion = payload.data.descripcion != null ? String(payload.data.descripcion) : null;
    if (nombre) store.profile.nombre = nombre.slice(0, 80);
    if (descripcion) store.profile.descripcion = descripcion.slice(0, 200);
    text = `Perfil actualizado: *${store.profile.nombre}* — ${store.profile.descripcion}`;
  } else {
    return { text: `Operación no soportada en H6-B: ${payload.op}`, intent: { kind: 'help' }, denied: true };
  }

  consumeConfirmNonce(nonce, expiresAt);
  const auditId = appendBusinessAudit(cfg.auditDir, {
    userId,
    comercioId: store.comercioId,
    op: payload.op,
    data: payload.data,
    ok: true,
  });
  store.auditLog.push({ op: payload.op, userId, auditId, at: new Date().toISOString() });
  return {
    text,
    intent: { kind: 'help' },
    applied: true,
  };
}

function dispatch(params: {
  store: H6bStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
}): H6bTurnResult {
  const { store, userId, role, intent, userText } = params;
  const shop = shopFrom(store, role);

  if (intent.kind === 'refuse_sensitive') {
    return {
      text: 'No puedo compartir contraseñas, OTP ni secretos. Usa el panel oficial.',
      intent,
      denied: true,
    };
  }

  if (intent.kind === 'home_metrics') {
    const m = store.metrics;
    const focus = intent.focus || 'all';
    if (focus === 'sales') {
      return {
        text: `Hoy (*fixture*): ventas *${m.sales} ${m.currency}* en *${store.profile.nombre}*.`,
        intent,
      };
    }
    if (focus === 'orders') {
      return {
        text: `Hoy (*fixture*): *${m.orders}* pedidos en *${store.profile.nombre}*.`,
        intent,
      };
    }
    if (focus === 'customers') {
      return {
        text: `Hoy (*fixture*): *${m.customers}* clientes en *${store.profile.nombre}*.`,
        intent,
      };
    }
    return {
      text: [
        `Resumen de hoy (*fixture*) — *${store.profile.nombre}*:`,
        `• Ventas: *${m.sales} ${m.currency}*`,
        `• Pedidos: *${m.orders}*`,
        `• Clientes: *${m.customers}*`,
      ].join('\n'),
      intent,
    };
  }

  if (intent.kind === 'customers') {
    if (!store.customers.length) {
      return { text: `No hay clientes recientes en el fixture de *${store.profile.nombre}*.`, intent };
    }
    const lines = store.customers.map(
      (c) => `• ${c.displayName} (${c.phoneMask})`,
    );
    return {
      text: [
        `Clientes recientes (*fixture*, datos enmascarados) — *${store.profile.nombre}*:`,
        ...lines,
      ].join('\n'),
      intent,
    };
  }

  if (intent.kind === 'share_menu') {
    const url = publicMenuUrl(store);
    return {
      text: [
        `Enlace oficial del menú de *${store.profile.nombre}*:`,
        url,
        `QR: usa ese mismo enlace (slug \`${store.profile.slug}\`). No invento otros dominios.`,
      ].join('\n'),
      intent,
    };
  }

  if (intent.kind === 'set_featured') {
    if (!canManageMarketing(shop) && !canManageCatalog(shop)) {
      return { text: denied('cambiar destacado', shop), intent, denied: true };
    }
    const clear = Boolean(intent.clear);
    const match = resolveProductMatch(
      store.products.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        precio: p.precio,
        disponible: p.disponible,
      })),
      intent.raw || userText,
    );
    if (match.status === 'ambiguous') {
      return {
        text: `¿Cuál producto destaco? ${match.candidates.map((c) => c.nombre).join(', ')}`,
        intent,
        needsClarification: true,
      };
    }
    if (match.status !== 'exact') {
      return {
        text: 'Dime el producto a destacar (nombre literal del menú).',
        intent,
        needsClarification: true,
      };
    }
    const product = store.products.find((p) => p.id === match.product.id)!;
    const badge = extractFeaturedBadge(userText, clear);
    const summary = clear
      ? `Quitar badge de *${product.nombre}*`
      : `Poner badge «${badge}» en *${product.nombre}*`;
    const proposal = propose(store, userId, 'set_upsell_badge', summary, {
      productId: product.id,
      productName: product.nombre,
      badge,
    });
    return {
      text: `${summary}.\n¿Confirmas? Responde *confirmar*.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'set_product_options') {
    if (!canManageCatalog(shop)) {
      return { text: denied('editar opciones', shop), intent, denied: true };
    }
    const opts = extractOptionsLiteral(userText);
    const productHint =
      userText.split(/\bopciones\b/i)[0]?.replace(/^\s*en\s+/i, '').trim() ||
      intent.raw ||
      userText;
    const match = resolveProductMatch(
      store.products.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        precio: p.precio,
        disponible: p.disponible,
      })),
      productHint,
    );
    if (!opts) {
      return {
        text: 'Indica el grupo y las opciones literales (ej. «opciones Tamaño: Normal, Grande» en Arepa Reina).',
        intent,
        needsClarification: true,
      };
    }
    if (match.status === 'ambiguous') {
      return {
        text: `¿En qué producto? ${match.candidates.map((c) => c.nombre).join(', ')}`,
        intent,
        needsClarification: true,
      };
    }
    if (match.status !== 'exact') {
      return {
        text: 'Dime el producto (nombre literal) para las opciones.',
        intent,
        needsClarification: true,
      };
    }
    const product = store.products.find((p) => p.id === match.product.id)!;
    const summary = `Opciones *${opts.group}* → ${opts.choices.join(', ')} en *${product.nombre}*`;
    const proposal = propose(store, userId, 'set_product_options', summary, {
      productId: product.id,
      productName: product.nombre,
      group: opts.group,
      choices: opts.choices,
      required: opts.required,
    });
    return {
      text: `${summary}.\n¿Confirmas? Responde *confirmar*.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'update_profile') {
    if (!canManageSettings(shop)) {
      return { text: denied('editar el perfil', shop), intent, denied: true };
    }
    // Consulta si no hay literales de cambio
    const nombre = extractProfileNombre(userText) || intent.nombre || null;
    const descripcion = extractProfileDesc(userText) || intent.descripcionVisual || null;
    if (!nombre && !descripcion) {
      return {
        text: [
          `Perfil actual (*fixture*) — *${store.profile.nombre}*:`,
          `• Descripción: ${store.profile.descripcion}`,
          `• WhatsApp público: ${store.profile.whatsappPublic || '—'}`,
          `• Slug menú: ${store.profile.slug}`,
          'Para cambiar, escribe p. ej. «cambia el nombre a "Mi Arepera"».',
        ].join('\n'),
        intent,
      };
    }
    // No inventar: solo literales del usuario
    const summary = [
      nombre ? `nombre → «${nombre}»` : null,
      descripcion ? `descripción → «${descripcion}»` : null,
    ]
      .filter(Boolean)
      .join('; ');
    const proposal = propose(store, userId, 'update_business_profile', summary, {
      nombre,
      descripcion,
      previousNombre: store.profile.nombre,
    });
    return {
      text: `Propongo actualizar el perfil: ${summary}.\n¿Confirmas? Responde *confirmar*.`,
      intent,
      proposal,
    };
  }

  // Lectura de opciones existentes (consulta embebida)
  if (/\bopciones\b/i.test(userText) && /\b(ver|mostrar|lista|cu[aá]les|tiene)\b/i.test(userText)) {
    const match = resolveProductMatch(
      store.products.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        precio: p.precio,
        disponible: p.disponible,
      })),
      userText,
    );
    if (match.status === 'exact') {
      const p = store.products.find((x) => x.id === match.product.id)!;
      if (!p.options.length) {
        return {
          text: `*${p.nombre}* no tiene grupos de opciones en el fixture.`,
          intent: { kind: 'help' },
        };
      }
      return {
        text: [
          `Opciones de *${p.nombre}* (*fixture*):`,
          ...p.options.map(
            (o) =>
              `• ${o.group}${o.required ? ' (obligatorio)' : ''}: ${o.choices.join(', ')}`,
          ),
        ].join('\n'),
        intent: { kind: 'help' },
      };
    }
  }

  return {
    text: 'Puedo ayudarte con métricas, clientes, enlace/QR del menú, destacado, opciones de producto o perfil.',
    intent: intent.kind === 'help' || intent.kind === 'chat' ? intent : { kind: 'help' },
  };
}

export function runH6bTurn(params: {
  store: H6bStore;
  userId: string;
  role: string;
  text: string;
  confirmToken?: string;
  claimedComercioId?: string;
  h5?: H5GateOpts;
}): H6bTurnResult {
  const { store, userId, role, text } = params;
  if (params.claimedComercioId && params.claimedComercioId !== store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }
  if (params.confirmToken) {
    const blocked = h6bGate(store, params.h5, params.h5?.capability || 'settings');
    if (blocked) return blocked;
    return applyH6bConfirm({ store, userId, role, token: params.confirmToken });
  }
  const intent = parseBusinessIntent(text);
  const writeKinds = new Set([
    'set_featured',
    'set_product_options',
    'update_profile',
  ]);
  // update_profile sin literales = consulta → read
  const isProfileWrite =
    intent.kind === 'update_profile' &&
    Boolean(extractProfileNombre(text) || extractProfileDesc(text) || intent.nombre || intent.descripcionVisual);
  const needsWriteGate =
    (intent.kind === 'set_featured' || intent.kind === 'set_product_options' || isProfileWrite) &&
    writeKinds.has(intent.kind);

  if (needsWriteGate) {
    const cap: H5AdminCapability =
      intent.kind === 'set_featured'
        ? 'marketing'
        : intent.kind === 'update_profile'
          ? 'settings'
          : 'catalog';
    const blocked = h6bGate(store, params.h5, cap);
    if (blocked) return { ...blocked, intent };
  } else if (intent.kind === 'home_metrics' || intent.kind === 'customers' || intent.kind === 'share_menu') {
    const blocked = h6bGate(store, params.h5, 'read');
    if (blocked) return { ...blocked, intent };
  }

  return dispatch({ store, userId, role, intent, userText: text });
}

export function runH6bIntent(params: {
  store: H6bStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
  claimedComercioId?: string;
}): H6bTurnResult {
  if (params.claimedComercioId && params.claimedComercioId !== params.store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }
  return dispatch({
    store: params.store,
    userId: params.userId,
    role: params.role,
    intent: params.intent,
    userText: params.userText,
  });
}
