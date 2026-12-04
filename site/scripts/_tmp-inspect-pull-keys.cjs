const fs = require('node:fs');
const path = require('node:path');
const t = fs.readFileSync(path.join(__dirname, '..', '.env.preview.capture.pull'), 'utf8');
for (const name of [
  'QA_WA_CAPTURE',
  'QA_CAPTURE_EXPORT_TOKEN',
  'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_SUPABASE_URL',
]) {
  const m = new RegExp(`^${name}=(.*)$`, 'm').exec(t);
  let v = m ? m[1] : '';
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1);
  }
  const row = {
    name,
    present: Boolean(m),
    len: v.length,
  };
  if (name.includes('URL') && v) {
    try {
      row.ref = new URL(v).hostname.split('.')[0];
    } catch {
      row.ref = 'bad';
    }
  }
  console.log(JSON.stringify(row));
}
