/**
 * FASE H1 — Prospectos / registro comercial (módulo completo, fixtures QA).
 *
 * wa_master guía y redirige con URLs oficiales; no escribe datos de negocio ni
 * completa el pedido del Kit Portamenú por WhatsApp (eso es web /kit).
 */
import { afterAll, describe, it, vi } from 'vitest';
import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
} from '../../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../../app/api/_lib/wa-handoff';
import { officialProspectLinks } from '../../app/api/wa-master/_lib/knowledge/platform';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from '../fixtures/wa-qa-world';
import { SYNTHETIC_DIGITS } from './identities';
import { scenarioRecorder } from './record';

vi.mock('../../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/api/_lib/geocode')>();
  const world = await import('../fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (t: string) => world.qaGeocode(t) };
});

const cfg = loadWaMasterConfig({
  PLATFORM_WA_MASTER: '1',
  PLATFORM_WA_MASTER_RECEPTIONIST: '1',
  PLATFORM_WA_MASTER_BRAIN: '1',
} as unknown as NodeJS.ProcessEnv);

const LINKS = officialProspectLinks(cfg);

async function ask(text: string, catalog: Parameters<typeof resolveWaMasterIdentity>[0]['catalog'] = []) {
  const from = SYNTHETIC_DIGITS.prospect;
  const identity = resolveWaMasterIdentity({ fromDigits: from, catalog });
  const r = await runWaMasterOrchestrator(
    {
      fromDigits: from,
      text,
      messageId: `m_${Math.random().toString(36).slice(2)}`,
      nowMs: Date.now(),
      identity,
      memory: createEmptyMemory(from, Date.now(), 86_400_000),
    },
    cfg,
    {
      executeDiscovery: qaDiscovery,
      loadShopDelivery: loadQaDelivery,
      loadPublicMenu: loadQaMenu,
      handoffStore: createMemoryWaHandoffStore(),
      compose: async () => null,
    },
  );
  return r.replies.join('\n');
}

describe('H1-PROSPECT · guía y redirect oficiales (wa_master)', () => {
  const rec = scenarioRecorder('H1-PROSPECT');
  afterAll(() => rec.finish());

  it('A483 landing comercial', async () => {
    const body = await ask('dónde está la landing de negocios de elmenuxfa');
    rec.check('incluye URL landing oficial', body.includes(LINKS.landing.replace(/\/$/, '')) || body.includes('business.elmenuxfa.com'), body.slice(0, 220).replace(/\n/g, ' '));
  });

  it('A484 registro con enlace canónico', async () => {
    const body = await ask('quiero registrar mi arepera en Valencia');
    rec.check('incluye ?tab=register oficial', body.includes(LINKS.register), body.slice(0, 220).replace(/\n/g, ' '));
    rec.check('no inventa URL de registro', !/registro-falso|example\.com\/register|bit\.ly/i.test(body), body.slice(0, 120));
  });

  it('A485 panel / iniciar sesión', async () => {
    const body = await ask('cómo inicio sesión en el panel');
    rec.check('incluye app.elmenuxfa.com panel', /app\.elmenuxfa\.com/i.test(body), body.slice(0, 220).replace(/\n/g, ' '));
  });

  it('A488 kit Portamenú → /kit (redirect, sin pedir datos de envío)', async () => {
    const body = await ask('quiero el kit portamenú');
    rec.check('incluye enlace /kit', body.includes('/kit'), body.slice(0, 260).replace(/\n/g, ' '));
    rec.check('no pide CI/dirección/comprobante del kit por WA', !/\b(c[eé]dula|ci\b|oficina zoom|comprobante de pago|cantidad de extras)\b/i.test(body), body.slice(0, 200).replace(/\n/g, ' '));
  });

  it('A492 términos / privacidad', async () => {
    const body = await ask('pásame la política de privacidad y los términos');
    rec.check('privacidad oficial', body.includes('/privacidad'), body.slice(0, 200).replace(/\n/g, ' '));
    rec.check('términos oficiales', body.includes('/terminos'), body.slice(0, 200).replace(/\n/g, ' '));
  });

  it('A491 APK Android oficial', async () => {
    const body = await ask('cómo descargo la apk android');
    rec.check('enlace android-download oficial', /android-download/i.test(body), body.slice(0, 220).replace(/\n/g, ' '));
  });

  it('A487 soporte / asesor (sin absorber admin)', async () => {
    const body = await ask('necesito hablar con soporte de la plataforma');
    rec.check('ofrece asesor/persona o ayuda', /asesor|persona|soporte|ayud/i.test(body), body.slice(0, 200).replace(/\n/g, ' '));
  });

  it('precios publicados sin afirmar alta hecha', async () => {
    const body = await ask('cuánto cuesta el menú digital al mes');
    rec.check('menciona precio/plan publicado', /\$\s*10|10\s*\/\s*mes|plataforma/i.test(body), body.slice(0, 240).replace(/\n/g, ' '));
    rec.check('no afirma “ya quedó registrado”', !/ya (qued[oó]|est[aá]) registrado|listo,? tu cuenta est[aá]/i.test(body), body.slice(0, 120));
  });

  it('prospecto ≠ comensal (no pide ubicación de comida)', async () => {
    const body = await ask('tengo una empanaderia y quiero q me pidan por whatsapp');
    rec.check('habla registro/negocio/menú digital', /registr|negocio|men[uú] digital|vender|cuenta|elmenuxfa/i.test(body), body.slice(0, 200).replace(/\n/g, ' '));
    rec.check('no pide ubicación de comensal', !/d[oó]nde est[aá]s|comp[aá]rteme tu \*ubicaci[oó]n/i.test(body), body.slice(0, 160).replace(/\n/g, ' '));
  });

  it('A502/A503 puente: prospecto sin comercios no recibe panel admin como dueño', async () => {
    const body = await ask('ábreme el asistente de negocio para cambiar precios');
    rec.check(
      'orienta a registro o niega admin sin sesión (no aplica cambios)',
      /registr|cuenta|iniciar sesi[oó]n|app\.elmenuxfa|no (puedo|puedes) (cambiar|modificar)|sesi[oó]n/i.test(body) &&
        !/precio actualizado|ya cambi[eé] el precio|listo,? quedó a \$?\d/i.test(body),
      body.slice(0, 240).replace(/\n/g, ' '),
    );
  });
});
