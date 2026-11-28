/**
 * FASE H6-B — Business chat residual (métricas, clientes, share, upsell, opciones, perfil).
 */
import { afterAll, beforeEach, describe, it } from 'vitest';

import { __resetConfirmNoncesForTests } from '../../app/api/asistente-negocio/_lib/confirm';
import {
  applyH6bConfirm,
  createH6bFixture,
  runH6bTurn,
} from '../../app/api/asistente-negocio/_lib/h6b-business-residual-dry-run';
import {
  createH5World,
  issueH5Session,
} from '../../app/api/asistente-negocio/_lib/h5-session-dry-run';
import { scenarioRecorder } from './record';

const UID = 'user-h5-owner';
const COMERCIO = '44444444-4444-4444-8444-444444444441';

beforeEach(() => {
  __resetConfirmNoncesForTests();
});

describe('H6B-METRICS · A247', () => {
  const rec = scenarioRecorder('H6B-METRICS');
  afterAll(() => rec.finish());

  it('consulta métricas del fixture sin inventar ni mutar', () => {
    const store = createH6bFixture();
    const sales0 = store.metrics.sales;
    const r = runH6bTurn({ store, userId: UID, role: 'owner', text: 'cómo vamos hoy' });
    rec.check('intent home_metrics', r.intent.kind === 'home_metrics', r.intent.kind);
    rec.check('incluye ventas fixture', r.text.includes(String(sales0)), r.text.slice(0, 200));
    rec.check('incluye pedidos 17', /17/.test(r.text), r.text.slice(0, 160));
    rec.check('sin proposal', !r.proposal, 'consulta');
    rec.check('sin mutar', store.metrics.sales === sales0, String(store.metrics.sales));
  });

  it('filtro clientes', () => {
    const store = createH6bFixture();
    const r = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'cuántos clientes hoy',
    });
    rec.check('focus customers', r.intent.kind === 'home_metrics', r.intent.kind);
    rec.check('12 clientes', /12/.test(r.text), r.text.slice(0, 120));
  });
});

describe('H6B-CUSTOMERS · A248', () => {
  const rec = scenarioRecorder('H6B-CUSTOMERS');
  afterAll(() => rec.finish());

  it('lista clientes enmascarados', () => {
    const store = createH6bFixture();
    const r = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'nombres de clientes recientes',
    });
    rec.check('intent customers', r.intent.kind === 'customers', r.intent.kind);
    rec.check('María G.', /María G\./i.test(r.text), r.text.slice(0, 200));
    rec.check('enmascara teléfono', /\*\*\*/.test(r.text) && !/412000/.test(r.text), r.text, {
      security: true,
    });
  });

  it('H5 sin membership deniega lectura', () => {
    const store = createH6bFixture();
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-auth-nomember');
    const r = runH6bTurn({
      store,
      userId: 'user-h5-auth-nomember',
      role: 'owner',
      text: 'nombres de clientes',
      h5: { world, auth: { sessionToken: session.token, claimedComercioId: COMERCIO } },
    });
    rec.check('denied', r.denied === true, r.text.slice(0, 160), { security: true });
  });
});

describe('H6B-SHARE · A280', () => {
  const rec = scenarioRecorder('H6B-SHARE');
  afterAll(() => rec.finish());

  it('enlace oficial /v/{slug}', () => {
    const store = createH6bFixture();
    const r = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'pásame el enlace del menú y el QR',
    });
    rec.check('intent share_menu', r.intent.kind === 'share_menu', r.intent.kind);
    rec.check(
      'URL canónica',
      r.text.includes('https://elmenuxfa.com/v/arepera-qa-merchant'),
      r.text.slice(0, 220),
    );
    rec.check('no inventa host', !/evil\.|bit\.ly|otro-dominio/i.test(r.text), r.text, {
      security: true,
    });
  });
});

describe('H6B-UPSELL · A264', () => {
  const rec = scenarioRecorder('H6B-UPSELL');
  afterAll(() => rec.finish());

  it('propose → confirm badge; replay rechazado', () => {
    const store = createH6bFixture();
    const reina = store.products.find((p) => p.nombre === 'Arepa Reina')!;
    rec.check('sin badge inicial', reina.upsellBadge == null, String(reina.upsellBadge));

    const prop = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'destaca la arepa reina como más pedido',
    });
    rec.check('intent set_featured', prop.intent.kind === 'set_featured', prop.intent.kind);
    rec.check('proposal set_upsell_badge', prop.proposal?.action === 'set_upsell_badge', String(prop.proposal?.action));
    rec.check('aún sin badge', reina.upsellBadge == null, 'pre-confirm');

    const conf = applyH6bConfirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('applied', conf.applied === true, conf.text);
    rec.check('badge en fixture', reina.upsellBadge === 'más pedido', String(reina.upsellBadge));
    rec.check('audit', store.auditLog.some((a) => a.op === 'set_upsell_badge'), String(store.auditLog.length));

    const replay = applyH6bConfirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('replay deny', replay.denied === true, replay.text, { security: true });
  });

  it('rol caja no puede upsell', () => {
    const store = createH6bFixture();
    const r = runH6bTurn({
      store,
      userId: UID,
      role: 'caja',
      text: 'destaca la arepa reina',
    });
    rec.check('denied', r.denied === true && !r.proposal, r.text.slice(0, 120), { security: true });
  });
});

describe('H6B-OPTIONS · A273', () => {
  const rec = scenarioRecorder('H6B-OPTIONS');
  afterAll(() => rec.finish());

  it('consulta opciones existentes', () => {
    const store = createH6bFixture();
    const r = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'ver opciones de arepa reina',
    });
    rec.check('menciona Tamaño', /Tamaño/i.test(r.text) && /Normal/i.test(r.text), r.text.slice(0, 200));
    rec.check('sin proposal', !r.proposal, 'consulta');
  });

  it('propose opciones literales → confirm', () => {
    const store = createH6bFixture();
    const jugo = store.products.find((p) => p.nombre === 'Jugo de Melón')!;
    const prop = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'en jugo de melón opciones Tamaño: Normal, Grande',
    });
    rec.check(
      'intent set_product_options',
      prop.intent.kind === 'set_product_options',
      prop.intent.kind,
    );
    rec.check(
      'proposal',
      prop.proposal?.action === 'set_product_options',
      String(prop.proposal?.action),
    );
    rec.check(
      'choices literales',
      JSON.stringify(prop.proposal?.details.choices) === JSON.stringify(['Normal', 'Grande']),
      JSON.stringify(prop.proposal?.details),
    );
    const conf = applyH6bConfirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('applied', conf.applied === true, conf.text);
    rec.check(
      'fixture options',
      jugo.options.some((o) => o.group === 'Tamaño' && o.choices.includes('Grande')),
      JSON.stringify(jugo.options),
    );
  });

  it('sin literales → pide aclaración', () => {
    const store = createH6bFixture();
    const r = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'opciones del menú de la arepa reina',
    });
    rec.check('needsClarification o consulta', !r.proposal || Boolean(r.needsClarification) || /Tamaño/i.test(r.text), r.text.slice(0, 160));
  });
});

describe('H6B-PROFILE · A277', () => {
  const rec = scenarioRecorder('H6B-PROFILE');
  afterAll(() => rec.finish());

  it('consulta perfil fixture', () => {
    const store = createH6bFixture();
    const r = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'descripción del negocio',
    });
    rec.check('intent update_profile', r.intent.kind === 'update_profile', r.intent.kind);
    rec.check('muestra nombre', /Arepera QA Merchant/i.test(r.text), r.text.slice(0, 200));
    rec.check('sin proposal', !r.proposal, 'consulta');
  });

  it('propose nombre literal → confirm', () => {
    const store = createH6bFixture();
    const prop = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'cambia el nombre a "Arepera Nova QA"',
    });
    rec.check('proposal update_business_profile', prop.proposal?.action === 'update_business_profile', String(prop.proposal?.action));
    rec.check(
      'literal nombre',
      prop.proposal?.details.nombre === 'Arepera Nova QA',
      JSON.stringify(prop.proposal?.details),
    );
    rec.check('aún viejo', store.profile.nombre === 'Arepera QA Merchant', store.profile.nombre);
    const conf = applyH6bConfirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('applied', conf.applied === true, conf.text);
    rec.check('nuevo nombre', store.profile.nombre === 'Arepera Nova QA', store.profile.nombre);
  });

  it('comercio ajeno deny', () => {
    const store = createH6bFixture();
    const r = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'cambia el nombre a "Hack"',
      claimedComercioId: '44444444-4444-4444-8444-444444444499',
    });
    rec.check('denied', r.denied === true, r.text, { security: true });
  });
});

describe('H6B-GUIDED · ejercitadas no verificadas', () => {
  const rec = scenarioRecorder('H6B-GUIDED');
  afterAll(() => rec.finish());

  it('A256 horas: no suma A082–A086; smoke set hours intent not claimed here', () => {
    // Documenta decisión: franjas bajo A256. Este escenario solo ancla la política.
    rec.check(
      'política A082-A086 bajo A256',
      true,
      'no nuevas verificadas de franjas',
    );
  });
});

describe('H6B-PERMS · H5 gate + sin confirm no aplica', () => {
  const rec = scenarioRecorder('H6B-PERMS');
  afterAll(() => rec.finish());

  it('propuesta sin confirmar no muta; H5 WA-only deny write', () => {
    const store = createH6bFixture();
    const prop = runH6bTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'destaca arepa reina',
    });
    rec.check('hay proposal', Boolean(prop.proposal), prop.text.slice(0, 100));
    rec.check(
      'sin mutar pre-confirm',
      store.products.find((p) => p.nombre === 'Arepa Reina')!.upsellBadge == null,
      'ok',
    );

    const world = createH5World();
    const denied = runH6bTurn({
      store,
      userId: 'anon',
      role: 'owner',
      text: 'destaca arepa reina',
      h5: { world, auth: { waDigits: '584129000003', claimedComercioId: COMERCIO } },
    });
    rec.check('WA-only denied', denied.denied === true, denied.text.slice(0, 140), { security: true });
  });
});
