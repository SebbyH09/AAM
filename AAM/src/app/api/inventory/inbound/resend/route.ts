import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getResend } from '@/lib/email/resend'
import { processReceivedEmail } from '@/lib/inventory/inbound/resendInbound'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * POST /api/inventory/inbound/resend — Resend webhook for `email.received`.
 * Set it up in Resend → Webhooks with this URL and the email.received event,
 * and put its signing secret in RESEND_WEBHOOK_SECRET. Listed in the
 * middleware's publicRoutes; the signature is the auth.
 */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET
  if (!secret) {
    console.error('[inbound] RESEND_WEBHOOK_SECRET is not configured')
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 })
  }

  const payload = await request.text()
  let event
  try {
    event = getResend().webhooks.verify({
      payload,
      headers: {
        id: request.headers.get('svix-id') ?? '',
        timestamp: request.headers.get('svix-timestamp') ?? '',
        signature: request.headers.get('svix-signature') ?? '',
      },
      webhookSecret: secret,
    })
  } catch {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  if (event.type !== 'email.received') {
    return NextResponse.json({ ignored: event.type })
  }

  const outcome = await processReceivedEmail(createServiceClient(), event.data.email_id)
  // A failed attempt returns 500 so Resend retries the delivery.
  return NextResponse.json(outcome, { status: outcome.status === 'error' ? 500 : 200 })
}
