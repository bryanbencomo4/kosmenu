/**
 * Router identity lookup: reads the database at the start of the turn and recognises who is
 * talking, WITHOUT the two silent failure modes of the legacy loader:
 *  - a database error is reported as `unavailable` (never "this number has no business"),
 *  - the catalog is read completely (paged), and `truncated` is reported if it was cut short.
 * The legacy loader is untouched and remains the path when the router is off.
 */

import { resolveWaMasterIdentity, type WaMasterIdentityHints } from '../identity';
import { loadWaMasterIdentity, type WaMasterIdentitySource } from '../identity-loader';
import { waMasterDigitsKey } from '../phone';
import type { WaMasterIdentity } from '../types';
import type { RouterIdentityStatus } from './scope';

export async function loadIdentityForRouter(params: {
  fromDigits: string;
  source: WaMasterIdentitySource | null | undefined;
}): Promise<{ identity: WaMasterIdentity; status: RouterIdentityStatus }> {
  const fromDigits = waMasterDigitsKey(params.fromDigits);
  const source = params.source;
  if (!source?.loadCatalogChecked) {
    // No checked loader (tests / sim): legacy behaviour, status ok.
    const identity = await loadWaMasterIdentity({ fromDigits, source: source ?? null, includeFixtures: !source });
    return { identity, status: 'ok' };
  }
  const hints: WaMasterIdentityHints = {};
  try {
    const check = await source.loadCatalogChecked();
    if (!check.ok) {
      const identity = resolveWaMasterIdentity({ fromDigits, catalog: [] });
      identity.provenanceNotes.push('identity_unavailable');
      return { identity, status: 'unavailable' };
    }
    if (source.loadConsumerOrderDigits) {
      try {
        hints.consumerOrderDigits = await source.loadConsumerOrderDigits();
      } catch {
        /* a missing order signal is not an identity failure */
      }
    }
    const identity = resolveWaMasterIdentity({ fromDigits, catalog: check.rows, hints });
    if (check.truncated) identity.provenanceNotes.push('catalog_truncated');
    return { identity, status: check.truncated ? 'truncated' : 'ok' };
  } catch {
    const identity = resolveWaMasterIdentity({ fromDigits, catalog: [] });
    identity.provenanceNotes.push('identity_unavailable');
    return { identity, status: 'unavailable' };
  }
}
