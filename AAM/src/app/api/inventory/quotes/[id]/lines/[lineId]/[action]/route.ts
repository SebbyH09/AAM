import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getActor } from '@/lib/inventory/server'
import { isUuid, toPrice } from '@/lib/inventory/quotes'
import {
  clearInventoryLink,
  loadLine,
  loadQuote,
  refreshQuoteStatus,
  tieLineToItem,
} from '@/lib/inventory/quotesServer'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inventory/quotes/<id>/lines/<lineId>/approve  → tie the line to an inventory item
 * POST /api/inventory/quotes/<id>/lines/<lineId>/reject   → mark rejected (unlinks)
 * POST /api/inventory/quotes/<id>/lines/<lineId>/reset    → back to pending (unlinks)
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; lineId: string; action: string }> },
) {
  const { id, lineId, action } = await params
  if (!['approve', 'reject', 'reset'].includes(action)) {
    return NextResponse.json({ error: 'Unknown action.' }, { status: 404 })
  }
  const failMsg = {
    approve: 'Failed to approve line item.',
    reject: 'Failed to reject line item.',
    reset: 'Failed to reset line item.',
  }[action as 'approve' | 'reject' | 'reset']

  try {
    const supabase = await createClient()
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>

    if (action === 'approve' && !body.inventory_item_id) {
      return NextResponse.json({ error: 'Choose an inventory item to tie this quote to.' }, { status: 400 })
    }

    const quote = await loadQuote(supabase, id)
    if (!quote) return NextResponse.json({ error: 'Quote not found.' }, { status: 404 })
    const line = await loadLine(supabase, id, lineId)
    if (!line) return NextResponse.json({ error: 'Line item not found.' }, { status: 404 })

    if (action === 'approve') {
      const itemId = body.inventory_item_id
      const { data: item } = isUuid(itemId)
        ? await supabase.from('inv_items').select('id, item, cost').eq('id', itemId).maybeSingle()
        : { data: null }
      if (!item) return NextResponse.json({ error: 'Inventory item not found.' }, { status: 404 })

      // Prices: what was typed on the page, else what's already on the line.
      const given = (v: unknown) => v !== undefined && v !== null && String(v) !== ''
      const newPrice = given(body.quoted_price) ? toPrice(body.quoted_price) : line.quoted_price
      const origPrice = given(body.original_price) ? toPrice(body.original_price) : line.original_price
      if (newPrice === undefined || origPrice === undefined) {
        return NextResponse.json({ error: 'Prices must be numbers of 0 or more.' }, { status: 400 })
      }
      const { actor } = await getActor(supabase)
      await tieLineToItem(
        supabase,
        quote,
        line,
        item,
        { quotedPrice: newPrice, originalPrice: origPrice },
        actor,
        line.description ? {} : { description: item.item },
      )
      return NextResponse.json({ message: 'Line item linked to inventory item.' })
    }

    await clearInventoryLink(supabase, line, id)
    const { error } = await supabase
      .from('inv_quote_line_items')
      .update({
        approval_status: action === 'reject' ? 'rejected' : 'pending',
        inventory_item_id: null,
        inventory_item_name: null,
      })
      .eq('id', line.id)
    if (error) throw new Error(error.message)
    await refreshQuoteStatus(supabase, id)

    return NextResponse.json({
      message: action === 'reject' ? 'Line item rejected.' : 'Line item reset to pending.',
    })
  } catch (err) {
    console.error(`[quotes] ${action} error:`, (err as Error).message)
    return NextResponse.json({ error: failMsg }, { status: 500 })
  }
}
