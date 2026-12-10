import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { fetchAllRows } from '@/lib/inventory/orders'
import RequisitionsClient, { type RequisitionLineRow } from './RequisitionsClient'

export const dynamic = 'force-dynamic'

/** How far back the page lists requisition lines. */
const LOOKBACK_DAYS = 365

function lookbackStart(): string {
  return new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString()
}

export default async function RequisitionsPage() {
  const supabase = await createClient()
  let lines: RequisitionLineRow[] = []
  let error: string | null = null

  try {
    const since = lookbackStart()
    lines = await fetchAllRows<RequisitionLineRow>((from, to) =>
      supabase
        .from('inv_requisition_lines')
        .select(
          'id, line_number, quantity, part_number, description, date_needed, unit_price, amount, department, gl_account, program, vendor, submitted_by, matched_item_id, matched_variant, cart_status, cart_updated_by, created_at, inv_requisitions(requisition_number, cart_number, submitted_date, source), inv_items(item)',
        )
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .order('sort_order', { ascending: true })
        .range(from, to),
    )
  } catch {
    error = 'Failed to load requisitions. Has the add_requisitions_and_weekly_digest migration been run?'
  }

  return (
    <div>
      <Header title="Requisitions" subtitle="Items from order emails — matched items go to the Order Cart, everything is tracked here" />
      <div className="p-4 sm:p-6">
        <RequisitionsClient lines={lines} error={error} />
      </div>
    </div>
  )
}
