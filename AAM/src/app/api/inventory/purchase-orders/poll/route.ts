import { NextResponse } from 'next/server'
import { authorizeCronOrUser } from '@/lib/inventory/po/cronAuth'
import { pollInboxForPOs } from '@/lib/inventory/po/emailPoller'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * One poll cycle of the Prendio PO inbox (replaces the old 15-minute
 * setInterval poller). GET is what Vercel Cron calls; POST is kept for the
 * "Check inbox now" button / the old manual endpoint.
 *
 * Auth: `Authorization: Bearer ${CRON_SECRET}` or a signed-in user. This path
 * must be listed in the middleware's publicRoutes so cron requests aren't
 * redirected to /login.
 */
async function handle(request: Request) {
  const caller = await authorizeCronOrUser(request)
  if (!caller.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const out = await pollInboxForPOs(caller.supabase)
    if (out.error) {
      return NextResponse.json({ error: 'Poll failed: ' + out.error, ...out }, { status: 500 })
    }
    return NextResponse.json({
      message: `Poll complete. Processed ${out.results.length} PO(s).`,
      ...out,
    })
  } catch (err) {
    console.error('[purchaseOrders] Poll error:', (err as Error).message)
    return NextResponse.json({ error: 'Poll failed: ' + (err as Error).message }, { status: 500 })
  }
}

export const GET = handle
export const POST = handle
