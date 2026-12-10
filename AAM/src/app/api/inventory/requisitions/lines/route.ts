import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getActor } from '@/lib/inventory/server'
import { isUuid } from '@/lib/inventory/orders'
import type { InvItem, InvRequisitionCartStatus, InvRequisitionLine } from '@/types/inventory'

export const dynamic = 'force-dynamic'

/**
 * GET /api/inventory/requisitions/lines?status=pending — requisition lines
 * matched to inventory and waiting for the Order Cart, with the item data the
 * cart needs.
 */
export async function GET(request: Request) {
  const status = new URL(request.url).searchParams.get('status') || 'pending'
  try {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('inv_requisition_lines')
      .select('*, inv_requisitions(requisition_number, submitted_by, submitted_date), inv_items(id, item, brand, vendor, catalog, cost, current_quantity, minimum_quantity, maximum_quantity, alternate_items, is_active)')
      .eq('cart_status', status)
      .not('matched_item_id', 'is', null)
      .order('created_at', { ascending: true })
      .order('sort_order', { ascending: true })
    if (error) throw new Error(error.message)
    type Row = InvRequisitionLine & {
      inv_requisitions: { requisition_number: string; submitted_by: string | null; submitted_date: string | null } | null
      inv_items: Pick<InvItem, 'id' | 'item' | 'brand' | 'vendor' | 'catalog' | 'cost' | 'current_quantity' | 'minimum_quantity' | 'maximum_quantity' | 'alternate_items' | 'is_active'> | null
    }
    const lines = ((data ?? []) as Row[]).filter((r) => r.inv_items && r.inv_items.is_active)
    return NextResponse.json({ lines })
  } catch (err) {
    console.error('[requisitions] lines error:', (err as Error).message)
    return NextResponse.json({ message: 'Failed to load requisition items' }, { status: 500 })
  }
}

const ALLOWED: InvRequisitionCartStatus[] = ['pending', 'in_cart', 'dismissed']

/**
 * PATCH /api/inventory/requisitions/lines — set cart_status on matched lines.
 * Body: { ids: string[], status: 'in_cart' | 'dismissed' | 'pending' }
 * Returns the ids that were changed.
 */
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}))
  const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter(isUuid) : []
  const status = body?.status as InvRequisitionCartStatus
  if (ids.length === 0 || !ALLOWED.includes(status)) {
    return NextResponse.json({ message: 'ids and a valid status are required' }, { status: 400 })
  }
  try {
    const supabase = await createClient()
    const { actor } = await getActor(supabase)
    const run = (checkPrice: boolean) => {
      let query = supabase
        .from('inv_requisition_lines')
        .update({ cart_status: status, cart_updated_at: new Date().toISOString(), cart_updated_by: actor })
        .in('id', ids)
        .not('matched_item_id', 'is', null)
      // Pulling into a cart only claims lines still waiting, so two people can't
      // both add the same line. A price increase must be confirmed first.
      if (status === 'in_cart') {
        query = query.eq('cart_status', 'pending')
        if (checkPrice) query = query.neq('price_status', 'pending')
      }
      return query.select('id')
    }
    let { data, error } = await run(true)
    // Before add_requisition_analytics_and_pricing.sql there is no price_status
    if (error && status === 'in_cart' && /price_status/.test(error.message)) ({ data, error } = await run(false))
    if (error) throw new Error(error.message)
    const updatedIds = ((data ?? []) as { id: string }[]).map((r) => r.id)
    return NextResponse.json({ updated: updatedIds.length, ids: updatedIds })
  } catch (err) {
    console.error('[requisitions] update error:', (err as Error).message)
    return NextResponse.json({ message: 'Failed to update requisition items' }, { status: 500 })
  }
}
