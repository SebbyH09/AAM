import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { authorizeCronOrUser } from '@/lib/inventory/po/cronAuth'
import { runDailyAlerts } from '@/lib/notifications/dailyAlerts'

export const dynamic = 'force-dynamic'

/**
 * POST /api/notifications/send — the "Send Pending Notifications" button.
 * The daily run is the Vercel schedule `notification-alerts`
 * (/api/schedules/notification-alerts).
 */
export async function POST(request: Request) {
  const caller = await authorizeCronOrUser(request)
  if (!caller.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await runDailyAlerts(createServiceClient()))
}
