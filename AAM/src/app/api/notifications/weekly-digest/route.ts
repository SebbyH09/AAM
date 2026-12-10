import { NextResponse } from 'next/server'
import { authorizeCronOrUser } from '@/lib/inventory/po/cronAuth'
import { sendEmail } from '@/lib/email/resend'
import { buildWeeklyDigestHtml, collectWeeklyDigest, digestSubject } from '@/lib/notifications/weeklyDigest'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

/** Don't send a recipient a second digest within this many days (cron retries, button clicks). */
const RESEND_GUARD_DAYS = 6

/**
 * Weekly digest of contract renewals, maintenance and PMs completed.
 *
 *   GET  (Vercel Cron, Mondays)     send to every active 'weekly_digest' rule
 *   GET  ?preview=1 (signed in)     return the email as an HTML page, send nothing
 *   POST { force?: boolean }        "Send weekly digest now" button; force skips
 *                                   the once-a-week guard
 *
 * Auth: `Authorization: Bearer ${CRON_SECRET}` or a signed-in user.
 */
async function handle(request: Request) {
  const caller = await authorizeCronOrUser(request)
  if (!caller.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const supabase = caller.supabase
  const url = new URL(request.url)

  const data = await collectWeeklyDigest(supabase)
  const subject = digestSubject(data)
  const html = buildWeeklyDigestHtml(data)

  if (url.searchParams.get('preview')) {
    return new NextResponse(`<!DOCTYPE html><html><head><title>${subject}</title></head><body style="background:#f3f4f6;padding:24px;">${html}</body></html>`, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
  }

  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {}
  const force = body?.force === true

  const { data: rules, error } = await supabase
    .from('notification_rules')
    .select('id, email_to')
    .eq('type', 'weekly_digest')
    .eq('is_active', true)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // recipient → rule id (first rule that lists them)
  const recipients = new Map<string, string>()
  for (const rule of (rules ?? []) as { id: string; email_to: string[] }[]) {
    for (const email of rule.email_to ?? []) {
      const key = email.trim().toLowerCase()
      if (key && !recipients.has(key)) recipients.set(key, rule.id)
    }
  }
  if (recipients.size === 0) {
    return NextResponse.json({ message: 'No active weekly digest rules — add one on the Notifications page.', sent: 0, failed: 0 })
  }

  const since = new Date(Date.now() - RESEND_GUARD_DAYS * 86_400_000).toISOString()
  let sent = 0
  let failed = 0
  let skipped = 0
  for (const [email, ruleId] of recipients) {
    if (!force) {
      const { count } = await supabase
        .from('notification_log')
        .select('*', { count: 'exact', head: true })
        .eq('type', 'weekly_digest')
        .eq('recipient', email)
        .eq('status', 'sent')
        .gte('sent_at', since)
      if ((count ?? 0) > 0) {
        skipped++
        continue
      }
    }
    const ok = await sendEmail(email, subject, html)
    await supabase.from('notification_log').insert({
      rule_id: ruleId,
      type: 'weekly_digest',
      subject,
      recipient: email,
      related_type: 'weekly_digest',
      status: ok ? 'sent' : 'failed',
    })
    if (ok) sent++
    else failed++
  }

  return NextResponse.json({
    message: `Weekly digest: ${sent} sent, ${failed} failed${skipped ? `, ${skipped} already sent this week` : ''}`,
    sent,
    failed,
    skipped,
  })
}

export const GET = handle
export const POST = handle
