import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { toPrice } from '@/lib/inventory/quotes'
import {
  clearInventoryLink,
  loadLine,
  loadQuote,
  refreshQuoteStatus,
  renumberLines,
  syncLinePrices,
} from '@/lib/inventory/quotesServer'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string; lineId: string }> }

/** Edit a line item's fields; a linked line keeps the item's quote price in step. */
export async function PATCH(request: Request, { params }: Ctx) {
  const { id, lineId } = await params
  try {
    const supabase = await createClient()
    const quote = await loadQuote(supabase, id)
    if (!quote) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })
    const line = await loadLine(supabase, id, lineId)
    if (!line) return NextResponse.json({ error: 'Line item not found.' }, { status: 404 })

    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const str = (v: unknown) => (v == null ? '' : String(v).trim())
    const update: Record<string, unknown> = {}

    if (body.description !== undefined) update.description = str(body.description)
    if (body.catalog_number !== undefined) update.catalog_number = str(body.catalog_number) || null
    if (body.unit !== undefined) update.unit = str(body.unit) || null
    if (body.quantity !== undefined) {
      const raw = str(body.quantity)
      const qty = raw === '' ? null : Number(raw)
      if (qty !== null && (!Number.isFinite(qty) || qty < 0)) {
        return NextResponse.json({ error: 'Quantity must be a number of 0 or more.' }, { status: 400 })
      }
      update.quantity = qty
    }
    for (const field of ['quoted_price', 'original_price'] as const) {
      if (body[field] === undefined) continue
      const v = toPrice(body[field])
      if (v === undefined) return NextResponse.json({ error: 'Prices must be numbers of 0 or more.' }, { status: 400 })
      update[field] = v
    }

    const { data: saved, error } = await supabase
      .from('inv_quote_line_items')
      .update(update)
      .eq('id', line.id)
      .select('*')
      .single()
    if (error) throw new Error(error.message)

    if (body.quoted_price !== undefined || body.original_price !== undefined) {
      await syncLinePrices(supabase, id, saved)
    }
    return NextResponse.json({ message: 'Line item updated.', lineItem: saved })
  } catch (err) {
    console.error('[quotes] Update line error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to update line item.' }, { status: 500 })
  }
}

/** Remove a line item (unlinks the inventory item if this quote is its active one). */
export async function DELETE(_request: Request, { params }: Ctx) {
  const { id, lineId } = await params
  try {
    const supabase = await createClient()
    const quote = await loadQuote(supabase, id)
    if (!quote) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })
    const line = await loadLine(supabase, id, lineId)
    if (!line) return NextResponse.json({ error: 'Line item not found.' }, { status: 404 })

    await clearInventoryLink(supabase, line, id)
    const { error } = await supabase.from('inv_quote_line_items').delete().eq('id', line.id)
    if (error) throw new Error(error.message)
    await renumberLines(supabase, id)
    await refreshQuoteStatus(supabase, id)

    return NextResponse.json({ message: 'Line removed.' })
  } catch (err) {
    console.error('[quotes] Remove line error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to remove the line.' }, { status: 500 })
  }
}
