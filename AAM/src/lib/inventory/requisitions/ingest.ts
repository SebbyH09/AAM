/**
 * Saves a parsed requisition email: every line is tracked; lines whose part #
 * matches an inventory item's catalog # (or one of its alternates') are queued
 * for the Order Cart (cart_status 'pending'). Server-only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvItem } from '@/types/inventory'
import { fetchAllRows } from '@/lib/inventory/orders'
import { htmlToText, normalizePartNumber, parseRequisitionEmail, type ParsedRequisitionEmail } from './parser'

export interface RequisitionEmailInput {
  subject?: string | null
  from?: string | null
  html?: string | null
  text?: string | null
  receivedAt?: Date | string | null
  source: 'email' | 'manual'
  resendEmailId?: string | null
}

export interface IngestedRequisition {
  id: string
  requisition_number: string
  vendor: string | null
  submitted_by: string | null
  lines: number
  matched: number
}

export interface IngestResult {
  requisitions: IngestedRequisition[]
  /** Requisition numbers already on file (email received twice). */
  duplicates: string[]
}

type ItemMatch = { itemId: string; variant: string }

/** normalized catalog # → item. Primary catalogs win over alternates. */
async function loadCatalogIndex(supabase: SupabaseClient): Promise<Map<string, ItemMatch>> {
  const rows = await fetchAllRows<Pick<InvItem, 'id' | 'catalog' | 'alternate_items'>>((from, to) =>
    supabase.from('inv_items').select('id, catalog, alternate_items').eq('is_active', true).range(from, to),
  )
  const index = new Map<string, ItemMatch>()
  for (const it of rows) {
    const key = normalizePartNumber(it.catalog)
    if (key && !index.has(key)) index.set(key, { itemId: it.id, variant: 'Primary' })
  }
  for (const it of rows) {
    ;(it.alternate_items || []).forEach((alt, i) => {
      const key = normalizePartNumber(alt?.catalog_number)
      if (key && !index.has(key)) index.set(key, { itemId: it.id, variant: `Alternate ${i + 1}` })
    })
  }
  return index
}

export function emailBodyText(input: Pick<RequisitionEmailInput, 'html' | 'text'>): string {
  if (input.html && input.html.trim()) return htmlToText(input.html)
  return input.text || ''
}

/** Parse only; null when the body holds no requisition line items. */
export function parseRequisitionInput(input: Pick<RequisitionEmailInput, 'html' | 'text'>): ParsedRequisitionEmail | null {
  return parseRequisitionEmail(emailBodyText(input))
}

/**
 * Parse and save. Returns null when the email holds no requisition. Throws on
 * database errors.
 */
export async function ingestRequisitionEmail(
  supabase: SupabaseClient,
  input: RequisitionEmailInput,
): Promise<IngestResult | null> {
  const rawText = emailBodyText(input)
  const parsed = parseRequisitionEmail(rawText)
  if (!parsed) return null

  const index = await loadCatalogIndex(supabase)
  const result: IngestResult = { requisitions: [], duplicates: [] }
  const receivedAt = input.receivedAt ? new Date(input.receivedAt).toISOString() : new Date().toISOString()

  for (const req of parsed.requisitions) {
    const { data: existing } = await supabase
      .from('inv_requisitions')
      .select('id')
      .eq('requisition_number', req.requisition_number)
      .maybeSingle()
    if (existing) {
      result.duplicates.push(req.requisition_number)
      continue
    }

    const { data: created, error } = await supabase
      .from('inv_requisitions')
      .insert({
        requisition_number: req.requisition_number,
        cart_number: parsed.cart_number,
        company: parsed.company,
        submitted_by: parsed.submitted_by,
        submitted_date: parsed.submitted_date,
        submitted_time: parsed.submitted_time,
        vendor: req.vendor,
        total: req.total,
        currency: req.currency,
        approval_note: parsed.approval_note,
        source: input.source,
        resend_email_id: input.resendEmailId ?? null,
        email_subject: input.subject ?? null,
        email_from: input.from ?? null,
        email_received_at: receivedAt,
        raw_text: rawText.slice(0, 100_000),
      })
      .select('id')
      .single()
    if (error) {
      // Lost a race with another delivery of the same email
      if (error.code === '23505') {
        result.duplicates.push(req.requisition_number)
        continue
      }
      throw new Error(`Could not save requisition ${req.requisition_number}: ${error.message}`)
    }

    let matched = 0
    const lineRows = req.lines.map((l, i) => {
      const match = index.get(normalizePartNumber(l.part_number))
      if (match) matched++
      return {
        requisition_id: created.id,
        line_number: l.line_number,
        quantity: l.quantity,
        part_number: l.part_number,
        description: l.description,
        date_needed: l.date_needed,
        unit_price: l.unit_price,
        amount: l.amount,
        department: l.department,
        gl_account: l.gl_account,
        program: l.program,
        vendor: req.vendor,
        submitted_by: parsed.submitted_by,
        matched_item_id: match?.itemId ?? null,
        matched_variant: match?.variant ?? null,
        cart_status: match ? 'pending' : 'tracked',
        sort_order: i,
      }
    })
    const { error: lineError } = await supabase.from('inv_requisition_lines').insert(lineRows)
    if (lineError) {
      await supabase.from('inv_requisitions').delete().eq('id', created.id)
      throw new Error(`Could not save lines of requisition ${req.requisition_number}: ${lineError.message}`)
    }

    console.log(
      `[requisitions] Saved ${req.requisition_number} (${req.vendor ?? 'no vendor'}): ${lineRows.length} line(s), ${matched} matched to inventory`,
    )
    result.requisitions.push({
      id: created.id,
      requisition_number: req.requisition_number,
      vendor: req.vendor,
      submitted_by: parsed.submitted_by,
      lines: lineRows.length,
      matched,
    })
  }

  return result
}
