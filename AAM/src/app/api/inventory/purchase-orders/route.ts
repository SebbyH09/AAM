import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const STATUSES = ['pending_review', 'auto_approved', 'processed']

/** GET /api/inventory/purchase-orders?status=pending_review — latest 100 POs. */
export async function GET(request: Request) {
  try {
    const status = new URL(request.url).searchParams.get('status')
    const supabase = await createClient()
    let query = supabase.from('inv_purchase_orders').select('*').order('created_at', { ascending: false }).limit(100)
    if (status) {
      if (!STATUSES.includes(status)) return NextResponse.json({ count: 0, purchaseOrders: [] })
      query = query.eq('status', status)
    }
    const { data, error } = await query
    if (error) throw new Error(error.message)
    return NextResponse.json({ count: data?.length ?? 0, purchaseOrders: data ?? [] })
  } catch (err) {
    console.error('[purchaseOrders] List error:', (err as Error).message)
    return NextResponse.json({ error: 'Failed to fetch purchase orders.' }, { status: 500 })
  }
}
