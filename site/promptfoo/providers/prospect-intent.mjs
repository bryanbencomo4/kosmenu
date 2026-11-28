/**
 * Offline Promptfoo provider for signup vs diner intent. No Gemini, no WhatsApp.
 */
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bundlePath = path.join(__dirname, '../.cache/prospect-intent.bundle.mjs');

const INTENT = {
  register: 'commercial.register',
  search_food: 'consumer.search',
  browse_directory: 'consumer.search',
  menu_of: 'consumer.menu',
  pricing: 'commercial.pricing',
  how_start: 'commercial.info',
  what_is: 'commercial.info',
  merchant_ops: 'business.admin',
  feature: 'commercial.feature',
};

let modPromise = null;
function load() {
  if (!modPromise) modPromise = import(pathToFileURL(bundlePath).href);
  return modPromise;
}

export default class ProspectIntentProvider {
  id() {
    return 'prospect-intent';
  }

  async callApi(_prompt, context) {
    const vars = context?.vars || {};
    const text = String(vars.text || '');
    const hasShops = vars.hasShops === true || vars.hasShops === 'true';
    const mod = await load();
    const topic = mod.classifyCentralTopic({ text, hasShops }).topic;
    const signal = mod.prospectSignal(text);
    return {
      output: JSON.stringify({
        topic,
        signal,
        intent: INTENT[topic] || 'unknown',
        assistant: topic === 'merchant_ops' ? 'business' : topic === 'register' || topic === 'pricing' || topic === 'how_start' ? 'commercial' : 'consumer',
        registersBusiness: false,
      }),
    };
  }
}
