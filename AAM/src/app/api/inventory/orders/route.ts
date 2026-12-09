import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { logHistory, resolvePerson } from '@/lib/inventory/server'
import { insertOrder, isUuid, loadOpenOrders, type NewOrderItem } from '@/lib/inventory/orders'
import type { InvItem } from '@/types/inventory'

export const dynamic = 'force-dynamic'

/** GET /api/inventory/orders — all open / partially received orders, newest first. */
export async function GET() {
  try {
    const supabase = await createClient()
    return NextResponse.json(await loadOpenOrders(supabase))
  } catch {
    return NextResponse.json({ message: 'Error fetching orders' }, { status: 500 })
  }
}

interface SubmittedItem {
  itemId?: unknown
  quantity?: unknown
  variant?: { label?: string; brand?: string; vendor?: string; catalog?: string; isPrimary?: boolean } | null
}

/**
 * POST /api/inventory/orders — create an order from the order cart.
 * Body: { items: [{ itemId, quantity, variant }], notes, personName }
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const items: SubmittedItem[] = Array.isArray(body?.items) ? body.items : []
  if (items.length === 0) {
    return NextResponse.json({ message: 'No items in order' }, { status: 400 })
  }

  try {
    const supabase = await createClient()
    const person = await resolvePerson(supabase, body?.personName)
    if ('error' in person) return NextResponse.json({ message: person.error }, { status: 400 })

    const ids = items.map((i) => i.itemId)
    const validIds = ids.filter(isUuid)
    const { data: found, error } = validIds.length
      ? await supabase.from('inv_items').select('id, item, brand, vendor, catalog, cost').in('id', validIds)
      : { data: [], error: null }
    if (error) throw new Error(error.message)
    const byId = new Map((found as Pick<InvItem, 'id' | 'item' | 'brand' | 'vendor' | 'catalog' | 'cost'>[]).map((r) => [r.id, r]))

    const orderItems: NewOrderItem[] = []
    for (const item of items) {
      const invItem = isUuid(item.itemId) ? byId.get(item.itemId) : undefined
      if (!invItem) {
        return NextResponse.json({ message: `Item not found: ${String(item.itemId)}` }, { status: 400 })
      }
      const quantity = Math.floor(Number(item.quantity))
      if (!Number.isFinite(quantity) || quantity < 1) {
        return NextResponse.json({ message: `Quantity ordered must be at least 1 (${invItem.item})` }, { status: 400 })
      }
      const variant = item.variant || {}
      const isPrimary = variant.isPrimary !== false
      orderItems.push({
        item_id: invItem.id,
        item_name: invItem.item,
        brand: isPrimary ? invItem.brand || '' : variant.brand || '',
        vendor: isPrimary ? invItem.vendor || '' : variant.vendor || '',
        catalog: isPrimary ? invItem.catalog || '' : variant.catalog || '',
        variant_label: variant.label || 'Primary',
        variant_is_primary: isPrimary,
        quantity_ordered: quantity,
        cost: Number(invItem.cost) || 0,
      })
    }

    const order = await insertOrder(
      supabase,
      { created_by: person.name, notes: typeof body?.notes === 'string' ? body.notes : '' },
      orderItems,
    )

    // Log order_placed for each item in inventory history
    await logHistory(
      supabase,
      orderItems.map((oi) => {
        const variantNote = oi.variant_is_primary
          ? ''
          : ` (${oi.variant_label}${oi.brand ? ' – ' + oi.brand : ''}${oi.catalog ? ' / ' + oi.catalog : ''})`
        return {
          item_id: oi.item_id,
          item_name: oi.item_name,
          change_type: 'order_placed' as const,
          notes: `Order ${order.order_number}: ordered ${oi.quantity_ordered} unit(s)${variantNote}`,
          user_id: person.name,
        }
      }),
    )

    return NextResponse.json({ message: 'Order created successfully', orderNumber: order.order_number, orderId: order.id })
  } catch (err) {
    console.error('[orders] create error:', (err as Error).message)
    return NextResponse.json({ message: 'Error creating order. Please try again.' }, { status: 500 })
  }
}
