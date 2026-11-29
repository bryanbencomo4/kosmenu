/**
 * Temporary: mint Trueno owner access token via admin magic link (prod smoke).
 * Does not print the token to stdout beyond writing a local temp file path.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function loadEnv(p) {
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

loadEnv(join(process.cwd(), 'site', '.env.local'));
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('missing supabase env');
  process.exit(1);
}
const admin = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const email = 'rest1@1xp.fr';
const { data, error } = await admin.auth.admin.generateLink({
  type: 'magiclink',
  email,
});
if (error) {
  console.error('gen', error.message);
  process.exit(1);
}
const tokenHash = data.properties?.hashed_token;
const { data: sess, error: e2 } = await admin.auth.verifyOtp({
  type: 'email',
  token_hash: tokenHash,
});
if (e2) {
  console.error('otp', e2.message);
  process.exit(1);
}
const access = sess.session?.access_token;
if (!access) {
  console.error('no access');
  process.exit(1);
}
const out = join(tmpdir(), 'trueno_smoke_jwt.txt');
writeFileSync(out, access, 'utf8');
console.log('JWT_OK', out, 'len', access.length);
