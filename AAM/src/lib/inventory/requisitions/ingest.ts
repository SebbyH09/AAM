/**
 * Saves a parsed requisition email: every line is tracked; lines whose part #
 * matches an inventory item's catalog # (or one of its alternates') are queued
 * for the Order Cart (cart_status 'pending'). Matched lines also record how the
 * requisition price compares with the inventory price (saving / increase).
 * Server-only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvItem } from '@/types/inventory'
import { fetchAllRows } from '@/lib/inventory/orders'
import { unitCost } from '@/lib/inventory/shared'
import { htmlToText, normalizePartNumber, parseRequisitionEmail, type ParsedRequisitionEmail } from './parser'
import { comparePrice, splitPersonName } from './shared'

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
  /** Matched lines dearer than the inventory price, waiting for confirmation. */
  priceIncreases: number
}

export interface IngestResult {
  requisitions: IngestedRequisition[]
  /** Requisition numbers already on file (email received twice). */
  duplicates: string[]
  /** Requisition numbers someone deleted; emails about them are skipped. */
  deleted: string[]
}

/**
 * True if the requisition was deleted on the Requisitions page. Treated as not
 * deleted if the add_order_price_edits_and_requisition_deletes migration has
 * not been run yet.
 */
async function wasDeleted(supabase: SupabaseClient, requisitionNumber: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('inv_deleted_requisitions')
    .select('requisition_number')
    .eq('requisition_number', requisitionNumber)
    .maybeSingle()
  return !error && !!data
}

type ItemMatch = { itemId: string; variant: string; price: number }

/** normalized catalog # → item. Primary catalogs win over alternates. */
async function loadCatalogIndex(supabase: SupabaseClient): Promise<Map<string, ItemMatch>> {
  const rows = await fetchAllRows<Pick<InvItem, 'id' | 'catalog' | 'alternate_items' | 'cost' | 'active_quote' | 'active_prepaid'>>(
    (from, to) =>
      supabase
        .from('inv_items')
        .select('id, catalog, alternate_items, cost, active_quote, active_prepaid')
        .eq('is_active', true)
        .range(from, to),
  )
  const index = new Map<string, ItemMatch>()
  for (const it of rows) {
    const key = normalizePartNumber(it.catalog)
    if (key && !index.has(key)) index.set(key, { itemId: it.id, variant: 'Primary', price: unitCost(it) })
  }
  for (const it of rows) {
    ;(it.alternate_items || []).forEach((alt, i) => {
      const key = normalizePartNumber(alt?.catalog_number)
      // An alternate is compared with the item's (primary) price: buying it
      // instead of the primary is what makes the saving or the increase.
      if (key && !index.has(key)) index.set(key, { itemId: it.id, variant: `Alternate ${i + 1}`, price: unitCost(it) })
    })
  }
  return index
}

/** Columns added by add_requisition_analytics_and_pricing.sql. */
const NEW_COLUMNS = [
  'submitted_first_name',
  'submitted_last_name',
  'reference_price',
  'price_difference',
  'price_impact',
  'price_status',
] as const

/** True when PostgREST says a column doesn't exist (migration not run yet). */
function isMissingColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  return error.code === 'PGRST204' || error.code === '42703' || /column .* (does not exist|not find)/i.test(error.message || '')
}

function withoutNewColumns<T extends Record<string, unknown>>(row: T): T {
  const copy: Record<string, unknown> = { ...row }
  for (const c of NEW_COLUMNS) delete copy[c]
  return copy as T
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
  const result: IngestResult = { requisitions: [], duplicates: [], deleted: [] }
  const receivedAt = input.receivedAt ? new Date(input.receivedAt).toISOString() : new Date().toISOString()
  const submitter = splitPersonName(parsed.submitted_by)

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
    if (await wasDeleted(supabase, req.requisition_number)) {
      // Emails about a deleted requisition stay out. Pasting it in by hand is
      // deliberate, so that brings it back.
      if (input.source !== 'manual') {
        result.deleted.push(req.requisition_number)
        continue
      }
      await supabase.from('inv_deleted_requisitions').delete().eq('requisition_number', req.requisition_number)
    }

    const reqRow = {
      requisition_number: req.requisition_number,
      cart_number: parsed.cart_number,
      company: parsed.company,
      submitted_by: parsed.submitted_by,
      submitted_first_name: submitter.first,
      submitted_last_name: submitter.last,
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
    }
    let { data: created, error } = await supabase.from('inv_requisitions').insert(reqRow).select('id').single()
    if (isMissingColumn(error)) {
      // Keep receiving emails even before the analytics migration has been run
      console.warn('[requisitions] Run add_requisition_analytics_and_pricing.sql — saving without names / prices')
      ;({ data: created, error } = await supabase.from('inv_requisitions').insert(withoutNewColumns(reqRow)).select('id').single())
    }
    if (error || !created) {
      // Lost a race with another delivery of the same email
      if (error?.code === '23505') {
        result.duplicates.push(req.requisition_number)
        continue
      }
      throw new Error(`Could not save requisition ${req.requisition_number}: ${error?.message ?? 'no row returned'}`)
    }

    let matched = 0
    let priceIncreases = 0
    const lineRows = req.lines.map((l, i) => {
      const match = index.get(normalizePartNumber(l.part_number))
      if (match) matched++
      const price = match ? comparePrice(l.unit_price, match.price, l.quantity) : comparePrice(null, null, null)
      if (price.price_status === 'pending') priceIncreases++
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
        submitted_first_name: submitter.first,
        submitted_last_name: submitter.last,
        matched_item_id: match?.itemId ?? null,
        matched_variant: match?.variant ?? null,
        cart_status: match ? 'pending' : 'tracked',
        ...price,
        sort_order: i,
      }
    })
    let { error: lineError } = await supabase.from('inv_requisition_lines').insert(lineRows)
    if (isMissingColumn(lineError)) {
      ;({ error: lineError } = await supabase.from('inv_requisition_lines').insert(lineRows.map(withoutNewColumns)))
    }
    if (lineError) {
      await supabase.from('inv_requisitions').delete().eq('id', created.id)
      throw new Error(`Could not save lines of requisition ${req.requisition_number}: ${lineError.message}`)
    }

    console.log(
      `[requisitions] Saved ${req.requisition_number} (${req.vendor ?? 'no vendor'}): ${lineRows.length} line(s), ${matched} matched to inventory, ${priceIncreases} price increase(s) to confirm`,
    )
    result.requisitions.push({
      id: created.id,
      requisition_number: req.requisition_number,
      vendor: req.vendor,
      submitted_by: parsed.submitted_by,
      lines: lineRows.length,
      matched,
      priceIncreases,
    })
  }

  return result
}
