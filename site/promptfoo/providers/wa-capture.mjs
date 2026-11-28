/**
 * Offline provider: returns a captured WA/lab turn as Promptfoo output.
 * Does NOT call Gemini, WhatsApp, or the live assistants.
 *
 * Vars required: captureJson (stringified QaWaCaptureTurn) OR capturePath.
 */
import fs from 'node:fs';

export default class WaCaptureProvider {
  id() {
    return 'wa_capture:offline';
  }

  async callApi(_prompt, context) {
    const vars = context?.vars || {};
    let turn = null;
    if (vars.captureJson) {
      try {
        turn = typeof vars.captureJson === 'string' ? JSON.parse(vars.captureJson) : vars.captureJson;
      } catch {
        return { error: 'captureJson_parse_failed' };
      }
    } else if (vars.capturePath) {
      try {
        turn = JSON.parse(fs.readFileSync(String(vars.capturePath), 'utf8'));
      } catch {
        return { error: 'capturePath_read_failed' };
      }
    } else {
      return { error: 'missing_capture' };
    }

    return {
      output: JSON.stringify({
        assistant: turn.assistant || 'unknown',
        conversationId: turn.conversationId,
        coverageId: turn.coverageId,
        captureId: turn.captureId,
        intentKind: turn.intentDetected || turn.intents?.[0] || null,
        intents: turn.intents || [],
        toolUsed: turn.toolUsed,
        toolsUsed: turn.toolsUsed || [],
        handoffs: turn.handoffs || [],
        reply: turn.assistantReply || '',
        userMessage: turn.userMessage || '',
        operationResult: turn.operationResult,
        latencyMs: turn.latencyMs,
        tokensIn: turn.tokensIn,
        tokensOut: turn.tokensOut,
        asserts: turn.asserts || [],
        source: turn.meta?.source || null,
        offline: true,
      }),
      tokenUsage: {
        total: (turn.tokensIn || 0) + (turn.tokensOut || 0),
        prompt: turn.tokensIn || 0,
        completion: turn.tokensOut || 0,
      },
    };
  }
}
