import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getActor, logHistory } from '@/lib/inventory/server'
import { isUuid, loadOrder } from '@/lib/inventory/orders'
import { handleItemRoute, inventoryContext } from '@/lib/inventory/items'
import { updateOrderPrices, type UpdateOrderPricesBody } from '@/lib/inventory/orderPrices'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

/** GET /api/inventory/orders/:id — single order with its items. */
export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const order = isUuid(id) ? await loadOrder(supabase, id) : null
    if (!order) return NextResponse.json({ message: 'Order not found' }, { status: 404 })
    return NextResponse.json(order)
  } catch {
    return NextResponse.json({ message: 'Error fetching order' }, { status: 500 })
  }
}

/**
 * DELETE /api/inventory/orders/:id — delete (cancel) an open or partial order.
 * Body: { reason } (required). Logs order_cancelled for every item.
 */
export async function DELETE(request: Request, { params }: Ctx) {
  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : ''
  if (!reason) {
    return NextResponse.json({ message: 'A reason is required to close an order.' }, { status: 400 })
  }

  try {
    const supabase = await createClient()
    const order = isUuid(id) ? await loadOrder(supabase, id) : null
    if (!order) return NextResponse.json({ message: 'Order not found.' }, { status: 404 })
    if (order.status === 'received') {
      return NextResponse.json({ message: 'Received orders cannot be deleted.' }, { status: 400 })
    }

    const { actor } = await getActor(supabase)
    await logHistory(
      supabase,
      (order.inv_order_items ?? []).map((oi) => ({
        item_id: oi.item_id,
        item_name: oi.item_name,
        change_type: 'order_cancelled' as const,
        notes: `Order ${order.order_number} cancelled – ${reason}`,
        user_id: actor,
      })),
    )

    const { error } = await supabase.from('inv_orders').delete().eq('id', id)
    if (error) throw new Error(error.message)

    return NextResponse.json({ message: 'Order deleted successfully.' })
  } catch (err) {
    console.error('[orders] delete error:', (err as Error).message)
    return NextResponse.json({ message: 'Error deleting order. Please try again.' }, { status: 500 })
  }
}

/**
 * PATCH /api/inventory/orders/:id — change prices on an open or partial order.
 * Body: { prices: [{ orderItemId, cost }], updateInventoryPrice?: boolean, note?: string }
 */
export async function PATCH(request: Request, { params }: Ctx) {
  return handleItemRoute('Could not update the order prices', async () => {
    const { id } = await params
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const body = ((await request.json().catch(() => null)) ?? {}) as UpdateOrderPricesBody
    return NextResponse.json(await updateOrderPrices(ctx, id, body))
  })
}
