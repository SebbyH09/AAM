import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { adjustQuantity, getActor, logHistory } from '@/lib/inventory/server'
import { countMonths, prepaidMonthlySpend } from '@/lib/inventory/shared'
import { isUuid } from '@/lib/inventory/quotes'
import type { InvPrepaidDelivery } from '@/types/inventory'

export const dynamic = 'force-dynamic'

/**
 * Log that this month's delivery arrived. If the prepaid delivery is linked to
 * an inventory item, the monthly quantity is added to that item's stock and a
 * 'prepaid_received' history record is written. Spend isn't counted here: like
 * any other stock, it's counted on the Analytics page when the items are used.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const { data: prepaid } = isUuid(id)
      ? await supabase.from('inv_prepaid_deliveries').select('*').eq('id', id).maybeSingle()
      : { data: null }
    if (!prepaid) return NextResponse.json({ error: 'Prepaid delivery not found.' }, { status: 404 })
    const p = prepaid as InvPrepaidDelivery

    const { count, error: cntErr } = await supabase
      .from('inv_prepaid_delivery_logs')
      .select('id', { count: 'exact', head: true })
      .eq('prepaid_id', id)
    if (cntErr) throw new Error(cntErr.message)
    const months = countMonths(p.start_date, p.end_date)
    if ((count ?? 0) >= months) {
      return NextResponse.json({ error: 'All prepaid months have already been received.' }, { status: 400 })
    }

    const { actor: userId } = await getActor(supabase)
    const qty = Number(p.quantity_per_month) || 0
    const { data: invItem } = p.inventory_item_id
      ? await supabase.from('inv_items').select('id, item, cost').eq('id', p.inventory_item_id).maybeSingle()
      : { data: null }
    const spend = prepaidMonthlySpend(p, invItem ? Number(invItem.cost) : undefined)

    let historyId: string | null = null
    let message = 'Delivery logged.'
    if (invItem) {
      const { previous_quantity, new_quantity } = await adjustQuantity(supabase, invItem.id, qty)
      const ref = p.reference_number ? ` (ref ${p.reference_number})` : ''
      const [hid] = await logHistory(supabase, {
        item_id: invItem.id,
        item_name: invItem.item,
        change_type: 'prepaid_received',
        previous_quantity,
        new_quantity,
        quantity_change: qty,
        cost_per_unit: qty > 0 ? Math.round((spend / qty) * 100) / 100 : 0,
        total_cost: spend,
        notes: `Received ${qty} unit(s) from prepaid delivery — ${p.vendor}${ref}`,
        user_id: userId,
      })
      historyId = hid ?? null
      message = `Delivery logged. ${invItem.item} is now at ${new_quantity}.`
    } else if (p.inventory_item_id) {
      message = 'Delivery logged, but the linked inventory item no longer exists, so no quantity was added.'
    } else {
      message = 'Delivery logged. Link this prepaid delivery to an inventory item to update its quantity.'
    }

    const { error: logErr } = await supabase.from('inv_prepaid_delivery_logs').insert({
      prepaid_id: id,
      received_at: new Date().toISOString(),
      quantity: qty,
      spend,
      history_id: historyId,
      logged_by: userId,
    })
    if (logErr) throw new Error(logErr.message)

    return NextResponse.json({ message, received: (count ?? 0) + 1 })
  } catch (err) {
    console.error('[quotes] Prepaid log error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to log delivery.' }, { status: 500 })
  }
}
