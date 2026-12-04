#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs';

const p = 'site/.wa-entry-prod-deploy/vercel-production.env';
if (!existsSync(p)) {
  console.log(JSON.stringify({ missingFile: true }));
  process.exit(0);
}
const raw = readFileSync(p, 'utf8');
const line = raw.split(/\r?\n/).find((l) => l.startsWith('WASENDER_API_KEY='));
if (!line) {
  console.log(JSON.stringify({ missing: true }));
  process.exit(0);
}
let v = line.slice('WASENDER_API_KEY='.length);
if (
  (v.startsWith('"') && v.endsWith('"')) ||
  (v.startsWith("'") && v.endsWith("'"))
) {
  v = v.slice(1, -1);
}
console.log(JSON.stringify({ present: true, empty: v.length === 0, len: v.length }));
