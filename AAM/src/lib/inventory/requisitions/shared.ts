/**
 * Requisition helpers usable on both server and client: submitter name
 * splitting and price comparison against the inventory price.
 */

import type { InvRequisitionPriceStatus } from '@/types/inventory'

// ─────────────────────────────────────────────
// Submitter names
// ─────────────────────────────────────────────

export interface PersonName {
  first: string | null
  last: string | null
}

/**
 * "Suzeeta Bhandari" → { first: Suzeeta, last: Bhandari }
 * "Bhandari, Suzeeta" → same. "Mary Ann van Dyke" → { Mary, Ann van Dyke }.
 * A single word is taken as the first name.
 */
export function splitPersonName(full: string | null | undefined): PersonName {
  const s = (full || '').replace(/\s+/g, ' ').trim().replace(/\.$/, '')
  if (!s) return { first: null, last: null }
  if (s.includes(',')) {
    const [last, ...rest] = s.split(',')
    const first = rest.join(',').trim()
    return { first: first || null, last: last.trim() || null }
  }
  const space = s.indexOf(' ')
  if (space < 0) return { first: s, last: null }
  return { first: s.slice(0, space), last: s.slice(space + 1).trim() || null }
}

export type NameOrder = 'first' | 'last'

/** "First Last", or "Last, First" when sorting by last name. */
export function displayName(
  p: { first?: string | null; last?: string | null; full?: string | null },
  order: NameOrder = 'first',
): string {
  const first = p.first?.trim() || ''
  const last = p.last?.trim() || ''
  if (!first && !last) return p.full?.trim() || 'Unknown'
  if (order === 'last') return last && first ? `${last}, ${first}` : last || first
  return [first, last].filter(Boolean).join(' ')
}

/** Comparator for people by first or last name (the other name breaks ties). */
export function comparePeople(
  a: { first?: string | null; last?: string | null; full?: string | null },
  b: { first?: string | null; last?: string | null; full?: string | null },
  order: NameOrder,
): number {
  const key = (p: typeof a) => {
    const first = (p.first || p.full || '').toLowerCase()
    const last = (p.last || '').toLowerCase()
    return order === 'last' ? [last || first, first] : [first, last]
  }
  const ka = key(a)
  const kb = key(b)
  return ka[0].localeCompare(kb[0]) || ka[1].localeCompare(kb[1])
}

// ─────────────────────────────────────────────
// Prices
// ─────────────────────────────────────────────

/** Differences smaller than this per unit are rounding, not a price change. */
export const PRICE_TOLERANCE = 0.005

export interface PriceComparison {
  reference_price: number | null
  price_difference: number | null
  price_impact: number | null
  price_status: InvRequisitionPriceStatus
}

const round = (n: number, dp: number) => Math.round(n * 10 ** dp) / 10 ** dp

/**
 * Compare a requisition unit price with the inventory price. Cheaper is a
 * saving (counted straight away); dearer waits for confirmation ('pending').
 * Without both prices there is nothing to compare.
 */
export function comparePrice(
  unitPrice: number | null | undefined,
  referencePrice: number | null | undefined,
  quantity: number | null | undefined,
): PriceComparison {
  const unit = unitPrice == null ? NaN : Number(unitPrice)
  const ref = referencePrice == null ? NaN : Number(referencePrice)
  if (!Number.isFinite(unit) || !Number.isFinite(ref) || ref <= 0 || unit < 0) {
    return { reference_price: Number.isFinite(ref) && ref > 0 ? ref : null, price_difference: null, price_impact: null, price_status: 'none' }
  }
  const diff = round(unit - ref, 4)
  const qty = Number(quantity) > 0 ? Number(quantity) : 1
  if (Math.abs(diff) < PRICE_TOLERANCE) {
    return { reference_price: ref, price_difference: 0, price_impact: 0, price_status: 'none' }
  }
  return {
    reference_price: ref,
    price_difference: diff,
    price_impact: round(diff * qty, 2),
    price_status: diff < 0 ? 'saving' : 'pending',
  }
}

/** Ways to resolve a price difference (see the price review modal). */
export type PriceAction = 'one_time' | 'new_primary' | 'ignored' | 'saving'

export const PRICE_STATUS_LABEL: Record<InvRequisitionPriceStatus, string> = {
  none: '',
  saving: 'Saving',
  pending: 'Price increase — confirm',
  one_time: 'One-time increase',
  new_primary: 'New primary price',
  ignored: 'Price difference ignored',
}

/** Whether a line's price impact counts as a saving / increase in analytics. */
export function countedSaving(l: { price_status: InvRequisitionPriceStatus; price_impact: number | null }): number {
  const impact = Number(l.price_impact) || 0
  if (impact >= 0) return 0
  return l.price_status === 'saving' || l.price_status === 'new_primary' ? -impact : 0
}

export function countedIncrease(l: { price_status: InvRequisitionPriceStatus; price_impact: number | null }): number {
  const impact = Number(l.price_impact) || 0
  if (impact <= 0) return 0
  return l.price_status === 'one_time' || l.price_status === 'new_primary' ? impact : 0
}

export function pendingIncrease(l: { price_status: InvRequisitionPriceStatus; price_impact: number | null }): number {
  const impact = Number(l.price_impact) || 0
  return l.price_status === 'pending' && impact > 0 ? impact : 0
}
