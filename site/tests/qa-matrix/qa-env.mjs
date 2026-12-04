/**
 * Cargador de `site/.env.qa.local` (archivo ignorado por git). NUNCA imprime valores secretos:
 * solo informa qué variables faltan y el host autorizado.
 *
 * Variables (ver docs/QA/requisitos-env-qa.md):
 *   QA_SUPABASE_URL            URL del proyecto Supabase autorizado para QA
 *   QA_SUPABASE_ALLOWED_HOST   host exacto autorizado (debe coincidir con el host de QA_SUPABASE_URL)
 *   QA_SUPABASE_READ_KEY       credencial de SOLO LECTURA (rol con SELECT mínimo)
 *   QA_TRUENO_COMERCIO_ID      (opcional) ID esperado de Pizzas El Trueno; por defecto el del repositorio
 *   QA_SUPABASE_WRITE_KEY      (fase posterior, NO se usa todavía) credencial acotada de escritura
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const siteDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const QA_ENV_FILE = path.join(siteDir, '.env.qa.local');
export const DEFAULT_TRUENO_ID = '0aa8c53b-07f1-446e-8b88-66c2b7ae89ea';
const REQUIRED = ['QA_SUPABASE_URL', 'QA_SUPABASE_ALLOWED_HOST', 'QA_SUPABASE_READ_KEY'];

function parse(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 1) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[k] = v;
  }
  return out;
}

/** Lee el archivo QA. `secrets` solo se usa dentro del proceso; `report` es seguro para mostrar. */
export function loadQaEnv() {
  if (!fs.existsSync(QA_ENV_FILE)) {
    return { ok: false, reason: 'no_file', missing: REQUIRED, report: { file: 'site/.env.qa.local', exists: false, missing: REQUIRED } };
  }
  const vars = parse(fs.readFileSync(QA_ENV_FILE, 'utf8'));
  const missing = REQUIRED.filter((k) => !vars[k]);
  let host = null;
  let hostMatches = false;
  try {
    host = vars.QA_SUPABASE_URL ? new URL(vars.QA_SUPABASE_URL).hostname.toLowerCase() : null;
    hostMatches = Boolean(host) && host === String(vars.QA_SUPABASE_ALLOWED_HOST || '').toLowerCase();
  } catch {
    host = null;
  }
  const problems = [];
  if (missing.length) problems.push(`faltan: ${missing.join(', ')}`);
  if (vars.QA_SUPABASE_URL && !hostMatches) problems.push('QA_SUPABASE_ALLOWED_HOST no coincide con el host de QA_SUPABASE_URL');
  if (vars.QA_SUPABASE_URL && !/^https:\/\//.test(vars.QA_SUPABASE_URL)) problems.push('QA_SUPABASE_URL debe ser https');
  const report = {
    file: 'site/.env.qa.local',
    exists: true,
    missing,
    allowedHost: hostMatches ? host : null,
    hasReadKey: Boolean(vars.QA_SUPABASE_READ_KEY),
    hasWriteKey: Boolean(vars.QA_SUPABASE_WRITE_KEY),
    truenoId: vars.QA_TRUENO_COMERCIO_ID || DEFAULT_TRUENO_ID,
    problems,
  };
  return {
    ok: problems.length === 0,
    reason: problems.length ? 'invalid' : 'ok',
    missing,
    report,
    secrets: problems.length ? null : { url: vars.QA_SUPABASE_URL.replace(/\/+$/, ''), readKey: vars.QA_SUPABASE_READ_KEY, host },
    truenoId: report.truenoId,
  };
}
