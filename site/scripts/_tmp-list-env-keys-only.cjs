/** Print env KEY names + value lengths only. Never prints values. */
const fs = require('node:fs');
const path = process.argv[2];
if (!path) {
  console.error('usage: node _tmp-list-env-keys-only.cjs <file>');
  process.exit(2);
}
const raw = fs.readFileSync(path, 'utf8');
for (const line of raw.split(/\r?\n/)) {
  const t = line.trim();
  if (!t || t.startsWith('#') || !t.includes('=')) continue;
  const i = t.indexOf('=');
  const k = t.slice(0, i);
  let v = t.slice(i + 1).trim();
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1);
  }
  console.log(`${k} len=${v.length}`);
}
