import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { parseHistoryParams, queryHistory } from '@/lib/inventory/history'

export const dynamic = 'force-dynamic'

/** GET /api/inventory/history — filtered, sorted, paginated history (old GET /history/data). */
export async function GET(request: Request) {
  const supabase = await createClient()
  try {
    const params = parseHistoryParams(new URL(request.url).searchParams)
    const result = await queryHistory(supabase, params)
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    console.error('[inventory/history] query failed:', error)
    return NextResponse.json({ success: false, error: 'Failed to fetch history data' }, { status: 500 })
  }
}
