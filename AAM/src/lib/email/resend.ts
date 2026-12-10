/**
 * Resend: outgoing notification email and the API client used to read
 * emails Resend receives. Server-only.
 *
 * Env:
 *   RESEND_API_KEY           API key (sending + reading received emails)
 *   NOTIFICATION_EMAIL_FROM  From address for outgoing mail
 *                            (default "Aera Asset Manager <assets@aeraassetmanager.app>")
 *   RESEND_WEBHOOK_SECRET    Signing secret (whsec_…) of the email.received webhook
 *   INBOUND_EMAIL_TO         Optional: only process received emails sent to this
 *                            address (e.g. orders@aeraassetmanager.app)
 */

import { Resend } from 'resend'

export const DEFAULT_FROM = 'Aera Asset Manager <assets@aeraassetmanager.app>'

export function resendConfigured(): boolean {
  const key = process.env.RESEND_API_KEY
  return !!key && key !== 'your-resend-api-key'
}

let client: Resend | null = null
export function getResend(): Resend {
  if (!resendConfigured()) throw new Error('RESEND_API_KEY is not configured.')
  if (!client) client = new Resend(process.env.RESEND_API_KEY)
  return client
}

export function fromAddress(): string {
  return process.env.NOTIFICATION_EMAIL_FROM || DEFAULT_FROM
}

/**
 * Send one email. Without an API key (local dev) the email is logged and
 * counted as sent. Returns false when Resend rejects it.
 */
export async function sendEmail(to: string | string[], subject: string, html: string): Promise<boolean> {
  if (!resendConfigured()) {
    console.log('[EMAIL]', { to, subject, html: html.slice(0, 200) })
    return true
  }
  try {
    const { error } = await getResend().emails.send({ from: fromAddress(), to, subject, html })
    if (error) {
      console.error('[email] Resend rejected email:', error.message)
      return false
    }
    return true
  } catch (err) {
    console.error('[email] Send failed:', (err as Error).message)
    return false
  }
}

export function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
