/**
 * Builds everything the item Details page shows (port of services/itemDetails.js):
 * usage and spend totals, monthly trends and a future outlook (days of stock
 * left, reorder timing, projected spend). Also the min/max recommendation
 * maths used by the Inventory list. Pure functions over plain rows.
 */
import type {
  InvHistory,
  InvItem,
  InvOrder,
  InvOrderItem,
  InvPrepaidDelivery,
  InvSettings,
} from '@/types/inventory'
import { countMonths, round2, unitCostDetail } from './shared'
import { getSpend, isConsumption, isSpend, unitsOf } from './usageStats'

const DAY_MS = 86_400_000

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS)
}

function monthKey(d: Date): string {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
}

type DetailSettings = Pick<InvSettings, 'recommendation_lookback_days' | 'lead_time_days' | 'default_order_frequency_period'>

export type DetailHistory = Pick<InvHistory, 'change_type' | 'quantity_change' | 'cost_per_unit' | 'total_cost' | 'change_date'>

export type DetailOrder = Pick<InvOrder, 'id' | 'order_number' | 'created_at' | 'created_by' | 'expected_delivery_date'> & {
  inv_order_items?: Pick<InvOrderItem, 'item_id' | 'quantity_ordered' | 'quantity_received'>[]
}

export type DetailPrepaid = Pick<
  InvPrepaidDelivery,
  'id' | 'vendor' | 'reference_number' | 'quantity_per_month' | 'start_date' | 'end_date'
> & { inv_prepaid_delivery_logs?: { id: string }[] }

export interface ItemDetails {
  windows: { days: number; used: number; spend: number }[]
  months: { key: string; label: string; used: number; spend: number }[]
  incoming: {
    orderId: string
    orderNumber: string
    createdAt: string
    createdBy: string
    remaining: number
    expectedDeliveryDate: string | null
  }[]
  onOrder: number
  prepaid: {
    id: string
    vendor: string
    referenceNumber: string | null
    quantityPerMonth: number
    startDate: string
    endDate: string
    totalMonths: number
    received: number
    remainingMonths: number
  }[]
  outlook: {
    lookbackDays: number
    leadTimeDays: number
    avgDaily: number
    avgMonthly: number
    onOrder: number
    prepaidMonthlyQty: number
    daysOfStock: number | null
    stockoutDate: string | null
    daysOfStockWithOrders: number | null
    minDate: string | null
    reorderBy: string | null
    belowMin: boolean
    reorderNow: boolean
    suggestedOrder: number
    projectedSpend30: number
    projectedSpend90: number
    nextCycleCount: string | null
    cycleCountOverdue: boolean
  }
  price: { cost: number; source: 'prepaid' | 'quote' | 'cost' }
  totals: { used: number; spend: number; firstRecord: string | null }
}

/**
 * @param history the item's history, newest first
 * @param openOrders orders with status open/partial (their items may include other items)
 */
export function buildItemDetails({
  item,
  history,
  openOrders,
  prepaid,
  settings,
  now = new Date(),
}: {
  item: InvItem
  history: DetailHistory[]
  openOrders: DetailOrder[]
  prepaid: DetailPrepaid[]
  settings: DetailSettings | null
  now?: Date
}): ItemDetails {
  const lookbackDays = settings?.recommendation_lookback_days || 90
  const leadTimeDays = settings?.lead_time_days || 14

  const usageRecs = history.filter(isConsumption)
  const spendRecs = history.filter(isSpend)
  const within = <T extends DetailHistory>(recs: T[], days: number) => {
    const since = addDays(now, -days).getTime()
    return recs.filter((r) => new Date(r.change_date).getTime() >= since)
  }
  const sumQty = (recs: DetailHistory[]) => recs.reduce((s, r) => s + unitsOf(r), 0)
  const sumSpendOf = (recs: DetailHistory[]) => round2(recs.reduce((s, r) => s + getSpend(r), 0))

  const windows = [30, 90, 365].map((days) => ({
    days,
    used: sumQty(within(usageRecs, days)),
    spend: sumSpendOf(within(spendRecs, days)),
  }))

  // Last 12 calendar months, oldest first
  const months: ItemDetails['months'] = []
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    months.push({
      key: monthKey(d),
      label: d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }),
      used: 0,
      spend: 0,
    })
  }
  const byKey = new Map(months.map((m) => [m.key, m]))
  for (const r of usageRecs) {
    const m = byKey.get(monthKey(new Date(r.change_date)))
    if (m) m.used += unitsOf(r)
  }
  for (const r of spendRecs) {
    const m = byKey.get(monthKey(new Date(r.change_date)))
    if (m) m.spend += getSpend(r)
  }
  months.forEach((m) => {
    m.spend = round2(m.spend)
  })

  // Open orders: units still to arrive
  const incoming: ItemDetails['incoming'] = []
  for (const o of openOrders) {
    for (const oi of o.inv_order_items || []) {
      if (oi.item_id !== item.id) continue
      const remaining = (Number(oi.quantity_ordered) || 0) - (Number(oi.quantity_received) || 0)
      if (remaining > 0) {
        incoming.push({
          orderId: o.id,
          orderNumber: o.order_number,
          createdAt: o.created_at,
          createdBy: o.created_by,
          remaining,
          expectedDeliveryDate: o.expected_delivery_date,
        })
      }
    }
  }
  const onOrder = incoming.reduce((s, x) => s + x.remaining, 0)

  // Prepaid deliveries still to come
  const prepaidRows: ItemDetails['prepaid'] = (prepaid || []).map((p) => {
    const total = countMonths(p.start_date, p.end_date)
    const received = (p.inv_prepaid_delivery_logs || []).length
    return {
      id: p.id,
      vendor: p.vendor,
      referenceNumber: p.reference_number,
      quantityPerMonth: Number(p.quantity_per_month) || 0,
      startDate: p.start_date,
      endDate: p.end_date,
      totalMonths: total,
      received,
      remainingMonths: Math.max(0, total - received),
    }
  })
  const prepaidActive = prepaidRows.filter((p) => new Date(p.endDate) >= now && p.remainingMonths > 0)
  const prepaidMonthlyQty = prepaidActive.reduce((s, p) => s + (p.quantityPerMonth || 0), 0)

  // Outlook, based on average daily usage over the lookback window
  const current = Number(item.current_quantity) || 0
  const min = Number(item.minimum_quantity) || 0
  const max = Number(item.maximum_quantity) || 0
  const usedInLookback = sumQty(within(usageRecs, lookbackDays))
  const avgDaily = usedInLookback / lookbackDays
  const price = unitCostDetail(item, now)

  const outlook: ItemDetails['outlook'] = {
    lookbackDays,
    leadTimeDays,
    avgDaily,
    onOrder,
    prepaidMonthlyQty,
    avgMonthly: avgDaily * 30,
    daysOfStock: null,
    stockoutDate: null,
    daysOfStockWithOrders: null,
    minDate: null,
    reorderBy: null,
    belowMin: min > 0 && current <= min,
    // Reorder now: even counting what's on order, stock is at/below minimum
    reorderNow: min > 0 && current + onOrder <= min,
    suggestedOrder: 0,
    projectedSpend30: round2(avgDaily * 30 * price.cost),
    projectedSpend90: round2(avgDaily * 90 * price.cost),
    nextCycleCount: null,
    cycleCountOverdue: false,
  }
  if (avgDaily > 0) {
    outlook.daysOfStock = current / avgDaily
    outlook.stockoutDate = addDays(now, outlook.daysOfStock).toISOString()
    outlook.daysOfStockWithOrders = (current + onOrder) / avgDaily
    if (min > 0 && current > min) {
      outlook.minDate = addDays(now, (current - min) / avgDaily).toISOString()
    }
    // Reorder date counts stock already on order, less the lead time
    if (min > 0 && current + onOrder > min) {
      const reorderBy = addDays(now, (current + onOrder - min) / avgDaily - leadTimeDays)
      outlook.reorderBy = reorderBy.toISOString()
      if (reorderBy <= now) outlook.reorderNow = true
    }
    // Enough to cover the lead time plus one ordering period above minimum
    const period = item.order_frequency_period || settings?.default_order_frequency_period || 30
    const target = max > 0 ? max : Math.ceil(min + avgDaily * (leadTimeDays + period))
    outlook.suggestedOrder = Math.max(0, Math.ceil(target - current - onOrder))
  } else if (max > 0 && min > 0 && current <= min) {
    outlook.suggestedOrder = Math.max(0, max - current - onOrder)
  }
  if (item.use_cycle_count !== false) {
    const interval = item.cycle_count_interval || 90
    if (item.last_cycle_count) {
      const next = addDays(new Date(item.last_cycle_count), interval)
      outlook.nextCycleCount = next.toISOString()
      outlook.cycleCountOverdue = next <= now
    } else {
      outlook.cycleCountOverdue = true
    }
  }

  return {
    windows,
    months,
    incoming,
    onOrder,
    prepaid: prepaidRows,
    outlook,
    price,
    totals: {
      used: sumQty(usageRecs),
      spend: sumSpendOf(spendRecs),
      firstRecord: history.length ? history[history.length - 1].change_date : null,
    },
  }
}

// ── Min / max recommendations (port of GET /entry/:id/recommendations) ──

/** History change types the recommendation looks at. */
export const RECOMMENDATION_TYPES = ['quantity_consumed', 'quantity_change'] as const

export interface Recommendation {
  hasRecommendation: boolean
  hasData: boolean
  currentMin: number
  currentMax: number
  recommendedMin: number | null
  recommendedMax: number | null
  dailyRate: number
  totalConsumed: number
  consumptionEvents: number
  lookbackDays: number
}

/**
 * @param history the item's quantity_consumed / quantity_change records within the lookback window
 */
export function computeRecommendation(
  item: Pick<InvItem, 'minimum_quantity' | 'maximum_quantity'>,
  history: Pick<InvHistory, 'quantity_change'>[],
  settings: DetailSettings | null,
): Recommendation {
  const lookbackDays = settings?.recommendation_lookback_days || 90
  const leadTimeDays = settings?.lead_time_days || 14
  const reorderCycleDays = settings?.default_order_frequency_period || 30

  // Total consumption (negative quantity changes = usage)
  let totalConsumed = 0
  let consumptionEvents = 0
  for (const entry of history) {
    const change = Number(entry.quantity_change) || 0
    if (change < 0) {
      totalConsumed += Math.abs(change)
      consumptionEvents++
    }
  }

  const dailyRate = totalConsumed / lookbackDays
  // Safety stock: enough for lead time
  const safetyStock = Math.ceil(dailyRate * leadTimeDays)
  // Recommended min: safety stock + average consumption over a week
  const recommendedMin = Math.max(1, Math.ceil(safetyStock + dailyRate * 7))
  // Recommended max: enough stock for the reorder cycle
  const recommendedMax = Math.max(recommendedMin + 1, Math.ceil(dailyRate * reorderCycleDays))

  const hasData = consumptionEvents >= 2
  const currentMin = Number(item.minimum_quantity) || 0
  const currentMax = Number(item.maximum_quantity) || 0
  const minDiffers = hasData && recommendedMin !== currentMin
  const maxDiffers = hasData && recommendedMax !== currentMax

  return {
    hasRecommendation: minDiffers || maxDiffers,
    hasData,
    currentMin,
    currentMax,
    recommendedMin: hasData ? recommendedMin : null,
    recommendedMax: hasData ? recommendedMax : null,
    dailyRate: Math.round(dailyRate * 100) / 100,
    totalConsumed,
    consumptionEvents,
    lookbackDays,
  }
}
