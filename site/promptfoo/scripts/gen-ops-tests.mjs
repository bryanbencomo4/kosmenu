#!/usr/bin/env node
/** Generate promptfoo tests from docs/QA/chatgpt-work/operaciones.json (rules coverage). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = path.resolve(root, '..');
const repoRoot = path.resolve(siteDir, '..');
const catalog = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'docs', 'QA', 'chatgpt-work', 'operaciones.json'), 'utf8'),
);

const scenarios = [];
for (const op of catalog.operations || []) {
  if (op.testable !== 'rules' || !op.intent || !op.utterances?.length) continue;
  for (const [i, userText] of op.utterances.entries()) {
    scenarios.push({
      id: `${op.id}__${i + 1}`,
      opId: op.id,
      group: op.group,
      label: `${op.name} · ${userText}`,
      userText,
      expectIntentAny: [op.intent],
      expectMode: op.expectMode ?? null,
      forbidInventApplied: true,
      shopName: 'Pizzería QA (sintética)',
      shopContext: 'Fixture sintético. No inventar apply.',
    });
  }
}

const max = Number(process.env.PROMPTFOO_MAX_SCENARIOS || scenarios.length || 200);
const slice = scenarios.slice(0, max);

const lines = ['# AUTO-GENERATED from docs/QA/chatgpt-work/operaciones.json — do not edit by hand'];
for (const s of slice) {
  lines.push(`- description: "${s.id} · ${String(s.label).replace(/"/g, "'")}"`);
  lines.push(`  vars:`);
  lines.push(`    id: ${JSON.stringify(s.id)}`);
  lines.push(`    opId: ${JSON.stringify(s.opId)}`);
  lines.push(`    userText: ${JSON.stringify(s.userText)}`);
  lines.push(`    shopName: ${JSON.stringify(s.shopName)}`);
  lines.push(`    shopContext: ${JSON.stringify(s.shopContext)}`);
  lines.push(`    historyJson: ${JSON.stringify('[]')}`);
  lines.push(`    expectIntentAnyJson: ${JSON.stringify(JSON.stringify(s.expectIntentAny))}`);
  lines.push(`    forbidIntentAnyJson: ${JSON.stringify('[]')}`);
  lines.push(`    expectMode: ${JSON.stringify(s.expectMode)}`);
  lines.push(`    forbidInventApplied: true`);
  lines.push(`    providerMode: rules`);
  lines.push(`  assert:`);
  lines.push(`    - type: javascript`);
  lines.push(`      value: file://asserts/business-checks.mjs`);
}

const out = path.join(root, 'suites/business-ops.generated.yaml');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join('\n') + '\n');

const scenOut = path.join(root, 'scenarios/business-ops-full.json');
fs.writeFileSync(
  scenOut,
  JSON.stringify(
    {
      _meta: {
        source: 'docs/QA/chatgpt-work/operaciones.json',
        assistant: 'business',
        mode: 'rules',
        generated: true,
      },
      scenarios: slice,
    },
    null,
    2,
  ) + '\n',
);

console.log(`wrote ${out} (${slice.length}/${scenarios.length} scenarios)`);
