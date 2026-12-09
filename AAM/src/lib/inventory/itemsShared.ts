// Inventory item helpers usable on both server and client (Inventory list,
// item Details, Update page, Excel upload).
import type { InvAlternateItem, InvItem } from '@/types/inventory'

/** Most alternate products an item can list. */
export const ALTERNATE_ITEMS_MAX = 5

/**
 * Fields whose edit counts as "reviewing" the item's details (excludes cycle
 * counts and quantity numbers). Touching any of them sets last_reviewed_date.
 */
export const DETAIL_FIELDS = [
  'item', 'brand', 'vendor', 'catalog', 'stored_locations', 'stocked_in_locations', 'type', 'cost', 'alternate_items',
] as const

/** Editable item fields, as accepted by the items API (`changes` / new items). */
export interface ItemChanges {
  item?: string
  brand?: string
  vendor?: string
  catalog?: string
  current_quantity?: number
  minimum_quantity?: number
  maximum_quantity?: number
  location?: string
  stored_locations?: string[]
  stocked_in_locations?: string[]
  type?: string
  cost?: number
  cycle_count_interval?: number
  order_frequency_period?: number
  use_cycle_count?: boolean
  is_active?: boolean
  alternate_items?: InvAlternateItem[]
  last_used_date?: string | null
}

export type NewItemInput = ItemChanges & { item: string }

/** Item's Stored locations, falling back to the legacy single `location` field. */
export function resolveStored(item: Pick<InvItem, 'stored_locations' | 'location'>): string[] {
  if (item.stored_locations && item.stored_locations.length) return item.stored_locations
  return item.location ? [item.location] : []
}

/** Every location an item is kept in (stored + stocked in, legacy fallback). */
export function itemLocations(item: Pick<InvItem, 'stored_locations' | 'stocked_in_locations' | 'location'>): string[] {
  const out: string[] = []
  for (const loc of [...(item.stored_locations || []), ...(item.stocked_in_locations || [])]) {
    if (loc && loc.trim()) out.push(loc.trim())
  }
  if (out.length === 0 && item.location && item.location.trim()) out.push(item.location.trim())
  return out
}

/** Trim a list of location names and drop blanks. */
export function cleanLocations(val: unknown): string[] {
  return Array.isArray(val) ? val.map((l) => (l == null ? '' : String(l)).trim()).filter(Boolean) : []
}

/** Trim alternates and drop rows with nothing filled in. */
export function cleanAlternates(val: unknown): InvAlternateItem[] {
  if (!Array.isArray(val)) return []
  const out: InvAlternateItem[] = []
  for (const raw of val) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const brand = String(r.brand ?? '').trim()
    const vendor = String(r.vendor ?? '').trim()
    const catalog_number = String(r.catalog_number ?? r.catalogNumber ?? '').trim()
    if (brand || vendor || catalog_number) out.push({ brand, vendor, catalog_number })
  }
  return out
}

/**
 * Important detail fields whose absence flags an item on the Update page.
 * Deliberately excludes cycle counts and quantity numbers.
 */
export function computeMissingFields(
  item: Pick<InvItem, 'brand' | 'vendor' | 'catalog' | 'type' | 'cost' | 'stored_locations' | 'stocked_in_locations' | 'location'>,
): string[] {
  const missing: string[] = []
  if (!item.brand || !String(item.brand).trim()) missing.push('Brand')
  if (!item.vendor || !String(item.vendor).trim()) missing.push('Vendor')
  if (!item.catalog || !String(item.catalog).trim()) missing.push('Catalog #')
  if (!item.type || !String(item.type).trim()) missing.push('Type')
  if (!item.cost || Number(item.cost) <= 0) missing.push('Price')
  if (resolveStored(item).length === 0 && (item.stocked_in_locations || []).length === 0) missing.push('Location')
  return missing
}

/** Selectable timeframes for the Update page's "not reviewed in" filter. */
export const UPDATE_TIMEFRAMES = [
  { months: 1, label: '1 month' },
  { months: 3, label: '3 months' },
  { months: 6, label: '6 months' },
  { months: 12, label: '1 year' },
  { months: 24, label: '2 years' },
] as const

export const DEFAULT_UPDATE_MONTHS = 6

/**
 * Stock state used by the Inventory list's filter buttons and quantity
 * colouring (old app's rules: out = 0, low = below minimum).
 */
export function listStockState(item: Pick<InvItem, 'current_quantity' | 'minimum_quantity'>): 'out' | 'low' | 'ok' {
  const qty = Number(item.current_quantity) || 0
  const min = Number(item.minimum_quantity) || 0
  if (qty === 0) return 'out'
  if (qty < min) return 'low'
  return 'ok'
}

const DAY_MS = 86_400_000

/** Whole days between an ISO date and `now` (ms), or null. */
export function daysBetween(date: string | null | undefined, now: number): number | null {
  if (!date) return null
  const t = new Date(date).getTime()
  if (Number.isNaN(t)) return null
  return Math.floor(Math.abs(now - t) / DAY_MS)
}

/** Cycle-count highlight for the list: never counted, due, nearly due, or fine. */
export function cycleCountState(
  item: Pick<InvItem, 'last_cycle_count' | 'cycle_count_interval'>,
  now: number,
): 'overdue' | 'due' | 'warning' | 'ok' {
  const days = daysBetween(item.last_cycle_count, now)
  if (days == null) return 'overdue'
  const interval = item.cycle_count_interval || 90
  if (days >= interval) return 'due'
  if (days >= interval * 0.8) return 'warning'
  return 'ok'
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Current time as ISO string (kept out of components so render stays pure). */
export function nowIso(): string {
  return new Date().toISOString()
}
