import { NextResponse } from 'next/server';

import { processDueSpaReminderJobs } from '../../chat/_lib/load-spa-appointments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Due Spa reminder worker (Google Calendar–style 24h / 2h).
 * Auth: CRON_SECRET bearer. Real WhatsApp stays allowlist-gated in the sender.
 */
function authorized(req: Request): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return false;
  const header = req.headers.get('authorization') || '';
  const bearer = header.replace(/^Bearer\s+/i, '').trim();
  const alt = (req.headers.get('x-cron-secret') || '').trim();
  return bearer === secret || alt === secret;
}

export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const result = await processDueSpaReminderJobs({ limit: 30 });
  return NextResponse.json({ ok: true, ...result });
}

export async function GET(req: Request) {
  return POST(req);
}
