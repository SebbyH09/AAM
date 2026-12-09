import Link from 'next/link'
import { History } from 'lucide-react'
import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import {
  annotateItem,
  compareUrgency,
  CYCLE_ITEM_COLUMNS,
  inCycleProgram,
  itemLocations,
  startOfWeek,
  UPCOMING_WINDOW_DAYS,
  type CycleItemFields,
} from '@/lib/inventory/cycleCounts'
import { fetchAllRows, type WeekCount } from '@/lib/inventory/dashboard'
import CycleCountsClient, { type CycleRow } from './CycleCountsClient'

export const dynamic = 'force-dynamic'

export default async function CycleCountsPage() {
  const supabase = await createClient()
  const now = new Date()
  const weekStart = startOfWeek(now)

  let items: CycleRow[] = []
  let weekCounts: WeekCount[] = []
  let error: string | null = null

  try {
    const [rows, weekRes] = await Promise.all([
      fetchAllRows<CycleItemFields>((from, to) =>
        supabase.from('inv_items').select(CYCLE_ITEM_COLUMNS).eq('is_active', true).order('item').range(from, to),
      ),
      supabase
        .from('inv_history')
        .select('id, item_id, item_name, previous_quantity, new_quantity, quantity_change, change_date, user_id')
        .eq('change_type', 'cycle_count')
        .gte('change_date', weekStart.toISOString())
        .order('change_date', { ascending: false }),
    ])
    if (weekRes.error) throw new Error(weekRes.error.message)
    weekCounts = (weekRes.data ?? []) as WeekCount[]

    items = rows
      .filter(inCycleProgram)
      .map((item) => ({
        ...annotateItem({ ...item, current_quantity: Number(item.current_quantity) }, now),
        locations: itemLocations(item),
      }))
      .sort(compareUrgency)
  } catch (e) {
    console.error('Cycle counts error:', e)
    error = 'Failed to load cycle counts'
  }

  return (
    <div>
      <Header
        title="Cycle Counts"
        subtitle="Count what's on the shelf and record it — the system quantity is updated when you save."
        actions={
          <Link
            href="/inventory/history"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <History className="h-4 w-4" />
            <span className="hidden sm:inline">History log</span>
          </Link>
        }
      />
      <div className="p-4 sm:p-6">
        <CycleCountsClient
          items={items}
          weekCounts={weekCounts}
          weekStart={weekStart.toISOString()}
          upcomingWindowDays={UPCOMING_WINDOW_DAYS}
          error={error}
        />
      </div>
    </div>
  )
}
