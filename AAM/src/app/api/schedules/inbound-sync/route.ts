import { handleSchedule } from '@vercel/schedules'
import { createServiceClient } from '@/lib/supabase/server'
import { resendConfigured } from '@/lib/email/resend'
import { describeOutcomes, syncInbox } from '@/lib/inventory/inbound/resendInbound'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * Vercel schedule `inbound-sync` (vercel.json): safety net that processes any
 * received Resend emails the email.received webhook missed. Private — only
 * Vercel's scheduler can invoke it. Each email is processed once.
 */
export const POST = handleSchedule(async (metadata) => {
  if (!resendConfigured()) {
    console.warn(`[schedules] ${metadata.name}: RESEND_API_KEY is not configured; skipping`)
    return
  }
  const { checked, outcomes } = await syncInbox(createServiceClient())
  console.log(
    `[schedules] ${metadata.name} ${metadata.executionId}: ${outcomes.length ? describeOutcomes(outcomes) : `no new emails (${checked} recent)`}`,
  )
})
