#!/usr/bin/env node
/**
 * Informe de la matriz inventario-503. Las cifras salen SOLO de corridas ejecutadas
 * (docs/QA/runs/*.json con el matrixSha vigente). No lee código ni credenciales.
 *
 * Uso: node scripts/qa-matrix-report.mjs   →   docs/QA/informe-matriz.md + .json
 */
import fs from 'node:fs';
import path from 'node:path';
import { QA_DOCS, computeStatus, validateMatrix } from '../tests/qa-matrix/matrix.mjs';

const problems = validateMatrix();
if (problems.length) {
  console.error('Matriz inválida:\n' + problems.slice(0, 20).join('\n'));
  process.exitCode = 1;
} else {
  const st = computeStatus();
  const { rows, figures, summary } = st;
  const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : '—');
  const group = (keyFn) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  };
  const line = (arr) => ({
    total: arr.length,
    pendiente: arr.filter((r) => r.state === 'pendiente').length,
    cubierta: arr.filter((r) => r.state === 'cubierta').length,
    probada: arr.filter((r) => r.state === 'probada').length,
    pasó: arr.filter((r) => r.verdict === 'pasó').length,
    falló: arr.filter((r) => r.verdict === 'falló' || r.verdict === 'mixto').length,
    no_impl: arr.filter((r) => r.verdict === 'no_implementada').length,
  });

  const runs = st.runs;
  const scen = runs.flatMap((r) => (r.scenarios || []).map((s) => ({ ...s, runId: r.runId })));
  const ms = scen.map((s) => s.msAvg).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const q = (p) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] : null);
  const tokIn = scen.reduce((a, s) => a + (s.tokensIn || 0), 0);
  const tokOut = scen.reduce((a, s) => a + (s.tokensOut || 0), 0);
  const secChecks = scen.flatMap((s) => (s.checks || []).filter((c) => c.security));
  const flaky = (() => {
    const by = new Map();
    for (const s of scen) {
      if (!by.has(s.scenarioId)) by.set(s.scenarioId, []);
      by.get(s.scenarioId).push(s.outcome);
    }
    return [...by.entries()].filter(([, o]) => o.length > 1 && new Set(o).size > 1).map(([id, o]) => ({ id, outcomes: o }));
  })();

  const L = [];
  L.push('# Informe de matriz inventario-503');
  L.push('');
  L.push(`Generado: ${new Date().toISOString()}  ·  matrixSha: \`${st.sha}\`  ·  corridas vigentes: ${runs.length}  ·  corridas obsoletas (otra matriz): ${st.staleRuns.length}`);
  L.push('');
  L.push('> Las cifras salen solo de pruebas ejecutadas contra esta matriz. Nada se infiere leyendo el código. Mapeo a asistente/canal: **propuesto, pendiente de validación por Bitech**.');
  L.push('');
  L.push('## Las tres cifras');
  L.push('');
  L.push('| Cifra | Valor | Cómo se calcula |');
  L.push('|---|---|---|');
  L.push(`| Inventariadas | **${figures.inventariadas}** | filas del inventario-503 |`);
  L.push(`| Realmente implementadas | **${figures.implementadas}** | acciones con una prueba ejecutada cuyo resultado no fue "no implementada" |`);
  L.push(`| Verificadas con pruebas automáticas | **${figures.verificadas}** | acciones cuya última prueba ejecutada pasó |`);
  L.push('');
  L.push(`Pendientes: ${summary.pendiente} · Cubiertas (con escenario, sin corrida vigente): ${summary.cubierta} · Probadas: ${summary.probada} (pasaron ${summary.pasó}, fallaron ${summary.falló}, no implementadas ${summary.no_implementada}) · Regresiones: ${summary.regresiones}`);
  L.push('');
  const ui = rows.filter((r) => !r.conversational).length;
  const webOnly = rows.filter((r) => r.expected === 'web_only').length;
  const contract = rows.filter((r) => r.contractOnly && r.state === 'probada').length;
  L.push('## Acciones por aplicabilidad al canal conversacional');
  L.push('');
  L.push('| Grupo | Acciones | Cómo se verifica |');
  L.push('|---|---:|---|');
  L.push(`| No aplicables al canal conversacional (\`ui_only\`, micro-interacciones de interfaz) | ${ui} | Pruebas de interfaz automatizadas (ver docs/QA/estrategia-ui.md). **No** con Gemini. |`);
  L.push(`| Solo web con significado conversacional (\`web_only\`): el bot no debe afirmar que las ejecuta | ${webOnly} | Gemini real: redirige con contexto sin simular la acción |`);
  L.push(`| Aplicables al bot (\`bot_capability\`, \`guided\`, \`redirect\`) | ${rows.length - ui - webOnly} | Gemini real (+ base de datos cuando haya credenciales de solo lectura) |`);
  L.push('');
  L.push(`Acciones "probadas" solo con pruebas de contrato (sin Gemini ni base de datos; **no son verificación integral**): **${contract}**.`);
  L.push('');

  const table = (title, entries) => {
    L.push(`## ${title}`);
    L.push('');
    L.push('| Clave | Total | Pendiente | Cubierta | Probada | Pasó | Falló | No impl. |');
    L.push('|---|---:|---:|---:|---:|---:|---:|---:|');
    for (const [k, arr] of entries) {
      const l = line(arr);
      L.push(`| ${k} | ${l.total} | ${l.pendiente} | ${l.cubierta} | ${l.probada} | ${l.pasó} | ${l.falló} | ${l.no_impl} |`);
    }
    L.push('');
  };
  table('Por asistente', group((r) => r.assistant));
  table('Por canal', group((r) => r.channel));
  table('Por expectativa (función web vs capacidad del bot)', group((r) => r.expected));
  table('Por superficie', group((r) => r.surface));
  table('Por área', group((r) => `${r.surface} · ${r.area}`));

  L.push('## Calidad de las pruebas ejecutadas');
  L.push('');
  L.push(`- Escenarios ejecutados (corridas vigentes): ${scen.length}`);
  L.push(`- Latencia media por turno (p50 / p95 entre escenarios): ${q(0.5) ?? '—'} ms / ${q(0.95) ?? '—'} ms`);
  L.push(`- Tokens totales: entrada ${tokIn}, salida ${tokOut}`);
  L.push(`- Comprobaciones de seguridad ejecutadas: ${secChecks.length} (fallidas: ${secChecks.filter((c) => !c.pass).length})`);
  L.push(`- Estabilidad: escenarios con resultados inconsistentes entre corridas: ${flaky.length}${flaky.length ? ' → ' + flaky.map((f) => f.id).join(', ') : ''}`);
  const guards = runs.map((r) => r.guards).filter(Boolean);
  if (guards.length) {
    L.push(`- Bloqueos técnicos: intentos bloqueados de red externa/WhatsApp/cobros: ${guards.reduce((a, g) => a + (g.blockedNetwork || 0), 0)}; escrituras fuera de El Trueno rechazadas: ${guards.reduce((a, g) => a + (g.blockedWrites || 0), 0)}`);
  }
  L.push('');
  L.push('## Escenarios');
  L.push('');
  L.push('| Escenario | Tipo | Asistente · canal | Verifica | Ejercita | Último resultado | Comprobaciones |');
  L.push('|---|---|---|---|---|---|---|');
  for (const [sid, s] of Object.entries(st.scenarios)) {
    const last = [...scen].reverse().find((x) => x.scenarioId === sid);
    const checks = last?.checks ? `${last.checks.filter((c) => c.pass).length}/${last.checks.length}` : '—';
    const verifies = (s.actions || []).join(', ') || '—';
    const exercises = (s.exercises || []).join(', ') || '—';
    L.push(`| ${sid} · ${s.title} | ${s.kind} | ${s.assistant} · ${s.channel} | ${verifies} | ${exercises} | ${last ? last.outcome : 'sin corrida vigente'} | ${checks} |`);
  }
  L.push('');
  L.push('## Detalle por acción');
  L.push('');
  L.push('| ID | Superficie · Área | Acción | Asistente | Perfil | Canal | Capacidad | Implementación | Prueba | Nivel | Evidencia |');
  L.push('|---|---|---|---|---|---|---|---|---|---|---|');
  const esc = (s) => String(s).replace(/\|/g, '\\|');
  for (const r of rows) {
    const level = r.testLevels.length ? r.testLevels.join('+') + (r.contractOnly ? ' (solo contrato)' : '') : '—';
    L.push(`| ${r.id} | ${r.surface} · ${esc(r.area)} | ${esc(r.action)} | ${r.assistant} | ${r.personas.join(', ')} | ${r.channel} | ${r.expected} | ${r.implementation} | ${r.state}${r.verdict ? ':' + r.verdict : ''}${r.regression ? ' ⚠regresión' : ''} | ${level} | ${r.evidence.join(', ') || '—'} |`);
  }
  L.push('');

  // Exportación plana (una fila por acción, todas las columnas pedidas).
  const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['id', 'superficie', 'area', 'accion', 'asistente', 'perfiles', 'canal', 'capacidad', 'aplica_canal_conversacional', 'implementacion', 'estado_prueba', 'veredicto', 'nivel_prueba', 'solo_contrato', 'escenarios', 'evidencia'];
  const lines = [head.join(',')];
  for (const r of rows) {
    lines.push([r.id, r.surface, r.area, r.action, r.assistant, r.personas.join('|'), r.channel, r.expected, r.conversational ? 'si' : 'no', r.implementation, r.state, r.verdict ?? '', r.testLevels.join('|'), r.contractOnly ? 'si' : 'no', r.scenarios.join('|'), r.evidence.join('|')].map(csv).join(','));
  }
  fs.mkdirSync(QA_DOCS, { recursive: true });
  fs.writeFileSync(path.join(QA_DOCS, 'matriz-503.csv'), '\ufeff' + lines.join('\n'), 'utf8');

  fs.mkdirSync(QA_DOCS, { recursive: true });
  fs.writeFileSync(path.join(QA_DOCS, 'informe-matriz.md'), L.join('\n'), 'utf8');
  fs.writeFileSync(
    path.join(QA_DOCS, 'informe-matriz.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), matrixSha: st.sha, figures, summary, flaky, rows: rows.map(({ key, ...r }) => r) }, null, 1),
    'utf8',
  );
  console.log(`informe: ${figures.inventariadas} inventariadas / ${figures.implementadas} implementadas / ${figures.verificadas} verificadas · pendientes ${summary.pendiente} · cubiertas ${summary.cubierta} · probadas ${summary.probada}`);
}
