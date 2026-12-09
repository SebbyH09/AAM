import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { computeAnalytics, parseList } from '@/lib/inventory/analytics'

export const dynamic = 'force-dynamic'

/**
 * GET /api/inventory/analytics — every analytics metric for the filters (old GET /analytics/data).
 *   start, end: YYYY-MM-DD (inclusive). Defaults to the last 30 days.
 *   items, users, categories, vendors: comma-separated lists (empty = all)
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const sp = new URL(request.url).searchParams
  try {
    const data = await computeAnalytics(supabase, {
      start: sp.get('start'),
      end: sp.get('end'),
      items: parseList(sp.get('items')),
      users: parseList(sp.get('users')),
      categories: parseList(sp.get('categories')),
      vendors: parseList(sp.get('vendors')),
    })
    return NextResponse.json({ success: true, ...data })
  } catch (error) {
    console.error('[inventory/analytics] failed:', error)
    return NextResponse.json({ success: false, error: 'Failed to generate analytics' }, { status: 500 })
  }
}
