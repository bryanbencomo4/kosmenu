import { readFileSync, existsSync } from 'node:fs';

const path = process.argv[2] || '.env.production.ledger-deploy';
if (!existsSync(path)) {
  console.error('missing', path);
  process.exit(1);
}
const t = readFileSync(path, 'utf8');
const want = [
  'DISCOVERY_ASSISTANT_ENABLED',
  'DISCOVERY_ASSISTANT_ALLOW_PRODUCTION',
  'DISCOVERY_ASSISTANT_ALLOW_GEMINI',
  'DISCOVERY_ASSISTANT_SIMULATE',
  'DISCOVERY_ASSISTANT_QUOTA_BACKEND',
  'DISCOVERY_ASSISTANT_POSTGRES_QUOTA_READY',
  'DISCOVERY_ASSISTANT_REQUEST_LEDGER_READY',
  'DISCOVERY_ASSISTANT_MAX_REQUESTS_PER_SESSION',
  'DISCOVERY_ASSISTANT_MAX_MONTHLY_REQUESTS',
  'DISCOVERY_ASSISTANT_MAX_MONTHLY_TOKENS',
  'DISCOVERY_ASSISTANT_MAX_TOOL_ROUNDS',
  'NEXT_PUBLIC_DISCOVERY_ASSISTANT',
];
for (const k of want) {
  const m = t.match(new RegExp(`^${k}=(.*)$`, 'm'));
  let v = m ? m[1].trim() : '(missing)';
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1);
  }
  console.log(`${k}=${v === '' ? '(empty)' : v}`);
}
