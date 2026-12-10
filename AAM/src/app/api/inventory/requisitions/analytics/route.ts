import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { loadRequisitionAnalytics } from '@/lib/inventory/requisitions/analytics'

export const dynamic = 'force-dynamic'

/**
 * GET /api/inventory/requisitions/analytics — requisition spend, submitters,
 * items and price savings / increases for the filters.
 *   start, end: YYYY-MM-DD (inclusive). Defaults to the last 30 days.
 *   user (submitted_by value), vendor, department: repeat the parameter for each
 *   value (names can contain commas). None = all.
 */
function list(sp: URLSearchParams, key: string): string[] {
  return [...new Set(sp.getAll(key).map((s) => s.trim()).filter(Boolean))]
}

export async function GET(request: Request) {
  const supabase = await createClient()
  const sp = new URL(request.url).searchParams
  try {
    const data = await loadRequisitionAnalytics(supabase, {
      start: sp.get('start'),
      end: sp.get('end'),
      users: list(sp, 'user'),
      vendors: list(sp, 'vendor'),
      departments: list(sp, 'department'),
    })
    return NextResponse.json({ success: true, ...data })
  } catch (error) {
    console.error('[requisitions/analytics] failed:', error)
    return NextResponse.json({ success: false, error: 'Failed to load requisition analytics' }, { status: 500 })
  }
}
