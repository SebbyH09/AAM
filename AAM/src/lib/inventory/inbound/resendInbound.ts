/**
 * Emails received through Resend (replaces the old Gmail IMAP poller).
 *
 * Resend calls POST /api/inventory/inbound/resend with an `email.received`
 * event; "Check inbox now" (and a daily cron as a safety net) calls
 * /api/inventory/inbound/sync, which lists recent received emails and processes
 * any the webhook missed. Each Resend email id is processed once
 * (inv_inbound_emails).
 *
 * What an email becomes:
 *   - a requisition notification (e.g. Prendio "New Requisition Created") →
 *     inv_requisitions / inv_requisition_lines (matched lines → Order Cart)
 *   - a Prendio PO email with PDF attachment(s) → inv_purchase_orders
 *     (pending_review on the Incoming POs page)
 *   - anything else → ignored (still logged)
 *
 * Server-only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { getResend } from '@/lib/email/resend'
import { createPurchaseOrderFromPdf, summarizePO } from '@/lib/inventory/po/purchaseOrders'
import { emailBodyText, ingestRequisitionEmail, type IngestResult } from '@/lib/inventory/requisitions/ingest'
import { looksLikeRequisitionEmail } from '@/lib/inventory/requisitions/parser'

const DEFAULT_PRENDIO_SENDER = 'noreply@procure.prendio.com'

export type InboundStatus = 'requisition' | 'purchase_order' | 'ignored' | 'error' | 'already_processed'

export interface InboundOutcome {
  emailId: string
  subject: string | null
  status: InboundStatus
  requisitions?: IngestResult
  purchaseOrders?: ReturnType<typeof summarizePO>[]
  errors: string[]
  reason?: string
}

function addressOf(s: string): string {
  const m = s.match(/<([^>]+)>/)
  return (m ? m[1] : s).trim().toLowerCase()
}

function isAddressedToInbox(to: string[]): boolean {
  const inbox = process.env.INBOUND_EMAIL_TO
  if (!inbox) return true
  const want = addressOf(inbox)
  return to.some((t) => addressOf(t) === want)
}

function isPurchaseOrderEmail(from: string, subject: string, text: string): boolean {
  const sender = (process.env.PRENDIO_EMAIL_SENDER || DEFAULT_PRENDIO_SENDER).toLowerCase()
  if (from.toLowerCase().includes(sender)) return true
  // Forwarded PO emails: the original sender / subject is in the body
  if (text.toLowerCase().includes(sender)) return true
  return /prendio|purchase\s+order|\bP\.?O\.?\s*#?\s*\d/i.test(subject)
}

function isPdf(att: { content_type: string; filename: string | null }) {
  return att.content_type === 'application/pdf' || !!att.filename?.toLowerCase().endsWith('.pdf')
}

/** Claim an email id. Returns false if it was already processed (or is being processed). */
async function claim(supabase: SupabaseClient, emailId: string): Promise<boolean> {
  const { error } = await supabase.from('inv_inbound_emails').insert({ resend_email_id: emailId, status: 'processing' })
  if (!error) return true
  if (error.code !== '23505') throw new Error(error.message)
  // Already seen: retry only when the earlier attempt failed.
  const { data } = await supabase
    .from('inv_inbound_emails')
    .update({ status: 'processing', error: null })
    .eq('resend_email_id', emailId)
    .eq('status', 'error')
    .select('id')
  return (data ?? []).length > 0
}

export async function processReceivedEmail(supabase: SupabaseClient, emailId: string): Promise<InboundOutcome> {
  if (!(await claim(supabase, emailId))) {
    return { emailId, subject: null, status: 'already_processed', errors: [] }
  }

  const outcome: InboundOutcome = { emailId, subject: null, status: 'ignored', errors: [] }
  try {
    const resend = getResend()
    const { data: email, error } = await resend.emails.receiving.get(emailId)
    if (error || !email) throw new Error(`Could not fetch received email: ${error?.message ?? 'not found'}`)

    outcome.subject = email.subject ?? null
    await supabase
      .from('inv_inbound_emails')
      .update({
        from_address: email.from,
        to_addresses: email.to ?? [],
        subject: email.subject,
        received_at: email.created_at,
      })
      .eq('resend_email_id', emailId)

    if (!isAddressedToInbox(email.to ?? [])) {
      outcome.reason = `Not addressed to ${process.env.INBOUND_EMAIL_TO}`
    } else {
      const text = emailBodyText(email)

      // 1. Requisition notification
      if (looksLikeRequisitionEmail(email.subject, text)) {
        const reqs = await ingestRequisitionEmail(supabase, {
          subject: email.subject,
          from: email.from,
          html: email.html,
          text: email.text,
          receivedAt: email.created_at,
          source: 'email',
          resendEmailId: emailId,
        })
        if (reqs) {
          outcome.status = 'requisition'
          outcome.requisitions = reqs
        }
      }

      // 2. PO PDF(s)
      const pdfMeta = (email.attachments ?? []).filter(isPdf)
      if (pdfMeta.length > 0 && isPurchaseOrderEmail(email.from, email.subject ?? '', text)) {
        const { data: list, error: listError } = await resend.emails.receiving.attachments.list({ emailId })
        if (listError || !list) throw new Error(`Could not list attachments: ${listError?.message ?? 'unknown error'}`)
        outcome.purchaseOrders = []
        for (const att of list.data.filter((a) => isPdf({ content_type: a.content_type, filename: a.filename ?? null }))) {
          try {
            const res = await fetch(att.download_url)
            if (!res.ok) throw new Error(`download failed (${res.status})`)
            const pdf = Buffer.from(await res.arrayBuffer())
            const po = await createPurchaseOrderFromPdf(supabase, pdf, {
              source: 'email',
              subject: email.subject ?? null,
              from: email.from,
              filename: att.filename ?? null,
              receivedAt: new Date(email.created_at),
            })
            outcome.purchaseOrders.push(summarizePO(po))
          } catch (err) {
            outcome.errors.push(`Attachment "${att.filename}": ${(err as Error).message}`)
          }
        }
        if (outcome.purchaseOrders.length > 0 && outcome.status === 'ignored') outcome.status = 'purchase_order'
      }

      if (outcome.status === 'ignored' && !outcome.reason) {
        outcome.reason = 'No requisition or purchase order found'
      }
    }

    await supabase
      .from('inv_inbound_emails')
      .update({
        status: outcome.status,
        result: {
          requisitions: outcome.requisitions ?? null,
          purchaseOrders: outcome.purchaseOrders ?? null,
          reason: outcome.reason ?? null,
        },
        error: outcome.errors.length ? outcome.errors.join('; ') : null,
        processed_at: new Date().toISOString(),
      })
      .eq('resend_email_id', emailId)
    return outcome
  } catch (err) {
    const msg = (err as Error).message
    console.error(`[inbound] Email ${emailId} failed:`, msg)
    await supabase
      .from('inv_inbound_emails')
      .update({ status: 'error', error: msg, processed_at: new Date().toISOString() })
      .eq('resend_email_id', emailId)
    return { ...outcome, status: 'error', errors: [...outcome.errors, msg] }
  }
}

export interface SyncResult {
  checked: number
  outcomes: InboundOutcome[]
}

/** Process recent received emails that haven't been processed yet. */
export async function syncInbox(supabase: SupabaseClient, limit = 50): Promise<SyncResult> {
  const { data, error } = await getResend().emails.receiving.list({ limit })
  if (error || !data) throw new Error(`Could not list received emails: ${error?.message ?? 'unknown error'}`)

  const ids = data.data.map((e) => e.id)
  const { data: seen } = ids.length
    ? await supabase.from('inv_inbound_emails').select('resend_email_id, status').in('resend_email_id', ids)
    : { data: [] }
  const done = new Set(
    ((seen ?? []) as { resend_email_id: string; status: string }[])
      .filter((r) => r.status !== 'error')
      .map((r) => r.resend_email_id),
  )

  const outcomes: InboundOutcome[] = []
  // Oldest first, so requisitions keep their arrival order
  for (const id of ids.filter((i) => !done.has(i)).reverse()) {
    outcomes.push(await processReceivedEmail(supabase, id))
  }
  return { checked: ids.length, outcomes }
}

export function describeOutcomes(outcomes: InboundOutcome[]): string {
  const reqs = outcomes.flatMap((o) => o.requisitions?.requisitions ?? [])
  const pos = outcomes.flatMap((o) => o.purchaseOrders ?? [])
  const matched = reqs.reduce((s, r) => s + r.matched, 0)
  const parts = [`${outcomes.length} new email${outcomes.length !== 1 ? 's' : ''}`]
  if (reqs.length) parts.push(`${reqs.length} requisition${reqs.length !== 1 ? 's' : ''} (${matched} line${matched !== 1 ? 's' : ''} matched to inventory)`)
  if (pos.length) parts.push(`${pos.length} PO${pos.length !== 1 ? 's' : ''}`)
  return parts.join(', ')
}
