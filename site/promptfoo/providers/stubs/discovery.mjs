/**
 * Stub provider — Stage B live wire pending authorization.
 * Offline path: npm run qa:pf:sync-wa with assistant=discovery captures.
 */
export default class DiscoveryStubProvider {
  id() {
    return 'discovery:stub';
  }
  async callApi() {
    return {
      output: JSON.stringify({
        assistant: 'discovery',
        status: 'not_in_pilot',
        note: 'Stage B live provider pending. Use qa:pf:sync-wa for captured turns (0 Gemini).',
      }),
    };
  }
}
