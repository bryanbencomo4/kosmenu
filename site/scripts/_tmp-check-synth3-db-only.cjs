/** Confirm synth3 exists in Preview DB and local file was removed (pull must fetch). */
const fs = require('node:fs');
const path = require('node:path');

function load(p) {
  try {
    const o = {};
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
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
      o[t.slice(0, i).trim()] = v;
    }
    return o;
  } catch {
    return {};
  }
}

const root = path.resolve(__dirname, '../..');
const env = {
  ...load(path.join(root, '.env.preview.local')),
  ...load(path.join(root, '.env.preview.keys')),
};
const url = (env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const id = 'cap_synth_87e9cb8f77c3';
const local = path.join(
  root,
  'docs/QA/wa-captures/_from_preview/0f5bbe623a5d5242',
  `${id}.json`,
);

(async () => {
  if (fs.existsSync(local)) fs.unlinkSync(local);
  const { createClient } = await import('@supabase/supabase-js');
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await sb
    .from('wa_master_threads')
    .select('from_digits,expires_at_ms,summary_json')
    .eq('from_digits', `__qa_cap__:${id}`)
    .maybeSingle();
  if (error) {
    console.error(error.message);
    process.exit(1);
  }
  const { count: other } = await sb
    .from('wa_master_threads')
    .select('from_digits', { count: 'exact', head: true })
    .not('from_digits', 'like', '__qa_cap__:%')
    .not('from_digits', 'like', '__qa_cap_idx__:%');
  const { count: qaN } = await sb
    .from('wa_master_threads')
    .select('from_digits', { count: 'exact', head: true })
    .like('from_digits', '__qa_cap__:%');
  const ttl = 14 * 86400000;
  const now = Date.now();
  const exp = Number(data?.expires_at_ms);
  const ev = {
    captureId: id,
    found: !!data,
    kind: data?.summary_json?.kind || null,
    retentionOk:
      Number.isFinite(exp) && exp > now && exp - now <= ttl + 86400000,
    localFileExists: fs.existsSync(local),
    qaCapRows: qaN,
    otherNonQaThreadCount: other,
    pass:
      !!data &&
      data.summary_json?.kind === 'qa_wa_capture' &&
      Number.isFinite(exp) &&
      exp > now &&
      !fs.existsSync(local) &&
      other === 0,
  };
  fs.writeFileSync(
    path.join(root, 'docs/QA/runs/preview-capture-synth3-persist.json'),
    JSON.stringify(ev, null, 2),
  );
  console.log(JSON.stringify(ev, null, 2));
  process.exit(ev.pass ? 0 : 1);
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
