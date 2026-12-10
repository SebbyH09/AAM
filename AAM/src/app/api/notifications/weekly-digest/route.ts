import { NextResponse } from 'next/server'
import { authorizeCronOrUser } from '@/lib/inventory/po/cronAuth'
import { buildWeeklyDigestHtml, collectWeeklyDigest, digestSubject, sendWeeklyDigest } from '@/lib/notifications/weeklyDigest'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Weekly digest from the Notifications page. The Monday run is the Vercel
 * schedule `weekly-digest` (/api/schedules/weekly-digest).
 *
 *   GET  ?preview=1    the email as an HTML page; sends nothing
 *   POST { force }     "Send Weekly Digest Now"; force skips the once-a-week guard
 */
export async function GET(request: Request) {
  const caller = await authorizeCronOrUser(request)
  if (!caller.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const data = await collectWeeklyDigest(caller.supabase)
  const subject = digestSubject(data)
  return new NextResponse(
    `<!DOCTYPE html><html><head><title>${subject}</title></head><body style="background:#f3f4f6;padding:24px;">${buildWeeklyDigestHtml(data)}</body></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  )
}

export async function POST(request: Request) {
  const caller = await authorizeCronOrUser(request)
  if (!caller.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => ({}))
  try {
    return NextResponse.json(await sendWeeklyDigest(caller.supabase, { force: body?.force === true }))
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 })
  }
}
