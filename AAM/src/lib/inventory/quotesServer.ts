// Server-only quote helpers (port of the helper functions in the old routes/quotes.js).
import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvActiveQuote, InvItem, InvQuote, InvQuoteLineItem } from '@/types/inventory'
import { logHistory } from './server'
import { computeQuoteStatus, isUuid } from './quotes'

type QuoteHeader = Pick<InvQuote, 'id' | 'quote_number' | 'vendor' | 'expiration_date'>
type LineLink = Pick<InvQuoteLineItem, 'id' | 'inventory_item_id' | 'approval_status'>

export async function loadQuote(supabase: SupabaseClient, id: string): Promise<InvQuote | null> {
  if (!isUuid(id)) return null
  const { data } = await supabase.from('inv_quotes').select('*').eq('id', id).maybeSingle()
  return (data as InvQuote) ?? null
}

export async function loadLines(supabase: SupabaseClient, quoteId: string): Promise<InvQuoteLineItem[]> {
  const { data, error } = await supabase
    .from('inv_quote_line_items')
    .select('*')
    .eq('quote_id', quoteId)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as InvQuoteLineItem[]
}

export async function loadLine(
  supabase: SupabaseClient,
  quoteId: string,
  lineId: string,
): Promise<InvQuoteLineItem | null> {
  if (!isUuid(lineId)) return null
  const { data } = await supabase
    .from('inv_quote_line_items')
    .select('*')
    .eq('id', lineId)
    .eq('quote_id', quoteId)
    .maybeSingle()
  return (data as InvQuoteLineItem) ?? null
}

/** Recompute and store the quote's status from its line items (Quote.refreshStatus). */
export async function refreshQuoteStatus(supabase: SupabaseClient, quoteId: string): Promise<'pending_review' | 'reviewed'> {
  const { data, error } = await supabase.from('inv_quote_line_items').select('approval_status').eq('quote_id', quoteId)
  if (error) throw new Error(error.message)
  const status = computeQuoteStatus((data ?? []) as Pick<InvQuoteLineItem, 'approval_status'>[])
  const { error: upErr } = await supabase.from('inv_quotes').update({ status }).eq('id', quoteId)
  if (upErr) throw new Error(upErr.message)
  return status
}

/** Renumber line_number 1..n in display order (after a line is removed). */
export async function renumberLines(supabase: SupabaseClient, quoteId: string): Promise<void> {
  const lines = await loadLines(supabase, quoteId)
  await Promise.all(
    lines.map((l, i) =>
      l.line_number === i + 1
        ? Promise.resolve()
        : supabase.from('inv_quote_line_items').update({ line_number: i + 1 }).eq('id', l.id).then(({ error }) => {
            if (error) throw new Error(error.message)
          }),
    ),
  )
}

/**
 * Link a line item to an inventory item and stamp the item's active_quote, so
 * the quote shows on the Inventory page and its price is used for spend.
 * Original price defaults to the item's current cost for the comparison.
 */
export async function tieLineToItem(
  supabase: SupabaseClient,
  quote: QuoteHeader,
  line: LineLink,
  item: Pick<InvItem, 'id' | 'item' | 'cost'>,
  prices: { quotedPrice: number | null; originalPrice: number | null },
  userId: string,
  extra: Partial<Pick<InvQuoteLineItem, 'description'>> = {},
): Promise<void> {
  const origPrice = prices.originalPrice != null ? prices.originalPrice : Number(item.cost) || null

  // Re-linking an approved line to a different item: release the old item first.
  if (line.approval_status === 'approved' && line.inventory_item_id && line.inventory_item_id !== item.id) {
    await clearInventoryLink(supabase, line, quote.id)
  }

  const { error } = await supabase
    .from('inv_quote_line_items')
    .update({
      ...extra,
      approval_status: 'approved',
      inventory_item_id: item.id,
      inventory_item_name: item.item,
      quoted_price: prices.quotedPrice,
      original_price: origPrice,
    })
    .eq('id', line.id)
  if (error) throw new Error(error.message)
  await refreshQuoteStatus(supabase, quote.id)

  const activeQuote: InvActiveQuote = {
    quote_id: quote.id,
    quote_number: quote.quote_number,
    vendor: quote.vendor,
    quoted_price: prices.quotedPrice,
    original_price: origPrice,
    expiration_date: quote.expiration_date,
    approved_at: new Date().toISOString(),
  }
  const { error: itemErr } = await supabase.from('inv_items').update({ active_quote: activeQuote }).eq('id', item.id)
  if (itemErr) throw new Error(itemErr.message)

  await logHistory(supabase, {
    item_id: item.id,
    item_name: item.item,
    change_type: 'item_updated',
    notes:
      `Tied to quote ${quote.quote_number || '(no #)'} from ${quote.vendor || 'vendor'}` +
      (prices.quotedPrice != null ? ` — quoted $${Number(prices.quotedPrice).toFixed(2)}` : ''),
    user_id: userId || 'unknown',
  })
}

/**
 * Clear an inventory item's active_quote if it currently points at the given
 * (about to be unlinked / deleted) line item's quote.
 */
export async function clearInventoryLink(supabase: SupabaseClient, line: LineLink, quoteId: string): Promise<void> {
  if (!line.inventory_item_id || line.approval_status !== 'approved') return
  const { data: item } = await supabase
    .from('inv_items')
    .select('id, active_quote')
    .eq('id', line.inventory_item_id)
    .maybeSingle()
  const aq = (item?.active_quote ?? null) as InvActiveQuote | null
  if (!item || !aq || !aq.quote_id) return
  // Only clear if this quote is the one currently stamped on the item.
  if (String(aq.quote_id) !== String(quoteId)) return
  const { error } = await supabase.from('inv_items').update({ active_quote: null }).eq('id', item.id)
  if (error) throw new Error(error.message)
}

/**
 * After a quote header edit, refresh the stamped info on every inventory item
 * tied to one of its approved line items.
 */
export async function syncLinkedInventory(supabase: SupabaseClient, quote: QuoteHeader): Promise<void> {
  const lines = await loadLines(supabase, quote.id)
  const itemIds = [
    ...new Set(
      lines.filter((li) => li.approval_status === 'approved' && li.inventory_item_id).map((li) => li.inventory_item_id!),
    ),
  ]
  if (itemIds.length === 0) return
  const { data: items } = await supabase.from('inv_items').select('id, active_quote').in('id', itemIds)
  for (const it of items ?? []) {
    const aq = it.active_quote as InvActiveQuote | null
    if (!aq || String(aq.quote_id) !== String(quote.id)) continue
    const { error } = await supabase
      .from('inv_items')
      .update({
        active_quote: {
          ...aq,
          quote_number: quote.quote_number,
          vendor: quote.vendor,
          expiration_date: quote.expiration_date,
        },
      })
      .eq('id', it.id)
    if (error) throw new Error(error.message)
  }
}

/** Keep a linked item's active_quote prices in step with an edited line. */
export async function syncLinePrices(
  supabase: SupabaseClient,
  quoteId: string,
  line: Pick<InvQuoteLineItem, 'inventory_item_id' | 'approval_status' | 'quoted_price' | 'original_price'>,
): Promise<void> {
  if (line.approval_status !== 'approved' || !line.inventory_item_id) return
  const { data: item } = await supabase
    .from('inv_items')
    .select('id, active_quote')
    .eq('id', line.inventory_item_id)
    .maybeSingle()
  const aq = (item?.active_quote ?? null) as InvActiveQuote | null
  if (!item || !aq || String(aq.quote_id) !== String(quoteId)) return
  const { error } = await supabase
    .from('inv_items')
    .update({ active_quote: { ...aq, quoted_price: line.quoted_price, original_price: line.original_price } })
    .eq('id', item.id)
  if (error) throw new Error(error.message)
}
