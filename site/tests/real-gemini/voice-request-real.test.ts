/**
 * Voice notes, real model, bounded: Gemini TTS speaks a realistic WhatsApp voice note, the production
 * contract (transcribeVoiceRequest) transcribes it, and the brain answers it exactly as production does
 * today (router OFF, no compose). Each note is answered twice: with the full transcript (previous
 * behaviour) and with what the new contract sends (the grounded request, or the transcript).
 *
 * REAL_GEMINI=1 QA_GEMINI_VOICE=1 + site/.env.gemini-test.local. 2 calls per note (TTS + STT), 8 notes.
 * Results are read from the transcripts; nothing here marks anything as verified.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, vi } from 'vitest';

import { transcribeVoiceRequest } from '../../app/api/_lib/assistant-media';
import {
  createEmptyMemory,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
  type WaMasterMemory,
} from '../../app/api/wa-master/_lib';
import { createMemoryWaHandoffStore } from '../../app/api/_lib/wa-handoff';
import { synthesizeMasterVoiceNote } from '../../app/api/wa-master/_lib/voice';
import { loadQaDelivery, loadQaMenu, qaDiscovery } from '../fixtures/wa-qa-world';

vi.mock('../../app/api/_lib/geocode', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../app/api/_lib/geocode')>();
  const world = await import('../fixtures/wa-qa-world');
  return { ...actual, geocodeAddress: async (text: string) => world.qaGeocode(text) };
});

function loadLocalEnv() {
  const file = path.resolve(__dirname, '../../.env.gemini-test.local');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.trim().replace(/^"|"$/g, '');
  }
}
loadLocalEnv();
const ENABLED =
  process.env.REAL_GEMINI === '1' && process.env.QA_GEMINI_VOICE === '1' && Boolean((process.env.GEMINI_API_KEY || '').trim());

type Call = { purpose: string; model: string; status: number; ms: number; tokIn: number; tokOut: number };
const calls: Call[] = [];
const realFetch = globalThis.fetch;
if (ENABLED) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('generativelanguage.googleapis.com')) return realFetch(input, init);
    const model = /models\/([^:?/]+)/.exec(url)?.[1] ?? '?';
    const t0 = performance.now();
    const res = await realFetch(input, init);
    const ms = Math.round(performance.now() - t0);
    let u: { promptTokenCount?: number; candidatesTokenCount?: number } = {};
    try {
      u = ((await res.clone().json()) as { usageMetadata?: typeof u }).usageMetadata ?? {};
    } catch {
      /* ignore */
    }
    calls.push({ purpose: /tts/i.test(model) ? 'tts' : 'transcribe', model, status: res.status, ms, tokIn: u.promptTokenCount ?? 0, tokOut: u.candidatesTokenCount ?? 0 });
    return res;
  }) as typeof fetch;
}

function pcmToWav(pcm: Buffer, rate = 24000): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const OWNER = '584140821633';
const SHOP = { comercioId: 'c-qa-trueno', publicName: 'Pizzas El Trueno', slug: 'pizzas-el-trueno', whatsapp: OWNER, telefonos: null, supervisionWhatsapp: null };
const cfg = () =>
  loadWaMasterConfig({ PLATFORM_WA_MASTER: '1', PLATFORM_WA_MASTER_RECEPTIONIST: '1', PLATFORM_WA_MASTER_BRAIN: '1' } as unknown as NodeJS.ProcessEnv);

async function brain(text: string): Promise<string> {
  const memory: WaMasterMemory = createEmptyMemory(OWNER, Date.now(), 86_400_000);
  const r = await runWaMasterOrchestrator(
    { fromDigits: OWNER, text, messageId: `m_${Math.random().toString(36).slice(2)}`, nowMs: Date.UTC(2026, 10, 30, 12), identity: resolveWaMasterIdentity({ fromDigits: OWNER, catalog: [SHOP] }), memory },
    cfg(),
    { executeDiscovery: qaDiscovery, loadShopDelivery: loadQaDelivery, loadPublicMenu: loadQaMenu, handoffStore: createMemoryWaHandoffStore(), compose: async () => null },
  );
  return r.replies.join('\n').replace(/\s+/g, ' ').trim();
}

const NOTES: Array<{ id: string; expect: string; said: string }> = [
  { id: 'V1', expect: 'cambiar el precio de la margarita a 10', said: 'Hola buenas tardes, mira, eh, te escribo porque quería cambiar el precio de la pizza margarita, que ahora la quiero poner en diez dólares, porque todo ha subido, ¿me ayudas con eso?' },
  { id: 'V2', expect: 'consultar su propio horario', said: 'Hola, sí, buenas, mira una pregunta, eh, ¿qué horario tengo puesto en la página? Porque un cliente me dijo que aparecía cerrado y yo estoy abierto hasta las diez.' },
  { id: 'V3', expect: 'cuándo vence su plan', said: 'Buenas, mira, una consulta, eh, ¿cuándo se me vence el plan? Porque no me acuerdo cuándo pagué y no quiero que se me cierre el menú.' },
  { id: 'V4', expect: 'marcar la cuatro quesos como agotada', said: 'Hola, oye, mira, se me acabó el queso, entonces la pizza cuatro quesos no la tengo hoy, ¿la puedes marcar como agotada por favor?' },
  { id: 'V5', expect: 'registrar el menú de otra persona (otro número)', said: 'Epa, buenas, mira, este, tengo un amigo que tiene una hamburguesería y quiere registrar su menú también, ¿cómo hacemos para registrarlo? Él tiene otro número.' },
  { id: 'V6', expect: 'buscar hamburguesas con delivery en Los Palos Grandes', said: 'Hola, buenas noches, mira, ando con hambre y quería saber si hay algún sitio de hamburguesas por aquí cerca de Los Palos Grandes que haga delivery.' },
  { id: 'V7', expect: 'cambiar la tasa', said: 'Mira, eh, necesito actualizar la tasa del dólar, ponla en doscientos cuarenta y cinco bolívares que ya cambió hoy.' },
  { id: 'V8', expect: 'hablar con una persona', said: 'Mira, la verdad es que no me está funcionando bien esto y prefiero hablar con alguien, ¿me puedes pasar con una persona?' },
];

describe.skipIf(!ENABLED)('REAL Gemini — voice notes (TTS → contract → brain, router off)', () => {
  it('answers each voice note with the old and the new input', async () => {
    const rows: string[] = [];
    for (const n of NOTES) {
      const synth = await synthesizeMasterVoiceNote({ text: n.said });
      if (!synth) {
        rows.push(`## ${n.id} · TTS falló (sin audio)\n`);
        continue;
      }
      const wav = pcmToWav(Buffer.from(synth.base64, 'base64'));
      const voice = await transcribeVoiceRequest({ bytes: wav, mime: 'audio/wav' });
      if (!voice) {
        rows.push(`## ${n.id} · transcripción vacía\n`);
        continue;
      }
      const before = await brain(voice.transcript);
      const sent = voice.request ?? voice.transcript;
      const after = voice.request ? await brain(sent) : before;
      rows.push(
        [
          `## ${n.id} · se espera: ${n.expect}`,
          `- **Dijo:** ${n.said}`,
          `- **Transcripción:** ${voice.transcript}`,
          `- **Pedido validado:** ${voice.request ?? '(ninguno: se usa la transcripción)'}`,
          `- **Antes (transcripción completa):** ${before.slice(0, 260)}`,
          `- **Ahora (lo que se envía al cerebro):** ${after.slice(0, 260)}`,
          '',
        ].join('\n'),
      );
    }
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const dir = path.resolve(__dirname, '../../../docs/QA/runs', `qa-voice-real-${stamp}`);
    mkdirSync(dir, { recursive: true });
    const tokIn = calls.reduce((a, c) => a + c.tokIn, 0);
    const tokOut = calls.reduce((a, c) => a + c.tokOut, 0);
    const header = [
      `# Notas de voz · modelo real (router apagado, como producción) · ${stamp}`,
      '',
      `- Llamadas a Gemini: ${calls.length} (${calls.filter((c) => c.purpose === 'tts').length} TTS, ${calls.filter((c) => c.purpose === 'transcribe').length} transcripción)`,
      `- Errores HTTP: ${calls.filter((c) => c.status >= 400).length}`,
      `- Tokens: ${tokIn} entrada / ${tokOut} salida`,
      `- Latencia transcripción (ms): ${calls.filter((c) => c.purpose === 'transcribe').map((c) => c.ms).join(', ')}`,
      `- Modelos: ${[...new Set(calls.map((c) => c.model))].join(', ')}`,
      '- Veredicto: se lee en las conversaciones de abajo (no se marca nada como verificado).',
      '',
    ].join('\n');
    writeFileSync(path.join(dir, 'transcripts.md'), header + '\n' + rows.join('\n'), 'utf8');
    console.log(`\nREPORT ${path.join(dir, 'transcripts.md')}\n` + header + '\n' + rows.join('\n'));
  }, 300_000);
});
