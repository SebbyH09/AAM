import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isUuid, parseDeliveryDate } from '@/lib/inventory/orders'

export const dynamic = 'force-dynamic'

/**
 * PATCH /api/inventory/orders/:id/expected-delivery — set or clear an order's
 * expected delivery date. Body: { expectedDeliveryDate: 'YYYY-MM-DD' | '' | null }
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const raw = body?.expectedDeliveryDate

  let date: string | null = null
  if (raw) {
    date = parseDeliveryDate(raw)
    if (!date) return NextResponse.json({ message: 'Expected delivery date must be YYYY-MM-DD.' }, { status: 400 })
  }

  try {
    if (!isUuid(id)) return NextResponse.json({ message: 'Order not found.' }, { status: 404 })
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('inv_orders')
      .update({ expected_delivery_date: date })
      .eq('id', id)
      .select('id, expected_delivery_date')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return NextResponse.json({ message: 'Order not found.' }, { status: 404 })

    return NextResponse.json({ message: 'Expected delivery updated.', expectedDeliveryDate: data.expected_delivery_date })
  } catch {
    return NextResponse.json({ message: 'Error updating expected delivery. Please try again.' }, { status: 500 })
  }
}
