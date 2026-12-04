/**
 * QA isolation — Trueno / real shops blocked; allowlist-only writes.
 */
import { afterAll, describe, it } from 'vitest';
import {
  assertQaCommerceWriteAllowed,
  getQaBlockedCommerceIds,
  isQaIsolationMode,
  QaCommerceWriteBlockedError,
} from '../../app/api/_lib/qa-isolation';
import { isChatbotOrdersBlocked } from '../../app/api/_lib/staging-guards';
import { scenarioRecorder } from './record';

const QA_SHOP = '09fb6dd4-e72f-4be7-822a-0972cc4e01e9';
const TRUENO = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const OTHER = '11111111-1111-4111-8111-111111111111';

describe('QA-ISOLATION', () => {
  const rec = scenarioRecorder('QA-ISOLATION');
  afterAll(() => rec.finish());

  it('off by default; Trueno always blocked when on; allowlist fail-closed', () => {
    rec.check('default off', isQaIsolationMode({}) === false, 'unset');

    const on = {
      QA_ISOLATION_MODE: '1',
      QA_ALLOWED_COMMERCE_IDS: QA_SHOP,
      QA_BLOCKED_COMMERCE_IDS: TRUENO,
    } as NodeJS.ProcessEnv;

    rec.check('on', isQaIsolationMode(on) === true, 'flag');
    rec.check(
      'trueno in blocked',
      getQaBlockedCommerceIds(on).has(TRUENO),
      'blocked set',
      { security: true },
    );

    let truenoBlocked = false;
    try {
      assertQaCommerceWriteAllowed(TRUENO, on);
    } catch (e) {
      truenoBlocked = e instanceof QaCommerceWriteBlockedError;
    }
    rec.check('trueno write deny', truenoBlocked, TRUENO, { security: true });

    let otherBlocked = false;
    try {
      assertQaCommerceWriteAllowed(OTHER, on);
    } catch (e) {
      otherBlocked = e instanceof QaCommerceWriteBlockedError;
    }
    rec.check('non-allowlisted deny', otherBlocked, OTHER, { security: true });

    let qaOk = true;
    try {
      assertQaCommerceWriteAllowed(QA_SHOP, on);
    } catch {
      qaOk = false;
    }
    rec.check('qa shop allowed', qaOk, QA_SHOP);

    const emptyAllow = { QA_ISOLATION_MODE: '1' } as NodeJS.ProcessEnv;
    let emptyDeny = false;
    try {
      assertQaCommerceWriteAllowed(QA_SHOP, emptyAllow);
    } catch (e) {
      emptyDeny = e instanceof QaCommerceWriteBlockedError;
    }
    rec.check('empty allowlist fail-closed', emptyDeny, 'deny-all', {
      security: true,
    });

    rec.check(
      'orders blocked under isolation',
      isChatbotOrdersBlocked(on) === true,
      'orders',
      { security: true },
    );
  });

  it('preview+staging activates isolation without QA_ISOLATION_MODE', () => {
    const env = {
      VERCEL_ENV: 'preview',
      CHATBOT_STAGING_MODE: '1',
      NODE_ENV: 'production',
      QA_ALLOWED_COMMERCE_IDS: QA_SHOP,
    } as NodeJS.ProcessEnv;
    rec.check(
      'preview staging → isolation',
      isQaIsolationMode(env) === true,
      'vercel preview',
      { security: true },
    );
  });
});
