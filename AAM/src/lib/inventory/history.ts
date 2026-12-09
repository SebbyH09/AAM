// Inventory history log: labels shared by the History page and the query used by
// /api/inventory/history (port of the old routes/history.js /data endpoint).
import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvChangeType, InvHistory } from '@/types/inventory'

export const CHANGE_TYPE_LABELS: Record<InvChangeType, string> = {
  quantity_change: 'Quantity Change',
  quantity_consumed: 'Quantity Consumed',
  item_used: 'Item Used',
  order_placed: 'Order Placed',
  order_cancelled: 'Order Cancelled',
  prepaid_received: 'Prepaid Delivery Received',
  cycle_count: 'Cycle Count',
  item_created: 'Item Created',
  item_updated: 'Item Updated',
  item_deleted: 'Item Deleted',
}

export const CHANGE_TYPES = Object.keys(CHANGE_TYPE_LABELS) as InvChangeType[]

/** Tailwind classes for the change-type badge. */
export const CHANGE_TYPE_COLORS: Record<InvChangeType, string> = {
  quantity_change: 'bg-blue-100 text-blue-800',
  quantity_consumed: 'bg-orange-100 text-orange-800',
  item_used: 'bg-orange-100 text-orange-800',
  order_placed: 'bg-indigo-100 text-indigo-800',
  order_cancelled: 'bg-gray-100 text-gray-700',
  prepaid_received: 'bg-teal-100 text-teal-800',
  cycle_count: 'bg-purple-100 text-purple-800',
  item_created: 'bg-green-100 text-green-800',
  item_updated: 'bg-yellow-100 text-yellow-800',
  item_deleted: 'bg-red-100 text-red-800',
}

export function changeTypeLabel(type: string): string {
  return CHANGE_TYPE_LABELS[type as InvChangeType] ?? type
}

export const HISTORY_SORT_COLUMNS = ['change_date', 'item_name', 'change_type', 'quantity_change', 'user_id'] as const
export type HistorySortColumn = (typeof HISTORY_SORT_COLUMNS)[number]

export const HISTORY_PAGE_SIZES = [25, 50, 100, 250] as const

export interface HistoryQuery {
  /** Inclusive lower bound (ISO timestamp). */
  from?: string | null
  /** Exclusive upper bound (ISO timestamp). */
  to?: string | null
  itemId?: string | null
  changeType?: string | null
  user?: string | null
  search?: string | null
  sortBy?: HistorySortColumn
  sortOrder?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}

export interface HistoryPage {
  data: InvHistory[]
  count: number
  page: number
  pageSize: number
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function validTimestamp(v: string | null | undefined): string | null {
  if (!v) return null
  const t = new Date(v)
  return Number.isNaN(t.getTime()) ? null : t.toISOString()
}

/**
 * Parse query-string params. Accepts `from`/`to` ISO timestamps (what the page
 * sends, already converted from the browser's local dates) or the old
 * endpoint's `startDate`/`endDate` YYYY-MM-DD (end date inclusive, UTC).
 */
export function parseHistoryParams(sp: URLSearchParams): HistoryQuery {
  let from = validTimestamp(sp.get('from'))
  let to = validTimestamp(sp.get('to'))
  const startDate = sp.get('startDate')
  const endDate = sp.get('endDate')
  if (!from && startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) from = validTimestamp(startDate)
  if (!to && endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    const d = new Date(endDate)
    if (!Number.isNaN(d.getTime())) {
      d.setUTCDate(d.getUTCDate() + 1)
      to = d.toISOString()
    }
  }
  const sortBy = sp.get('sortBy') as HistorySortColumn | null
  const pageSize = Number(sp.get('pageSize')) || 50
  return {
    from,
    to,
    itemId: sp.get('itemId'),
    changeType: sp.get('changeType'),
    user: sp.get('user'),
    search: sp.get('search'),
    sortBy: sortBy && HISTORY_SORT_COLUMNS.includes(sortBy) ? sortBy : 'change_date',
    sortOrder: sp.get('sortOrder') === 'asc' ? 'asc' : 'desc',
    page: Math.max(1, Math.floor(Number(sp.get('page')) || 1)),
    pageSize: Math.min(500, Math.max(1, Math.floor(pageSize))),
  }
}

/** Characters that would break a PostgREST `or=(...)` filter or act as wildcards. */
function cleanSearch(term: string): string {
  return term.replace(/[,()"'\\*%_:]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** One page of history rows matching the filters, plus the total match count. */
export async function queryHistory(supabase: SupabaseClient, q: HistoryQuery): Promise<HistoryPage> {
  const page = q.page ?? 1
  const pageSize = q.pageSize ?? 50
  let query = supabase.from('inv_history').select('*', { count: 'exact' })

  if (q.from) query = query.gte('change_date', q.from)
  if (q.to) query = query.lt('change_date', q.to)
  if (q.itemId && q.itemId !== 'all') {
    if (q.itemId === 'deleted') query = query.is('item_id', null)
    else if (UUID_RE.test(q.itemId)) query = query.eq('item_id', q.itemId)
    else return { data: [], count: 0, page, pageSize }
  }
  if (q.changeType && q.changeType !== 'all') query = query.eq('change_type', q.changeType)
  if (q.user && q.user !== 'all') {
    if (q.user === '__none__') query = query.is('user_id', null)
    else query = query.eq('user_id', q.user)
  }
  const term = q.search ? cleanSearch(q.search) : ''
  if (term) {
    const like = `"%${term}%"`
    query = query.or(`item_name.ilike.${like},notes.ilike.${like},user_id.ilike.${like}`)
  }

  const sortBy = q.sortBy ?? 'change_date'
  const ascending = q.sortOrder === 'asc'
  query = query.order(sortBy, { ascending, nullsFirst: false })
  if (sortBy !== 'change_date') query = query.order('change_date', { ascending: false })

  const fromRow = (page - 1) * pageSize
  const { data, error, count } = await query.range(fromRow, fromRow + pageSize - 1)
  if (error) {
    // Asking for a page past the end returns a range error; treat as empty.
    if (error.code === 'PGRST103') return { data: [], count: count ?? 0, page, pageSize }
    throw new Error(error.message)
  }
  return { data: (data ?? []) as InvHistory[], count: count ?? 0, page, pageSize }
}

/** Every distinct non-empty `user_id` recorded in the history (for user filters). */
export async function distinctHistoryUsers(supabase: SupabaseClient): Promise<string[]> {
  const seen = new Set<string>()
  const chunk = 1000
  // Page through the user_id column only; capped so a huge log can't stall the page.
  for (let from = 0; from < 200_000; from += chunk) {
    const { data, error } = await supabase
      .from('inv_history')
      .select('user_id')
      .not('user_id', 'is', null)
      .order('id')
      .range(from, from + chunk - 1)
    if (error || !data) break
    for (const r of data as { user_id: string | null }[]) if (r.user_id) seen.add(r.user_id)
    if (data.length < chunk) break
  }
  return [...seen].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

/** All inventory items as {id, item} sorted by name (old GET /history/items). */
export async function historyItemOptions(supabase: SupabaseClient): Promise<{ id: string; item: string }[]> {
  const out: { id: string; item: string }[] = []
  const chunk = 1000
  for (let from = 0; ; from += chunk) {
    const { data, error } = await supabase
      .from('inv_items')
      .select('id, item')
      .order('item')
      .order('id')
      .range(from, from + chunk - 1)
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as { id: string; item: string }[]))
    if (!data || data.length < chunk) break
  }
  return out
}
