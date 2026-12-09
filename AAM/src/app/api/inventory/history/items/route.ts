import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { historyItemOptions } from '@/lib/inventory/history'

export const dynamic = 'force-dynamic'

/** GET /api/inventory/history/items — every item for the filter dropdown (old GET /history/items). */
export async function GET() {
  const supabase = await createClient()
  try {
    return NextResponse.json({ success: true, data: await historyItemOptions(supabase) })
  } catch (error) {
    console.error('[inventory/history/items] failed:', error)
    return NextResponse.json({ success: false, error: 'Failed to fetch items' }, { status: 500 })
  }
}
