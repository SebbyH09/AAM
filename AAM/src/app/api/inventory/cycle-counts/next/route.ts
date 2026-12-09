import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { annotateItem, compareUrgency, CYCLE_ITEM_COLUMNS, inCycleProgram, type CycleItemFields } from '@/lib/inventory/cycleCounts'

export const dynamic = 'force-dynamic'

/**
 * GET /api/inventory/cycle-counts/next?limit=1&skip=0 — the next items due for
 * a cycle count, most urgent first (port of the old GET /cycle-counts-next).
 */
export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const params = new URL(request.url).searchParams
    const limit = Math.max(0, parseInt(params.get('limit') ?? '1', 10) || 0)
    const skip = Math.max(0, parseInt(params.get('skip') ?? '0', 10) || 0)

    const { data, error } = await supabase
      .from('inv_items')
      .select(CYCLE_ITEM_COLUMNS)
      .eq('is_active', true)
      .order('last_cycle_count', { ascending: true, nullsFirst: true })
    if (error) throw new Error(error.message)

    const now = new Date()
    const dueItems = ((data ?? []) as CycleItemFields[])
      .filter(inCycleProgram)
      .map((item) => annotateItem(item, now))
      .filter((item) => item.isDue)
      .sort(compareUrgency)

    return NextResponse.json({ success: true, items: dueItems.slice(skip, skip + limit), total: dueItems.length })
  } catch (error) {
    console.error('Error fetching next cycle count items:', error)
    return NextResponse.json({ success: false, error: 'Failed to fetch next items' }, { status: 500 })
  }
}
