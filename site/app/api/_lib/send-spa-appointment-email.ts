import 'server-only';

import { Resend } from 'resend';

import { supportEmail } from '../../_lib/public-site-config';
import { escapeHtml, sanitizeDisplayName } from './send-order-validation';

export type SendSpaAppointmentEmailInput = {
  clientEmail: string;
  clientName?: string | null;
  businessName?: string | null;
  subject: string;
  /** Plain text body (WhatsApp-style). Converted to simple HTML. */
  textBody: string;
  appointmentUrl?: string | null;
};

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function canSendSpaAppointmentEmail() {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

function plainToHtmlParagraphs(text: string): string {
  const escaped = escapeHtml(text);
  return escaped
    .split(/\n{2,}/)
    .map((block) => {
      const withBreaks = block.replace(/\n/g, '<br/>');
      return `<p style="margin:0 0 14px 0;color:#1F1147;font-size:15px;line-height:1.6;">${withBreaks}</p>`;
    })
    .join('');
}

export type SendSpaAppointmentEmailResult =
  | { ok: true; id?: string; skipped?: undefined; reason?: undefined }
  | { ok: false; skipped: boolean; reason: string };

export async function sendSpaAppointmentEmail(
  input: SendSpaAppointmentEmailInput,
): Promise<SendSpaAppointmentEmailResult> {
  const clientEmail = (input.clientEmail ?? '').trim().toLowerCase();
  if (
    !clientEmail ||
    !emailRegex.test(clientEmail) ||
    clientEmail.includes('\n') ||
    clientEmail.includes('\r')
  ) {
    return { ok: false as const, skipped: true, reason: 'invalid-client-email' };
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (!resendApiKey) {
    return { ok: false as const, skipped: true, reason: 'resend-not-configured' };
  }

  const fromEmail =
    process.env.RESEND_FROM_EMAIL?.trim() || `elmenuxfa.com <${supportEmail}>`;
  const resend = new Resend(resendApiKey);

  const businessName = sanitizeDisplayName(
    input.businessName ?? '',
    'tu cita',
  );
  const clientName = sanitizeDisplayName(input.clientName ?? '', '');
  const subject = (input.subject || `Actualización de tu cita · ${businessName}`)
    .trim()
    .slice(0, 180);
  const appointmentUrl = (input.appointmentUrl || '').trim();
  const textBody = String(input.textBody || '')
    .replace(/\*/g, '')
    .replace(/_/g, '')
    .trim();
  if (!textBody) {
    return { ok: false as const, skipped: true, reason: 'empty-body' };
  }

  const safeBiz = escapeHtml(businessName);
  const safeName = clientName ? escapeHtml(clientName) : '';
  const bodyHtml = plainToHtmlParagraphs(textBody);
  const cta =
    appointmentUrl && /^https:\/\//i.test(appointmentUrl)
      ? `<p style="margin:8px 0 0 0;">
           <a href="${appointmentUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"
              style="display:inline-block;background:#5B21B6;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:12px 18px;border-radius:999px;">
             Ver detalles de la cita
           </a>
         </p>`
      : '';

  const html = `
<!doctype html>
<html lang="es">
  <body style="margin:0;padding:0;background-color:#F6F2FF;font-family:Arial,Helvetica,sans-serif;color:#1F1147;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F6F2FF;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background-color:#FFFFFF;border:1px solid #E3D8F8;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="background-color:#5B21B6;padding:28px 24px;text-align:center;">
                <p style="margin:0;color:#EDE9FE;font-size:12px;letter-spacing:2px;font-weight:700;text-transform:uppercase;">elmenuxfa.com</p>
                <h1 style="margin:10px 0 0 0;color:#FFFFFF;font-size:28px;line-height:1.2;font-weight:800;">${safeBiz}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:28px 24px 8px 24px;">
                ${
                  safeName
                    ? `<p style="margin:0 0 12px 0;color:#6B5A92;font-size:14px;">Para ${safeName}</p>`
                    : ''
                }
                ${bodyHtml}
                ${cta}
              </td>
            </tr>
            <tr>
              <td style="padding:8px 24px 28px 24px;">
                <p style="margin:0;color:#9B8EC0;font-size:12px;line-height:1.5;">
                  Este correo es informativo. No respondas a este mensaje.
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`.trim();

  try {
    const result = await resend.emails.send({
      from: fromEmail,
      to: [clientEmail],
      subject,
      text: textBody,
      html,
    });
    if (result.error) {
      return {
        ok: false as const,
        skipped: false,
        reason: result.error.message?.slice(0, 200) || 'resend_send_failed',
      };
    }
    return { ok: true as const, id: result.data?.id };
  } catch (err) {
    return {
      ok: false as const,
      skipped: false,
      reason:
        err instanceof Error ? err.message.slice(0, 200) : 'resend_send_failed',
    };
  }
}
