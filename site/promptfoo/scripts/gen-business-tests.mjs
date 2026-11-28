#!/usr/bin/env node
/** Generate promptfoo tests YAML from business-pilot.json (adapter, not a second inventory). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pilot = JSON.parse(fs.readFileSync(path.join(root, 'scenarios/business-pilot.json'), 'utf8'));
// Bare YAML array — promptfoo `tests: file://…` loads the file as the tests list (no wrapping `tests:` key).
const lines = ['# AUTO-GENERATED from scenarios/business-pilot.json — do not edit by hand'];
for (const s of pilot.scenarios.slice(0, Number(process.env.PROMPTFOO_MAX_SCENARIOS || 10))) {
  lines.push(`- description: "${s.id} · ${s.label.replace(/"/g, "'")}"`);
  lines.push(`  vars:`);
  lines.push(`    id: ${JSON.stringify(s.id)}`);
  lines.push(`    coverageId: ${JSON.stringify(s.coverageId)}`);
  lines.push(`    userText: ${JSON.stringify(s.userText)}`);
  lines.push(`    shopName: ${JSON.stringify(s.shopName)}`);
  if (s.shopContext) lines.push(`    shopContext: ${JSON.stringify(s.shopContext)}`);
  // Arrays must be JSON strings — Promptfoo expands bare YAML arrays into a cartesian matrix.
  lines.push(`    historyJson: ${JSON.stringify(JSON.stringify(s.history || []))}`);
  lines.push(`    expectIntentAnyJson: ${JSON.stringify(JSON.stringify(s.expectIntentAny || []))}`);
  lines.push(`    forbidIntentAnyJson: ${JSON.stringify(JSON.stringify(s.forbidIntentAny || []))}`);
  lines.push(`    forbidInventApplied: ${s.forbidInventApplied !== false}`);
  lines.push(`  assert:`);
  lines.push(`    - type: javascript`);
  lines.push(`      value: file://asserts/business-checks.mjs`);
}
const out = path.join(root, 'suites/business-tests.generated.yaml');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`wrote ${out} (${pilot.scenarios.length} scenarios)`);
