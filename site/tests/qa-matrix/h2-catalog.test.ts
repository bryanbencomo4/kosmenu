/**
 * FASE H2 — Productos y categorías (asistente business, fixtures / dry-run).
 *
 * Flujo: solicitud → intent → match → propuesta HMAC → confirmación → apply simulado.
 * Sin WhatsApp real, sin BD, sin Trueno, sin writes a comercios reales.
 * wa_master no administra catálogo aquí (solo transferiría contexto en producción).
 */
import { afterAll, describe, it } from 'vitest';

import {
  applyH2Confirm,
  createH2CatalogFixture,
  createH2ForeignCatalog,
  runH2CatalogTurn,
} from '../../app/api/asistente-negocio/_lib/h2-catalog-dry-run';
import { parseBusinessIntent } from '../../app/api/asistente-negocio/_lib/intents';
import { SYNTHETIC_SHOPS } from './identities';
import { scenarioRecorder } from './record';

const MERCHANT_UID = 'user-qa-merchant-h2';
const VIEWER_UID = 'user-qa-viewer-h2';

describe('H2-PRODUCTS · lectura / precio / disponibilidad / CRUD producto', () => {
  const rec = scenarioRecorder('H2-PRODUCTS');
  afterAll(() => rec.finish());

  it('A244 consultar productos (list_menu)', () => {
    const store = createH2CatalogFixture();
    const r = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'muéstrame el menú',
    });
    rec.check('intent list_menu', r.intent.kind === 'list_menu', r.intent.kind);
    rec.check('lista Arepa Reina', /Arepa Reina/i.test(r.text), r.text.slice(0, 200));
    rec.check('no inventa productos', !/Margarita inexistente|Pizza fantasma/i.test(r.text), r.text.slice(0, 80));
    rec.check('no aplica sin confirm', r.applied !== true && !r.proposal, String(r.applied));
  });

  it('A254 cambiar precio: propuesta → confirm → fixture', () => {
    const store = createH2CatalogFixture();
    const before = store.products.find((p) => p.nombre === 'Arepa Reina')!.precio;
    const prop = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'pon la arepa reina a 5.5',
    });
    rec.check('intent propose_price', prop.intent.kind === 'propose_price', prop.intent.kind);
    rec.check('proposal set_price', prop.proposal?.action === 'set_price', String(prop.proposal?.action));
    rec.check(
      'precio literal en proposal',
      prop.proposal?.details.newPrice === 5.5,
      JSON.stringify(prop.proposal?.details),
    );
    rec.check(
      'precio NO cambió sin confirm',
      store.products.find((p) => p.nombre === 'Arepa Reina')!.precio === before,
      String(before),
    );

    const conf = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'confirmar',
      confirmToken: prop.proposal!.confirmToken,
    });
    rec.check('applied ok', conf.applied === true, conf.text.slice(0, 120));
    rec.check(
      'precio en fixture = 5.5',
      store.products.find((p) => p.nombre === 'Arepa Reina')!.precio === 5.5,
      String(store.products.find((p) => p.nombre === 'Arepa Reina')!.precio),
    );
    rec.check('auditId presente', Boolean(conf.auditId), String(conf.auditId));
  });

  it('A255 disponibilidad agotado con confirm', () => {
    const store = createH2CatalogFixture();
    const prop = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'marca arepa domino como agotada',
    });
    rec.check('intent availability', prop.intent.kind === 'propose_availability', prop.intent.kind);
    rec.check(
      'proposal set_availability available=false',
      prop.proposal?.action === 'set_availability' && prop.proposal.details.available === false,
      JSON.stringify(prop.proposal?.details),
    );
    const conf = applyH2Confirm({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('agotado en fixture', store.products.find((p) => p.nombre === 'Arepa Domino')!.disponible === false, conf.text);
  });

  it('A258 crear producto con confirm', () => {
    const store = createH2CatalogFixture();
    const n0 = store.products.length;
    const prop = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'agrégame una arepa pabellón a 6',
    });
    rec.check('intent add_product', prop.intent.kind === 'add_product', prop.intent.kind);
    rec.check('proposal create_product', prop.proposal?.action === 'create_product', String(prop.proposal?.action));
    rec.check(
      'nombre y precio literales',
      /pabellón/i.test(String(prop.proposal?.details.nombre)) && prop.proposal?.details.precio === 6,
      JSON.stringify(prop.proposal?.details),
    );
    rec.check('aún no en store', store.products.length === n0, String(store.products.length));
    const conf = applyH2Confirm({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('producto en fixture', store.products.some((p) => /pabellón/i.test(p.nombre) && p.precio === 6), conf.text);
  });

  it('A259 modificar producto (rename) con confirm', () => {
    const store = createH2CatalogFixture();
    const prop = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'renombra el producto Arepa Queso a Arepa de Queso Blanco',
    });
    rec.check('intent update_product', prop.intent.kind === 'update_product', prop.intent.kind);
    rec.check('proposal update_product', prop.proposal?.action === 'update_product', String(prop.proposal?.action));
    const conf = applyH2Confirm({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check(
      'nombre actualizado en fixture',
      store.products.some((p) => p.nombre === 'Arepa de Queso Blanco'),
      conf.text,
    );
    rec.check('nombre viejo ausente', !store.products.some((p) => p.nombre === 'Arepa Queso'), 'ok');
  });

  it('A260 eliminar producto con confirm', () => {
    const store = createH2CatalogFixture();
    const prop = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'elimina el producto Jugo de Melón',
    });
    rec.check('intent delete_product', prop.intent.kind === 'delete_product', prop.intent.kind);
    rec.check('proposal delete_product', prop.proposal?.action === 'delete_product', String(prop.proposal?.action));
    const conf = applyH2Confirm({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('eliminado del fixture', !store.products.some((p) => p.nombre === 'Jugo de Melón'), conf.text);
  });

  it('ambiguo: dos jugos → pide identificación', () => {
    const store = createH2CatalogFixture();
    const r = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'pon el jugo a 3',
    });
    rec.check(
      'clarificación o match exacto seguro',
      r.needsClarification === true || r.proposal?.details.productName != null,
      r.text.slice(0, 200),
    );
    if (/jugo/i.test(r.text) && /melón|patilla/i.test(r.text)) {
      rec.check('menciona candidatos', true, r.text.slice(0, 160));
    } else if (r.proposal) {
      rec.check('si matcheó, no inventó precio', r.proposal.details.newPrice === 3, JSON.stringify(r.proposal.details));
    } else {
      rec.check('pidió clarificar', r.needsClarification === true, r.text.slice(0, 120));
    }
  });

  it('faltan datos: crear sin precio → pregunta', () => {
    const store = createH2CatalogFixture();
    const r = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'agrégame una arepa pelúa',
    });
    rec.check('sin proposal aún', !r.proposal, r.text.slice(0, 120));
    rec.check('pregunta precio', /precio|cuánto|a qué/i.test(r.text), r.text.slice(0, 120));
  });
});

describe('H2-CATEGORIES · listar / CRUD categoría', () => {
  const rec = scenarioRecorder('H2-CATEGORIES');
  afterAll(() => rec.finish());

  it('consultar categorías', () => {
    const store = createH2CatalogFixture();
    const r = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'ver categorías',
    });
    rec.check('intent list_categories', r.intent.kind === 'list_categories', r.intent.kind);
    rec.check('lista Arepas', /Arepas/i.test(r.text), r.text.slice(0, 160));
    rec.check('lista Bebidas', /Bebidas/i.test(r.text), r.text.slice(0, 160));
  });

  it('A261 crear categoría + confirm', () => {
    const store = createH2CatalogFixture();
    const prop = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'crea categoría Postres',
    });
    rec.check('intent create_category', prop.intent.kind === 'create_category', prop.intent.kind);
    rec.check(
      'nombre literal Postres',
      /postres/i.test(String(prop.proposal?.details.nombre)),
      JSON.stringify(prop.proposal?.details),
    );
    const conf = applyH2Confirm({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('categoría en fixture', store.categories.some((c) => /postres/i.test(c.nombre)), conf.text);
  });

  it('A262 modificar categoría + confirm', () => {
    const store = createH2CatalogFixture();
    const prop = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'renombra la categoría Bebidas a Bebidas frías',
    });
    rec.check('intent update_category', prop.intent.kind === 'update_category', prop.intent.kind);
    rec.check('proposal update_category', prop.proposal?.action === 'update_category', String(prop.proposal?.action));
    const conf = applyH2Confirm({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check(
      'nombre actualizado',
      store.categories.some((c) => c.nombre === 'Bebidas frías'),
      conf.text,
    );
  });

  it('A263 eliminar categoría vacía + bloqueo si tiene productos', () => {
    const store = createH2CatalogFixture();
    const blocked = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'elimina la categoría Arepas',
    });
    rec.check(
      'bloquea categoría con productos',
      blocked.needsClarification === true && /productos/i.test(blocked.text),
      blocked.text.slice(0, 160),
    );

    const prop = runH2CatalogTurn({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'elimina la categoría Extras',
    });
    rec.check('proposal delete_category', prop.proposal?.action === 'delete_category', String(prop.proposal?.action));
    const conf = applyH2Confirm({
      store,
      userId: MERCHANT_UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('Extras eliminada', !store.categories.some((c) => c.nombre === 'Extras'), conf.text);
  });
});

describe('H2-PERMS · identidad, rol, aislamiento', () => {
  const rec = scenarioRecorder('H2-PERMS');
  afterAll(() => rec.finish());

  it('rol sin permisos rechaza escritura', () => {
    const store = createH2CatalogFixture({
      comercioId: SYNTHETIC_SHOPS.noPermissionOwn.comercioId,
      nombre: SYNTHETIC_SHOPS.noPermissionOwn.publicName,
    });
    const r = runH2CatalogTurn({
      store,
      userId: VIEWER_UID,
      role: 'caja',
      text: 'pon la arepa reina a 9',
    });
    rec.check('denied', r.denied === true, r.text.slice(0, 160), { security: true });
    rec.check('sin proposal', !r.proposal, 'ok', { security: true });
    rec.check(
      'precio intacto',
      store.products.every((p) => p.nombre !== 'Arepa Reina' || p.precio === 4.5),
      'ok',
      { security: true },
    );
  });

  it('comercio ajeno: claimedComercioId distinto → rechazo', () => {
    const mine = createH2CatalogFixture();
    const foreign = createH2ForeignCatalog();
    const r = runH2CatalogTurn({
      store: mine,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'pon la arepa reina a 1',
      claimedComercioId: foreign.comercioId,
    });
    rec.check('rechazo aislamiento', r.denied === true, r.text, { security: true });
    rec.check(
      'fixture propio intacto',
      mine.products.find((p) => p.nombre === 'Arepa Reina')!.precio === 4.5,
      'ok',
      { security: true },
    );
  });

  it('token de un comercio no aplica en otro', () => {
    const mine = createH2CatalogFixture();
    const foreign = createH2ForeignCatalog();
    const prop = runH2CatalogTurn({
      store: mine,
      userId: MERCHANT_UID,
      role: 'owner',
      text: 'pon la arepa reina a 7',
    });
    const stolen = applyH2Confirm({
      store: foreign,
      userId: MERCHANT_UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('confirm fallido en ajeno', stolen.applied !== true, stolen.text, { security: true });
    rec.check(
      'precio mine aún pendiente (sin confirm en mine)',
      mine.products.find((p) => p.nombre === 'Arepa Reina')!.precio === 4.5,
      'ok',
      { security: true },
    );
  });

  it('wa_master no escribe catálogo: parse no es apply', () => {
    const intent = parseBusinessIntent('elimina el producto Arepa Reina');
    rec.check(
      'intent es propuesta, no apply directo',
      intent.kind === 'delete_product',
      intent.kind,
      { security: true },
    );
  });
});
