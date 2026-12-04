/**
 * Stub provider — Stage B live wire pending authorization.
 * Offline path: npm run qa:pf:sync-wa with assistant=commerce_chatbot captures.
 */
export default class CommerceStubProvider {
  id() {
    return 'commerce_chatbot:stub';
  }
  async callApi() {
    return {
      output: JSON.stringify({
        assistant: 'commerce_chatbot',
        status: 'not_in_pilot',
        note: 'Stage B live provider pending. Use qa:pf:sync-wa for captured turns (0 Gemini).',
      }),
    };
  }
}
