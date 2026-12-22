import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { adjustQuantity, getActor, logHistory } from '@/lib/inventory/server'
import { unitCost } from '@/lib/inventory/shared'
import { isUuid, loadOrder } from '@/lib/inventory/orders'
import type { InvItem, InvOrderStatus } from '@/types/inventory'

export const dynamic = 'force-dynamic'

/**
 * POST /api/inventory/orders/receive — receive items against an order.
 * Body: { orderId, receivedItems: [{ orderItemId, quantity }] }
 * Adds the quantities to stock (atomically), logs quantity_change history,
 * and moves the order to partial / received.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}))
  const orderId = body?.orderId
  const receivedItems: { orderItemId?: unknown; quantity?: unknown }[] = Array.isArray(body?.receivedItems)
    ? body.receivedItems
    : []
  if (!orderId || receivedItems.length === 0) {
    return NextResponse.json({ message: 'Invalid receive data' }, { status: 400 })
  }

  try {
    const supabase = await createClient()
    const order = isUuid(orderId) ? await loadOrder(supabase, orderId) : null
    if (!order) return NextResponse.json({ message: 'Order not found' }, { status: 404 })

    const { actor } = await getActor(supabase)
    const items = order.inv_order_items ?? []
    const results = { updatedCount: 0, errors: [] as { orderItemId: unknown; message: string }[] }

    for (const received of receivedItems) {
      const orderItem = items.find((i) => i.id === received.orderItemId)
      if (!orderItem) {
        results.errors.push({ orderItemId: received.orderItemId, message: 'Item not found in order' })
        continue
      }

      const qtyToReceive = parseInt(String(received.quantity), 10)
      if (Number.isNaN(qtyToReceive) || qtyToReceive <= 0) {
        results.errors.push({ orderItemId: received.orderItemId, message: 'Invalid quantity' })
        continue
      }

      const remaining = orderItem.quantity_ordered - orderItem.quantity_received
      if (qtyToReceive > remaining) {
        results.errors.push({
          orderItemId: received.orderItemId,
          message: `Cannot receive ${qtyToReceive}. Only ${remaining} remaining.`,
        })
        continue
      }

      // Update the order item's received quantity — only if nobody else
      // received against it since we loaded the order.
      const newReceived = orderItem.quantity_received + qtyToReceive
      const { data: updated, error: updError } = await supabase
        .from('inv_order_items')
        .update({ quantity_received: newReceived })
        .eq('id', orderItem.id)
        .eq('quantity_received', orderItem.quantity_received)
        .select('id')
      if (updError) throw new Error(updError.message)
      if (!updated || updated.length === 0) {
        results.errors.push({
          orderItemId: received.orderItemId,
          message: `${orderItem.item_name} was just received by someone else. Reload and try again.`,
        })
        continue
      }
      orderItem.quantity_received = newReceived

      // Update inventory current quantity
      if (orderItem.item_id) {
        const { data: invItem } = await supabase
          .from('inv_items')
          .select('id, item, cost, active_quote, active_prepaid')
          .eq('id', orderItem.item_id)
          .maybeSingle()
        if (invItem) {
          const item = invItem as Pick<InvItem, 'id' | 'item' | 'cost' | 'active_quote' | 'active_prepaid'>
          const { previous_quantity, new_quantity } = await adjustQuantity(supabase, item.id, qtyToReceive)
          // A price corrected on the order (e.g. an updated quote) is what this
          // delivery cost; otherwise the item's current price as before.
          const cost = orderItem.cost_updated_at ? Number(orderItem.cost) || 0 : unitCost(item)
          await logHistory(supabase, {
            item_id: item.id,
            item_name: item.item,
            change_type: 'quantity_change',
            previous_quantity,
            new_quantity,
            quantity_change: qtyToReceive,
            cost_per_unit: cost,
            total_cost: qtyToReceive * cost,
            notes: `Received ${qtyToReceive} unit(s) from order ${order.order_number}`,
            user_id: actor,
          })
        }
      }

      results.updatedCount++
    }

    // Determine new order status
    const allReceived = items.every((i) => i.quantity_received >= i.quantity_ordered)
    const someReceived = items.some((i) => i.quantity_received > 0)
    let status: InvOrderStatus = order.status
    if (allReceived) status = 'received'
    else if (someReceived) status = 'partial'

    if (status !== order.status) {
      const { error } = await supabase.from('inv_orders').update({ status }).eq('id', order.id)
      if (error) throw new Error(error.message)
    }

    return NextResponse.json({
      message: `Received ${results.updatedCount} item(s) successfully`,
      orderStatus: status,
      results,
    })
  } catch (err) {
    console.error('[orders] receive error:', (err as Error).message)
    return NextResponse.json({ message: 'Error receiving items. Please try again.' }, { status: 500 })
  }
}
