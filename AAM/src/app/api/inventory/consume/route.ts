import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { adjustQuantity, logHistory, resolvePerson } from '@/lib/inventory/server'
import { unitCost } from '@/lib/inventory/shared'
import type { InvItem } from '@/types/inventory'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inventory/consume — record items used / removed from stock.
 * Body: { consumedItems: [{ itemId, quantityConsumed }], personName }
 * Each item's quantity is reduced atomically (never below 0), last_used_date
 * is stamped and a `quantity_consumed` history row is written, priced at the
 * item's current unit cost (prepaid → approved quote → regular cost).
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const body = await request.json().catch(() => ({}))
  const consumedItems: unknown = body?.consumedItems

  if (!Array.isArray(consumedItems) || consumedItems.length === 0) {
    return NextResponse.json({ message: 'No items to consume' }, { status: 400 })
  }

  try {
    const person = await resolvePerson(supabase, body?.personName)
    if ('error' in person) return NextResponse.json({ message: person.error }, { status: 400 })

    const results = { updatedCount: 0, errors: [] as { itemId: unknown; message: string }[] }

    for (const entry of consumedItems as { itemId?: unknown; quantityConsumed?: unknown }[]) {
      const itemId = entry?.itemId
      const quantityConsumed = Number(entry?.quantityConsumed)
      try {
        if (!itemId || typeof itemId !== 'string' || !Number.isFinite(quantityConsumed) || quantityConsumed <= 0) {
          results.errors.push({ itemId, message: 'Invalid item data' })
          continue
        }

        const { data: item } = await supabase
          .from('inv_items')
          .select('id, item, cost, active_quote, active_prepaid')
          .eq('id', itemId)
          .maybeSingle()
        if (!item) {
          results.errors.push({ itemId, message: 'Item not found' })
          continue
        }

        const { previous_quantity, new_quantity } = await adjustQuantity(supabase, itemId, -quantityConsumed)
        await supabase.from('inv_items').update({ last_used_date: new Date().toISOString() }).eq('id', itemId)
        results.updatedCount++

        const cost = unitCost(item as Pick<InvItem, 'cost' | 'active_quote' | 'active_prepaid'>)
        await logHistory(supabase, {
          item_id: item.id,
          item_name: item.item,
          change_type: 'quantity_consumed',
          previous_quantity,
          new_quantity,
          quantity_change: -quantityConsumed,
          cost_per_unit: cost,
          total_cost: quantityConsumed * cost,
          notes: `Consumed ${quantityConsumed} unit(s)`,
          user_id: person.name,
        })
      } catch (itemError) {
        console.error('Consume item error:', itemError)
        results.errors.push({ itemId, message: 'Error processing item' })
      }
    }

    return NextResponse.json({ message: `Successfully consumed ${results.updatedCount} item(s)`, results })
  } catch (error) {
    console.error('Consume error:', error)
    return NextResponse.json({ message: 'Error consuming items. Please try again later.' }, { status: 500 })
  }
}
