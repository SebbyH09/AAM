import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isUuid } from '@/lib/inventory/orders'

export const dynamic = 'force-dynamic'

/** GET /api/inventory/purchase-orders/:id — a single PO record. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  try {
    if (!isUuid(id)) return NextResponse.json({ error: 'Purchase order not found.' }, { status: 404 })
    const supabase = await createClient()
    const { data, error } = await supabase.from('inv_purchase_orders').select('*').eq('id', id).maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return NextResponse.json({ error: 'Purchase order not found.' }, { status: 404 })
    return NextResponse.json(data)
  } catch (err) {
    console.error('[purchaseOrders] Get error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to fetch purchase order.' }, { status: 500 })
  }
}
