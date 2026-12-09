/**
 * Shared rules for what counts as usage and spend in the inventory history
 * (port of services/usageStats.js). Used by the item Details page and the
 * Analytics page so both report the same numbers. Pure functions, safe on the
 * server and the client.
 *
 *   Usage: a negative quantity change of a consumption type.
 *   Spend: any negative quantity change, priced at the cost recorded on it.
 */
import type { InvChangeType, InvHistory } from '@/types/inventory'

export const CONSUMPTION_TYPES: readonly InvChangeType[] = ['quantity_consumed', 'quantity_change', 'item_used']

/** The history fields these rules look at. */
export type UsageRecord = Pick<InvHistory, 'change_type' | 'quantity_change' | 'cost_per_unit' | 'total_cost'>

/** Money spent by one history record (recorded total, else |qty| × unit cost). */
export function getSpend(record: Pick<UsageRecord, 'quantity_change' | 'cost_per_unit' | 'total_cost'>): number {
  const total = Number(record.total_cost) || 0
  if (total > 0) return total
  return Math.abs(Number(record.quantity_change) || 0) * (Number(record.cost_per_unit) || 0)
}

/** True when the record is usage: a negative change of a consumption type. */
export function isConsumption(record: Pick<UsageRecord, 'change_type' | 'quantity_change'>): boolean {
  return (Number(record.quantity_change) || 0) < 0 && CONSUMPTION_TYPES.includes(record.change_type)
}

/** True when the record counts toward spend: any negative change. */
export function isSpend(record: Pick<UsageRecord, 'quantity_change'>): boolean {
  return (Number(record.quantity_change) || 0) < 0
}

/** Units moved by a record, always positive. */
export function unitsOf(record: Pick<UsageRecord, 'quantity_change'>): number {
  return Math.abs(Number(record.quantity_change) || 0)
}

/** Total units used by the consumption records in `records`. */
export function sumUsage(records: Pick<UsageRecord, 'change_type' | 'quantity_change'>[]): number {
  return records.reduce((s, r) => (isConsumption(r) ? s + unitsOf(r) : s), 0)
}

/** Total spend (rounded to cents) of the spend records in `records`. */
export function sumSpend(records: Pick<UsageRecord, 'quantity_change' | 'cost_per_unit' | 'total_cost'>[]): number {
  const total = records.reduce((s, r) => (isSpend(r) ? s + getSpend(r) : s), 0)
  return Math.round(total * 100) / 100
}
