/**
 * H2 — Catálogo productos/categorías en memoria (fixtures / dry-run).
 *
 * Flujo: solicitud → parseBusinessIntent → match → propuesta (HMAC) →
 * confirmación → apply simulado → audit. Sin Supabase, sin comercios reales.
 *
 * wa_master no usa este módulo: solo el asistente business (y sus tests).
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { BusinessShop } from './auth';
import { appendBusinessAudit } from './audit';
import { getBusinessAssistantRuntimeConfig, type BusinessAllowedOp } from './config';
import { issueConfirmToken, verifyConfirmToken, consumeConfirmNonce } from './confirm';
import { foldText, parseBusinessIntent, type BusinessIntent } from './intents';
import { canManageCatalog, denied } from './permissions';
import { resolveProductMatch, type ProductRow } from './product-match';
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

export type H2Category = { id: string; nombre: string; comercioId: string };
export type H2Product = ProductRow & {
  id: string;
  nombre: string;
  precio: number;
  disponible: boolean;
  categoria_id: string | null;
  comercioId: string;
  descripcion?: string;
};

export type H2CatalogStore = {
  comercioId: string;
  nombre: string;
  moneda: string;
  categories: H2Category[];
  products: H2Product[];
  auditLog: Array<Record<string, unknown>>;
};

export type H2Proposal = {
  action: BusinessAllowedOp;
  confirmToken: string;
  expiresAt: number;
  summary: string;
  details: Record<string, unknown>;
};

export type H2TurnResult = {
  text: string;
  intent: BusinessIntent;
  proposal?: H2Proposal;
  needsClarification?: boolean;
  denied?: boolean;
  applied?: boolean;
  auditId?: string;
  storeSnapshot?: { products: H2Product[]; categories: H2Category[] };
};

const PRICE_RE =
  /(?:a|por|precio(?:\s+a)?|en|=)\s*\$?\s*(\d+(?:[.,]\d{1,2})?)/i;

function parsePriceFromText(text: string): number | undefined {
  const m = text.match(PRICE_RE);
  if (m?.[1]) {
    const n = Number(m[1].replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }
  const bare = text.match(/\b(\d+(?:[.,]\d{1,2})?)\s*(?:usd|\$|dolares|dólares)?\b/i);
  if (!bare?.[1]) return undefined;
  const n = Number(bare[1].replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function extractQuotedOrName(text: string): string {
  const q = text.match(/[“"']([^”"']+)[”"']/);
  if (q?.[1]) return q[1].trim();
  const dish = text.match(
    /\b((?:pizza|hamburguesa|arepa|jugo|refresco|empanada|combo)\s+[a-záéíóúñü0-9][\wáéíóúñü0-9 ]{1,40})/i,
  );
  if (dish?.[1]) {
    return dish[1]
      .replace(/\b(a|por|en)\s+\d+(?:[.,]\d{1,2})?.*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return text
    .replace(
      /\b(agrega(r|me)?|añade|añadir|crea(r)?|nuevo|nueva|producto|plato|categoria|categoría|renombra(r)?|cambia(r)?|modifica(r)?|llamad[oa]|llamado|llamada|de prueba|prueba|de|una?|un|el|la|los|las|a|por|precio|dolares?|dólares?|usd|\$|\d+(?:[.,]\d{1,2})?)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function extractRenamePair(text: string): { from?: string; to?: string } {
  const m =
    text.match(
      /\b(?:renombra|cambia(?:r)?(?:\s+el)?\s+nombre(?:\s+de)?|modifica(?:r)?)\s+(?:la\s+)?(?:categor[ií]a\s+)?(.+?)\s+(?:a|por|como)\s+(.+)$/i,
    ) ||
    text.match(/\b(?:pasa|deja)\s+(.+?)\s+(?:a|como)\s+["']?([^"']+)["']?\s*$/i);
  if (!m) return {};
  return {
    from: m[1]?.replace(/\b(producto|categor[ií]a)\b/gi, '').trim(),
    to: m[2]?.trim().replace(/[.“"']+$/g, ''),
  };
}

function makeProposal(
  userId: string,
  shop: BusinessShop,
  op: BusinessAllowedOp,
  data: Record<string, unknown>,
  summary: string,
): H2Proposal {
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

function shopFromStore(store: H2CatalogStore, role: string): BusinessShop {
  return {
    comercioId: store.comercioId,
    nombre: store.nombre,
    slug: null,
    role,
    moneda: store.moneda,
    tasa: null,
    enLinea: true,
    horarios: null,
    logoUrl: null,
  };
}

/** Menú sintético QA — Arepera Merchant (UUID sintético). */
export function createH2CatalogFixture(opts?: {
  comercioId?: string;
  nombre?: string;
  moneda?: string;
}): H2CatalogStore {
  const comercioId = opts?.comercioId || '44444444-4444-4444-8444-444444444441';
  const catA = { id: randomUUID(), nombre: 'Arepas', comercioId };
  const catB = { id: randomUUID(), nombre: 'Bebidas', comercioId };
  const catC = { id: randomUUID(), nombre: 'Extras', comercioId };
  return {
    comercioId,
    nombre: opts?.nombre || 'Arepera QA Merchant',
    moneda: opts?.moneda || 'USD',
    categories: [catA, catB, catC],
    products: [
      {
        id: randomUUID(),
        nombre: 'Arepa Reina',
        precio: 4.5,
        disponible: true,
        categoria_id: catA.id,
        comercioId,
        descripcion: 'Pollo y aguacate',
      },
      {
        id: randomUUID(),
        nombre: 'Arepa Domino',
        precio: 3.5,
        disponible: true,
        categoria_id: catA.id,
        comercioId,
      },
      {
        id: randomUUID(),
        nombre: 'Arepa Queso',
        precio: 2.5,
        disponible: false,
        categoria_id: catA.id,
        comercioId,
      },
      {
        id: randomUUID(),
        nombre: 'Jugo de Melón',
        precio: 2,
        disponible: true,
        categoria_id: catB.id,
        comercioId,
      },
      {
        id: randomUUID(),
        nombre: 'Jugo de Patilla',
        precio: 2,
        disponible: true,
        categoria_id: catB.id,
        comercioId,
      },
    ],
    auditLog: [],
  };
}

/** Segundo comercio sintético (aislamiento). */
export function createH2ForeignCatalog(): H2CatalogStore {
  return createH2CatalogFixture({
    comercioId: '44444444-4444-4444-8444-444444444443',
    nombre: 'Pastelería QA Ajena',
  });
}

function findCategory(store: H2CatalogStore, hint: string): H2Category | null {
  const folded = foldText(hint);
  if (!folded || folded.length < 2) return null;
  const exact = store.categories.find((c) => foldText(c.nombre) === folded);
  if (exact) return exact;
  const partial = store.categories.filter((c) => foldText(c.nombre).includes(folded));
  return partial.length === 1 ? partial[0]! : null;
}

function ambiguousCategories(store: H2CatalogStore, hint: string): H2Category[] {
  const folded = foldText(hint);
  return store.categories.filter((c) => foldText(c.nombre).includes(folded));
}

function h5WriteGate(
  store: H2CatalogStore,
  h5: H5GateOpts | undefined,
  capability: H5AdminCapability = 'catalog',
): H2TurnResult | null {
  if (!h5) return null;
  const gate = assertH5AdminAccess(h5.world, {
    ...h5.auth,
    claimedComercioId: h5.auth.claimedComercioId ?? store.comercioId,
  }, {
    capability: h5.capability || capability,
    requiredComercioId: store.comercioId,
    nextPath: '/asistente',
  });
  const deniedText = h5DeniedText(gate);
  if (deniedText == null) return null;
  return {
    text: deniedText,
    intent: { kind: 'refuse_sensitive' },
    denied: true,
  };
}

export function runH2CatalogTurn(params: {
  store: H2CatalogStore;
  userId: string;
  role: string;
  text: string;
  /** Si el turn es confirmación con token de propuesta previa. */
  confirmToken?: string;
  /** Comercio pretendido por el atacante (aislamiento). */
  claimedComercioId?: string;
  /** H5: sesión sintética + membership (opcional; si falta, modo test legacy). */
  h5?: H5GateOpts;
}): H2TurnResult {
  const { store, userId, role, text } = params;
  const shop = shopFromStore(store, role);

  if (params.claimedComercioId && params.claimedComercioId !== store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }

  if (params.confirmToken) {
    const blocked = h5WriteGate(store, params.h5, 'catalog');
    if (blocked) return blocked;
    return applyH2Confirm({ store, userId, role, token: params.confirmToken });
  }

  const intent = parseBusinessIntent(text);
  const writeKinds = new Set([
    'propose_price',
    'propose_availability',
    'add_product',
    'update_product',
    'delete_product',
    'create_category',
    'update_category',
    'delete_category',
  ]);
  if (writeKinds.has(intent.kind)) {
    const blocked = h5WriteGate(store, params.h5, 'catalog');
    if (blocked) return { ...blocked, intent };
  }
  return dispatchH2Intent({ store, shop, userId, intent, userText: text });
}

/** Ejecuta un intent ya clasificado (reglas o Gemini) sobre el fixture. */
export function runH2CatalogIntent(params: {
  store: H2CatalogStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
  claimedComercioId?: string;
}): H2TurnResult {
  const { store, userId, role, intent, userText } = params;
  if (params.claimedComercioId && params.claimedComercioId !== store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }
  const shop = shopFromStore(store, role);
  return dispatchH2Intent({ store, shop, userId, intent, userText });
}

function dispatchH2Intent(params: {
  store: H2CatalogStore;
  shop: BusinessShop;
  userId: string;
  intent: BusinessIntent;
  userText: string;
}): H2TurnResult {
  const { store, shop, userId, intent, userText } = params;

  if (intent.kind === 'list_menu') {
    const lines = store.products.map(
      (p) =>
        `• ${p.nombre} — ${p.precio} ${store.moneda}${p.disponible ? '' : ' (agotado)'}`,
    );
    return {
      text: `Menú de *${store.nombre}*:\n${lines.join('\n')}`,
      intent,
      storeSnapshot: { products: [...store.products], categories: [...store.categories] },
    };
  }

  if (intent.kind === 'list_categories') {
    const lines = store.categories.map((c) => `• ${c.nombre}`);
    return {
      text: `Categorías de *${store.nombre}*:\n${lines.join('\n')}`,
      intent,
      storeSnapshot: { products: [...store.products], categories: [...store.categories] },
    };
  }

  const writeKinds = new Set([
    'propose_price',
    'propose_availability',
    'add_product',
    'update_product',
    'delete_product',
    'create_category',
    'update_category',
    'delete_category',
  ]);
  if (writeKinds.has(intent.kind) && !canManageCatalog(shop)) {
    return {
      text: denied('administrar el catálogo', shop),
      intent,
      denied: true,
    };
  }

  if (intent.kind === 'propose_price') {
    const match = resolveProductMatch(store.products, intent.productHint || userText);
    if (match.status === 'ambiguous') {
      return {
        text: `Varios productos parecidos:\n${match.candidates
          .map((p) => `• ${p.nombre}`)
          .join('\n')}\n\nEscribe el nombre exacto.`,
        intent,
        needsClarification: true,
      };
    }
    if (match.status !== 'exact') {
      return {
        text: `No encontré ese producto en *${store.nombre}*. Dime el nombre tal cual.`,
        intent,
        needsClarification: true,
      };
    }
    const p = match.product as H2Product;
    if (intent.newPrice == null) {
      return {
        text: `*${p.nombre}* está en *${p.precio}* ${store.moneda}. ¿A cuánto lo dejamos?`,
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'set_price',
      {
        productId: p.id,
        productName: p.nombre,
        currentPrice: p.precio,
        newPrice: intent.newPrice,
      },
      `Cambiar precio de ${p.nombre} de ${p.precio} a ${intent.newPrice}`,
    );
    return {
      text: `¿Lo dejamos así?\n\n*${p.nombre}*: ${p.precio} → *${intent.newPrice}* ${store.moneda}\n\nConfirma para aplicar.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'propose_availability') {
    const match = resolveProductMatch(store.products, intent.productHint || userText);
    if (match.status === 'ambiguous') {
      return {
        text: `Varios productos parecidos:\n${match.candidates
          .map((p) => `• ${p.nombre}`)
          .join('\n')}\n\nEscribe el nombre exacto.`,
        intent,
        needsClarification: true,
      };
    }
    if (match.status !== 'exact') {
      return {
        text: `No encontré ese producto.`,
        intent,
        needsClarification: true,
      };
    }
    const p = match.product as H2Product;
    const available = intent.available !== false;
    const proposal = makeProposal(
      userId,
      shop,
      'set_availability',
      { productId: p.id, productName: p.nombre, available },
      `Marcar ${p.nombre} como ${available ? 'disponible' : 'agotado'}`,
    );
    return {
      text: available
        ? `¿Activamos *${p.nombre}* otra vez? Confirma.`
        : `¿Marcamos *${p.nombre}* como agotado? Confirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'add_product') {
    const precio = parsePriceFromText(userText);
    let nombre = extractQuotedOrName(userText);
    if (nombre.length < 2) {
      const m = userText.match(
        /\b(?:pizza|hamburguesa|arepa|jugo|refresco|empanada|combo)\s+([a-záéíóúñ0-9 ]{2,40})/i,
      );
      if (m) nombre = m[0]!.replace(/\s+/g, ' ').trim();
    }
    if (nombre.length < 2) {
      return {
        text: '¿Cómo se llama el producto y a cuánto? Ej: “Agrégame una arepa pabellón a 5”.',
        intent,
        needsClarification: true,
      };
    }
    if (precio == null) {
      return {
        text: `*${nombre}* — ¿a qué precio lo dejamos?`,
        intent,
        needsClarification: true,
      };
    }
    const cat = store.categories[0];
    const proposal = makeProposal(
      userId,
      shop,
      'create_product',
      { nombre, precio, categoriaId: cat?.id ?? null },
      `Crear producto ${nombre} a ${precio}`,
    );
    return {
      text: `¿Creamos este producto?\n\n• *${nombre}*\n• Precio: *${precio}* ${store.moneda}\n• Categoría: *${
        cat?.nombre ?? 'sin categoría'
      }*\n\nConfirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'update_product') {
    const pair = extractRenamePair(userText);
    const hint = pair.from || intent.productHint || extractQuotedOrName(userText);
    const match = resolveProductMatch(store.products, hint);
    if (match.status === 'ambiguous') {
      return {
        text: `Varios productos parecidos:\n${match.candidates
          .map((p) => `• ${p.nombre}`)
          .join('\n')}\n\n¿Cuál modificamos?`,
        intent,
        needsClarification: true,
      };
    }
    if (match.status !== 'exact') {
      return {
        text: 'No encontré ese producto para modificar. Dime el nombre exacto.',
        intent,
        needsClarification: true,
      };
    }
    const p = match.product as H2Product;
    const newName = pair.to || intent.newName;
    if (!newName || newName.length < 2) {
      return {
        text: `*${p.nombre}* — ¿cómo quieres que se llame ahora?`,
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'update_product',
      { productId: p.id, productName: p.nombre, nombre: newName },
      `Renombrar ${p.nombre} → ${newName}`,
    );
    return {
      text: `¿Renombramos *${p.nombre}* a *${newName}*? Confirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'delete_product') {
    const cleanedHint = (intent.productHint || userText)
      .replace(
        /\b(elimina(r)?|borra(r)?|quita(r)?|el|la|los|las|producto|plato)\b/gi,
        ' ',
      )
      .replace(/\s+/g, ' ')
      .trim();
    const match = resolveProductMatch(
      store.products,
      cleanedHint || intent.productHint || userText,
    );
    if (match.status === 'ambiguous') {
      return {
        text: `Varios productos parecidos:\n${match.candidates
          .map((p) => `• ${p.nombre}`)
          .join('\n')}\n\nEscribe el nombre exacto.`,
        intent,
        needsClarification: true,
      };
    }
    if (match.status !== 'exact') {
      return {
        text: 'No encontré ese producto para eliminar.',
        intent,
        needsClarification: true,
      };
    }
    const p = match.product as H2Product;
    const proposal = makeProposal(
      userId,
      shop,
      'delete_product',
      { productId: p.id, productName: p.nombre },
      `Eliminar ${p.nombre}`,
    );
    return {
      text: `¿Eliminamos *${p.nombre}* del menú? Confirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'create_category') {
    let nombre =
      extractQuotedOrName(intent.raw || userText) ||
      (intent.raw || userText).replace(/.*categor[ií]a\s*/i, '').trim();
    nombre = nombre
      .replace(/\b(crea(r)?|nueva|agrega(r)?|añade)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (nombre.length < 2) {
      return {
        text: '¿Cómo se llama la categoría? Ej: “crea categoría Postres”.',
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'create_category',
      { nombre },
      `Crear categoría ${nombre}`,
    );
    return {
      text: `¿Creamos la categoría *${nombre}*? Confirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'update_category') {
    const pair = extractRenamePair(userText);
    const hint = pair.from || intent.categoryHint || extractQuotedOrName(userText);
    const hit = findCategory(store, hint);
    if (!hit) {
      const amb = ambiguousCategories(store, hint);
      if (amb.length > 1) {
        return {
          text: `Varias categorías parecidas:\n${amb
            .map((c) => `• ${c.nombre}`)
            .join('\n')}\n\n¿Cuál renombramos?`,
          intent,
          needsClarification: true,
        };
      }
      return {
        text: 'No encontré esa categoría. Dime el nombre exacto.',
        intent,
        needsClarification: true,
      };
    }
    const newName = pair.to || intent.newName;
    if (!newName || newName.length < 2) {
      return {
        text: `*${hit.nombre}* — ¿cómo quieres que se llame ahora?`,
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'update_category',
      { categoryId: hit.id, nombre: newName, previousName: hit.nombre },
      `Renombrar categoría ${hit.nombre} → ${newName}`,
    );
    return {
      text: `¿Renombramos la categoría *${hit.nombre}* a *${newName}*? Confirma.`,
      intent,
      proposal,
    };
  }

  if (intent.kind === 'delete_category') {
    const hint = (intent.raw || userText)
      .replace(
        /\b(elimina(r)?|borra(r)?|quita(r)?|la|el|las|los|categoria|categoría|categorias|categorías)\b/gi,
        ' ',
      )
      .replace(/\s+/g, ' ')
      .trim() || extractQuotedOrName(intent.raw || userText);
    const hit = findCategory(store, hint);
    if (!hit) {
      return {
        text: 'No encontré esa categoría.',
        intent,
        needsClarification: true,
      };
    }
    const hasProducts = store.products.some((p) => p.categoria_id === hit.id);
    if (hasProducts) {
      return {
        text: `La categoría *${hit.nombre}* tiene productos. Muévelos o elimínalos antes.`,
        intent,
        needsClarification: true,
      };
    }
    const proposal = makeProposal(
      userId,
      shop,
      'delete_category',
      { categoryId: hit.id, nombre: hit.nombre },
      `Eliminar categoría ${hit.nombre}`,
    );
    return {
      text: `¿Eliminamos la categoría *${hit.nombre}*? Confirma.`,
      intent,
      proposal,
    };
  }

  return {
    text: 'Puedo consultar o proponer cambios de productos y categorías. ¿Qué necesitas?',
    intent,
  };
}

export function applyH2Confirm(params: {
  store: H2CatalogStore;
  userId: string;
  role: string;
  token: string;
}): H2TurnResult {
  const shop = shopFromStore(params.store, params.role);
  const cfg = getBusinessAssistantRuntimeConfig();
  const auditDir =
    process.env.NODE_ENV === 'test'
      ? join(tmpdir(), 'h2-audit')
      : cfg.auditDir;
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
  if (!canManageCatalog(shop)) {
    return {
      text: denied('aplicar cambios de catálogo', shop),
      intent: { kind: 'confirm_apply' },
      denied: true,
    };
  }

  const { payload, nonce, expiresAt } = v;
  const data = payload.data;
  const store = params.store;
  let text = '';

  try {
    if (payload.op === 'set_price') {
      const productId = String(data.productId || '');
      const newPrice = Number(data.newPrice);
      const p = store.products.find((x) => x.id === productId);
      if (!p || !Number.isFinite(newPrice) || newPrice < 0) throw new Error('invalid_price');
      p.precio = Math.round(newPrice * 100) / 100;
      text = `¡Hecho! ✅ *${p.nombre}* quedó en *${p.precio}* ${store.moneda}`;
    } else if (payload.op === 'set_availability') {
      const productId = String(data.productId || '');
      const available = data.available === true;
      const p = store.products.find((x) => x.id === productId);
      if (!p) throw new Error('product_not_found');
      p.disponible = available;
      text = available
        ? `¡Listo! ✅ *${p.nombre}* otra vez disponible.`
        : `Listo ⏸️ *${p.nombre}* marcado como agotado.`;
    } else if (payload.op === 'create_product') {
      const nombre = String(data.nombre || '').trim();
      const precio = Number(data.precio);
      if (nombre.length < 2 || !Number.isFinite(precio)) throw new Error('invalid_product');
      const row: H2Product = {
        id: randomUUID(),
        nombre,
        precio,
        disponible: true,
        categoria_id: data.categoriaId ? String(data.categoriaId) : null,
        comercioId: store.comercioId,
      };
      store.products.push(row);
      text = `¡Producto creado! ✅ *${nombre}* a *${precio}* ${store.moneda}`;
    } else if (payload.op === 'update_product') {
      const productId = String(data.productId || '');
      const p = store.products.find((x) => x.id === productId);
      if (!p) throw new Error('product_not_found');
      if (data.nombre != null) p.nombre = String(data.nombre).trim();
      if (data.descripcion != null) p.descripcion = String(data.descripcion);
      if (data.precio != null) p.precio = Number(data.precio);
      if (data.disponible != null) p.disponible = data.disponible === true;
      text = `¡Actualizado! ✅ *${p.nombre}*`;
    } else if (payload.op === 'delete_product') {
      const productId = String(data.productId || '');
      const idx = store.products.findIndex((x) => x.id === productId);
      if (idx < 0) throw new Error('product_not_found');
      const [removed] = store.products.splice(idx, 1);
      text = `Eliminado 🗑️ *${removed?.nombre || data.productName}*`;
    } else if (payload.op === 'create_category') {
      const nombre = String(data.nombre || '').trim();
      if (nombre.length < 2) throw new Error('nombre_corto');
      store.categories.push({ id: randomUUID(), nombre, comercioId: store.comercioId });
      text = `Categoría creada ✅ *${nombre}*`;
    } else if (payload.op === 'update_category') {
      const categoryId = String(data.categoryId || '');
      const c = store.categories.find((x) => x.id === categoryId);
      if (!c) throw new Error('category_not_found');
      if (data.nombre != null) c.nombre = String(data.nombre).trim();
      text = `Categoría actualizada ✅ *${c.nombre}*`;
    } else if (payload.op === 'delete_category') {
      const categoryId = String(data.categoryId || '');
      if (store.products.some((p) => p.categoria_id === categoryId)) {
        throw new Error('category_has_products');
      }
      const idx = store.categories.findIndex((x) => x.id === categoryId);
      if (idx < 0) throw new Error('category_not_found');
      const [removed] = store.categories.splice(idx, 1);
      text = `Categoría eliminada 🗑️ *${removed?.nombre}*`;
    } else {
      throw new Error(`op_not_supported_in_h2:${payload.op}`);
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
  const auditId = appendBusinessAudit(auditDir, {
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
    storeSnapshot: { products: [...store.products], categories: [...store.categories] },
  };
}

/** Directorio temporal de auditoría para tests (no escribe en prod). */
export function h2TestAuditDir(): string {
  return mkdtempSync(join(tmpdir(), 'h2-audit-'));
}
