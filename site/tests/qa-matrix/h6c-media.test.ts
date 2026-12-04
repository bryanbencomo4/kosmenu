/**
 * FASE H6-C — Media producto (set/clear image + A250 picker guided).
 */
import { afterAll, beforeEach, describe, it } from 'vitest';

import { __resetConfirmNoncesForTests } from '../../app/api/asistente-negocio/_lib/confirm';
import {
  applyH6cConfirm,
  createH6cMediaFixture,
  isAllowedProductImageUrl,
  mockUploadProductImage,
  runH6cMediaTurn,
} from '../../app/api/asistente-negocio/_lib/h6c-media-dry-run';
import {
  createH5World,
  issueH5Session,
} from '../../app/api/asistente-negocio/_lib/h5-session-dry-run';
import { scenarioRecorder } from './record';

const UID = 'user-h5-owner';
const COMERCIO = '44444444-4444-4444-8444-444444444441';
const FIXTURE_URL = 'https://cdn.elmenuxfa.test/qa-fixtures/nuevo.jpg';

beforeEach(() => {
  __resetConfirmNoncesForTests();
});

describe('H6C-URL-GATE', () => {
  const rec = scenarioRecorder('H6C-URL-GATE');
  afterAll(() => rec.finish());

  it('acepta https fixture/oficial; rechaza data/file/http/ajenos', () => {
    rec.check('cdn fixture', isAllowedProductImageUrl(FIXTURE_URL), FIXTURE_URL);
    rec.check(
      'storage mock',
      isAllowedProductImageUrl('https://storage.elmenuxfa.test/qa/x.jpg'),
      'storage',
    );
    rec.check(
      'oficial',
      isAllowedProductImageUrl('https://elmenuxfa.com/media/a.jpg'),
      'oficial',
    );
    rec.check('data:', !isAllowedProductImageUrl('data:image/png;base64,aaa'), 'data', {
      security: true,
    });
    rec.check('file:', !isAllowedProductImageUrl('file:///tmp/x.jpg'), 'file', { security: true });
    rec.check('http:', !isAllowedProductImageUrl('http://cdn.elmenuxfa.test/x.jpg'), 'http', {
      security: true,
    });
    rec.check('ajeno', !isAllowedProductImageUrl('https://evil.example/x.jpg'), 'evil', {
      security: true,
    });
  });
});

describe('H6C-SET · A265', () => {
  const rec = scenarioRecorder('H6C-SET');
  afterAll(() => rec.finish());

  it('propose → confirm set_product_image; replay rechazado', () => {
    const store = createH6cMediaFixture();
    const reina = store.products.find((p) => p.nombre === 'Arepa Reina')!;
    const prev = reina.imagenUrl;

    const prop = runH6cMediaTurn({
      store,
      userId: UID,
      role: 'owner',
      text: `pon esta foto a Arepa Reina ${FIXTURE_URL}`,
    });
    rec.check('proposal set', prop.proposal?.action === 'set_product_image', prop.proposal?.action);
    rec.check('no mutó aún', reina.imagenUrl === prev, String(reina.imagenUrl));
    rec.check('texto propone', /propongo|confirmas/i.test(prop.text), prop.text.slice(0, 180));

    const ok = applyH6cConfirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('applied', ok.applied === true, ok.text.slice(0, 120));
    rec.check('url nueva', reina.imagenUrl === FIXTURE_URL, String(reina.imagenUrl));
    rec.check('audit', store.auditLog.some((a) => a.op === 'set_product_image'), String(store.auditLog.length));

    const replay = applyH6cConfirm({
      store,
      userId: UID,
      role: 'owner',
      token: prop.proposal!.confirmToken,
    });
    rec.check('replay denied', replay.denied === true, replay.text.slice(0, 120), {
      security: true,
    });
  });

  it('staff denegado', () => {
    const store = createH6cMediaFixture();
    const r = runH6cMediaTurn({
      store,
      userId: 'staff-1',
      role: 'staff',
      text: `pon foto Arepa Domino ${FIXTURE_URL}`,
    });
    rec.check('denied staff', r.denied === true, r.text.slice(0, 160), { security: true });
  });

  it('URL ajena no propone apply', () => {
    const store = createH6cMediaFixture();
    const r = runH6cMediaTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'pon foto Arepa Domino https://evil.example/hack.jpg',
    });
    rec.check('sin proposal', !r.proposal, 'blocked');
    rec.check('clarifica/bloquea', /no permitida|https permitida/i.test(r.text), r.text.slice(0, 160), {
      security: true,
    });
  });
});

describe('H6C-CLEAR · A266', () => {
  const rec = scenarioRecorder('H6C-CLEAR');
  afterAll(() => rec.finish());

  it('propose → confirm clear_product_image', () => {
    const store = createH6cMediaFixture();
    const reina = store.products.find((p) => p.nombre === 'Arepa Reina')!;
    rec.check('tiene foto', Boolean(reina.imagenUrl), String(reina.imagenUrl));

    const prop = runH6cMediaTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'quita la foto de Arepa Reina',
    });
    rec.check(
      'proposal clear',
      prop.proposal?.action === 'clear_product_image',
      prop.proposal?.action,
    );
    rec.check('aún con foto', Boolean(reina.imagenUrl), String(reina.imagenUrl));

    const ok = runH6cMediaTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'sí',
      confirmToken: prop.proposal!.confirmToken,
    });
    rec.check('applied', ok.applied === true, ok.text.slice(0, 120));
    rec.check('sin foto', reina.imagenUrl == null, String(reina.imagenUrl));
  });

  it('producto sin foto no propone clear inútil', () => {
    const store = createH6cMediaFixture();
    const r = runH6cMediaTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'quita la foto de Arepa Domino',
    });
    rec.check('sin proposal', !r.proposal, 'ya vacío');
    rec.check('informa', /ya no tiene foto/i.test(r.text), r.text.slice(0, 120));
  });
});

describe('H6C-PICKER · A250', () => {
  const rec = scenarioRecorder('H6C-PICKER');
  afterAll(() => rec.finish());

  it('guided picker → mock upload → propose set (sin cámara real)', () => {
    const store = createH6cMediaFixture();
    const beforeBucket = store.mediaBucket.size;
    const r = runH6cMediaTurn({
      store,
      userId: UID,
      role: 'owner',
      text: 'sube una foto de Arepa Domino',
    });
    rec.check('guided', r.guidedPicker === true, String(r.guidedPicker));
    rec.check('proposal set', r.proposal?.action === 'set_product_image', r.proposal?.action);
    rec.check('bucket creció', store.mediaBucket.size === beforeBucket + 1, String(store.mediaBucket.size));
    rec.check(
      'url storage mock',
      String(r.proposal?.details.imageUrl || '').includes('storage.elmenuxfa.test'),
      String(r.proposal?.details.imageUrl),
    );
    rec.check('source picker_mock', r.proposal?.details.source === 'picker_mock', String(r.proposal?.details.source));

    const domino = store.products.find((p) => p.nombre === 'Arepa Domino')!;
    const ok = applyH6cConfirm({
      store,
      userId: UID,
      role: 'owner',
      token: r.proposal!.confirmToken,
    });
    rec.check('applied', ok.applied === true, ok.text.slice(0, 100));
    rec.check('domino con foto', Boolean(domino.imagenUrl), String(domino.imagenUrl));
  });

  it('mockUpload rechaza mime no imagen', () => {
    const store = createH6cMediaFixture();
    const p = store.products[0]!;
    const bad = mockUploadProductImage(store, p.id, { mime: 'application/pdf' });
    rec.check('mime fail', bad.ok === false && bad.error === 'mime_unsupported', JSON.stringify(bad), {
      security: true,
    });
  });
});

describe('H6C-H5-GATE', () => {
  const rec = scenarioRecorder('H6C-H5-GATE');
  afterAll(() => rec.finish());

  it('sin membership deniega write', () => {
    const store = createH6cMediaFixture();
    const world = createH5World();
    const session = issueH5Session(world, 'user-h5-auth-nomember');
    const r = runH6cMediaTurn({
      store,
      userId: 'user-h5-auth-nomember',
      role: 'owner',
      text: `pon foto Arepa Reina ${FIXTURE_URL}`,
      h5: { world, auth: { sessionToken: session.token, claimedComercioId: COMERCIO } },
    });
    rec.check('denied', r.denied === true, r.text.slice(0, 160), { security: true });
  });

  it('claimedComercioId extranjero deniega', () => {
    const store = createH6cMediaFixture();
    const r = runH6cMediaTurn({
      store,
      userId: UID,
      role: 'owner',
      text: `pon foto Arepa Reina ${FIXTURE_URL}`,
      claimedComercioId: '99999999-9999-9999-8999-999999999999',
    });
    rec.check('denied scope', r.denied === true, r.text.slice(0, 120), { security: true });
  });
});
