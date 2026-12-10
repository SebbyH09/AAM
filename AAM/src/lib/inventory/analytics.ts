// Inventory analytics: port of the old routes/analytics.js + services/usageStats.js.
// Server-side: pass the request-scoped Supabase client. Types are client-safe.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvChangeType } from '@/types/inventory'
import { round2 } from './shared'
import { distinctHistoryUsers } from './history'

const DAY_MS = 86_400_000

// ── usageStats rules (shared with the item Details page in the old app) ──

/** Usage: a negative quantity change of one of these types. */
export const CONSUMPTION_TYPES: InvChangeType[] = ['quantity_consumed', 'quantity_change', 'item_used']

interface SpendLike {
  total_cost: number | null
  quantity_change: number | null
  cost_per_unit: number | null
}

/** Spend of a history row: its recorded total, else |change| × unit cost. */
export function getSpend(r: SpendLike): number {
  const total = Number(r.total_cost) || 0
  if (total > 0) return total
  return Math.abs(Number(r.quantity_change) || 0) * (Number(r.cost_per_unit) || 0)
}

export function isConsumption(r: { quantity_change: number | null; change_type: string }): boolean {
  return (Number(r.quantity_change) || 0) < 0 && CONSUMPTION_TYPES.includes(r.change_type as InvChangeType)
}

export function isSpend(r: { quantity_change: number | null }): boolean {
  return (Number(r.quantity_change) || 0) < 0
}

// ── Types returned by /api/inventory/analytics ──

export type Granularity = 'day' | 'week' | 'month'

export interface AnalyticsFilterOptions {
  items: { id: string; name: string; type: string; vendor: string }[]
  users: string[]
  categories: string[]
  vendors: string[]
}

export interface AnalyticsFilters {
  start?: string | null
  end?: string | null
  items?: string[]
  users?: string[]
  categories?: string[]
  vendors?: string[]
}

export interface AnalyticsData {
  period: { start: string; end: string; days: number; previousStart: string; granularity: Granularity }
  inventory: {
    totalItems: number
    totalInventoryValue: number
    itemsCreated: number
    itemsDeleted: number
    lowStockCount: number
    lowStockItems: { item: string; current: number; minimum: number; vendor: string | null; type: string | null; cost: number }[]
    stockOutCount: number
    stockOutItems: { item: string; vendor: string | null; type: string | null; cost: number }[]
    belowReorderCount: number
    quantityDeficits: { item: string; current: number; minimum: number; deficit: number; cost: number; estimatedCost: number }[]
    turnoverRate: number
    daysOfSupply: { item: string; currentQty: number; dailyRate: number; daysRemaining: number }[]
  }
  spending: {
    periodSpend: number
    previousSpend: number
    spendChange: number
    spendByCategory: { category: string; spend: number }[]
    spendByVendor: { vendor: string; spend: number }[]
    costPerUnitTrend: { bucket: string; avgCost: number }[]
    spendTrend: { bucket: string; spend: number }[]
    topSpendItems: { item: string; spend: number }[]
    reorderForecast: {
      item: string
      currentQty: number
      minQty: number
      maxQty: number
      deficit: number
      unitCost: number
      estimatedCost: number
      dailyConsumption: number
      daysUntilStockout: number | null
    }[]
    totalReorderCost: number
  }
  consumption: {
    totalConsumed: number
    previousConsumed: number
    consumedChange: number
    rates: {
      item: string
      totalConsumed: number
      perDay: number
      perWeek: number
      perMonth: number
      currentQty: number
      cost: number
      totalCost: number
    }[]
    topConsumed: AnalyticsData['consumption']['rates']
    byUser: { user: string; totalConsumed: number; totalSpend: number; eventCount: number; items: string[] }[]
    usageTrends: { bucket: string; consumed: number }[]
  }
  cycleCounts: {
    overdueCount: number
    overdueItems: { item: string; lastCount: string | null; interval: number }[]
    completed: number
    accuracyRate: number | null
    ordersPlaced: number
    avgTimeBetweenReorders: { item: string; orderCount: number; avgDays: number }[]
  }
}

// ── Date helpers (UTC days, as the old server did) ──

export function parseDay(value: string | null | undefined): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const d = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function bucketGranularity(days: number): Granularity {
  if (days <= 31) return 'day'
  if (days <= 186) return 'week'
  return 'month'
}

export function bucketKey(date: string | Date, g: Granularity): string {
  const d = new Date(date)
  if (g === 'month') return d.toISOString().slice(0, 7)
  if (g === 'week') {
    const ws = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay()))
    return isoDay(ws)
  }
  return isoDay(d)
}

/** Every bucket from start (inclusive) to end (exclusive), so empty periods chart as zero. */
export function bucketKeys(start: Date, end: Date, g: Granularity): string[] {
  const keys: string[] = []
  const seen = new Set<string>()
  for (let t = start.getTime(); t < end.getTime(); t += DAY_MS) {
    const k = bucketKey(new Date(t), g)
    if (!seen.has(k)) {
      seen.add(k)
      keys.push(k)
    }
  }
  return keys
}

const sortCi = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })

// ── Data loading ──

interface ItemRow {
  id: string
  item: string
  brand: string | null
  vendor: string | null
  type: string | null
  current_quantity: number
  minimum_quantity: number
  maximum_quantity: number
  cost: number
  use_cycle_count: boolean
  cycle_count_interval: number
  last_cycle_count: string | null
}

interface HistoryRow {
  item_id: string | null
  item_name: string
  change_type: string
  previous_quantity: number | null
  new_quantity: number | null
  quantity_change: number | null
  cost_per_unit: number | null
  total_cost: number | null
  change_date: string
  user_id: string | null
}

const PAGE = 1000

async function loadAllItems(supabase: SupabaseClient): Promise<ItemRow[]> {
  const out: ItemRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('inv_items')
      .select('id, item, brand, vendor, type, current_quantity, minimum_quantity, maximum_quantity, cost, use_cycle_count, cycle_count_interval, last_cycle_count')
      .order('item')
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as ItemRow[]) {
      out.push({
        ...r,
        current_quantity: Number(r.current_quantity) || 0,
        minimum_quantity: Number(r.minimum_quantity) || 0,
        maximum_quantity: Number(r.maximum_quantity) || 0,
        cost: Number(r.cost) || 0,
        cycle_count_interval: Number(r.cycle_count_interval) || 0,
      })
    }
    if (!data || data.length < PAGE) break
  }
  return out
}

async function loadHistory(
  supabase: SupabaseClient,
  from: Date,
  to: Date,
  itemIds: string[] | null,
  users: string[],
): Promise<HistoryRow[]> {
  const out: HistoryRow[] = []
  // Short id lists go to the database; long ones are filtered here to keep URLs small.
  const idFilterInDb = itemIds !== null && itemIds.length > 0 && itemIds.length <= 150
  const idSet = itemIds ? new Set(itemIds) : null
  if (itemIds && itemIds.length === 0) return out
  for (let offset = 0; ; offset += PAGE) {
    let q = supabase
      .from('inv_history')
      .select('item_id, item_name, change_type, previous_quantity, new_quantity, quantity_change, cost_per_unit, total_cost, change_date, user_id')
      .gte('change_date', from.toISOString())
      .lt('change_date', to.toISOString())
    if (idFilterInDb) q = q.in('item_id', itemIds!)
    else if (idSet) q = q.not('item_id', 'is', null)
    if (users.length > 0) q = q.in('user_id', users)
    const { data, error } = await q.order('change_date').order('id').range(offset, offset + PAGE - 1)
    if (error) throw new Error(error.message)
    for (const r of (data ?? []) as HistoryRow[]) {
      if (idSet && !idFilterInDb && !(r.item_id && idSet.has(r.item_id))) continue
      out.push(r)
    }
    if (!data || data.length < PAGE) break
  }
  return out
}

/** Options for the item / category / vendor / user filters. */
export async function loadAnalyticsFilterOptions(supabase: SupabaseClient): Promise<AnalyticsFilterOptions> {
  const [items, users] = await Promise.all([loadAllItems(supabase), distinctHistoryUsers(supabase)])
  return {
    items: items.map((i) => ({ id: i.id, name: i.item, type: i.type || '', vendor: i.vendor || '' })),
    users,
    categories: [...new Set(items.map((i) => i.type).filter((v): v is string => !!v))].sort(sortCi),
    vendors: [...new Set(items.map((i) => i.vendor).filter((v): v is string => !!v))].sort(sortCi),
  }
}

/** Comma-separated query value → de-duplicated list. */
export function parseList(value: string | null | undefined): string[] {
  if (!value) return []
  return [...new Set(value.split(',').map((s) => s.trim()).filter(Boolean))]
}

/** All analytics metrics for the filters (old GET /analytics/data). */
export async function computeAnalytics(supabase: SupabaseClient, f: AnalyticsFilters): Promise<AnalyticsData> {
  const now = new Date()
  const today = parseDay(isoDay(now))!

  let start = parseDay(f.start)
  let endInclusive = parseDay(f.end) ?? today
  if (!start) {
    start = new Date(endInclusive)
    start.setUTCDate(start.getUTCDate() - 29)
  }
  if (start > endInclusive) [start, endInclusive] = [endInclusive, start]
  const end = new Date(endInclusive)
  end.setUTCDate(end.getUTCDate() + 1) // exclusive

  const periodDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS))
  const prevStart = new Date(start.getTime() - periodDays * DAY_MS)
  const granularity = bucketGranularity(periodDays)

  const itemIds = f.items ?? []
  const users = f.users ?? []
  const categories = f.categories ?? []
  const vendors = f.vendors ?? []

  // --- Item scope ---
  const allItems = await loadAllItems(supabase)
  const itemScoped = itemIds.length > 0 || categories.length > 0 || vendors.length > 0
  const itemIdSet = new Set(itemIds)
  const categorySet = new Set(categories)
  const vendorSet = new Set(vendors)
  const scopedItems = allItems.filter(
    (i) =>
      (itemIdSet.size === 0 || itemIdSet.has(i.id)) &&
      (categorySet.size === 0 || categorySet.has(i.type || '')) &&
      (vendorSet.size === 0 || vendorSet.has(i.vendor || '')),
  )
  const itemMap = new Map(allItems.map((i) => [i.id, i]))

  // --- History in this period and the previous one (for comparison) ---
  const allRecords = await loadHistory(supabase, prevStart, end, itemScoped ? scopedItems.map((i) => i.id) : null, users)
  const startMs = start.getTime()
  const records = allRecords.filter((r) => new Date(r.change_date).getTime() >= startMs)
  const prevRecords = allRecords.filter((r) => new Date(r.change_date).getTime() < startMs)

  const keys = bucketKeys(start, end, granularity)
  const zeroBuckets = () => Object.fromEntries(keys.map((k) => [k, 0])) as Record<string, number>
  const qc = (r: HistoryRow) => Number(r.quantity_change) || 0

  // === Inventory snapshot (current state of the scoped items) ===
  const totalItems = scopedItems.length
  const totalInventoryValue = scopedItems.reduce((s, i) => s + i.current_quantity * i.cost, 0)
  const lowStockItems = scopedItems.filter((i) => i.minimum_quantity > 0 && i.current_quantity <= i.minimum_quantity)
  const stockOutItems = scopedItems.filter((i) => i.current_quantity === 0)
  const belowReorderItems = scopedItems.filter((i) => i.minimum_quantity > 0 && i.current_quantity < i.minimum_quantity)

  const itemsCreated = records.filter((r) => r.change_type === 'item_created').length
  const itemsDeleted = records.filter((r) => r.change_type === 'item_deleted').length

  const quantityDeficits = lowStockItems
    .map((i) => ({
      item: i.item,
      current: i.current_quantity,
      minimum: i.minimum_quantity,
      deficit: i.minimum_quantity - i.current_quantity,
      cost: i.cost,
      estimatedCost: round2((i.minimum_quantity - i.current_quantity) * i.cost),
    }))
    .sort((a, b) => b.deficit - a.deficit)

  const cycleCountOverdue = scopedItems.filter((i) => {
    if (!i.use_cycle_count || !i.cycle_count_interval) return false
    if (!i.last_cycle_count) return true
    const nextDue = new Date(i.last_cycle_count)
    nextDue.setDate(nextDue.getDate() + i.cycle_count_interval)
    return nextDue <= now
  })

  // === Spending ===
  const spendRecords = records.filter((r) => qc(r) < 0)
  const periodSpend = spendRecords.reduce((s, r) => s + getSpend(r), 0)
  const prevSpend = prevRecords.filter((r) => qc(r) < 0).reduce((s, r) => s + getSpend(r), 0)
  const spendChange = prevSpend > 0 ? ((periodSpend - prevSpend) / prevSpend) * 100 : 0

  const spendByCat: Record<string, number> = {}
  const spendByVend: Record<string, number> = {}
  const spendByItemName: Record<string, number> = {}
  const spendByBucket = zeroBuckets()
  for (const r of spendRecords) {
    const spend = getSpend(r)
    const item = r.item_id ? itemMap.get(r.item_id) : undefined
    const cat = item?.type || 'Uncategorized'
    const vendor = item?.vendor || item?.brand || 'Unknown'
    const name = r.item_name || 'Unknown'
    spendByCat[cat] = (spendByCat[cat] || 0) + spend
    spendByVend[vendor] = (spendByVend[vendor] || 0) + spend
    spendByItemName[name] = (spendByItemName[name] || 0) + spend
    const k = bucketKey(r.change_date, granularity)
    if (k in spendByBucket) spendByBucket[k] += spend
  }

  const cpuByBucket: Record<string, { total: number; count: number }> = {}
  for (const r of records) {
    const cpu = Number(r.cost_per_unit) || 0
    if (cpu <= 0) continue
    const k = bucketKey(r.change_date, granularity)
    if (!cpuByBucket[k]) cpuByBucket[k] = { total: 0, count: 0 }
    cpuByBucket[k].total += cpu
    cpuByBucket[k].count++
  }

  // === Consumption ===
  const consumptionRecords = records.filter(isConsumption)
  const totalConsumed = consumptionRecords.reduce((s, r) => s + Math.abs(qc(r)), 0)
  const prevConsumed = prevRecords.filter(isConsumption).reduce((s, r) => s + Math.abs(qc(r)), 0)
  const consumedChange = prevConsumed > 0 ? ((totalConsumed - prevConsumed) / prevConsumed) * 100 : 0

  const consumptionByItem: Record<string, { total: number; itemId: string | null }> = {}
  const usageByBucket = zeroBuckets()
  const byUser: Record<string, { user: string; totalConsumed: number; totalSpend: number; eventCount: number; items: Set<string> }> = {}
  for (const r of consumptionRecords) {
    const qty = Math.abs(qc(r))
    if (!consumptionByItem[r.item_name]) consumptionByItem[r.item_name] = { total: 0, itemId: r.item_id }
    consumptionByItem[r.item_name].total += qty

    const k = bucketKey(r.change_date, granularity)
    if (k in usageByBucket) usageByBucket[k] += qty

    const user = r.user_id || 'Unknown'
    if (!byUser[user]) byUser[user] = { user, totalConsumed: 0, totalSpend: 0, eventCount: 0, items: new Set() }
    byUser[user].totalConsumed += qty
    byUser[user].totalSpend += getSpend(r)
    byUser[user].eventCount++
    byUser[user].items.add(r.item_name)
  }

  const consumptionRates = Object.entries(consumptionByItem)
    .map(([name, d]) => {
      const inv = d.itemId ? itemMap.get(d.itemId) : undefined
      const perDay = d.total / periodDays
      return {
        item: name,
        totalConsumed: d.total,
        perDay: round2(perDay),
        perWeek: round2(perDay * 7),
        perMonth: round2(perDay * 30),
        currentQty: inv?.current_quantity || 0,
        cost: inv?.cost || 0,
        totalCost: round2(d.total * (inv?.cost || 0)),
      }
    })
    .sort((a, b) => b.totalConsumed - a.totalConsumed)

  const daysOfSupply = consumptionRates
    .filter((r) => r.perDay > 0)
    .map((r) => ({
      item: r.item,
      currentQty: r.currentQty,
      dailyRate: r.perDay,
      daysRemaining: +(r.currentQty / r.perDay).toFixed(1),
    }))
    .sort((a, b) => a.daysRemaining - b.daysRemaining)

  // Annualised turnover over the selected period
  const onHand = scopedItems.reduce((s, i) => s + i.current_quantity, 0)
  const turnoverRate = onHand > 0 ? round2((totalConsumed * (365 / periodDays)) / onHand) : 0

  const reorderForecast = lowStockItems
    .map((i) => {
      const rate = consumptionByItem[i.item]
      const dailyRate = rate ? rate.total / periodDays : 0
      const targetQty = i.maximum_quantity > 0 ? i.maximum_quantity : i.minimum_quantity * 2
      const deficit = Math.max(0, targetQty - i.current_quantity)
      return {
        item: i.item,
        currentQty: i.current_quantity,
        minQty: i.minimum_quantity,
        maxQty: i.maximum_quantity,
        deficit,
        unitCost: i.cost,
        estimatedCost: round2(deficit * i.cost),
        dailyConsumption: round2(dailyRate),
        daysUntilStockout: dailyRate > 0 ? +(i.current_quantity / dailyRate).toFixed(1) : null,
      }
    })
    .sort((a, b) => b.estimatedCost - a.estimatedCost)

  // === Cycle counts & ordering ===
  const cycleCountRecords = records.filter((r) => r.change_type === 'cycle_count')
  const withData = cycleCountRecords.filter((r) => r.previous_quantity != null && r.new_quantity != null)
  const accurate = withData.filter((r) => Number(r.previous_quantity) === Number(r.new_quantity)).length
  const accuracyRate = withData.length > 0 ? +((accurate / withData.length) * 100).toFixed(1) : null

  const orderRecords = records.filter((r) => r.change_type === 'order_placed')
  const reordersByItem: Record<string, number[]> = {}
  for (const r of orderRecords) {
    ;(reordersByItem[r.item_name] ??= []).push(new Date(r.change_date).getTime())
  }
  const avgTimeBetweenReorders = Object.entries(reordersByItem)
    .filter(([, dates]) => dates.length >= 2)
    .map(([item, dates]) => {
      dates.sort((a, b) => a - b)
      const totalDays = (dates[dates.length - 1] - dates[0]) / DAY_MS
      return { item, orderCount: dates.length, avgDays: +(totalDays / (dates.length - 1)).toFixed(1) }
    })
    .sort((a, b) => a.avgDays - b.avgDays)

  const toPairs = <K extends string>(obj: Record<string, number>, keyName: K) =>
    Object.entries(obj)
      .sort(([, a], [, b]) => b - a)
      .map(([k, v]) => ({ [keyName]: k, spend: round2(v) }) as { [P in K]: string } & { spend: number })

  return {
    period: {
      start: isoDay(start),
      end: isoDay(endInclusive),
      days: periodDays,
      previousStart: isoDay(prevStart),
      granularity,
    },
    inventory: {
      totalItems,
      totalInventoryValue: round2(totalInventoryValue),
      itemsCreated,
      itemsDeleted,
      lowStockCount: lowStockItems.length,
      lowStockItems: lowStockItems.map((i) => ({
        item: i.item,
        current: i.current_quantity,
        minimum: i.minimum_quantity,
        vendor: i.vendor,
        type: i.type,
        cost: i.cost,
      })),
      stockOutCount: stockOutItems.length,
      stockOutItems: stockOutItems.map((i) => ({ item: i.item, vendor: i.vendor, type: i.type, cost: i.cost })),
      belowReorderCount: belowReorderItems.length,
      quantityDeficits,
      turnoverRate,
      daysOfSupply,
    },
    spending: {
      periodSpend: round2(periodSpend),
      previousSpend: round2(prevSpend),
      spendChange: +spendChange.toFixed(1),
      spendByCategory: toPairs(spendByCat, 'category'),
      spendByVendor: toPairs(spendByVend, 'vendor'),
      costPerUnitTrend: Object.entries(cpuByBucket)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([bucket, d]) => ({ bucket, avgCost: round2(d.total / d.count) })),
      spendTrend: keys.map((k) => ({ bucket: k, spend: round2(spendByBucket[k]) })),
      topSpendItems: toPairs(spendByItemName, 'item').slice(0, 15),
      reorderForecast,
      totalReorderCost: round2(reorderForecast.reduce((s, r) => s + r.estimatedCost, 0)),
    },
    consumption: {
      totalConsumed,
      previousConsumed: prevConsumed,
      consumedChange: +consumedChange.toFixed(1),
      rates: consumptionRates,
      topConsumed: consumptionRates.slice(0, 15),
      byUser: Object.values(byUser)
        .map((u) => ({ ...u, totalSpend: round2(u.totalSpend), items: [...u.items] }))
        .sort((a, b) => b.totalConsumed - a.totalConsumed),
      usageTrends: keys.map((k) => ({ bucket: k, consumed: usageByBucket[k] })),
    },
    cycleCounts: {
      overdueCount: cycleCountOverdue.length,
      overdueItems: cycleCountOverdue.map((i) => ({
        item: i.item,
        lastCount: i.last_cycle_count,
        interval: i.cycle_count_interval,
      })),
      completed: cycleCountRecords.length,
      accuracyRate,
      ordersPlaced: orderRecords.length,
      avgTimeBetweenReorders,
    },
  }
}
