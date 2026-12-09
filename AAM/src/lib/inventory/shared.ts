// Helpers usable from both server and client components.
import type { InvItem, InvPrepaidDelivery } from '@/types/inventory'

export const INVENTORY_BASE = '/inventory'

export const DEFAULT_INV_SETTINGS = {
  key: 'global',
  categories: [
    { name: 'Reagent', value: 'Reagent' },
    { name: 'Filter', value: 'Filter' },
    { name: 'PPE', value: 'PPE' },
    { name: 'Cleaning Supplies', value: 'Cleaning' },
    { name: 'Office Supplies', value: 'Office' },
    { name: 'Lab Consumables', value: 'Consumable' },
    { name: 'Electrical', value: 'Electrical' },
    { name: 'Mechanical Parts', value: 'Mechanical' },
    { name: 'Other', value: 'Other' },
  ],
  people: [],
  default_cycle_count_interval: 90,
  default_order_frequency_period: 30,
  recommendation_lookback_days: 90,
  lead_time_days: 14,
  low_stock_alert_enabled: true,
  quote_expiry_alert_days: 30,
  default_min_quantity: 0,
  default_max_quantity: 0,
}

export function round2(n: unknown): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

/** Stock status used for conditional formatting across pages. */
export function stockStatus(item: Pick<InvItem, 'current_quantity' | 'minimum_quantity' | 'maximum_quantity'>):
  'out' | 'low' | 'ok' | 'over' {
  const qty = Number(item.current_quantity) || 0
  const min = Number(item.minimum_quantity) || 0
  const max = Number(item.maximum_quantity) || 0
  if (qty <= 0) return 'out'
  if (min > 0 && qty <= min) return 'low'
  if (max > 0 && qty > max) return 'over'
  return 'ok'
}

/** Days since an ISO date, or null. */
export function daysSince(date: string | null | undefined): number | null {
  if (!date) return null
  const t = new Date(date).getTime()
  if (Number.isNaN(t)) return null
  return Math.floor((Date.now() - t) / 86_400_000)
}

/** Whether an item's cycle count is due (never counted, or interval elapsed). */
export function isCycleCountDue(item: Pick<InvItem, 'use_cycle_count' | 'last_cycle_count' | 'cycle_count_interval' | 'is_active'>): boolean {
  if (!item.is_active || !item.use_cycle_count) return false
  const d = daysSince(item.last_cycle_count)
  return d == null || d >= (item.cycle_count_interval || 90)
}

// ── Prepaid delivery maths (ported from models/PrepaidDelivery.js) ──

export function countMonths(start: string | null | undefined, end: string | null | undefined): number {
  if (!start || !end) return 0
  const s = new Date(start)
  const e = new Date(end)
  const months = (e.getUTCFullYear() - s.getUTCFullYear()) * 12 + (e.getUTCMonth() - s.getUTCMonth()) + 1
  return Math.max(0, months)
}

/** Value of one monthly delivery. */
export function prepaidMonthlySpend(p: Pick<InvPrepaidDelivery, 'start_date' | 'end_date' | 'amount_paid' | 'unit_price' | 'quantity_per_month'>, itemCost?: number | null): number {
  const months = countMonths(p.start_date, p.end_date)
  if (p.amount_paid != null && months > 0) return round2(Number(p.amount_paid) / months)
  if (p.unit_price != null) return round2(Number(p.unit_price) * (Number(p.quantity_per_month) || 0))
  if (itemCost) return round2(itemCost * (Number(p.quantity_per_month) || 0))
  return 0
}

/** Price per unit: entered unit price, else total prepaid spread over all units. */
export function prepaidUnitPrice(p: Pick<InvPrepaidDelivery, 'start_date' | 'end_date' | 'amount_paid' | 'unit_price' | 'quantity_per_month'>): number | null {
  if (p.unit_price != null) return Number(p.unit_price)
  const units = countMonths(p.start_date, p.end_date) * (Number(p.quantity_per_month) || 0)
  if (p.amount_paid != null && units > 0) return Math.round((Number(p.amount_paid) / units) * 10000) / 10000
  return null
}

function startOfDay(d: string | Date): number {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x.getTime()
}

/**
 * The unit cost used when recording spend for an item (port of services/pricing.js).
 * Precedence: active prepaid unit price while its term runs → approved quote
 * price until it expires → the item's regular cost.
 */
export function unitCostDetail(
  item: Pick<InvItem, 'cost' | 'active_quote' | 'active_prepaid'>,
  at: Date = new Date(),
): { cost: number; source: 'prepaid' | 'quote' | 'cost' } {
  const day = startOfDay(at)
  const p = item.active_prepaid
  if (p?.prepaid_id && p.unit_price != null) {
    const started = !p.start_date || startOfDay(p.start_date) <= day
    const notEnded = !p.end_date || startOfDay(p.end_date) >= day
    if (started && notEnded) return { cost: Number(p.unit_price), source: 'prepaid' }
  }
  const q = item.active_quote
  if (q?.quote_id && q.quoted_price != null) {
    if (!q.expiration_date || startOfDay(q.expiration_date) >= day) return { cost: Number(q.quoted_price), source: 'quote' }
  }
  return { cost: Number(item.cost) || 0, source: 'cost' }
}

export function unitCost(item: Pick<InvItem, 'cost' | 'active_quote' | 'active_prepaid'>, at: Date = new Date()): number {
  return unitCostDetail(item, at).cost
}
