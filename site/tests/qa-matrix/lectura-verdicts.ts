/** Un veredicto principal por escenario G-xx; tags secundarios no suman. */

export const PRIMARY_VERDICTS = [
  'pass',
  'pass_with_reserve',
  'fail_functional',
  'fail_ambient',
  'omitted',
  'blocked',
] as const;

export type PrimaryVerdict = (typeof PRIMARY_VERDICTS)[number];

export type LecturaRow = { id: string; primary: PrimaryVerdict; tags?: string[] };

export function summarizeLectura(rows: LecturaRow[]) {
  const byId = new Map<string, LecturaRow>();
  for (const r of rows) {
    if (!r?.id || !PRIMARY_VERDICTS.includes(r.primary)) {
      throw new Error(`Fila inválida: ${JSON.stringify(r)}`);
    }
    if (byId.has(r.id)) throw new Error(`Veredicto duplicado para ${r.id}`);
    byId.set(r.id, { id: r.id, primary: r.primary, tags: [...new Set(r.tags || [])] });
  }
  const counts: Record<PrimaryVerdict, number> = {
    pass: 0,
    pass_with_reserve: 0,
    fail_functional: 0,
    fail_ambient: 0,
    omitted: 0,
    blocked: 0,
  };
  for (const r of byId.values()) counts[r.primary] += 1;
  const total = byId.size;
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  if (sum !== total) throw new Error(`Incoherencia interna: sum=${sum} total=${total}`);
  return { total, counts, rows: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)) };
}
