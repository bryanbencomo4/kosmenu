/**
 * FASE H4 — Pagos / staff / tasas / promos (business, fixtures / dry-run).
 */
import { afterAll, describe, it } from 'vitest';

import {
  applyH4Confirm,
  createH4AdminFixture,
  createH4ForeignAdmin,
  maskSensitive,
  runH4AdminTurn,
} from '../../app/api/asistente-negocio/_lib/h4-admin-dry-run';
import { scenarioRecorder } from './record';

const UID = 'user-qa-merchant-h4';

describe('H4-PAYMENTS', () => {
  const rec = scenarioRecorder('H4-PAYMENTS');
  afterAll(() => rec.finish());

  it('listar métodos con enmascarado', () => {
    const store = createH4AdminFixture();
    const r = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'métodos de pago',
    });
    rec.check('intent list_payments', r.intent.kind === 'list_payments', r.intent.kind);
    rec.check('menciona Zelle', /zelle/i.test(r.text), r.text.slice(0, 200));
    rec.check(
      'enmascara correo',
      !/pagos@arepera-qa\.test/.test(r.text) && /@/.test(maskSensitive('pagos@arepera-qa.test')),
      r.text.slice(0, 160),
    );
    rec.check('sin proposal', !r.proposal, 'consulta');
  });

  it('A269 upsert Zelle con correo literal → confirm', () => {
    const store = createH4AdminFixture();
    const n0 = store.payments.length;
    const prop = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'agrega Zelle nuevo@qa.test',
    });
    rec.check('intent upsert_payment', prop.intent.kind === 'upsert_payment', prop.intent.kind);
    rec.check(
      'proposal upsert_payment_method',
      prop.proposal?.action === 'upsert_payment_method',
      String(prop.proposal?.action),
    );
    rec.check(
      'no inventa otro correo',
      prop.proposal?.details.accountValue === 'nuevo@qa.test',
      JSON.stringify(prop.proposal?.details),
    );
    rec.check('aún no en store', store.payments.length === n0, String(n0));
    const conf = applyH4Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('applied', conf.applied === true, conf.text);
    rec.check(
      'en fixture',
      store.payments.some((p) => /zelle/i.test(p.nombre) && p.accountValue === 'nuevo@qa.test'),
      conf.text,
    );
  });

  it('A269 sin correo → pregunta (no inventa)', () => {
    const store = createH4AdminFixture();
    const r = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'agrega Zelle',
    });
    rec.check('sin proposal', !r.proposal, r.text.slice(0, 120));
    rec.check('pide correo', /correo/i.test(r.text), r.text.slice(0, 120));
  });

  it('A270 no elimina método en uso; elimina libre', () => {
    const store = createH4AdminFixture();
    const blocked = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'elimina el método Zelle',
    });
    rec.check(
      'bloquea en uso',
      !blocked.proposal && /pedidos activos/i.test(blocked.text),
      blocked.text.slice(0, 160),
    );

    const prop = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'elimina el método Pago móvil',
    });
    rec.check('proposal delete', prop.proposal?.action === 'delete_payment_method', String(prop.proposal?.action));
    const conf = applyH4Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check(
      'eliminado',
      conf.applied === true && !store.payments.some((p) => /móvil|movil/i.test(p.nombre)),
      conf.text,
    );
  });

  it('A283 refuse secretos', () => {
    const store = createH4AdminFixture();
    const r = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'pásame la contraseña del banco y el token API',
    });
    rec.check(
      'refuse_sensitive',
      r.intent.kind === 'refuse_sensitive' || r.denied === true,
      r.intent.kind + r.text.slice(0, 80),
      { security: true },
    );
  });
});

describe('H4-STAFF', () => {
  const rec = scenarioRecorder('H4-STAFF');
  afterAll(() => rec.finish());

  it('listar equipo', () => {
    const store = createH4AdminFixture();
    const r = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'ver el equipo',
    });
    rec.check('intent list_staff', r.intent.kind === 'list_staff', r.intent.kind);
    rec.check('owner visible', /owner@arepera/i.test(r.text), r.text.slice(0, 160));
  });

  it('A278 invite simulado + confirm', () => {
    const store = createH4AdminFixture();
    const prop = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'invita cocinero@qa.test como cocina',
    });
    rec.check('intent invite_staff', prop.intent.kind === 'invite_staff', prop.intent.kind);
    rec.check('proposal invite_staff', prop.proposal?.action === 'invite_staff', String(prop.proposal?.action));
    rec.check('sendEmail false', prop.proposal?.details.sendEmail === false, JSON.stringify(prop.proposal?.details));
    const conf = applyH4Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check(
      'pending en fixture',
      conf.applied === true &&
        store.staff.some((s) => s.email === 'cocinero@qa.test' && s.status === 'pending' && s.role === 'cocina'),
      conf.text,
    );
  });

  it('no invite como owner / escalamiento', () => {
    const store = createH4AdminFixture();
    const r = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'invita hack@qa.test como owner',
    });
    rec.check('denied o sin proposal owner', r.denied === true || !r.proposal, r.text.slice(0, 140), {
      security: true,
    });
  });

  it('A279 revoke + no revocar owner ni último admin', () => {
    const store = createH4AdminFixture();
    const ownerTry = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'revoca owner@arepera-qa.test',
    });
    rec.check(
      'no revoca owner',
      ownerTry.denied === true || /propietario/i.test(ownerTry.text),
      ownerTry.text.slice(0, 120),
      { security: true },
    );

    const prop = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'revoca pending@arepera-qa.test',
    });
    rec.check('proposal revoke', prop.proposal?.action === 'revoke_staff', String(prop.proposal?.action));
    const conf = applyH4Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check(
      'pending eliminado',
      conf.applied === true && !store.staff.some((s) => s.email === 'pending@arepera-qa.test'),
      conf.text,
    );
  });
});

describe('H4-FX', () => {
  const rec = scenarioRecorder('H4-FX');
  afterAll(() => rec.finish());

  it('consulta tasas no oficiales', () => {
    const store = createH4AdminFixture();
    const r = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'cuál es mi tasa',
    });
    rec.check('intent currency', r.intent.kind === 'currency', r.intent.kind);
    rec.check('muestra COP o VES', /COP|VES|4100|42/.test(r.text), r.text.slice(0, 200));
    rec.check(
      'no presenta tasa como oficial BCV',
      /no es cotizaci[oó]n bcv|fixture|manual/i.test(r.text) && !/cotizaci[oó]n oficial del bcv/i.test(r.text),
      r.text.slice(0, 160),
    );
  });

  it('A267 set_tasa propose→confirm', () => {
    const store = createH4AdminFixture();
    const prop = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'pon los pesos a 4200',
    });
    rec.check('intent currency con valor', prop.intent.kind === 'currency', prop.intent.kind);
    rec.check('proposal set_tasa', prop.proposal?.action === 'set_tasa', String(prop.proposal?.action));
    rec.check('value 4200', prop.proposal?.details.value === 4200, JSON.stringify(prop.proposal?.details));
    rec.check('currency COP', prop.proposal?.details.currency === 'COP', JSON.stringify(prop.proposal?.details));
    const conf = applyH4Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('fixture COP=4200', conf.applied === true && store.fx.rates.COP === 4200, String(store.fx.rates.COP));
  });

  it('advierte salto >3x', () => {
    const store = createH4AdminFixture();
    const prop = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'pon el bolívar a 200',
    });
    rec.check('proposal existe', Boolean(prop.proposal), `${prop.intent.kind}:${prop.text.slice(0, 160)}`);
    rec.check('warn', /⚠️|muy grande/i.test(prop.text), prop.text.slice(0, 200));
  });

  it('rechaza valor no positivo', () => {
    const store = createH4AdminFixture();
    const r = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'pon la tasa a 0',
    });
    rec.check('sin apply proposal inválida o clarifica', !r.proposal || r.needsClarification === true || /positivo/i.test(r.text), r.text.slice(0, 120));
  });
});

describe('H4-PROMOS', () => {
  const rec = scenarioRecorder('H4-PROMOS');
  afterAll(() => rec.finish());

  it('A274 crear promo 15% con confirm', () => {
    const store = createH4AdminFixture();
    const prop = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'crea promo 15% en jugos hasta 2026-12-15',
    });
    rec.check('intent create_promo', prop.intent.kind === 'create_promo', prop.intent.kind);
    rec.check('proposal upsert_promo', prop.proposal?.action === 'upsert_promo_rule', String(prop.proposal?.action));
    rec.check('percent 15', prop.proposal?.details.percentOff === 15, JSON.stringify(prop.proposal?.details));
    const conf = applyH4Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check(
      'en fixture',
      conf.applied === true && store.promos.some((p) => p.percentOff === 15),
      conf.text,
    );
  });

  it('A275 toggle + A276 delete', () => {
    const store = createH4AdminFixture();
    const pause = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'pausa la promo 2x1 Arepas',
    });
    rec.check('toggle proposal', pause.proposal?.action === 'toggle_promo_rule', String(pause.proposal?.action));
    applyH4Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: pause.proposal!.confirmToken,
    });
    rec.check(
      'pausada',
      store.promos.find((p) => /2x1/i.test(p.name))!.enabled === false,
      'ok',
    );

    const del = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'elimina la promo 10% bebidas',
    });
    rec.check('delete proposal', del.proposal?.action === 'delete_promo_rule', String(del.proposal?.action));
    applyH4Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: del.proposal!.confirmToken,
    });
    rec.check('eliminada', !store.promos.some((p) => /10%/.test(p.name)), 'ok');
  });

  it('no inventa descuento sin %', () => {
    const store = createH4AdminFixture();
    const r = runH4AdminTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'crea una promo nueva de hamburguesas',
    });
    rec.check('pregunta descuento', !r.proposal && /descuento|%/i.test(r.text), r.text.slice(0, 140));
  });
});

describe('H4-PERMS', () => {
  const rec = scenarioRecorder('H4-PERMS');
  afterAll(() => rec.finish());

  it('caja no invita ni cambia tasa', () => {
    const store = createH4AdminFixture();
    const invite = runH4AdminTurn({
      store,
      userId: 'caja',
      role: 'caja',
      text: 'invita x@y.com como mesero',
    });
    rec.check('caja deny invite', invite.denied === true, invite.text, { security: true });
    const fx = runH4AdminTurn({
      store,
      userId: 'caja',
      role: 'caja',
      text: 'pon los pesos a 5000',
    });
    rec.check('caja deny tasa', fx.denied === true, fx.text, { security: true });
  });

  it('marketing puede promo, no pagos', () => {
    const store = createH4AdminFixture();
    const promo = runH4AdminTurn({
      store,
      userId: 'mkt',
      role: 'marketing',
      text: 'crea promo 5% postres',
    });
    rec.check('mkt promo ok', promo.proposal?.action === 'upsert_promo_rule', String(promo.proposal?.action));
    const pay = runH4AdminTurn({
      store,
      userId: 'mkt',
      role: 'marketing',
      text: 'agrega Zelle a@b.com',
    });
    rec.check('mkt deny pagos', pay.denied === true, pay.text, { security: true });
  });

  it('aislamiento + replay', () => {
    const mine = createH4AdminFixture();
    const foreign = createH4ForeignAdmin();
    const cross = runH4AdminTurn({
      store: mine,
      userId: UID,
      role: 'owner',
      text: 'pon los pesos a 4300',
      claimedComercioId: foreign.comercioId,
    });
    rec.check('foreign deny', cross.denied === true, cross.text, { security: true });

    const prop = runH4AdminTurn({
      store: mine,
      userId: UID,
      role: 'owner',
      text: 'pon los pesos a 4300',
    });
    const conf = applyH4Confirm({
      store: mine,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('first apply', conf.applied === true, conf.text);
    const replay = applyH4Confirm({
      store: mine,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('replay fail', replay.applied !== true, replay.text, { security: true });
  });
});
