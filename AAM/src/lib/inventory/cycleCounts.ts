// Cycle count helpers shared by the dashboard and the Cycle Counts page
// (port of services/cycleCounts.js). Safe to import from client components.
import type { InvItem } from '@/types/inventory'

export const DAY_MS = 1000 * 60 * 60 * 24
export const DEFAULT_CYCLE_INTERVAL = 90
export const UPCOMING_WINDOW_DAYS = 14

export type CycleStatus = 'never' | 'overdue' | 'due' | 'upcoming' | 'ok'

/** Start of the current week (Monday 00:00, local time of the runtime). */
export function startOfWeek(now: Date = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const dow = d.getDay() // 0 = Sunday
  d.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1))
  return d
}

export type CycleItemFields = Pick<
  InvItem,
  | 'id'
  | 'item'
  | 'brand'
  | 'catalog'
  | 'vendor'
  | 'location'
  | 'stored_locations'
  | 'current_quantity'
  | 'last_cycle_count'
  | 'cycle_count_interval'
  | 'use_cycle_count'
>

/** Columns to select for annotateItem / the cycle count lists. */
export const CYCLE_ITEM_COLUMNS =
  'id, item, brand, catalog, vendor, location, stored_locations, current_quantity, last_cycle_count, cycle_count_interval, use_cycle_count'

export interface CycleAnnotation {
  cycle_count_interval: number
  daysSinceCount: number | null
  /** Days until the next count is due (negative = overdue); null if never counted. */
  dueInDays: number | null
  daysOverdue: number
  cycleStatus: CycleStatus
  isDue: boolean
}

export type AnnotatedCycleItem<T extends CycleItemFields = CycleItemFields> = T & CycleAnnotation

/** Annotate an inventory item with its cycle count status. */
export function annotateItem<T extends CycleItemFields>(item: T, now: Date = new Date()): AnnotatedCycleItem<T> {
  const interval = item.cycle_count_interval || DEFAULT_CYCLE_INTERVAL
  const daysSinceCount = item.last_cycle_count
    ? Math.floor((now.getTime() - new Date(item.last_cycle_count).getTime()) / DAY_MS)
    : null
  const dueInDays = daysSinceCount === null ? null : interval - daysSinceCount

  let status: CycleStatus
  if (daysSinceCount === null || dueInDays === null) status = 'never'
  else if (dueInDays < 0) status = 'overdue'
  else if (dueInDays === 0) status = 'due'
  else if (dueInDays <= UPCOMING_WINDOW_DAYS) status = 'upcoming'
  else status = 'ok'

  return {
    ...item,
    cycle_count_interval: interval,
    daysSinceCount,
    dueInDays,
    daysOverdue: dueInDays !== null && dueInDays < 0 ? -dueInDays : 0,
    cycleStatus: status,
    isDue: status === 'never' || status === 'overdue' || status === 'due',
  }
}

/** Most urgent first: never counted, then most overdue, then soonest due. */
export function compareUrgency(a: AnnotatedCycleItem, b: AnnotatedCycleItem): number {
  if (a.daysSinceCount === null && b.daysSinceCount === null) return (a.item || '').localeCompare(b.item || '')
  if (a.daysSinceCount === null) return -1
  if (b.daysSinceCount === null) return 1
  return (a.dueInDays ?? 0) - (b.dueInDays ?? 0)
}

/** Primary + stored locations, trimmed and de-duplicated. */
export function itemLocations(item: Pick<InvItem, 'location' | 'stored_locations'>): string[] {
  const all = [item.location, ...(item.stored_locations || [])].map((l) => (l || '').trim()).filter(Boolean)
  return [...new Set(all)]
}

/**
 * Items that take part in cycle counts: active items with cycle counting on.
 * (The old app ignored the per-item "use cycle count" switch here; the new
 * app honours it, matching isCycleCountDue() and the item details page.)
 */
export function inCycleProgram(item: Pick<InvItem, 'use_cycle_count'>): boolean {
  return item.use_cycle_count !== false
}

export function varianceText(v: number): string {
  return v === 0 ? 'Match' : (v > 0 ? '+' : '') + v
}

export function varianceClass(v: number): string {
  return v === 0 ? 'text-gray-600' : v > 0 ? 'text-green-700' : 'text-red-600'
}
