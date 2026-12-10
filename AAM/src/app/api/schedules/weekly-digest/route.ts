import { handleSchedule } from '@vercel/schedules'
import { createServiceClient } from '@/lib/supabase/server'
import { sendWeeklyDigest } from '@/lib/notifications/weeklyDigest'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Vercel schedule `weekly-digest` (vercel.json): Monday morning activity
 * summary. Private — only Vercel's scheduler can invoke it. The week is taken
 * from the scheduled time, so a late or repeated delivery reports the same
 * week, and recipients already sent this week's digest are skipped.
 */
export const POST = handleSchedule(async (metadata) => {
  const result = await sendWeeklyDigest(createServiceClient(), { now: metadata.scheduledAt })
  console.log(`[schedules] ${metadata.name} ${metadata.executionId}: ${result.message}`)
})
