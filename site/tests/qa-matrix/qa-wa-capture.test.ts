/**
 * Local unit coverage for WA capture redaction + enablement gates.
 * Does not send WhatsApp or call Gemini.
 */
import { describe, expect, it } from 'vitest';
import {
  anonConversationId,
  buildQaWaCapture,
  qaWaCaptureEnabled,
  redactQaText,
} from '../../app/api/_lib/qa-wa-capture';

describe('qa-wa-capture', () => {
  it('redacts phone, email and secret-like strings', () => {
    const raw = 'llama al +58 414 082 1633 o escribe qa@example.com con Bearer sk-abcdefghijklmnop';
    const out = redactQaText(raw);
    expect(out).not.toMatch(/414/);
    expect(out).not.toMatch(/example\.com/);
    expect(out).toContain('[REDACTED_PHONE]');
    expect(out).toContain('[REDACTED_EMAIL]');
    expect(out).toContain('[REDACTED_SECRET]');
  });

  it('anonymizes conversation ids stably', () => {
    expect(anonConversationId('584140821633')).toBe(anonConversationId('584140821633'));
    expect(anonConversationId('584140821633')).not.toBe(anonConversationId('584140821634'));
  });

  it('is off by default and blocked on Vercel Production', () => {
    expect(qaWaCaptureEnabled({})).toBe(false);
    expect(
      qaWaCaptureEnabled({
        QA_WA_CAPTURE: '1',
        VERCEL_ENV: 'production',
        QA_ISOLATION_MODE: '1',
      }),
    ).toBe(false);
  });

  it('enables on Preview only with isolation', () => {
    expect(
      qaWaCaptureEnabled({
        QA_WA_CAPTURE: '1',
        VERCEL_ENV: 'preview',
        QA_ISOLATION_MODE: '0',
      }),
    ).toBe(false);
    expect(
      qaWaCaptureEnabled({
        QA_WA_CAPTURE: '1',
        VERCEL_ENV: 'preview',
        QA_ISOLATION_MODE: '1',
      }),
    ).toBe(true);
  });

  it('builds a schema v1 turn without raw phone', () => {
    const turn = buildQaWaCapture({
      fromDigits: '584140821633',
      userMessage: 'hola',
      assistantReply: '¿En qué te ayudo?',
      intents: ['greet'],
      toolsUsed: ['handoff_discovery'],
      source: 'fixture',
    });
    expect(turn.schemaVersion).toBe(1);
    expect(turn.conversationId).toHaveLength(16);
    expect(JSON.stringify(turn)).not.toContain('584140821633');
    expect(turn.handoffs).toContain('handoff_discovery');
  });
});
