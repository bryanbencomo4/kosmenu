/**
 * Inject one official-shaped Wasender inbound for the pilot number against Production.
 * Uses local webhook secret (never printed). Triggers real wa_master → Wasender outbound.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const site = path.resolve(__dirname, '..');
const secret = fs
  .readFileSync(path.join(site, '.wa-entry-prod-deploy/webhook-secret.local.txt'), 'utf8')
  .trim();
const host =
  process.argv[2] || 'https://kosmenu-qifacafft-bryanbencomo4s-projects.vercel.app';
const msgId = `wamid.real.${Date.now()}`;
const text = 'Hola, quiero ver el menú';
const payload = {
  event: 'messages.upsert',
  sessionId: 'ELMENUXFA1',
  timestamp: Math.floor(Date.now() / 1000),
  data: {
    messages: [
      {
        key: {
          id: msgId,
          fromMe: false,
          remoteJid: '584140821633@s.whatsapp.net',
          cleanedSenderPn: '584140821633',
          addressingMode: 'pn',
        },
        messageBody: text,
        message: { conversation: text },
      },
    ],
  },
};
const body = JSON.stringify(payload);

(async () => {
  const res = await fetch(`${host.replace(/\/$/, '')}/api/wa-entry/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-webhook-signature': secret,
    },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  const raw = await res.text();
  let json = null;
  try {
    json = JSON.parse(raw);
  } catch {
    /* ignore */
  }
  const out = {
    at: new Date().toISOString(),
    host,
    http: res.status,
    messageIdHash: createHash('sha256').update(msgId).digest('hex').slice(0, 12),
    action: json?.action || null,
    reason: json?.reason || null,
    replyCount: Array.isArray(json?.replies) ? json.replies.length : null,
    replyPreview: Array.isArray(json?.replies)
      ? String(json.replies[0]?.text || '')
          .slice(0, 180)
          .replace(/\s+/g, ' ')
      : null,
    chatId: json?.chatId || null,
    metrics: json?.metrics || null,
  };
  fs.writeFileSync(
    path.resolve(site, '../docs/QA/runs/prod-wa-first-real/inject-inbound.json'),
    JSON.stringify(out, null, 2),
  );
  console.log(JSON.stringify(out, null, 2));
  process.exit(res.status === 200 && json?.action === 'replied' ? 0 : 1);
})().catch((e) => {
  console.error('✖', e.message || e);
  process.exit(1);
});
