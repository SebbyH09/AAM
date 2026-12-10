import { handleSchedule } from '@vercel/schedules'
import { createServiceClient } from '@/lib/supabase/server'
import { runDailyAlerts } from '@/lib/notifications/dailyAlerts'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Vercel schedule `notification-alerts` (vercel.json): daily contract-expiry
 * and maintenance-due emails. Private — only Vercel's scheduler can invoke it.
 * Safe to repeat: each item is emailed at most once a day.
 */
export const POST = handleSchedule(async (metadata) => {
  const result = await runDailyAlerts(createServiceClient())
  console.log(`[schedules] ${metadata.name} ${metadata.executionId}: ${result.message}`)
})
