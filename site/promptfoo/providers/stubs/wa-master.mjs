/**
 * Stub provider — Stage B live wire pending authorization.
 * Offline path for WA turns: npm run qa:pf:sync-wa (providers/wa-capture.mjs).
 */
export default class WaMasterStubProvider {
  id() {
    return 'wa_master:stub';
  }
  async callApi() {
    return {
      output: JSON.stringify({
        assistant: 'wa_master',
        status: 'not_in_pilot',
        note: 'Stage B live provider pending. Use qa:pf:sync-wa for captured turns (0 Gemini).',
      }),
    };
  }
}
