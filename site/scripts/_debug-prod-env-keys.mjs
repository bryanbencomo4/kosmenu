import { readFileSync } from 'node:fs';
const raw = readFileSync('site/.wa-entry-prod-deploy/vercel-production.env', 'utf8');
const keys = [
  'PLATFORM_WA_PROD_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'PLATFORM_WA_PROD_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
];
for (const k of keys) {
  const line = raw.split(/\r?\n/).find((l) => l.startsWith(`${k}=`));
  if (!line) {
    console.log(`${k}: missing`);
    continue;
  }
  let v = line.slice(k.length + 1);
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  console.log(`${k}: len=${v.length}${v.length ? ` prefix=${v.slice(0, 8)}` : ' empty'}`);
}
