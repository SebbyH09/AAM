import { NextResponse } from 'next/server'
import { authorizeCronOrUser } from '@/lib/inventory/po/cronAuth'
import { resendConfigured } from '@/lib/email/resend'
import { describeOutcomes, syncInbox } from '@/lib/inventory/inbound/resendInbound'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Process recent emails received through Resend that haven't been handled yet
 * (the webhook normally does this as they arrive). GET is the daily Vercel Cron
 * safety net; POST is the "Check inbox now" button.
 *
 * Auth: `Authorization: Bearer ${CRON_SECRET}` or a signed-in user.
 */
async function handle(request: Request) {
  const caller = await authorizeCronOrUser(request)
  if (!caller.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!resendConfigured()) return NextResponse.json({ error: 'RESEND_API_KEY is not configured.' }, { status: 500 })

  try {
    const { checked, outcomes } = await syncInbox(caller.supabase)
    const errors = outcomes.flatMap((o) => o.errors)
    return NextResponse.json({
      message: outcomes.length ? `Inbox checked: ${describeOutcomes(outcomes)}.` : `Inbox checked: no new emails (${checked} recent).`,
      checked,
      outcomes,
      errors,
    })
  } catch (err) {
    console.error('[inbound] Sync error:', (err as Error).message)
    return NextResponse.json({ error: 'Inbox check failed: ' + (err as Error).message }, { status: 500 })
  }
}

export const GET = handle
export const POST = handle
