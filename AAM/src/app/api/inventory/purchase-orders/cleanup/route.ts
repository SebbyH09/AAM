import { NextResponse } from 'next/server'
import { authorizeCronOrUser } from '@/lib/inventory/po/cronAuth'
import { cleanupOldEmails } from '@/lib/inventory/po/emailPoller'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Permanently delete Prendio emails older than 7 days from the parser inbox
 * (replaces the old daily setInterval job). GET for Vercel Cron, POST manual.
 * Auth: `Authorization: Bearer ${CRON_SECRET}` or a signed-in user.
 */
async function handle(request: Request) {
  const caller = await authorizeCronOrUser(request)
  if (!caller.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { deletedCount, error } = await cleanupOldEmails()
  if (error) return NextResponse.json({ error: 'Cleanup failed: ' + error, deletedCount }, { status: 500 })
  return NextResponse.json({ message: `Cleanup complete. Deleted ${deletedCount} old email(s).`, deletedCount })
}

export const GET = handle
export const POST = handle
