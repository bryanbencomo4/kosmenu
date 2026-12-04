/**
 * Readonly check: QA capture namespace only, retention, no PII in local export.
 * Uses gitignored Preview keys. Never prints secrets or row payloads.
 */
const fs = require('node:fs');
const path = require('node:path');

function loadEnv(p) {
  try {
    const out = {};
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
      out[t.slice(0, i).trim()] = v;
    }
    return out;
  } catch {
    return {};
  }
}

const root = path.resolve(__dirname, '../..');
const env = {
  ...loadEnv(path.join(root, '.env.preview.local')),
  ...loadEnv(path.join(root, '.env.preview.keys')),
};
const url = (env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const key = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const ref = (url.match(/https?:\/\/([a-z0-9-]+)\.supabase\.co/i) || [])[1] || '';
if (ref !== 'gsfxqzvmyzjjgpigrste' || !key) {
  console.error('✖ refused: Preview ref/key missing or wrong project');
  process.exit(2);
}

(async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const sb = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: caps, error: e1 } = await sb
    .from('wa_master_threads')
    .select('from_digits, expires_at_ms, summary_json')
    .like('from_digits', '__qa_cap__:%')
    .limit(50);
  if (e1) {
    console.error('✖ list qa_cap', e1.message);
    process.exit(1);
  }

  const { data: idx, error: e2 } = await sb
    .from('wa_master_threads')
    .select('from_digits')
    .like('from_digits', '__qa_cap_idx__:%')
    .limit(50);
  if (e2) {
    console.error('✖ list qa_cap_idx', e2.message);
    process.exit(1);
  }

  const { count: otherCount, error: e3 } = await sb
    .from('wa_master_threads')
    .select('from_digits', { count: 'exact', head: true })
    .not('from_digits', 'like', '__qa_cap__:%')
    .not('from_digits', 'like', '__qa_cap_idx__:%');
  if (e3) {
    console.error('✖ count other', e3.message);
    process.exit(1);
  }

  const ttlMs = 14 * 86_400_000;
  const now = Date.now();
  const rows = caps || [];
  const hasSynth = rows.some(
    (r) => String(r.from_digits || '') === '__qa_cap__:cap_synth_3b1e73738b3c',
  );
  const allQaKind = rows.every(
    (r) => (r.summary_json && r.summary_json.kind) === 'qa_wa_capture',
  );
  const retentionOk = rows.every((r) => {
    const exp = Number(r.expires_at_ms);
    if (!Number.isFinite(exp)) return false;
    const span = exp - now;
    return span > 0 && span <= ttlMs + 86_400_000;
  });

  // Redaction check on exported/local JSON only (no DB payload dump)
  const localCap = path.join(
    root,
    'docs/QA/wa-captures/_from_preview/7acf4ec8060101d6/cap_synth_3b1e73738b3c.json',
  );
  const local = JSON.parse(fs.readFileSync(localCap, 'utf8'));
  const blob = JSON.stringify(local);
  const hasPhone = /\d{10,}/.test(blob);
  const hasEmail = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(blob);

  const evidence = {
    at: new Date().toISOString(),
    previewRef: ref,
    qaCapRows: rows.length,
    qaCapIdxRows: (idx || []).length,
    hasSynthCaptureKey: hasSynth,
    allRowsKindQaWaCapture: allQaKind,
    retentionOk14d: retentionOk,
    otherNonQaThreadCount: otherCount,
    note: 'Synth writes only __qa_cap__ / __qa_cap_idx__; otherNonQaThreadCount is pre-existing non-QA keys (not written by this test).',
    localAnon: { hasPhoneLike: hasPhone, hasEmail },
    pass:
      hasSynth &&
      allQaKind &&
      retentionOk &&
      rows.length >= 1 &&
      (idx || []).length >= 1 &&
      !hasPhone &&
      !hasEmail,
  };

  const out = path.join(root, 'docs/QA/runs/preview-capture-persist-check.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  process.exit(evidence.pass ? 0 : 1);
})().catch((err) => {
  console.error('✖', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
