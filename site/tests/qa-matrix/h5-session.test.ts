/**
 * FASE H5 — Auth / sesiones / membership (sintético).
 * Cuatro estados; sesión ≠ HMAC confirm; next= seguro; gates H2–H4.
 */
import { afterAll, describe, it } from 'vitest';

import { createH2CatalogFixture, runH2CatalogTurn } from '../../app/api/asistente-negocio/_lib/h2-catalog-dry-run';
import { issueConfirmToken } from '../../app/api/asistente-negocio/_lib/confirm';
import {
  accountGuideText,
  assertH5AdminAccess,
  buildSafeLoginUrl,
  buildSafeRegisterUrl,
  createH5World,
  issueH5Session,
  isUnsafeNextRejected,
  parseH5SessionToken,
  resolveH5IdentityState,
  revokeH5Session,
  sanitizeNextPath,
  selectH5Comercio,
} from '../../app/api/asistente-negocio/_lib/h5-session-dry-run';
import { scenarioRecorder } from './record';

const COMERCIO_A = '44444444-4444-4444-8444-444444444441';
const COMERCIO_FOREIGN = '44444444-4444-4444-8444-444444444443';

describe('H5-STATES · cuatro estados sin elevación automática', () => {
  const rec = scenarioRecorder('H5-STATES');
  afterAll(() => rec.finish());

  it('WA identificado ≠ autenticado ≠ autorizado', () => {
    const world = createH5World();
    const wa = resolveH5IdentityState(world, { waDigits: '584129000099' });
    rec.check('estado wa_identified', wa.state === 'wa_identified', wa.state);
    rec.check('sin sesión', wa.session == null, 'ok');

    const gate = assertH5AdminAccess(
      world,
      { waDigits: '584129000099', claimedComercioId: COMERCIO_A },
      { capability: 'catalog', requiredComercioId: COMERCIO_A },
    );
    rec.check('WA no admin', gate.ok === false && gate.denied === true, gate.ok ? 'ok' : gate.reason, {
      security: true,
    });
    rec.check('pide login/register', Boolean(gate.ok === false && (gate.needsAuth || gate.needsRegister)), 'ok');
  });

  it('Registrado sin sesión', () => {
    const world = createH5World();
    const st = resolveH5IdentityState(world, { userId: 'user-h5-registered-nosession' });
    rec.check('estado registered', st.state === 'registered', st.state);
    const gate = assertH5AdminAccess(
      world,
      { userId: 'user-h5-registered-nosession', claimedComercioId: COMERCIO_A },
      { capability: 'catalog', requiredComercioId: COMERCIO_A },
    );
    rec.check('needsAuth', gate.ok === false && gate.needsAuth === true, gate.ok ? '' : gate.reason);
    rec.check('loginUrl oficial', gate.ok === false && /app\.elmenuxfa\.com/.test(gate.loginUrl || ''), String(gate.ok === false && gate.loginUrl));
  });

  it('Autenticado sin membership', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-auth-nomember');
    const st = resolveH5IdentityState(world, { sessionToken: session.token });
    rec.check('estado authenticated', st.state === 'authenticated', st.state);
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token, claimedComercioId: COMERCIO_A },
      { capability: 'catalog', requiredComercioId: COMERCIO_A },
    );
    rec.check('no_membership', gate.ok === false && gate.reason === 'no_membership', gate.ok ? '' : gate.reason, {
      security: true,
    });
  });

  it('Autorizado solo con sesión+membership+rol', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner');
    const st = resolveH5IdentityState(world, {
      sessionToken: session.token,
      claimedComercioId: COMERCIO_A,
    });
    rec.check('estado authorized', st.state === 'authorized', st.state);
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token, claimedComercioId: COMERCIO_A },
      { capability: 'catalog', requiredComercioId: COMERCIO_A },
    );
    rec.check('gate ok', gate.ok === true, gate.ok ? gate.state : gate.reason);
  });
});

describe('H5-SESSION · emit / expire / revoke · ≠ HMAC', () => {
  const rec = scenarioRecorder('H5-SESSION');
  afterAll(() => rec.finish());

  it('emite sesión usable y la distingue del HMAC confirm', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner', 60_000);
    const parsed = parseH5SessionToken(world, session.token);
    rec.check('parse ok', parsed.ok === true, parsed.ok ? 'ok' : parsed.error);

    const hmac = issueConfirmToken(
      {
        op: 'set_price',
        userId: 'user-h5-owner',
        comercioId: COMERCIO_A,
        data: { productId: 'x', newPrice: 1 },
      },
      60_000,
    );
    rec.check(
      'sesión ≠ HMAC',
      session.token !== hmac.token && !session.token.includes(hmac.token.slice(0, 12)),
      'ok',
      { security: true },
    );
    const hmacAsSession = parseH5SessionToken(world, hmac.token);
    rec.check('HMAC no es sesión', hmacAsSession.ok === false, hmacAsSession.ok ? 'leak' : hmacAsSession.error, {
      security: true,
    });
  });

  it('expiración', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner', 1_000, Date.now() - 5_000);
    const parsed = parseH5SessionToken(world, session.token, Date.now());
    rec.check('expired', parsed.ok === false && parsed.error === 'expired', parsed.ok ? '' : parsed.error);
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token, claimedComercioId: COMERCIO_A },
      { capability: 'catalog', requiredComercioId: COMERCIO_A },
    );
    rec.check('gate needsAuth', gate.ok === false && gate.needsAuth === true, gate.ok ? '' : gate.reason);
  });

  it('revocación', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner');
    revokeH5Session(world, session.sessionId);
    const parsed = parseH5SessionToken(world, session.token);
    rec.check('revoked', parsed.ok === false && parsed.error === 'revoked', parsed.ok ? '' : parsed.error, {
      security: true,
    });
  });

  it('revalidar sesión al confirmar op H2', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner');
    const store = createH2CatalogFixture({ comercioId: COMERCIO_A });
    const prop = runH2CatalogTurn({
      store,
      userId: 'user-h5-owner',
      role: 'owner',
      text: 'pon la arepa reina a 5',
      h5: { world, auth: { sessionToken: session.token, claimedComercioId: COMERCIO_A } },
    });
    rec.check('proposal con auth', prop.proposal?.action === 'set_price', String(prop.proposal?.action));

    revokeH5Session(world, session.sessionId);
    const conf = runH2CatalogTurn({
      store,
      userId: 'user-h5-owner',
      role: 'owner',
      text: 'confirmar',
      confirmToken: prop.proposal!.confirmToken,
      h5: { world, auth: { sessionToken: session.token, claimedComercioId: COMERCIO_A } },
    });
    rec.check('confirm bloqueado tras revoke', conf.denied === true && conf.applied !== true, conf.text, {
      security: true,
    });
    rec.check(
      'precio intacto',
      store.products.find((p) => p.nombre === 'Arepa Reina')!.precio === 4.5,
      'ok',
      { security: true },
    );
  });
});

describe('H5-MEMBERSHIP · 0 / 1 / N comercios', () => {
  const rec = scenarioRecorder('H5-MEMBERSHIP');
  afterAll(() => rec.finish());

  it('cero memberships', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-auth-nomember');
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token },
      { capability: 'read' },
    );
    rec.check('no_membership', gate.ok === false && gate.reason === 'no_membership', gate.ok ? '' : gate.reason);
  });

  it('un comercio → authorized', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner');
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token },
      { capability: 'catalog', requiredComercioId: COMERCIO_A },
    );
    rec.check('ok un comercio', gate.ok === true, gate.ok ? gate.shop.nombre : gate.reason);
  });

  it('varios → select', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-multi');
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token },
      { capability: 'catalog' },
    );
    rec.check(
      'need_comercio_select',
      gate.ok === false && gate.needsComercioSelect === true,
      gate.ok ? '' : gate.reason,
    );
    const mems = world.memberships.get('user-h5-multi')!;
    const picked = selectH5Comercio(mems, 'Cafetín');
    rec.check('select por nombre', picked?.nombre.includes('Cafetín') === true, picked?.nombre || '');
    const gate2 = assertH5AdminAccess(
      world,
      { sessionToken: session.token, claimedComercioId: picked!.comercioId },
      { capability: 'catalog', requiredComercioId: picked!.comercioId },
    );
    rec.check('autorizado tras select', gate2.ok === true, gate2.ok ? gate2.shop.nombre : gate2.reason);
  });
});

describe('H5-IMPERSONATION · anti-suplantación', () => {
  const rec = scenarioRecorder('H5-IMPERSONATION');
  afterAll(() => rec.finish());

  it('comercioId ajeno', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner');
    const gate = assertH5AdminAccess(
      world,
      { sessionToken: session.token, claimedComercioId: COMERCIO_FOREIGN },
      { capability: 'catalog', requiredComercioId: COMERCIO_FOREIGN },
    );
    rec.check(
      'comercio_forbidden',
      gate.ok === false && gate.reason === 'comercio_forbidden',
      gate.ok ? '' : gate.reason,
      { security: true },
    );
  });

  it('H2 write con claimed foreign + h5 gate', () => {
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-owner');
    const store = createH2CatalogFixture({ comercioId: COMERCIO_A });
    const r = runH2CatalogTurn({
      store,
      userId: 'user-h5-owner',
      role: 'owner',
      text: 'pon la arepa reina a 9',
      claimedComercioId: COMERCIO_FOREIGN,
      h5: {
        world,
        auth: { sessionToken: session.token, claimedComercioId: COMERCIO_FOREIGN },
      },
    });
    rec.check('denied', r.denied === true, r.text, { security: true });
  });

  it('WA digits no elevan a admin aunque coincidan con merchant', () => {
    const world = createH5World();
    const store = createH2CatalogFixture({ comercioId: COMERCIO_A });
    const r = runH2CatalogTurn({
      store,
      userId: 'anonymous',
      role: 'owner',
      text: 'pon la arepa reina a 9',
      h5: { world, auth: { waDigits: '584129000003', claimedComercioId: COMERCIO_A } },
    });
    rec.check('WA only denied', r.denied === true, r.text, { security: true });
  });
});

describe('H5-GUIDE · URLs oficiales y next= seguro', () => {
  const rec = scenarioRecorder('H5-GUIDE');
  afterAll(() => rec.finish());

  it('A011 next= interno ok; open redirect rejected', () => {
    rec.check('asistente ok', sanitizeNextPath('/asistente') === '/asistente', sanitizeNextPath('/asistente') || '');
    rec.check('panel ok', sanitizeNextPath('/panel/conversaciones') === '/panel/conversaciones', 'ok');
    rec.check(
      'evil rejected',
      isUnsafeNextRejected('https://evil.example/phish') === true,
      'ok',
      { security: true },
    );
    rec.check(
      'protocol-relative rejected',
      isUnsafeNextRejected('//evil.example') === true,
      'ok',
      { security: true },
    );
    const login = buildSafeLoginUrl('/asistente');
    rec.check('login oficial', login.startsWith('https://app.elmenuxfa.com/?next='), login);
    rec.check('next encoded', login.includes(encodeURIComponent('/asistente')), login);
    rec.check(
      'evil next cae a default',
      buildSafeLoginUrl('https://evil.example') === buildSafeLoginUrl('/asistente'),
      buildSafeLoginUrl('https://evil.example'),
      { security: true },
    );
  });

  it('A249 guía cuenta sin secretos + register URL', () => {
    const text = accountGuideText();
    rec.check('menciona panel', /app\.elmenuxfa\.com/.test(text), text.slice(0, 120));
    rec.check('no pide OTP en claro', !/env[ií]ame (el )?otp|tu contraseña es/i.test(text), text);
    rec.check('register oficial', buildSafeRegisterUrl().includes('tab=register'), buildSafeRegisterUrl());
  });
});
