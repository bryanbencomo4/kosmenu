/** Deterministic checks for catalog option ids, prices and availability. */
function list(raw) {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String);
  } catch {
    /* comma-separated */
  }
  return raw.split(',').map((part) => part.trim()).filter(Boolean);
}

export default function catalogOfferChecks(output, context) {
  let data;
  try {
    data = typeof output === 'string' ? JSON.parse(output) : output;
  } catch {
    return { pass: false, score: 0, reason: 'output_not_json' };
  }
  if (data?.error) return { pass: false, score: 0, reason: data.error };
  const vars = context?.vars || {};
  const reasons = [];
  const eq = (field, actual, expected) => {
    if (expected == null) return;
    if (expected === '') {
      if (actual != null && actual !== '') reasons.push(`${field}=${actual} expected empty`);
      return;
    }
    const shown = actual == null ? 'null' : String(actual);
    if (shown !== String(expected)) reasons.push(`${field}=${shown} expected ${expected}`);
  };
  eq('kind', data.kind, vars.expectKind);
  eq('productId', data.productId, vars.expectProductId);
  eq('price', data.price, vars.expectPrice);
  eq('tamanoId', data.tamanoId, vars.expectTamanoId);
  eq('sizeSource', data.sizeSource, vars.expectSizeSource);
  if (vars.expectAvailable != null && vars.expectAvailable !== '') {
    const want = vars.expectAvailable === true || vars.expectAvailable === 'true';
    if (Boolean(data.available) !== want) reasons.push(`available=${data.available}`);
  }
  for (const id of list(vars.expectOptionIds)) {
    if (!(data.optionIds || []).includes(id)) reasons.push(`missing option ${id}`);
  }
  for (const id of list(vars.expectExclusionIds)) {
    if (!(data.exclusionesIds || []).includes(id)) reasons.push(`missing exclusion ${id}`);
  }
  for (const word of list(vars.expectUnknown)) {
    if (!(data.unknown || []).includes(word)) reasons.push(`missing unknown ${word}`);
  }
  if (vars.forbidOptionIds) {
    for (const id of list(vars.forbidOptionIds)) {
      if ((data.optionIds || []).includes(id) || (data.exclusionesIds || []).includes(id)) reasons.push(`invented ${id}`);
    }
  }
  if (reasons.length) return { pass: false, score: 0, reason: reasons.join('; ') };
  return { pass: true, score: 1, reason: 'ok' };
}
