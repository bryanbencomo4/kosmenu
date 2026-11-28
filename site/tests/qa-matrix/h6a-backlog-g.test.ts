/**
 * H6-A — Backlog G: A473 short-links · BL-G2 autocarrito · BL-G3 continuidad (det).
 * Regla 11: fixtures / dry-run · sin WA real · sin deploy · sin Trueno.
 */
import { afterAll, describe, it } from 'vitest';

import {
  buildCommerceHandoffGreeting,
  sanitizeConversationContext,
} from '../../app/api/_lib/conversation-context';
import {
  buildRedirectUrl,
  createShortLinkWorld,
  emitOrderLifecycleShortLinks,
  issueOrderShortLink,
  redeemOrderShortLink,
  revokeOrderShortLink,
} from '../../app/api/_lib/h6a-order-shortlink-dry-run';
import {
  buildHandoffContinuityAppendix,
  materializeCartFromHandoffSeed,
  seedHandoffCartFromContext,
} from '../../app/api/chat/_lib/handoff-cart-seed';
import { buildChatSystemPrompt } from '../../app/api/chat/_lib/prompt';
import type { LoadedPublicMenu } from '../../app/api/menu/_lib/load-public-menu';
import { QA_SNAPS } from '../fixtures/wa-qa-world';
import { scenarioRecorder } from './record';

const snap = QA_SNAPS['qa-burger-maracaibo']!;
const OTHER = QA_SNAPS['qa-pizza-altamira']!;

function qaBurgerMenu(): LoadedPublicMenu {
  return {
    ...snap.raw,
    resolvedComercioId: snap.id,
    ownerId: 'qa-owner',
    isOnline: true,
    comercioRow: snap.raw.comercioRow ?? {},
  } as LoadedPublicMenu;
}

describe('H6A-A473 · short-links emisión + canje + seguridad', () => {
  const rec = scenarioRecorder('H6A-A473');
  afterAll(() => rec.finish());

  it('emite track/rate/repeat sintéticos con URLs oficiales', () => {
    const world = createShortLinkWorld();
    const { links, messages } = emitOrderLifecycleShortLinks(world, {
      pedidoId: 'pedido-h6a-1',
      orderId: 'EMXFA-H6A-001',
      comercioId: snap.id,
      audienceKey: '584129000011',
    });
    rec.check('3 enlaces', links.length === 3, String(links.length));
    rec.check(
      'mensajes WA sintéticos con /o/',
      messages.every((m) => /elmenuxfa\.com\/o\//.test(m)),
      messages.join(' | ').slice(0, 200),
    );
    rec.check('rate en mensaje', messages.some((m) => /[?&]rate=1/.test(m)), messages.find((m) => /rate/) || '');
    rec.check('repeat en mensaje', messages.some((m) => /[?&]repeat=1/.test(m)), messages.find((m) => /repeat/) || '');
    rec.check('sin token bearer en URL', messages.every((m) => !/[?&]t=/.test(m)), 'ok', { security: true });
  });

  it('canje válido → redirect path + query destino', () => {
    const world = createShortLinkWorld();
    const link = issueOrderShortLink(world, {
      pedidoId: 'p2',
      orderId: 'EMXFA-H6A-002',
      comercioId: snap.id,
      audienceKey: 'user-a',
      intent: 'rate',
    });
    const r = redeemOrderShortLink(world, {
      code: link.code,
      claimedComercioId: snap.id,
      audienceKey: 'user-a',
    });
    rec.check('redeem ok', r.ok === true, r.ok ? r.redirectPath : r.error);
    if (r.ok) {
      const url = buildRedirectUrl(r);
      rec.check('path orders', r.redirectPath.includes('EMXFA-H6A-002'), r.redirectPath);
      rec.check('query rate+s', r.query.rate === '1' && r.query.s === link.code, JSON.stringify(r.query));
      rec.check('URL canónica', /\/orders\/EMXFA-H6A-002\?/.test(url) && /rate=1/.test(url), url);
    }
  });

  it('seguridad: one-shot, expire, revoke, isolation', () => {
    const world = createShortLinkWorld();
    const base = {
      pedidoId: 'p-sec',
      orderId: 'EMXFA-SEC',
      comercioId: snap.id,
      audienceKey: 'aud-1',
    };

    const once = issueOrderShortLink(world, { ...base, intent: 'track' });
    const first = redeemOrderShortLink(world, { code: once.code, audienceKey: 'aud-1', claimedComercioId: snap.id });
    const second = redeemOrderShortLink(world, { code: once.code, audienceKey: 'aud-1', claimedComercioId: snap.id });
    rec.check('1er canje ok', first.ok === true, first.ok ? 'ok' : first.error, { security: true });
    rec.check('reuso consumed', second.ok === false && second.error === 'consumed', second.ok ? '' : second.error, {
      security: true,
    });

    const expired = issueOrderShortLink(world, {
      ...base,
      intent: 'repeat',
      ttlMs: 1000,
      now: Date.now() - 60_000,
    });
    const exp = redeemOrderShortLink(world, { code: expired.code, now: Date.now() });
    rec.check('expired', exp.ok === false && exp.error === 'expired', exp.ok ? '' : exp.error, { security: true });

    const rev = issueOrderShortLink(world, { ...base, pedidoId: 'p-rev', intent: 'rate' });
    revokeOrderShortLink(world, rev.code);
    const revR = redeemOrderShortLink(world, { code: rev.code });
    rec.check('revoked', revR.ok === false && revR.error === 'revoked', revR.ok ? '' : revR.error, {
      security: true,
    });

    const foreign = issueOrderShortLink(world, {
      ...base,
      pedidoId: 'p-foreign',
      comercioId: snap.id,
      intent: 'track',
    });
    const mismatch = redeemOrderShortLink(world, {
      code: foreign.code,
      claimedComercioId: OTHER.id,
      audienceKey: 'aud-1',
    });
    rec.check(
      'comercio_mismatch',
      mismatch.ok === false && mismatch.error === 'comercio_mismatch',
      mismatch.ok ? '' : mismatch.error,
      { security: true },
    );

    const aud = issueOrderShortLink(world, {
      ...base,
      pedidoId: 'p-aud',
      audienceKey: 'aud-owner',
      intent: 'track',
    });
    const audBad = redeemOrderShortLink(world, {
      code: aud.code,
      audienceKey: 'aud-attacker',
      claimedComercioId: snap.id,
    });
    rec.check(
      'audience_mismatch',
      audBad.ok === false && audBad.error === 'audience_mismatch',
      audBad.ok ? '' : audBad.error,
      { security: true },
    );

    const invent = redeemOrderShortLink(world, { code: '__________' });
    rec.check('inventado 404', invent.ok === false && invent.status === 404, invent.ok ? '' : invent.error, {
      security: true,
    });
  });
});

describe('H6A-BL-G2 · autocarrito handoff → cart', () => {
  const rec = scenarioRecorder('H6A-BL-G2');
  afterAll(() => rec.finish());

  it('SKU VILLA qty=2 materializa carrito sin duplicar', () => {
    const menu = qaBurgerMenu();
    const ctx = sanitizeConversationContext({
      profile: 'commerce',
      comercioId: snap.id,
      slug: snap.slug,
      businessNameDraft: snap.nombre,
      items: [
        { name: 'VILLA', qty: 2 },
        { name: 'VILLA', qty: 1 }, // dup → merge
      ],
      openQuestions: ['¿Delivery o retiro?'],
      conversationHint: '2 hamburguesas delivery',
      source: 'wa_platform',
    });
    const seed = seedHandoffCartFromContext(menu, ctx);
    rec.check('al menos 1 ready', seed.readyActions.length >= 1, String(seed.readyActions.length));
    rec.check('qty fusionada >= 2', seed.readyActions[0]!.quantity >= 2, String(seed.readyActions[0]?.quantity));
    rec.check('deliveryHint', seed.deliveryHint === true, String(seed.deliveryHint));

    const cart = materializeCartFromHandoffSeed(menu, seed);
    rec.check('cart ok', cart.ok === true && cart.item_count >= 1, JSON.stringify({ ok: cart.ok, n: cart.item_count }));
    rec.check(
      'línea VILLA en carrito',
      cart.lines.some((l) => /VILLA/i.test(l.name) && l.quantity >= 2),
      JSON.stringify(cart.lines),
    );
    rec.check('sin duplicar cart_keys', new Set(cart.lines.map((l) => l.cart_key)).size === cart.lines.length, 'ok');
  });

  it('categoría HAMBURGUESAS → category_default → carrito', () => {
    const menu = qaBurgerMenu();
    const ctx = sanitizeConversationContext({
      profile: 'commerce',
      comercioId: snap.id,
      items: [{ name: 'HAMBURGUESAS', qty: 2 }],
      source: 'wa_platform',
    });
    const seed = seedHandoffCartFromContext(menu, ctx);
    rec.check(
      'resuelve a propose_add ready',
      seed.readyActions.length >= 1 && seed.readyActions[0]!.quantity === 2,
      JSON.stringify({
        lines: seed.lines.map((l) => ({ r: l.resolution, s: l.prepare.status })),
        ready: seed.readyActions.map((a) => ({ q: a.quantity, n: a.product_card.name })),
      }),
    );
    const cart = materializeCartFromHandoffSeed(menu, seed);
    rec.check('carrito recibe qty=2', cart.ok && cart.lines.some((l) => l.quantity === 2), JSON.stringify(cart.lines));
  });

  it('aislamiento: comercio ajeno no siembra', () => {
    const menu = qaBurgerMenu();
    const ctx = sanitizeConversationContext({
      profile: 'commerce',
      comercioId: OTHER.id,
      items: [{ name: 'VILLA', qty: 2 }],
      source: 'wa_platform',
    });
    const seed = seedHandoffCartFromContext(menu, ctx);
    rec.check('sin ready en ajeno', seed.readyActions.length === 0, String(seed.readyActions.length), {
      security: true,
    });
    rec.check('unresolved todos', seed.unresolved.length === 1, String(seed.unresolved.length), { security: true });
  });

  it('producto inexistente → unresolved (guided residual documentado)', () => {
    const menu = qaBurgerMenu();
    const ctx = sanitizeConversationContext({
      profile: 'commerce',
      comercioId: snap.id,
      items: [{ name: 'PlatilloGalacticoXYZ', qty: 1 }],
    });
    const seed = seedHandoffCartFromContext(menu, ctx);
    rec.check('unresolved', seed.unresolved.length === 1 && seed.readyActions.length === 0, JSON.stringify(seed));
  });
});

describe('H6A-BL-G3 · continuidad conversacional (det)', () => {
  const rec = scenarioRecorder('H6A-BL-G3');
  afterAll(() => rec.finish());

  it('saludo + appendix retienen restaurante, items y no pierden contexto', () => {
    const ctx = sanitizeConversationContext({
      profile: 'commerce',
      comercioId: snap.id,
      slug: snap.slug,
      businessNameDraft: snap.nombre,
      items: [{ name: 'VILLA', qty: 2, size: 'GDE' }],
      conversationHint: '2 VILLA delivery',
      openQuestions: ['¿Me confirmas tu dirección para el delivery?'],
      transcriptExcerpt: 'busco hamburguesas\nme interesa QA Burger\nquiero 2',
      source: 'wa_platform',
    });
    const greet = buildCommerceHandoffGreeting(ctx);
    rec.check('saludo qty+producto', /2/.test(greet) && /VILLA/i.test(greet), greet);
    rec.check('saludo restaurante', /QA Burger Maracaibo/i.test(greet), greet);
    rec.check('no cold start', !/qué deseas pedir/i.test(greet), greet);

    const appendix = buildHandoffContinuityAppendix(ctx);
    rec.check('appendix fija restaurante', /QA Burger Maracaibo/i.test(appendix), appendix.slice(0, 160));
    rec.check('appendix lista pedido', /2× VILLA|2 VILLA|VILLA/i.test(appendix), appendix);
    rec.check('appendix anti-otro-local', /No ofrezcas ni confundes/i.test(appendix), 'ok');

    const prompt = buildChatSystemPrompt({
      businessName: snap.nombre,
      currency: 'COP',
      handoffContinuityAppendix: appendix,
    });
    rec.check('prompt incluye continuidad', prompt.includes('Contexto de continuidad'), 'ok');
    rec.check('prompt no pierde VILLA', /VILLA/i.test(prompt), 'ok');
  });
});
