import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getActor } from '@/lib/inventory/server'
import { isUuid, toPrice } from '@/lib/inventory/quotes'
import { loadLines, loadQuote, tieLineToItem } from '@/lib/inventory/quotesServer'

export const dynamic = 'force-dynamic'

/** Add a line item (entered by hand, linked to an inventory item straight away). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const quote = await loadQuote(supabase, id)
    if (!quote) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })

    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const inventoryItemId = body.inventory_item_id
    if (!inventoryItemId) {
      return NextResponse.json({ error: 'Choose the inventory item this price is for.' }, { status: 400 })
    }
    const { data: item } = isUuid(inventoryItemId)
      ? await supabase.from('inv_items').select('id, item, catalog, cost').eq('id', inventoryItemId).maybeSingle()
      : { data: null }
    if (!item) return NextResponse.json({ error: 'Inventory item not found.' }, { status: 404 })

    const price = toPrice(body.quoted_price)
    if (price === undefined || price === null) {
      return NextResponse.json({ error: 'Enter the quoted price.' }, { status: 400 })
    }
    const orig = toPrice(body.original_price)
    if (orig === undefined) {
      return NextResponse.json({ error: 'Original price must be a number of 0 or more.' }, { status: 400 })
    }
    const rawQty = body.quantity
    const qty = rawQty === undefined || rawQty === null || rawQty === '' ? null : Number(rawQty)
    if (qty !== null && (!Number.isFinite(qty) || qty < 0)) {
      return NextResponse.json({ error: 'Quantity must be a number of 0 or more.' }, { status: 400 })
    }
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

    const existing = await loadLines(supabase, id)
    const nextSort = existing.reduce((m, l) => Math.max(m, l.sort_order ?? 0), -1) + 1
    const { data: line, error } = await supabase
      .from('inv_quote_line_items')
      .insert({
        quote_id: id,
        line_number: existing.length + 1,
        sort_order: nextSort,
        description: text(body.description) || item.item,
        catalog_number: text(body.catalog_number) || item.catalog || null,
        quantity: qty,
        unit: text(body.unit) || null,
        approval_status: 'pending',
      })
      .select('*')
      .single()
    if (error) throw new Error(error.message)

    const { actor } = await getActor(supabase)
    await tieLineToItem(supabase, quote, line, item, { quotedPrice: price, originalPrice: orig }, actor)

    return NextResponse.json({ message: `${item.item} linked at $${price.toFixed(2)}.` })
  } catch (err) {
    console.error('[quotes] Add line error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to add the item.' }, { status: 500 })
  }
}
