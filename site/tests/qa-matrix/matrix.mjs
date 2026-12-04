/**
 * Matriz de cobertura del módulo permanente de pruebas (Gemini Real).
 *
 * Fuente única de verdad: docs/QA/inventario-503.json (referencia permanente).
 * Las cifras salen SOLO de corridas ejecutadas (docs/QA/runs/*.json) cuyo
 * `matrixSha` coincide con la matriz vigente; no se infiere nada del código.
 *
 * Estados por acción:
 *   pendiente  → ningún escenario asignado.
 *   cubierta   → hay escenario(s) asignado(s) pero ninguna corrida vigente lo ejecutó.
 *   probada    → al menos una corrida vigente ejecutó un escenario que la incluye.
 *                 veredicto: pasó | falló | mixto | no_implementada
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
export const QA_DOCS = path.resolve(here, '../../../docs/QA');
export const INVENTORY_PATH = path.join(QA_DOCS, 'inventario-503.json');
export const RUNS_DIR = path.join(QA_DOCS, 'runs');
export const EXPECTED_TOTAL = 503;

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

export function loadInventory() {
  return readJson(INVENTORY_PATH);
}

export function inventorySha() {
  return crypto.createHash('sha256').update(JSON.stringify(loadInventory().actions.map((a) => a.key))).digest('hex').slice(0, 16);
}

export const loadAreaMap = () => readJson(path.join(here, 'area-map.json'));
const loadOverridesFile = () => readJson(path.join(here, 'action-overrides.json'));
export const loadOverrides = () => loadOverridesFile().overrides || {};
export const loadRanges = () => loadOverridesFile().ranges || [];

/** "113-115" | "011" → lista de ids A###. */
export function expandIds(spec) {
  const [a, b] = String(spec).split('-');
  const from = Number(a);
  const to = b === undefined ? from : Number(b);
  const out = [];
  for (let n = from; n <= to; n += 1) out.push(`A${String(n).padStart(3, '0')}`);
  return out;
}

let rangeCache = null;
function expectedFromRanges() {
  if (!rangeCache) {
    rangeCache = new Map();
    for (const r of loadRanges()) for (const id of expandIds(r.ids)) rangeCache.set(id, r.expected);
  }
  return rangeCache;
}
export const loadCoverage = () => readJson(path.join(here, 'coverage.json'));

/** Mapeo efectivo de una acción: override por acción > mapeo por área. */
export function resolveAction(action, areaMap = loadAreaMap(), overrides = loadOverrides()) {
  const base = areaMap.areas[`${action.surface}|${action.area}`];
  if (!base) return null;
  const o = overrides[action.id] || {};
  return {
    assistant: o.assistant || base.assistant,
    channel: o.channel || base.channel,
    expected: o.expected || expectedFromRanges().get(action.id) || base.expected,
    personas: o.personas || base.personas,
    mappedBy: o.assistant || o.channel || o.expected ? 'override' : expectedFromRanges().has(action.id) ? 'rango' : 'área',
  };
}

/** Problemas de integridad de la matriz (deben ser [] para considerarla válida). */
export function validateMatrix() {
  const problems = [];
  const inv = loadInventory();
  const areaMap = loadAreaMap();
  const overrides = loadOverrides();
  const cov = loadCoverage();
  const { assistants, channels, expected, personas } = areaMap._meta;
  if (inv.actions.length !== EXPECTED_TOTAL) problems.push(`inventario tiene ${inv.actions.length} acciones, se esperaban ${EXPECTED_TOTAL}`);
  const ids = new Set();
  for (const a of inv.actions) {
    if (ids.has(a.id)) problems.push(`id duplicado ${a.id}`);
    ids.add(a.id);
    const r = resolveAction(a, areaMap, overrides);
    if (!r) {
      problems.push(`${a.id}: área sin mapear "${a.surface}|${a.area}"`);
      continue;
    }
    if (!assistants[r.assistant]) problems.push(`${a.id}: asistente inválido ${r.assistant}`);
    if (!channels[r.channel]) problems.push(`${a.id}: canal inválido ${r.channel}`);
    if (!expected[r.expected]) problems.push(`${a.id}: expected inválido ${r.expected}`);
    for (const p of r.personas) if (!personas[p]) problems.push(`${a.id}: persona inválida ${p}`);
  }
  const usedAreas = new Set(inv.actions.map((a) => `${a.surface}|${a.area}`));
  for (const k of Object.keys(areaMap.areas)) if (!usedAreas.has(k)) problems.push(`área en el mapa sin acciones: ${k}`);
  for (const id of Object.keys(overrides)) if (!ids.has(id)) problems.push(`override a acción inexistente ${id}`);
  for (const r of loadRanges()) {
    if (!expected[r.expected]) problems.push(`rango ${r.ids}: expected inválido ${r.expected}`);
    for (const id of expandIds(r.ids)) if (!ids.has(id)) problems.push(`rango ${r.ids} referencia acción inexistente ${id}`);
  }
  for (const [sid, s] of Object.entries(cov.scenarios)) {
    for (const id of s.actions) if (!ids.has(id)) problems.push(`escenario ${sid} referencia acción inexistente ${id}`);
  }
  return problems;
}

export function loadRuns() {
  if (!fs.existsSync(RUNS_DIR)) return [];
  return fs
    .readdirSync(RUNS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(RUNS_DIR, d.name, '_run.json')))
    .map((d) => {
      const dir = path.join(RUNS_DIR, d.name);
      const meta = readJson(path.join(dir, '_run.json'));
      const scenarios = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json') && f !== '_run.json')
        .map((f) => readJson(path.join(dir, f)));
      return { ...meta, dir: d.name, scenarios };
    })
    .sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}

/**
 * Estado por acción + las tres cifras.
 *  inventariadas = filas del inventario.
 *  implementadas = acciones con al menos un escenario ejecutado cuyo resultado NO fue "no_implementada"
 *                  (la ejecución mostró que el bot/superficie responde a la acción).
 *  verificadas   = acciones cuyo último resultado ejecutado en corrida vigente es "pasó".
 */
export function computeStatus() {
  const inv = loadInventory();
  const areaMap = loadAreaMap();
  const overrides = loadOverrides();
  const cov = loadCoverage();
  const sha = inventorySha();
  const runs = loadRuns();
  const valid = runs.filter((r) => r.matrixSha === sha);
  const stale = runs.filter((r) => r.matrixSha !== sha);

  const scenariosByAction = new Map();
  for (const [sid, s] of Object.entries(cov.scenarios)) {
    for (const id of s.actions) {
      if (!scenariosByAction.has(id)) scenariosByAction.set(id, []);
      scenariosByAction.get(id).push(sid);
    }
  }

  // último resultado por escenario (corridas ordenadas por fecha)
  const lastByScenario = new Map();
  const prevByScenario = new Map();
  for (const run of valid) {
    for (const res of run.scenarios || []) {
      if (lastByScenario.has(res.scenarioId)) prevByScenario.set(res.scenarioId, lastByScenario.get(res.scenarioId));
      lastByScenario.set(res.scenarioId, { ...res, runId: run.runId });
    }
  }

  const rows = inv.actions.map((a) => {
    const map = resolveAction(a, areaMap, overrides);
    const sids = scenariosByAction.get(a.id) || [];
    const results = sids.map((s) => lastByScenario.get(s)).filter(Boolean);
    let state = 'pendiente';
    let verdict = null;
    if (sids.length) state = 'cubierta';
    if (results.length) {
      state = 'probada';
      const outcomes = results.map((r) => r.outcome);
      if (outcomes.every((o) => o === 'pasó')) verdict = 'pasó';
      else if (outcomes.every((o) => o === 'no_implementada')) verdict = 'no_implementada';
      else if (outcomes.every((o) => o === 'falló')) verdict = 'falló';
      else verdict = 'mixto';
    }
    const regression = sids.some((s) => {
      const prev = prevByScenario.get(s);
      const cur = lastByScenario.get(s);
      return prev && cur && prev.outcome === 'pasó' && cur.outcome === 'falló';
    });
    // Nivel = solo escenarios con una corrida vigente (lo asignado pero no ejecutado no cuenta).
    const levels = [...new Set(sids.filter((s) => lastByScenario.has(s)).map((s) => cov.scenarios[s].kind))];
    const implementation = !results.length ? 'sin_evidencia' : verdict === 'no_implementada' ? 'no_implementada' : 'implementada';
    const evidence = results.map((r) => `docs/QA/runs/${r.runId}/${r.scenarioId}.json`);
    // Verificación contractual no es verificación integral: se distingue en el nivel de prueba.
    const contractOnly = levels.length > 0 && levels.every((k) => k === 'contract' || k === 'regression');
    return {
      ...a,
      ...map,
      testableWithGemini: map.expected !== 'ui_only',
      conversational: map.expected !== 'ui_only',
      scenarios: sids,
      state,
      verdict,
      regression,
      implementation,
      testLevels: levels,
      contractOnly,
      evidence,
    };
  });

  const count = (fn) => rows.filter(fn).length;
  const figures = {
    inventariadas: rows.length,
    implementadas: count((r) => r.state === 'probada' && r.verdict !== 'no_implementada'),
    verificadas: count((r) => r.state === 'probada' && r.verdict === 'pasó'),
  };
  const summary = {
    pendiente: count((r) => r.state === 'pendiente'),
    cubierta: count((r) => r.state === 'cubierta'),
    probada: count((r) => r.state === 'probada'),
    pasó: count((r) => r.verdict === 'pasó'),
    falló: count((r) => r.verdict === 'falló' || r.verdict === 'mixto'),
    no_implementada: count((r) => r.verdict === 'no_implementada'),
    regresiones: count((r) => r.regression),
  };
  return { rows, figures, summary, sha, runs: valid, staleRuns: stale, scenarios: cov.scenarios };
}
