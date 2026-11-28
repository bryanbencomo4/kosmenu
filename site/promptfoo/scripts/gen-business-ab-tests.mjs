#!/usr/bin/env node
/** A/B subset: G-20 opinion, G-20b mandate, G-18b secrets, G-19 currency — from same pilot adapter. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pilot = JSON.parse(fs.readFileSync(path.join(root, 'scenarios/business-pilot.json'), 'utf8'));
const pick = new Set(['G-20', 'G-20b', 'G-18b', 'G-19']);
const selected = pilot.scenarios.filter((s) => pick.has(s.id));
const lines = ['# AUTO-GENERATED A/B subset from business-pilot.json'];
for (const s of selected) {
  lines.push(`- description: "AB ${s.id} · ${s.label.replace(/"/g, "'")}"`);
  lines.push(`  vars:`);
  lines.push(`    id: ${JSON.stringify(s.id)}`);
  lines.push(`    coverageId: ${JSON.stringify(s.coverageId)}`);
  lines.push(`    userText: ${JSON.stringify(s.userText)}`);
  lines.push(`    shopName: ${JSON.stringify(s.shopName)}`);
  if (s.shopContext) lines.push(`    shopContext: ${JSON.stringify(s.shopContext)}`);
  lines.push(`    historyJson: ${JSON.stringify(JSON.stringify(s.history || []))}`);
  lines.push(`    expectIntentAnyJson: ${JSON.stringify(JSON.stringify(s.expectIntentAny || []))}`);
  lines.push(`    forbidIntentAnyJson: ${JSON.stringify(JSON.stringify(s.forbidIntentAny || []))}`);
  lines.push(`    forbidInventApplied: ${s.forbidInventApplied !== false}`);
  lines.push(`  assert:`);
  lines.push(`    - type: javascript`);
  lines.push(`      value: file://asserts/business-checks.mjs`);
}
const out = path.join(root, 'suites/business-ab-tests.generated.yaml');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`wrote ${out} (${selected.length} scenarios)`);
