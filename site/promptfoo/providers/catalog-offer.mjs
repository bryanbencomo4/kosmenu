/**
 * Offline Promptfoo provider: prices a spoken order with the production resolver.
 * No Gemini, no WhatsApp, no network.
 */
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bundlePath = path.join(__dirname, '../.cache/catalog-offer.bundle.mjs');

let modPromise = null;
function load() {
  if (!modPromise) modPromise = import(pathToFileURL(bundlePath).href);
  return modPromise;
}

export default class CatalogOfferProvider {
  id() {
    return 'catalog-offer';
  }

  async callApi(_prompt, context) {
    const vars = context?.vars || {};
    const text = String(vars.text || '');
    const menu = String(vars.menu || 'napoles');
    let prior = null;
    if (vars.priorJson) {
      try {
        prior = JSON.parse(String(vars.priorJson));
      } catch {
        return { error: 'bad_prior', output: JSON.stringify({ error: 'bad_prior' }) };
      }
    }
    const mod = await load();
    const snap = menu === 'generic' ? mod.genericOfferSnapshot() : mod.napolesOfferSnapshot();
    const offer = mod.resolveConfiguredOffer(snap, text, prior);
    return {
      output: JSON.stringify({
        kind: offer.kind,
        productId: offer.productId,
        productName: offer.productName,
        available: offer.available,
        price: offer.price,
        tamanoId: offer.tamanoId,
        tamanoLabel: offer.tamanoLabel,
        sizeSource: offer.sizeSource,
        optionIds: offer.picks.map((pick) => pick.optionId),
        exclusionesIds: offer.exclusionesIds,
        unknown: offer.unknown,
      }),
    };
  }
}
