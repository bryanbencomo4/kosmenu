/**
 * Verify prod test capture + recent outbound for pilot (no secrets printed).
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function loadEnv(p) {
  try {
    const o = {};
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith('#') || !t.includes('=')) continue;
      const i = t.indexOf('=');
      let v = t.slice(i + 1).trim();
      if (
        (v.startsWith('"') && v.endsWith('"')) ||
        (v.startsWith("'") && v.endsWith("'"))
      )
        v = v.slice(1, -1);
      o[t.slice(0, i).trim()] = v;
    }
    return o;
  } catch {
    return {};
  }
}

const root = path.resolve(__dirname, '../..');
const site = path.resolve(__dirname, '..');
const pilot = '584140821633';
const convId = createHash('sha256').update(`qa-wa:${pilot}`).digest('hex').slice(0, 16);

(async () => {
  // Prefer production smoke/local keys if they point at prod ref
  const candidates = [
    path.join(site, '.env.production.smoke'),
    path.join(site, '.env.local'),
    path.join(root, '.env.production.local'),
  ];
  let url = '';
  let key = '';
  for (const p of candidates) {
    const e = loadEnv(p);
    const u = (e.NEXT_PUBLIC_SUPABASE_URL || e.PLATFORM_WA_PROD_SUPABASE_URL || '').trim();
    const k = (e.SUPABASE_SERVICE_ROLE_KEY || e.PLATFORM_WA_PROD_SERVICE_ROLE_KEY || '').trim();
    if (u.includes('qqhberaayhohxlbbhdyi') && k) {
      url = u;
      key = k;
      break;
    }
  }
  const wasenderKey = fs
    .readFileSync(path.join(site, '.wa-entry-prod-deploy/wasender-api-key.local.txt'), 'utf8')
    .trim();

  const evidence = {
    at: new Date().toISOString(),
    expectedConversationId: convId,
    supabaseProdConfigured: Boolean(url && key),
    capture: null,
    wasenderSession: null,
    outboundHint: null,
  };

  if (url && key) {
    const { createClient } = await import('@supabase/supabase-js');
    const sb = createClient(url, key, { auth: { persistSession: false } });
    const since = Date.now() - 2 * 60 * 60 * 1000;
    const { data: caps } = await sb
      .from('wa_master_threads')
      .select('from_digits,expires_at_ms,updated_at_ms,summary_json')
      .like('from_digits', '__qa_cap__:%')
      .gte('updated_at_ms', since)
      .limit(20);
    const turns = (caps || [])
      .map((r) => r.summary_json?.turn)
      .filter((t) => t && t.schemaVersion === 1);
    const match = turns.find((t) => t.conversationId === convId) || turns[turns.length - 1] || null;
    evidence.capture = {
      recentCount: turns.length,
      matchedPilotConv: Boolean(match && match.conversationId === convId),
      captureId: match?.captureId || null,
      conversationId: match?.conversationId || null,
      assistant: match?.assistant || null,
      intent: match?.intentDetected || null,
      userMessage: match?.userMessage || null,
      replyPreview: String(match?.assistantReply || '').slice(0, 160),
      latencyMs: match?.latencyMs ?? null,
      hasPhoneLike: /\d{10,}/.test(JSON.stringify(match || {})),
      hasEmail: /@/.test(JSON.stringify(match || {})),
    };
    if (match) {
      const dir = path.join(root, 'docs/QA/wa-captures/_from_prod', match.conversationId);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${match.captureId}.json`), JSON.stringify(match, null, 2));
      evidence.capture.localPath = `docs/QA/wa-captures/_from_prod/${match.conversationId}/${match.captureId}.json`;
    }
  }

  // Wasender session status (no key printed)
  try {
    const res = await fetch('https://www.wasenderapi.com/api/status', {
      headers: { Authorization: `Bearer ${wasenderKey}`, accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    const j = await res.json().catch(() => ({}));
    evidence.wasenderSession = {
      http: res.status,
      success: j.success === true || j.status === 'connected' || Boolean(j.data),
      status: j.status || j.data?.status || j.message || null,
    };
  } catch (e) {
    evidence.wasenderSession = { error: String(e.message || e).slice(0, 80) };
  }

  fs.writeFileSync(
    path.join(root, 'docs/QA/runs/prod-wa-first-real/verify-capture-outbound.json'),
    JSON.stringify(evidence, null, 2),
  );
  console.log(JSON.stringify(evidence, null, 2));
  process.exit(evidence.capture?.matchedPilotConv ? 0 : 2);
})().catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
