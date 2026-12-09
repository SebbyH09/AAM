/**
 * Turning a PO PDF into an inv_purchase_orders row (shared by the email poller
 * and the manual upload route). Server-only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvPurchaseOrder } from '@/types/inventory'
import { extractTextFromPDF } from './pdfExtractor'
import { parsePOData } from './poParser'

export interface PdfSource {
  source: 'email' | 'manual_upload'
  subject?: string | null
  from?: string | null
  filename?: string | null
  receivedAt?: Date | null
}

/**
 * Extract → parse → insert a PO record with status pending_review (queued for
 * manual review on the Incoming Orders page). Throws on extract/parse/insert errors.
 */
export async function createPurchaseOrderFromPdf(
  supabase: SupabaseClient,
  pdf: Buffer | Uint8Array,
  meta: PdfSource,
): Promise<InvPurchaseOrder> {
  const rawText = await extractTextFromPDF(pdf)

  const parsedData = parsePOData(rawText, {
    emailSubject: meta.subject ?? undefined,
    emailFrom: meta.from ?? undefined,
    emailDate: meta.receivedAt ?? undefined,
    filename: meta.filename ?? undefined,
  })

  const emailMetadata: Record<string, string> = {}
  if (meta.subject) emailMetadata.subject = meta.subject
  if (meta.from) emailMetadata.from = meta.from
  if (meta.filename) emailMetadata.filename = meta.filename

  const { data, error } = await supabase
    .from('inv_purchase_orders')
    .insert({
      source: meta.source,
      email_metadata: emailMetadata,
      raw_text: rawText,
      parsed_data: parsedData,
      status: 'pending_review',
      email_received_at: (meta.receivedAt ?? new Date()).toISOString(),
    })
    .select('*')
    .single()
  if (error) throw new Error(`Could not save purchase order: ${error.message}`)

  const po = data as InvPurchaseOrder
  console.log(`[purchaseOrders] PO saved: ${po.id} (status: pending_review — awaiting review in Incoming Orders)`)
  if (parsedData.warnings.length > 0) {
    console.log(`[purchaseOrders] PO ${po.id} has parse warnings: ${parsedData.warnings.join(', ')}`)
  }
  return po
}

/** Short summary returned by the poll / upload routes. */
export function summarizePO(po: InvPurchaseOrder) {
  return {
    id: po.id,
    po_number: po.parsed_data?.po_number ?? null,
    vendor: po.parsed_data?.vendor ?? null,
    line_items: po.parsed_data?.line_items?.length ?? 0,
    total: po.parsed_data?.total ?? null,
    warnings: po.parsed_data?.warnings ?? [],
    filename: po.email_metadata?.filename ?? null,
  }
}
