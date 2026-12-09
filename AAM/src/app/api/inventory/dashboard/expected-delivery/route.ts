import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/** "YYYY-MM-DD" → that calendar day at 12:00 UTC (so it shows as the same day in any US timezone). */
function parseDeliveryDate(value: unknown): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? '').trim())
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12))
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3]) ? null : d.toISOString()
}

/**
 * PATCH /api/inventory/dashboard/expected-delivery — set or clear an open
 * order's expected delivery date from the dashboard's "Expected deliveries"
 * panel (port of the old PATCH /orders/:id/expected-delivery).
 * Body: { orderId, expectedDeliveryDate: 'YYYY-MM-DD' | '' }
 */
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}))
  const orderId = body?.orderId
  if (!orderId || typeof orderId !== 'string') {
    return NextResponse.json({ message: 'Order not found.' }, { status: 404 })
  }

  let date: string | null = null
  if (body?.expectedDeliveryDate) {
    date = parseDeliveryDate(body.expectedDeliveryDate)
    if (!date) return NextResponse.json({ message: 'Expected delivery date must be YYYY-MM-DD.' }, { status: 400 })
  }

  try {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('inv_orders')
      .update({ expected_delivery_date: date })
      .eq('id', orderId)
      .select('id, expected_delivery_date')
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!data) return NextResponse.json({ message: 'Order not found.' }, { status: 404 })
    return NextResponse.json({ message: 'Expected delivery updated.', expectedDeliveryDate: data.expected_delivery_date })
  } catch (error) {
    console.error('Expected delivery update error:', error)
    return NextResponse.json({ message: 'Error updating expected delivery. Please try again.' }, { status: 500 })
  }
}
