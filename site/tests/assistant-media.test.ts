import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  analyzeImage,
  classifyMediaMime,
  groundedVoiceRequest,
  transcribeAudio,
  transcribeVoiceRequest,
} from '../app/api/_lib/assistant-media';
import { normalizeWaInboundPayload } from '../app/api/wa-entry/_lib/contract';

const env = { GEMINI_API_KEY: 'test-key' } as unknown as NodeJS.ProcessEnv;

function mockGemini(text: string, ok = true) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok,
      json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
    })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('assistant media', () => {
  it('classifies mime types', () => {
    expect(classifyMediaMime('audio/webm;codecs=opus')).toBe('audio');
    expect(classifyMediaMime('audio/ogg; codecs=opus')).toBe('audio');
    expect(classifyMediaMime('image/jpeg')).toBe('image');
    expect(classifyMediaMime('application/pdf')).toBeNull();
  });

  it('transcribes audio and drops inaudible', async () => {
    mockGemini('  “quiero cambiar la tasa del peso a 5000”  ');
    await expect(transcribeAudio({ bytes: Buffer.alloc(500), mime: 'audio/webm', env })).resolves.toBe(
      'quiero cambiar la tasa del peso a 5000',
    );
    mockGemini('[inaudible]');
    await expect(transcribeAudio({ bytes: Buffer.alloc(500), mime: 'audio/webm', env })).resolves.toBeNull();
  });

  it('voice note: returns the verbatim transcript and the condensed request when it is grounded', async () => {
    mockGemini(
      JSON.stringify({
        transcripcion:
          'Hola, oye, mira, se me acabó el queso, entonces la pizza cuatro quesos no la tengo hoy, ¿la puedes marcar como agotada por favor?',
        pedido: 'Marca la pizza cuatro quesos como agotada.',
      }),
    );
    const out = await transcribeVoiceRequest({ bytes: Buffer.alloc(500), mime: 'audio/ogg', env });
    expect(out?.transcript).toMatch(/se me acabó el queso/);
    expect(out?.request).toBe('Marca la pizza cuatro quesos como agotada.');
  });

  it('voice note: an ungrounded request is dropped (the transcript is used, as before)', async () => {
    mockGemini(
      JSON.stringify({
        transcripcion: 'Quería saber cuándo se me vence el plan, que no me acuerdo cuándo pagué.',
        pedido: 'Renueva mi plan anual con Zelle.',
      }),
    );
    const out = await transcribeVoiceRequest({ bytes: Buffer.alloc(500), mime: 'audio/ogg', env });
    expect(out?.transcript).toMatch(/cuándo se me vence el plan/);
    expect(out?.request).toBeNull();
  });

  it('voice note: inaudible and non-JSON answers keep the old behaviour', async () => {
    mockGemini(JSON.stringify({ transcripcion: '[inaudible]', pedido: '' }));
    await expect(transcribeVoiceRequest({ bytes: Buffer.alloc(500), mime: 'audio/ogg', env })).resolves.toBeNull();
    mockGemini('quiero ver mi menú');
    await expect(transcribeVoiceRequest({ bytes: Buffer.alloc(500), mime: 'audio/ogg', env })).resolves.toEqual({
      transcript: 'quiero ver mi menú',
      request: null,
    });
  });

  it('grounding: every number in the request must have been said (digits or words)', () => {
    const said = 'Mira, quiero poner la margarita en diez dólares y la pepperoni en veinte y cinco.';
    expect(groundedVoiceRequest(said, 'Cambia la margarita a 10 dólares y la pepperoni a 25.')).not.toBeNull();
    expect(groundedVoiceRequest(said, 'Cambia la margarita a 12 dólares.')).toBeNull();
    expect(groundedVoiceRequest('cambia la tasa a 245', 'Cambia la tasa a 245 bolívares.')).not.toBeNull();
  });

  it('grounding: most meaningful words must come from the transcript', () => {
    const said = 'Hola buenas, mira, ¿qué horario tengo puesto en la página? Porque un cliente me dijo que aparecía cerrado.';
    expect(groundedVoiceRequest(said, '¿Qué horario tengo puesto en la página?')).not.toBeNull();
    expect(groundedVoiceRequest(said, 'Elimina todos mis productos del catálogo.')).toBeNull();
    expect(groundedVoiceRequest(said, '')).toBeNull();
  });

  it('parses image analysis JSON (also inside code fences)', async () => {
    mockGemini(
      '```json\n{"tipo":"Plato","resumen":"Una pizza margarita","texto":"","busqueda":"pizza"}\n```',
    );
    const out = await analyzeImage({ bytes: Buffer.alloc(500), mime: 'image/jpeg', audience: 'discovery', env });
    expect(out).toMatchObject({ tipo: 'plato', resumen: 'Una pizza margarita', texto: '', busqueda: 'pizza' });
  });

  it('reads payment-receipt fields', async () => {
    mockGemini(
      '{"tipo":"comprobante","resumen":"Pago móvil","texto":"Bs 1.500","busqueda":"","monto":"1.500 Bs","referencia":"123456","banco":"Banesco","fecha":"26/11/2026"}',
    );
    const out = await analyzeImage({ bytes: Buffer.alloc(500), mime: 'image/jpeg', audience: 'whatsapp', env });
    expect(out).toMatchObject({ tipo: 'comprobante', monto: '1.500 Bs', referencia: '123456', banco: 'Banesco' });
  });

  it('fails soft when Gemini errors', async () => {
    mockGemini('', false);
    await expect(
      analyzeImage({ bytes: Buffer.alloc(500), mime: 'image/png', audience: 'business', env }),
    ).resolves.toBeNull();
  });
});

describe('wasender inbound media', () => {
  it('exposes audio messages as media with empty text', () => {
    const ev = normalizeWaInboundPayload({
      event: 'messages.received',
      sessionId: 's1',
      data: {
        messages: {
          key: { id: 'ABC', remoteJid: '584140821633@s.whatsapp.net', fromMe: false },
          message: { audioMessage: { url: 'https://mmg.whatsapp.net/x', mimetype: 'audio/ogg; codecs=opus', mediaKey: 'k' } },
        },
      },
    });
    expect(ev?.text).toBe('');
    expect(ev?.media?.kind).toBe('audio');
  });

  it('exposes PDF documents and videos (with caption) as media', () => {
    const wrap = (message: Record<string, unknown>) =>
      normalizeWaInboundPayload({
        event: 'messages.received',
        sessionId: 's1',
        data: { messages: { key: { id: 'DOC1', remoteJid: '584140821633@s.whatsapp.net', fromMe: false }, message } },
      });
    const doc = wrap({ documentMessage: { url: 'https://mmg.whatsapp.net/d', mimetype: 'application/pdf', mediaKey: 'k', caption: 'mi pago' } });
    expect(doc?.media?.kind).toBe('document');
    expect(doc?.text).toBe('mi pago');
    const vid = wrap({ videoMessage: { url: 'https://mmg.whatsapp.net/v', mimetype: 'video/mp4', mediaKey: 'k' } });
    expect(vid?.media?.kind).toBe('video');
  });

  it('keeps the caption of a photo as text', () => {
    const ev = normalizeWaInboundPayload({
      event: 'messages.received',
      sessionId: 's1',
      data: {
        messages: {
          key: { id: 'DEF', remoteJid: '584140821633@s.whatsapp.net', fromMe: false },
          message: { imageMessage: { mimetype: 'image/jpeg', caption: 'busco esto' } },
        },
      },
    });
    expect(ev?.text).toBe('busco esto');
    expect(ev?.media?.kind).toBe('image');
  });
});
