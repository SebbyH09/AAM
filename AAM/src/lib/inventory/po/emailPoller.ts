/**
 * Polls the parser Gmail inbox for Prendio PO confirmation emails, turns each
 * PDF attachment into a pending_review purchase order, and deletes Prendio
 * emails older than 7 days (port of services/emailPoller.js). Server-only.
 *
 * The old app ran these on setInterval timers (poll every 15 min, cleanup
 * daily). On Vercel each run is one request to
 *   GET /api/inventory/purchase-orders/poll     (one poll cycle)
 *   GET /api/inventory/purchase-orders/cleanup  (one cleanup pass)
 * triggered by Vercel Cron or the "Check inbox now" button.
 *
 * Env: PARSER_EMAIL, PARSER_APP_PASSWORD (Gmail app password),
 *      PRENDIO_EMAIL_SENDER (default noreply@procure.prendio.com).
 */

import { ImapFlow } from 'imapflow'
import { simpleParser, type ParsedMail } from 'mailparser'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createPurchaseOrderFromPdf, summarizePO } from './purchaseOrders'

const DEFAULT_SENDER = 'noreply@procure.prendio.com'
const CLEANUP_AFTER_DAYS = 7

export function emailPollerConfigured(): boolean {
  return !!(process.env.PARSER_EMAIL && process.env.PARSER_APP_PASSWORD)
}

function prendioSender(): string {
  return process.env.PRENDIO_EMAIL_SENDER || DEFAULT_SENDER
}

function createImapClient() {
  return new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: {
      user: process.env.PARSER_EMAIL || '',
      pass: process.env.PARSER_APP_PASSWORD || '',
    },
    logger: false,
  })
}

export type PolledPO = ReturnType<typeof summarizePO>

export interface PollResult {
  results: PolledPO[]
  emailsFound: number
  errors: string[]
  /** Set when the inbox could not be read at all (bad credentials, network…). */
  error?: string
}

// ─────────────────────────────────────────────
// JOB 1: POLL FOR NEW PO EMAILS
// ─────────────────────────────────────────────

export async function pollInboxForPOs(supabase: SupabaseClient): Promise<PollResult> {
  console.log(`[emailPoller] Polling inbox at ${new Date().toISOString()}`)
  const out: PollResult = { results: [], emailsFound: 0, errors: [] }

  if (!emailPollerConfigured()) {
    out.error = 'PARSER_EMAIL / PARSER_APP_PASSWORD are not configured.'
    return out
  }

  const client = createImapClient()
  try {
    await client.connect()
    const lock = await client.getMailboxLock('INBOX')
    try {
      // Unseen emails from the Prendio sender
      const uids = await client.search({ seen: false, from: prendioSender() }, { uid: true })
      if (!uids || uids.length === 0) {
        console.log('[emailPoller] No new PO emails.')
        return out
      }

      out.emailsFound = uids.length
      console.log(`[emailPoller] Found ${uids.length} new Prendio email(s).`)

      for (const uid of uids) {
        try {
          const message = await client.fetchOne(String(uid), { source: true }, { uid: true })
          if (!message || !message.source) throw new Error('Message has no source')
          const parsed = await simpleParser(message.source)
          const { saved, errors } = await processEmail(supabase, parsed)
          out.results.push(...saved)
          out.errors.push(...errors)

          // Mark as seen so it isn't processed again
          await client.messageFlagsAdd([uid], ['\\Seen'], { uid: true })
        } catch (err) {
          const msg = `Error processing UID ${uid}: ${(err as Error).message}`
          console.error(`[emailPoller] ${msg}`)
          out.errors.push(msg)
        }
      }
    } finally {
      lock.release()
    }
  } catch (err) {
    console.error('[emailPoller] Poll error:', (err as Error).message)
    out.error = (err as Error).message
  } finally {
    await client.logout().catch(() => {})
  }

  return out
}

// ─────────────────────────────────────────────
// PROCESS A SINGLE EMAIL
// ─────────────────────────────────────────────

async function processEmail(
  supabase: SupabaseClient,
  email: ParsedMail,
): Promise<{ saved: PolledPO[]; errors: string[] }> {
  const { subject, from, date, attachments } = email
  const saved: PolledPO[] = []
  const errors: string[] = []

  const pdfs = (attachments || []).filter(
    (att) => att.contentType === 'application/pdf' || (att.filename && att.filename.toLowerCase().endsWith('.pdf')),
  )
  if (pdfs.length === 0) {
    console.log(`[emailPoller] No PDF in email "${subject}" — skipping.`)
    return { saved, errors }
  }

  for (const attachment of pdfs) {
    try {
      const po = await createPurchaseOrderFromPdf(supabase, attachment.content, {
        source: 'email',
        subject: subject ?? null,
        from: from?.text ?? null,
        filename: attachment.filename ?? null,
        receivedAt: date ?? new Date(),
      })
      saved.push(summarizePO(po))
    } catch (err) {
      const msg = `Failed on attachment "${attachment.filename}": ${(err as Error).message}`
      console.error(`[emailPoller] ${msg}`)
      errors.push(msg)
    }
  }

  return { saved, errors }
}

// ─────────────────────────────────────────────
// JOB 2: EMAIL CLEANUP — DELETE AFTER 7 DAYS
// ─────────────────────────────────────────────

/**
 * Permanently deletes Prendio emails older than 7 days from the inbox
 * (flag \Deleted, then expunge). PO records are kept permanently.
 */
export async function cleanupOldEmails(): Promise<{ deletedCount: number; error?: string }> {
  console.log(`[emailPoller] Running cleanup at ${new Date().toISOString()}`)

  if (!emailPollerConfigured()) {
    return { deletedCount: 0, error: 'PARSER_EMAIL / PARSER_APP_PASSWORD are not configured.' }
  }

  const client = createImapClient()
  let deletedCount = 0
  let error: string | undefined

  try {
    await client.connect()
    const lock = await client.getMailboxLock('INBOX')
    try {
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - CLEANUP_AFTER_DAYS)
      console.log(`[emailPoller] Deleting Prendio emails before ${cutoff.toISOString()}`)

      const uids = await client.search({ from: prendioSender(), before: cutoff }, { uid: true })
      if (!uids || uids.length === 0) {
        console.log('[emailPoller] No old emails to delete.')
        return { deletedCount: 0 }
      }

      console.log(`[emailPoller] Flagging ${uids.length} email(s) for deletion.`)
      await client.messageFlagsAdd(uids, ['\\Deleted'], { uid: true })
      await client.messageDelete(uids, { uid: true })

      deletedCount = uids.length
      console.log(`[emailPoller] Deleted ${deletedCount} old Prendio email(s).`)
    } finally {
      lock.release()
    }
  } catch (err) {
    console.error('[emailPoller] Cleanup error:', (err as Error).message)
    error = (err as Error).message
  } finally {
    await client.logout().catch(() => {})
  }

  return { deletedCount, error }
}
