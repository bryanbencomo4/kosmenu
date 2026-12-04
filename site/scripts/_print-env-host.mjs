import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function load(p) {
  const o = {};
  if (!existsSync(p)) return o;
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    o[t.slice(0, i)] = v;
  }
  return o;
}

const root = resolve(import.meta.dirname, '../..');
const site = resolve(import.meta.dirname, '..');
const a = load(resolve(site, '.env.local'));
const b = load(resolve(root, '.env.local'));
const host = (u) => {
  try {
    return u ? new URL(u).host : null;
  } catch {
    return 'invalid';
  }
};
console.log(
  JSON.stringify({
    siteLocal: host(a.NEXT_PUBLIC_SUPABASE_URL),
    rootLocal: host(b.NEXT_PUBLIC_SUPABASE_URL),
    hasServiceSite: Boolean(a.SUPABASE_SERVICE_ROLE_KEY),
    hasServiceRoot: Boolean(b.SUPABASE_SERVICE_ROLE_KEY),
    hasAnonSite: Boolean(a.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  }),
);
