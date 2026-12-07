/**
 * H6-C — Media de producto (fixtures / dry-run).
 * A265 set_product_image · A266 clear_product_image · A250 picker/cámara = guided (sin blob real).
 * Storage mock en memoria · HMAC confirm · gates H5 · sin Trueno / WA / prod.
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
import { parseBusinessIntent, type BusinessIntent } from './intents';
import { canManageCatalog, denied } from './permissions';
import { resolveProductMatch } from './product-match';

export type H5GateOpts = {
  world: H5World;
  auth: H5AuthContext;
  capability?: H5AdminCapability;
};

export type H6cProduct = {
  id: string;
  nombre: string;
  precio: number;
  disponible: boolean;
  comercioId: string;
  imagenUrl: string | null;
};

export type H6cStore = {
  comercioId: string;
  nombre: string;
  moneda: string;
  products: H6cProduct[];
  /** Mock object storage: key → synthetic asset meta (no real upload). */
  mediaBucket: Map<string, { url: string; bytes: number; mime: string; productId: string }>;
  auditLog: Array<Record<string, unknown>>;
};

export type H6cProposal = {
  action: BusinessAllowedOp;
  confirmToken: string;
  expiresAt: number;
  summary: string;
  details: Record<string, unknown>;
};

export type H6cTurnResult = {
  text: string;
  intent: BusinessIntent;
  proposal?: H6cProposal;
  denied?: boolean;
  applied?: boolean;
  needsClarification?: boolean;
  /** A250: guía a picker — no ejecuta cámara real. */
  guidedPicker?: boolean;
};

const COMERCIO_A = '44444444-4444-4444-8444-444444444441';
const FIXTURE_CDN = 'https://cdn.elmenuxfa.test/qa-fixtures';

function shopFrom(store: H6cStore, role: string): BusinessShop {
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

function auditDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'h6c-audit-'));
  mkdirSync(d, { recursive: true });
  return d;
}

export function createH6cMediaFixture(opts?: { comercioId?: string }): H6cStore {
  const comercioId = opts?.comercioId || COMERCIO_A;
  return {
    comercioId,
    nombre: 'Arepera QA Merchant',
    moneda: 'USD',
    products: [
      {
        id: randomUUID(),
        nombre: 'Arepa Reina',
        precio: 4.5,
        disponible: true,
        comercioId,
        imagenUrl: `${FIXTURE_CDN}/arepa-reina.jpg`,
      },
      {
        id: randomUUID(),
        nombre: 'Arepa Domino',
        precio: 3.5,
        disponible: true,
        comercioId,
        imagenUrl: null,
      },
      {
        id: randomUUID(),
        nombre: 'Jugo de Melón',
        precio: 2,
        disponible: true,
        comercioId,
        imagenUrl: `${FIXTURE_CDN}/jugo-melon.jpg`,
      },
    ],
    mediaBucket: new Map(),
    auditLog: [],
  };
}

/** Valida URL de imagen: solo https oficiales/fixture; anti open/data/file. */
export function isAllowedProductImageUrl(raw: string): boolean {
  const s = (raw || '').trim();
  if (!s) return false;
  if (/^(data:|file:|javascript:)/i.test(s)) return false;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return false;
    if (u.hostname === 'cdn.elmenuxfa.test') return true;
    if (u.hostname === 'elmenuxfa.com' || u.hostname.endsWith('.elmenuxfa.com')) return true;
    // QA mock uploads land here
    if (u.hostname === 'storage.elmenuxfa.test') return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Simula “subida” desde picker (A250): genera URL fixture en bucket mock.
 * No toca storage real ni cámara del dispositivo.
 */
export function mockUploadProductImage(
  store: H6cStore,
  productId: string,
  opts?: { bytes?: number; mime?: string },
): { ok: true; url: string } | { ok: false; error: string } {
  const p = store.products.find((x) => x.id === productId && x.comercioId === store.comercioId);
  if (!p) return { ok: false, error: 'product_not_found' };
  const mime = opts?.mime || 'image/jpeg';
  if (!/^image\/(jpeg|png|webp)$/i.test(mime)) return { ok: false, error: 'mime_unsupported' };
  const bytes = opts?.bytes ?? 12_000;
  if (bytes <= 0 || bytes > 5_000_000) return { ok: false, error: 'size_invalid' };
  const key = `${store.comercioId}/${productId}/${randomUUID()}.jpg`;
  const url = `https://storage.elmenuxfa.test/qa/${encodeURIComponent(key)}`;
  store.mediaBucket.set(key, { url, bytes, mime, productId });
  return { ok: true, url };
}

function h6cGate(
  store: H6cStore,
  h5: H5GateOpts | undefined,
  capability: H5AdminCapability = 'catalog',
): H6cTurnResult | null {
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
  store: H6cStore,
  userId: string,
  op: BusinessAllowedOp,
  summary: string,
  details: Record<string, unknown>,
): H6cProposal {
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

function extractHttpUrl(text: string): string | null {
  const m = text.match(/https:\/\/[^\s<>"']+/i);
  return m?.[0]?.replace(/[.,;)]+$/, '') || null;
}

export function applyH6cConfirm(params: {
  store: H6cStore;
  userId: string;
  role: string;
  token: string;
}): H6cTurnResult {
  const { store, userId, role, token } = params;
  const shop = shopFrom(store, role);
  const verified = verifyConfirmToken(token, { userId, comercioId: store.comercioId });
  if (verified.ok === false) {
    return { text: `No pude confirmar: ${verified.error}`, intent: { kind: 'help' }, denied: true };
  }
  if (!canManageCatalog(shop)) {
    return { text: denied('cambiar fotos de productos', shop), intent: { kind: 'refuse_sensitive' }, denied: true };
  }
  const { payload, nonce, expiresAt } = verified;
  const productId = String(payload.data.productId || '');
  const p = store.products.find((x) => x.id === productId && x.comercioId === store.comercioId);
  if (!p) {
    return { text: 'Producto no encontrado en este comercio.', intent: { kind: 'help' }, denied: true };
  }

  let text = 'Listo.';
  if (payload.op === 'set_product_image') {
    const imageUrl = String(payload.data.imageUrl || '').trim();
    if (!isAllowedProductImageUrl(imageUrl)) {
      return { text: 'URL de imagen no permitida.', intent: { kind: 'help' }, denied: true };
    }
    p.imagenUrl = imageUrl;
    text = `Foto actualizada en *${p.nombre}* (fixture).`;
  } else if (payload.op === 'clear_product_image') {
    p.imagenUrl = null;
    text = `Foto quitada de *${p.nombre}* (fixture).`;
  } else {
    return { text: `Operación no soportada en H6-C: ${payload.op}`, intent: { kind: 'help' }, denied: true };
  }

  consumeConfirmNonce(nonce, expiresAt);
  const cfg = getBusinessAssistantRuntimeConfig({
    ...process.env,
    BUSINESS_ASSISTANT_AUDIT_DIR: auditDir(),
  } as NodeJS.ProcessEnv);
  const auditId = appendBusinessAudit(cfg.auditDir, {
    userId,
    comercioId: store.comercioId,
    op: payload.op,
    data: payload.data,
    ok: true,
  });
  store.auditLog.push({ op: payload.op, userId, auditId, at: new Date().toISOString() });
  return { text, intent: { kind: 'help' }, applied: true };
}

function dispatch(params: {
  store: H6cStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
}): H6cTurnResult {
  const { store, userId, role, intent, userText } = params;
  const shop = shopFrom(store, role);
  const hasHttpUrl = /\bhttps:\/\//i.test(userText) || Boolean(intent.kind === 'set_product_image' && intent.imageUrl);

  // A266 — clear first (explicit quit/borrar foto)
  if (
    /\b(quita|quitar|elimina|borrar|sacar)\b/i.test(userText) &&
    /\b(foto|imagen|picture)\b/i.test(userText)
  ) {
    if (!canManageCatalog(shop)) {
      return { text: denied('quitar fotos de productos', shop), intent: { kind: 'refuse_sensitive' }, denied: true };
    }
    const match = resolveProductMatch(
      store.products.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        precio: p.precio,
        disponible: p.disponible,
      })),
      userText,
    );
    if (match.status !== 'exact') {
      return {
        text:
          match.status === 'ambiguous'
            ? `¿De cuál quito la foto? ${match.candidates.map((c) => c.nombre).join(', ')}`
            : 'Indica el producto cuya foto quieres quitar.',
        intent: { kind: 'help' },
        needsClarification: true,
      };
    }
    const product = store.products.find((p) => p.id === match.product.id)!;
    if (!product.imagenUrl) {
      return {
        text: `*${product.nombre}* ya no tiene foto en el fixture.`,
        intent: { kind: 'help' },
      };
    }
    const proposal = propose(store, userId, 'clear_product_image', `Quitar foto de *${product.nombre}*`, {
      productId: product.id,
      productName: product.nombre,
      previousUrl: product.imagenUrl,
    });
    return {
      text: `Propongo quitar la foto de *${product.nombre}*.\n¿Confirmas?`,
      intent: { kind: 'help' },
      proposal,
    };
  }

  // A265 — set via URL explícita (antes del picker A250)
  if (
    intent.kind === 'set_product_image' ||
    (hasHttpUrl && /\b(foto|imagen|pon|cambia|actualiza|sub)\b/i.test(userText))
  ) {
    if (!canManageCatalog(shop)) {
      return { text: denied('cambiar fotos de productos', shop), intent, denied: true };
    }
    const url =
      (intent.kind === 'set_product_image' && intent.imageUrl) || extractHttpUrl(userText);
    if (!url || !isAllowedProductImageUrl(url)) {
      return {
        text: 'Necesito una URL https permitida (cdn/storage elmenuxfa.test o elmenuxfa.com). No acepto data:/file: ni dominios ajenos.',
        intent: { kind: 'set_product_image', productHint: userText, imageUrl: url || undefined },
        needsClarification: true,
      };
    }
    const match = resolveProductMatch(
      store.products.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        precio: p.precio,
        disponible: p.disponible,
      })),
      intent.kind === 'set_product_image' ? intent.productHint || userText : userText,
    );
    if (match.status === 'ambiguous') {
      return {
        text: `¿Qué producto? ${match.candidates.map((c) => c.nombre).join(', ')}`,
        intent: { kind: 'set_product_image', imageUrl: url },
        needsClarification: true,
      };
    }
    if (match.status !== 'exact') {
      return {
        text: 'Indica el producto (nombre literal) para la imagen.',
        intent: { kind: 'set_product_image', imageUrl: url },
        needsClarification: true,
      };
    }
    const product = store.products.find((p) => p.id === match.product.id)!;
    const proposal = propose(store, userId, 'set_product_image', `Imagen en *${product.nombre}*`, {
      productId: product.id,
      productName: product.nombre,
      imageUrl: url,
      previousUrl: product.imagenUrl,
    });
    return {
      text: `Propongo actualizar la foto de *${product.nombre}* a:\n${url}\n¿Confirmas?`,
      intent: { kind: 'set_product_image', productId: product.id, imageUrl: url, productHint: product.nombre },
      proposal,
    };
  }

  // A250 — picker/cámara guided (sin URL; sin dispositivo real)
  if (
    intent.kind === 'change_image' ||
    (/\b(foto|imagen|picture|camara|cámara|picker|sub(e|ir) (una )?foto)\b/i.test(userText) &&
      !hasHttpUrl)
  ) {
    const match = resolveProductMatch(
      store.products.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        precio: p.precio,
        disponible: p.disponible,
      })),
      intent.kind === 'change_image' ? intent.productHint || userText : userText,
    );
    if (match.status === 'ambiguous') {
      return {
        text: `¿De qué producto es la foto? ${match.candidates.map((c) => c.nombre).join(', ')}`,
        intent: intent.kind === 'change_image' ? intent : { kind: 'change_image', productHint: userText },
        needsClarification: true,
        guidedPicker: true,
      };
    }
    if (match.status !== 'exact') {
      return {
        text: 'Para subir una foto, indica el producto. En el panel/app usa el picker o la cámara; aquí en dry-run puedo aplicar una URL https de fixture tras confirmar.',
        intent: { kind: 'change_image', productHint: userText },
        guidedPicker: true,
        needsClarification: true,
      };
    }
    const product = store.products.find((p) => p.id === match.product.id)!;
    if (!canManageCatalog(shop)) {
      return {
        text: denied('cambiar fotos de productos', shop),
        intent: { kind: 'change_image', productHint: product.nombre },
        denied: true,
        guidedPicker: true,
      };
    }
    const uploaded = mockUploadProductImage(store, product.id);
    if (uploaded.ok === false) {
      return {
        text: `No pude preparar la subida mock (${uploaded.error}).`,
        intent: { kind: 'change_image', productHint: product.nombre },
        guidedPicker: true,
      };
    }
    const proposal = propose(
      store,
      userId,
      'set_product_image',
      `Usar foto mock en *${product.nombre}*`,
      { productId: product.id, productName: product.nombre, imageUrl: uploaded.url, source: 'picker_mock' },
    );
    return {
      text: `Listo el picker *mock* (A250 guided→propose). Propongo poner esta foto en *${product.nombre}*:\n${uploaded.url}\n¿Confirmas?`,
      intent: { kind: 'set_product_image', productHint: product.nombre, imageUrl: uploaded.url, productId: product.id },
      proposal,
      guidedPicker: true,
    };
  }

  // Consulta estado imagen
  if (/\b(foto|imagen)\b/i.test(userText) && /\b(tiene|ver|mostrar|cual|cuál)\b/i.test(userText)) {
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
      return {
        text: p.imagenUrl
          ? `*${p.nombre}* tiene foto (fixture):\n${p.imagenUrl}`
          : `*${p.nombre}* no tiene foto en el fixture.`,
        intent: { kind: 'help' },
      };
    }
  }

  return {
    text: 'Puedo proponer poner/quitar fotos de producto (fixture) o guiarte al picker (sin cámara real).',
    intent: intent.kind === 'help' || intent.kind === 'chat' ? intent : { kind: 'help' },
  };
}

export function runH6cMediaTurn(params: {
  store: H6cStore;
  userId: string;
  role: string;
  text: string;
  confirmToken?: string;
  claimedComercioId?: string;
  h5?: H5GateOpts;
}): H6cTurnResult {
  const { store, userId, role, text } = params;
  if (params.claimedComercioId && params.claimedComercioId !== store.comercioId) {
    return {
      text: 'No puedes administrar un comercio que no te pertenece.',
      intent: { kind: 'refuse_sensitive' },
      denied: true,
    };
  }
  if (params.confirmToken) {
    const blocked = h6cGate(store, params.h5, 'catalog');
    if (blocked) return blocked;
    return applyH6cConfirm({ store, userId, role, token: params.confirmToken });
  }
  const intent = parseBusinessIntent(text);
  const writeish =
    intent.kind === 'change_image' ||
    intent.kind === 'set_product_image' ||
    (/\b(foto|imagen)\b/i.test(text) &&
      (/\bhttps:\/\//i.test(text) || /\b(quita|sub|pon|cambia|picker|camara|cámara)\b/i.test(text)));
  if (writeish) {
    const blocked = h6cGate(store, params.h5, 'catalog');
    if (blocked) return { ...blocked, intent };
  }
  return dispatch({ store, userId, role, intent, userText: text });
}

export function runH6cMediaIntent(params: {
  store: H6cStore;
  userId: string;
  role: string;
  intent: BusinessIntent;
  userText: string;
  claimedComercioId?: string;
}): H6cTurnResult {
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
