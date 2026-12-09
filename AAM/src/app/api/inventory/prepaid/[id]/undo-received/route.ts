import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { adjustQuantity } from '@/lib/inventory/server'
import { isUuid } from '@/lib/inventory/quotes'

export const dynamic = 'force-dynamic'

/**
 * Undo the most recent logged delivery: takes the quantity back off the
 * inventory item and removes the history record it created.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  try {
    const supabase = await createClient()
    const { data: prepaid } = isUuid(id)
      ? await supabase.from('inv_prepaid_deliveries').select('id').eq('id', id).maybeSingle()
      : { data: null }
    if (!prepaid) return NextResponse.json({ error: 'Prepaid delivery not found.' }, { status: 404 })

    const { data: logs, error: logsErr } = await supabase
      .from('inv_prepaid_delivery_logs')
      .select('id, history_id')
      .eq('prepaid_id', id)
      .order('received_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
    if (logsErr) throw new Error(logsErr.message)
    const last = logs?.[0]
    if (!last) return NextResponse.json({ error: 'No deliveries to undo.' }, { status: 400 })

    if (last.history_id) {
      const { data: history } = await supabase
        .from('inv_history')
        .select('id, item_id, quantity_change')
        .eq('id', last.history_id)
        .maybeSingle()
      if (history) {
        const { error: delErr } = await supabase.from('inv_history').delete().eq('id', history.id)
        if (delErr) throw new Error(delErr.message)
        const change = Number(history.quantity_change) || 0
        if (history.item_id && change) {
          const { data: item } = await supabase.from('inv_items').select('id').eq('id', history.item_id).maybeSingle()
          if (item) await adjustQuantity(supabase, item.id, -change)
        }
      }
    }

    const { error } = await supabase.from('inv_prepaid_delivery_logs').delete().eq('id', last.id)
    if (error) throw new Error(error.message)

    const { count } = await supabase
      .from('inv_prepaid_delivery_logs')
      .select('id', { count: 'exact', head: true })
      .eq('prepaid_id', id)
    return NextResponse.json({ message: 'Last delivery removed.', received: count ?? 0 })
  } catch (err) {
    console.error('[quotes] Prepaid undo error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to undo delivery.' }, { status: 500 })
  }
}
