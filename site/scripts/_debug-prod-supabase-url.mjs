#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const raw = readFileSync('site/.wa-entry-prod-deploy/vercel-production.env', 'utf8');
function get(k) {
  const l = raw.split(/\r?\n/).find((x) => x.startsWith(`${k}=`));
  if (!l) return null;
  let v = l.slice(k.length + 1);
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1);
  }
  return v;
}
const url = get('NEXT_PUBLIC_SUPABASE_URL') || '';
const key = get('SUPABASE_SERVICE_ROLE_KEY') || '';
let host = 'bad';
try {
  host = new URL(url).host;
} catch {
  /* ignore */
}
console.log(
  JSON.stringify({
    urlHasProd: url.includes('qqhberaayhohxlbbhdyi'),
    urlHasPreview: url.includes('gsfxqzvmyzjjgpigrste'),
    urlHost: host,
    keyLen: key.length,
  }),
);
