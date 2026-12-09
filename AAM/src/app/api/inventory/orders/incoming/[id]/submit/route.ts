import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getActor, logHistory, resolvePerson } from '@/lib/inventory/server'
import { insertOrder, isUuid, parseDeliveryDate, type NewOrderItem } from '@/lib/inventory/orders'
import type { InvItem, InvPurchaseOrder } from '@/types/inventory'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inventory/orders/incoming/:id/submit — convert a reviewed purchase
 * order into an open order.
 * Body: { matchedItems: [{ lineIndex, inventoryItemId, quantity, unitPrice }], notes, personName }
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const matchedItems: { inventoryItemId?: unknown; quantity?: unknown; unitPrice?: unknown }[] = Array.isArray(
    body?.matchedItems,
  )
    ? body.matchedItems
    : []
  const notes = typeof body?.notes === 'string' ? body.notes : ''

  try {
    const supabase = await createClient()
    const { data: poRow } = isUuid(id)
      ? await supabase.from('inv_purchase_orders').select('*').eq('id', id).maybeSingle()
      : { data: null }
    const po = poRow as InvPurchaseOrder | null
    if (!po) return NextResponse.json({ message: 'Purchase order not found' }, { status: 404 })
    if (po.status !== 'pending_review') {
      return NextResponse.json({ message: 'This order has already been processed' }, { status: 400 })
    }
    if (matchedItems.length === 0) {
      return NextResponse.json({ message: 'At least one item must be matched to an inventory item' }, { status: 400 })
    }
    const person = await resolvePerson(supabase, body?.personName)
    if ('error' in person) return NextResponse.json({ message: person.error }, { status: 400 })

    const ids = matchedItems.map((m) => m.inventoryItemId).filter(isUuid)
    const { data: found } = ids.length
      ? await supabase.from('inv_items').select('id, item, brand, cost').in('id', ids)
      : { data: [] }
    const byId = new Map(((found ?? []) as Pick<InvItem, 'id' | 'item' | 'brand' | 'cost'>[]).map((r) => [r.id, r]))

    const orderItems: NewOrderItem[] = []
    for (const match of matchedItems) {
      const invItem = isUuid(match.inventoryItemId) ? byId.get(match.inventoryItemId) : undefined
      if (!invItem) continue
      const qty = parseInt(String(match.quantity), 10)
      orderItems.push({
        item_id: invItem.id,
        item_name: invItem.item,
        brand: invItem.brand || '',
        vendor: '',
        catalog: '',
        variant_label: 'Primary',
        variant_is_primary: true,
        quantity_ordered: qty >= 1 ? qty : 1,
        cost: parseFloat(String(match.unitPrice)) || Number(invItem.cost) || 0,
      })
    }
    if (orderItems.length === 0) {
      return NextResponse.json({ message: 'No valid inventory items found for matched items' }, { status: 400 })
    }

    const poNumber = po.parsed_data?.po_number || po.id
    const order = await insertOrder(
      supabase,
      {
        created_by: person.name,
        notes: notes || `From PO: ${poNumber}`,
        expected_delivery_date: parseDeliveryDate(po.parsed_data?.delivery_date),
      },
      orderItems,
    )

    await logHistory(
      supabase,
      orderItems.map((oi) => ({
        item_id: oi.item_id,
        item_name: oi.item_name,
        change_type: 'order_placed' as const,
        notes: `Order ${order.order_number}: ordered ${oi.quantity_ordered} unit(s) from PO ${poNumber}`,
        user_id: person.name,
      })),
    )

    const { actor } = await getActor(supabase)
    const { error } = await supabase
      .from('inv_purchase_orders')
      .update({ status: 'processed', synced_at: new Date().toISOString(), synced_by: actor })
      .eq('id', po.id)
    if (error) throw new Error(error.message)

    return NextResponse.json({ message: 'Order created successfully', orderNumber: order.order_number, orderId: order.id })
  } catch (err) {
    console.error('[orders] incoming submit error:', (err as Error).message)
    return NextResponse.json({ message: 'Error creating order. Please try again.' }, { status: 500 })
  }
}
