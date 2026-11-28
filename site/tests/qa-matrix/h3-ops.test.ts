/**
 * FASE H3 — Pedidos / horarios / delivery (business, fixtures / dry-run).
 */
import { afterAll, describe, it } from 'vitest';

import {
  applyH3Confirm,
  createH3ForeignOps,
  createH3OpsFixture,
  runH3OpsTurn,
} from '../../app/api/asistente-negocio/_lib/h3-ops-dry-run';
import { SYNTHETIC_SHOPS } from './identities';
import { scenarioRecorder } from './record';

const UID = 'user-qa-merchant-h3';

describe('H3-ORDERS · consulta y estados', () => {
  const rec = scenarioRecorder('H3-ORDERS');
  afterAll(() => rec.finish());

  it('A246 listar pedidos', () => {
    const store = createH3OpsFixture();
    const r = runH3OpsTurn({ store, userId: UID, role: 'owner', text: 'muéstrame los pedidos' });
    rec.check('intent recent_orders', r.intent.kind === 'recent_orders', r.intent.kind);
    rec.check('incluye #1001', /#1001/.test(r.text), r.text.slice(0, 200));
    rec.check('no inventa pedido', !/#9999/.test(r.text), 'ok');
    rec.check('sin proposal', !r.proposal, 'consulta');
  });

  it('A246 detalle de pedido', () => {
    const store = createH3OpsFixture();
    const r = runH3OpsTurn({ store, userId: UID, role: 'owner', text: 'detalle del pedido 1002' });
    rec.check('intent order_detail', r.intent.kind === 'order_detail', r.intent.kind);
    rec.check('cliente José', /Jos[eé]/i.test(r.text), r.text.slice(0, 160));
    rec.check('estado confirmado', /confirmado/i.test(r.text), r.text.slice(0, 120));
  });

  it('A268 set_order_status propose→confirm', () => {
    const store = createH3OpsFixture();
    const before = store.orders.find((o) => o.codigo === '1001')!.estado;
    const prop = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'confirma el pedido 1001',
    });
    rec.check('intent set_order_status', prop.intent.kind === 'set_order_status', prop.intent.kind);
    rec.check('proposal set_order_status', prop.proposal?.action === 'set_order_status', String(prop.proposal?.action));
    rec.check('to=confirmado', prop.proposal?.details.to === 'confirmado', JSON.stringify(prop.proposal?.details));
    rec.check('sin mutar aún', store.orders.find((o) => o.codigo === '1001')!.estado === before, before);

    const conf = applyH3Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('applied', conf.applied === true, conf.text);
    rec.check(
      'estado en fixture',
      store.orders.find((o) => o.codigo === '1001')!.estado === 'confirmado',
      store.orders.find((o) => o.codigo === '1001')!.estado,
    );
    rec.check('auditId', Boolean(conf.auditId), String(conf.auditId));

    // Replay token blocked
    const replay = applyH3Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('replay rechazado', replay.applied !== true, replay.text, { security: true });
  });

  it('transición inválida entregado→confirmado', () => {
    const store = createH3OpsFixture();
    const r = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'marca el pedido 1004 como confirmado',
    });
    rec.check('sin proposal', !r.proposal, r.text.slice(0, 160));
    rec.check('explica bloqueo', /no puedo|no puedo pasar/i.test(r.text), r.text.slice(0, 160));
  });

  it('faltan datos: estado sin número', () => {
    const store = createH3OpsFixture();
    const r = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'márcalo como entregado',
    });
    rec.check('pide número', r.needsClarification === true && /pedido|número|numero/i.test(r.text), r.text.slice(0, 120));
  });
});

describe('H3-HOURS · horario y en_linea', () => {
  const rec = scenarioRecorder('H3-HOURS');
  afterAll(() => rec.finish());

  it('A245 ver horarios', () => {
    const store = createH3OpsFixture();
    const r = runH3OpsTurn({ store, userId: UID, role: 'owner', text: 'ver horario' });
    rec.check('intent read_hours', r.intent.kind === 'read_hours', r.intent.kind);
    rec.check('menciona días u horas', /lunes|10:00|horario/i.test(r.text), r.text.slice(0, 200));
    rec.check('sin proposal', !r.proposal, 'ok');
  });

  it('A256 set_hours propose→confirm', () => {
    const store = createH3OpsFixture();
    const prop = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'horario Lun-Vie 11:00-21:00',
    });
    rec.check('intent propose_hours', prop.intent.kind === 'propose_hours', prop.intent.kind);
    rec.check('proposal set_hours', prop.proposal?.action === 'set_hours', String(prop.proposal?.action));
    const conf = applyH3Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('applied hours', conf.applied === true, conf.text.slice(0, 120));
    rec.check('lunes abierto 11', store.horarios.days.monday.open === true && store.horarios.days.monday.ranges[0]?.start === '11:00', JSON.stringify(store.horarios.days.monday));
  });

  it('A257 set_en_linea cerrar→confirm', () => {
    const store = createH3OpsFixture();
    rec.check('inicialmente abierto', store.enLinea === true, String(store.enLinea));
    const prop = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'cierra el local por hoy',
    });
    rec.check('intent propose_en_linea', prop.intent.kind === 'propose_en_linea', prop.intent.kind);
    rec.check('enLinea false', prop.intent.kind === 'propose_en_linea' && prop.intent.enLinea === false, JSON.stringify(prop.intent));
    rec.check('proposal set_en_linea', prop.proposal?.action === 'set_en_linea', String(prop.proposal?.action));
    rec.check('aún abierto', store.enLinea === true, 'pre-confirm');
    const conf = applyH3Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('cerrado en fixture', conf.applied === true && store.enLinea === false, conf.text);
  });

  it('no confunde cerrar local con agotar producto', () => {
    const store = createH3OpsFixture();
    const r = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'cierra el negocio',
    });
    rec.check('es en_linea no availability', r.intent.kind === 'propose_en_linea', r.intent.kind);
  });
});

describe('H3-DELIVERY · config / tarifas / zonas', () => {
  const rec = scenarioRecorder('H3-DELIVERY');
  afterAll(() => rec.finish());

  it('consultar delivery', () => {
    const store = createH3OpsFixture();
    const r = runH3OpsTurn({ store, userId: UID, role: 'owner', text: 'cómo está el delivery' });
    rec.check('intent read_delivery', r.intent.kind === 'read_delivery', r.intent.kind);
    rec.check('tarifa o zonas', /2|activo|zona/i.test(r.text), r.text.slice(0, 200));
    rec.check('sin proposal', !r.proposal, 'ok');
  });

  it('A272 tarifa fija propose→confirm', () => {
    const store = createH3OpsFixture();
    const prop = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'pon la tarifa de delivery a 2.5',
    });
    rec.check('intent set_delivery', prop.intent.kind === 'set_delivery', prop.intent.kind);
    rec.check('proposal set_delivery_config', prop.proposal?.action === 'set_delivery_config', String(prop.proposal?.action));
    rec.check('fixedPrice 2.5', prop.proposal?.details.fixedPrice === 2.5, JSON.stringify(prop.proposal?.details));
    const conf = applyH3Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('tarifa en fixture', conf.applied === true && store.delivery.fixedPrice === 2.5, String(store.delivery.fixedPrice));
  });

  it('A272 zona Norte a 4', () => {
    const store = createH3OpsFixture();
    const prop = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'cambia la zona Norte a 4',
    });
    rec.check('proposal delivery', prop.proposal?.action === 'set_delivery_config', String(prop.proposal?.action));
    const zones = prop.proposal?.details.zones as Array<{ name: string; price: number }> | undefined;
    rec.check(
      'Norte=4 en proposal',
      Boolean(zones?.some((z) => /norte/i.test(z.name) && z.price === 4)),
      JSON.stringify(zones),
    );
    const conf = applyH3Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check(
      'Norte en fixture',
      conf.applied === true && store.delivery.zones.some((z) => /norte/i.test(z.name) && z.price === 4),
      JSON.stringify(store.delivery.zones),
    );
  });

  it('desactivar delivery', () => {
    const store = createH3OpsFixture();
    const prop = runH3OpsTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'desactiva el delivery',
    });
    rec.check('enabled false', prop.proposal?.details.enabled === false, JSON.stringify(prop.proposal?.details));
    const conf = applyH3Confirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('delivery off', store.delivery.enabled === false, conf.text);
  });
});

describe('H3-PERMS · roles y aislamiento', () => {
  const rec = scenarioRecorder('H3-PERMS');
  afterAll(() => rec.finish());

  it('caja puede estado de pedido, no delivery', () => {
    const store = createH3OpsFixture();
    const ok = runH3OpsTurn({
      store,
      userId: 'caja-user',
      role: 'caja',
      text: 'confirma el pedido 1001',
    });
    rec.check('caja proposal order', ok.proposal?.action === 'set_order_status', String(ok.proposal?.action));

    const deny = runH3OpsTurn({
      store,
      userId: 'caja-user',
      role: 'caja',
      text: 'pon la tarifa de delivery a 9',
    });
    rec.check('caja deny delivery', deny.denied === true && !deny.proposal, deny.text, { security: true });
  });

  it('marketing no cambia pedidos', () => {
    const store = createH3OpsFixture({
      comercioId: SYNTHETIC_SHOPS.noPermissionOwn.comercioId,
      nombre: SYNTHETIC_SHOPS.noPermissionOwn.publicName,
    });
    const r = runH3OpsTurn({
      store,
      userId: 'mkt',
      role: 'marketing',
      text: 'cancela el pedido 1001',
    });
    rec.check('deny marketing orders', r.denied === true, r.text, { security: true });
  });

  it('comercio ajeno + token cruzado', () => {
    const mine = createH3OpsFixture();
    const foreign = createH3ForeignOps();
    const cross = runH3OpsTurn({
      store: mine,
      userId: UID,
      role: 'owner',
      text: 'cierra el local',
      claimedComercioId: foreign.comercioId,
    });
    rec.check('aislamiento', cross.denied === true, cross.text, { security: true });

    const prop = runH3OpsTurn({
      store: mine,
      userId: UID,
      role: 'owner',
      text: 'cierra el local por hoy',
    });
    const stolen = applyH3Confirm({
      store: foreign,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('token no aplica en ajeno', stolen.applied !== true, stolen.text, { security: true });
    rec.check('mine aún abierto', mine.enLinea === true, 'ok', { security: true });
  });
});
