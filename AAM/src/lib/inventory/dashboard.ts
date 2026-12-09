// Server-side data loader for the Inventory dashboard (/inventory).
// Port of the GET / handler in the old routes/home.js.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvAlternateItem, InvOrderStatus } from '@/types/inventory'
import { getActor, getInventorySettings } from './server'
import {
  annotateItem,
  compareUrgency,
  CYCLE_ITEM_COLUMNS,
  DAY_MS,
  inCycleProgram,
  startOfWeek,
  type AnnotatedCycleItem,
  type CycleItemFields,
} from './cycleCounts'

export const CONSUMPTION_TYPES = ['quantity_consumed', 'quantity_change', 'item_used'] as const
export const CONSUMPTION_WINDOWS = [7, 30, 90] as const

export interface ConsumptionData {
  days: { date: string; total: number }[]
  top: Record<number, { name: string; total: number }[]>
  windows: number[]
}

export interface LowStockItem {
  id: string
  item: string
  brand: string | null
  vendor: string | null
  catalog: string | null
  current_quantity: number
  minimum_quantity: number
  maximum_quantity: number
  cost: number
  alternate_items: InvAlternateItem[]
}

export interface OnOrderDetail {
  orderNumber: string
  orderStatus: InvOrderStatus
  quantityOrdered: number
  quantityReceived: number
  remaining: number
  cost: number
  createdAt: string
  createdBy: string
  expectedDate: string | null
  isEstimate: boolean
}

export interface UpcomingDelivery {
  id: string
  orderNumber: string
  status: InvOrderStatus
  itemCount: number
  itemNames: string[]
  remainingUnits: number
  expectedDate: string
  /** YYYY-MM-DD of expectedDate, for the date input. */
  expectedDay: string
  isEstimate: boolean
  daysUntil: number
}

export interface RecentOrder {
  id: string
  orderNumber: string
  status: InvOrderStatus
  createdAt: string
  createdBy: string
  items: { itemName: string; brand: string; quantityOrdered: number; quantityReceived: number; cost: number }[]
}

export interface WeekCount {
  id: string
  item_id: string | null
  item_name: string
  previous_quantity: number | null
  new_quantity: number | null
  quantity_change: number | null
  change_date: string
  user_id: string | null
}

export interface UnlinkedLocationItem {
  locationId: string
  locationName: string
  itemName: string
  specificLocation: string
}

export interface ExpiringQuote {
  id: string
  vendor: string | null
  quoteNumber: string | null
  expirationDate: string
  daysLeft: number
  approvedCount: number
}

export interface PrepaidAlert {
  id: string
  vendor: string
  item: string
  referenceNumber: string | null
  quantityPerMonth: number
  unit: string | null
  endDate: string
  /** This month's delivery is due (delivery day reached) but not logged yet. */
  awaitingDelivery: boolean
  /** Days until the prepaid term ends, when it ends within the alert window. */
  endsInDays: number | null
}

export interface DashboardData {
  greetName: string
  lowStockAlertEnabled: boolean
  lowInventoryItems: LowStockItem[]
  onOrderMap: Record<string, OnOrderDetail[]>
  upcomingDeliveries: UpcomingDelivery[]
  recentOrders: RecentOrder[]
  cycleCountDueItems: AnnotatedCycleItem[]
  totalCycleCountsDue: number
  cycleCountsThisWeek: WeekCount[]
  countedThisWeek: number
  weekStart: string
  unlinkedLocationItems: UnlinkedLocationItem[]
  expiringQuotes: ExpiringQuote[]
  quoteExpiryAlertDays: number
  prepaidAlerts: PrepaidAlert[]
  consumption: ConsumptionData
  error?: string
}

export function dayKey(d: Date | string): string {
  const x = new Date(d)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

/** Fetch every row of a query, paging past Supabase's 1000-row default limit. */
export async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
): Promise<T[]> {
  const rows: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1)
    if (error) throw new Error(error.message)
    rows.push(...(data ?? []))
    if (!data || data.length < pageSize) break
  }
  return rows
}

/** Daily consumed units for the last 90 days plus the top items for each window. */
async function buildConsumption(supabase: SupabaseClient, now: Date): Promise<ConsumptionData> {
  const maxDays = Math.max(...CONSUMPTION_WINDOWS)
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const since = new Date(today)
  since.setDate(since.getDate() - (maxDays - 1))

  const records = await fetchAllRows<{ item_name: string; quantity_change: number | null; change_date: string }>(
    (from, to) =>
      supabase
        .from('inv_history')
        .select('item_name, quantity_change, change_date')
        .in('change_type', CONSUMPTION_TYPES as unknown as string[])
        .lt('quantity_change', 0)
        .gte('change_date', since.toISOString())
        .order('change_date', { ascending: true })
        .range(from, to),
  )

  const days: { date: string; total: number }[] = []
  const index: Record<string, number> = {}
  for (let i = 0; i < maxDays; i++) {
    const d = new Date(since)
    d.setDate(d.getDate() + i)
    index[dayKey(d)] = days.length
    days.push({ date: dayKey(d), total: 0 })
  }

  const topByWindow: Record<number, Record<string, number>> = {}
  CONSUMPTION_WINDOWS.forEach((w) => {
    topByWindow[w] = {}
  })

  records.forEach((r) => {
    const qty = Math.abs(Number(r.quantity_change) || 0)
    const i = index[dayKey(r.change_date)]
    if (i === undefined) return
    days[i].total += qty
    const age = maxDays - 1 - i // 0 = today
    CONSUMPTION_WINDOWS.forEach((w) => {
      if (age < w) topByWindow[w][r.item_name] = (topByWindow[w][r.item_name] || 0) + qty
    })
  })

  const top: Record<number, { name: string; total: number }[]> = {}
  CONSUMPTION_WINDOWS.forEach((w) => {
    top[w] = Object.entries(topByWindow[w])
      .map(([name, total]) => ({ name, total }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 5)
  })

  return { days, top, windows: [...CONSUMPTION_WINDOWS] }
}

function greetingName(linkedName: string | null, email: string | null): string {
  let name = linkedName ? linkedName.split(' ')[0] : email ? email.split('@')[0].split(/[._-]/)[0] : ''
  if (name) name = name.charAt(0).toUpperCase() + name.slice(1)
  return name
}

interface OrderRow {
  id: string
  order_number: string
  status: InvOrderStatus
  created_by: string
  created_at: string
  expected_delivery_date: string | null
  inv_order_items: {
    item_id: string | null
    item_name: string
    brand: string
    quantity_ordered: number
    quantity_received: number
    cost: number
    sort_order: number
  }[]
}

const ORDER_SELECT =
  'id, order_number, status, created_by, created_at, expected_delivery_date, inv_order_items(item_id, item_name, brand, quantity_ordered, quantity_received, cost, sort_order)'

function sortedItems(order: OrderRow) {
  return [...(order.inv_order_items || [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
}

export function emptyDashboard(error?: string): DashboardData {
  return {
    greetName: '',
    lowStockAlertEnabled: true,
    lowInventoryItems: [],
    onOrderMap: {},
    upcomingDeliveries: [],
    recentOrders: [],
    cycleCountDueItems: [],
    totalCycleCountsDue: 0,
    cycleCountsThisWeek: [],
    countedThisWeek: 0,
    weekStart: startOfWeek().toISOString(),
    unlinkedLocationItems: [],
    expiringQuotes: [],
    quoteExpiryAlertDays: 30,
    prepaidAlerts: [],
    consumption: { days: [], top: {}, windows: [...CONSUMPTION_WINDOWS] },
    error,
  }
}

export async function loadDashboard(supabase: SupabaseClient): Promise<DashboardData> {
  const now = new Date()
  const settings = await getInventorySettings(supabase)
  const who = await getActor(supabase, settings)
  const lowStockAlertEnabled = settings.low_stock_alert_enabled !== false
  const leadTimeDays = settings.lead_time_days || 14
  const quoteExpiryAlertDays = settings.quote_expiry_alert_days != null ? settings.quote_expiry_alert_days : 30
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const fourteenDaysAgo = new Date(now)
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14)
  const weekStart = startOfWeek(now)

  const [activeItems, recentRes, openRes, weekCountsRes, locationsRes, consumption] = await Promise.all([
    fetchAllRows<CycleItemFields & LowStockItem & { is_active: boolean }>((from, to) =>
      supabase
        .from('inv_items')
        .select(`${CYCLE_ITEM_COLUMNS}, minimum_quantity, maximum_quantity, cost, alternate_items, is_active`)
        .eq('is_active', true)
        .order('item')
        .range(from, to),
    ),
    supabase.from('inv_orders').select(ORDER_SELECT).gte('created_at', fourteenDaysAgo.toISOString()).order('created_at', { ascending: false }),
    supabase.from('inv_orders').select(ORDER_SELECT).in('status', ['open', 'partial']),
    supabase
      .from('inv_history')
      .select('id, item_id, item_name, previous_quantity, new_quantity, quantity_change, change_date, user_id')
      .eq('change_type', 'cycle_count')
      .gte('change_date', weekStart.toISOString())
      .order('change_date', { ascending: false }),
    supabase.from('inv_locations').select('id, name, inv_location_items(item_name, specific_location, inventory_item_id, sort_order)').order('name'),
    buildConsumption(supabase, now),
  ])

  // ── Low stock (at or below a set minimum) ──
  const lowInventoryItems: LowStockItem[] = lowStockAlertEnabled
    ? activeItems
        .filter((i) => Number(i.minimum_quantity) > 0 && Number(i.current_quantity) <= Number(i.minimum_quantity))
        .map((i) => ({
          id: i.id,
          item: i.item,
          brand: i.brand,
          vendor: i.vendor,
          catalog: i.catalog,
          current_quantity: Number(i.current_quantity),
          minimum_quantity: Number(i.minimum_quantity),
          maximum_quantity: Number(i.maximum_quantity) || 0,
          cost: Number(i.cost) || 0,
          alternate_items: i.alternate_items || [],
        }))
    : []

  // ── Open orders: expected delivery (set date, else order date + lead time) ──
  const openOrders = (openRes.data ?? []) as OrderRow[]
  const upcomingDeliveries: UpcomingDelivery[] = openOrders
    .map((order) => {
      const items = sortedItems(order)
      let expected: Date
      let isEstimate: boolean
      if (order.expected_delivery_date) {
        expected = new Date(order.expected_delivery_date)
        isEstimate = false
      } else {
        expected = new Date(order.created_at)
        expected.setDate(expected.getDate() + leadTimeDays)
        isEstimate = true
      }
      const expDay = new Date(expected.getFullYear(), expected.getMonth(), expected.getDate())
      return {
        id: order.id,
        orderNumber: order.order_number,
        status: order.status,
        itemCount: items.length,
        itemNames: items.map((oi) => oi.item_name),
        remainingUnits: items.reduce((s, oi) => s + Math.max(0, Number(oi.quantity_ordered) - Number(oi.quantity_received)), 0),
        expectedDate: expected.toISOString(),
        expectedDay: dayKey(expected),
        isEstimate,
        daysUntil: Math.round((expDay.getTime() - todayStart.getTime()) / DAY_MS),
      }
    })
    .sort((a, b) => new Date(a.expectedDate).getTime() - new Date(b.expectedDate).getTime())

  const expectedById = new Map(upcomingDeliveries.map((d) => [d.id, d]))
  const onOrderMap: Record<string, OnOrderDetail[]> = {}
  openOrders.forEach((order) => {
    const exp = expectedById.get(order.id)
    sortedItems(order).forEach((oi) => {
      if (!oi.item_id) return
      const remaining = Number(oi.quantity_ordered) - Number(oi.quantity_received)
      if (remaining <= 0) return
      ;(onOrderMap[oi.item_id] ||= []).push({
        orderNumber: order.order_number,
        orderStatus: order.status,
        quantityOrdered: Number(oi.quantity_ordered),
        quantityReceived: Number(oi.quantity_received),
        remaining,
        cost: Number(oi.cost) || 0,
        createdAt: order.created_at,
        createdBy: order.created_by,
        expectedDate: exp ? exp.expectedDate : null,
        isEstimate: exp ? exp.isEstimate : true,
      })
    })
  })

  const recentOrders: RecentOrder[] = ((recentRes.data ?? []) as OrderRow[]).map((o) => ({
    id: o.id,
    orderNumber: o.order_number,
    status: o.status,
    createdAt: o.created_at,
    createdBy: o.created_by || '',
    items: sortedItems(o).map((oi) => ({
      itemName: oi.item_name,
      brand: oi.brand,
      quantityOrdered: Number(oi.quantity_ordered),
      quantityReceived: Number(oi.quantity_received),
      cost: Number(oi.cost) || 0,
    })),
  }))

  // ── Cycle counts ──
  const dueItems = activeItems
    .filter(inCycleProgram)
    .map((i) =>
      annotateItem(
        {
          id: i.id,
          item: i.item,
          brand: i.brand,
          catalog: i.catalog,
          vendor: i.vendor,
          location: i.location,
          stored_locations: i.stored_locations,
          current_quantity: Number(i.current_quantity),
          last_cycle_count: i.last_cycle_count,
          cycle_count_interval: i.cycle_count_interval,
          use_cycle_count: i.use_cycle_count,
        },
        now,
      ),
    )
    .filter((i) => i.isDue)
    .sort(compareUrgency)
  const weekCounts = (weekCountsRes.data ?? []) as WeekCount[]
  const countedThisWeek = new Set(weekCounts.map((r) => r.item_id).filter(Boolean)).size

  // ── Location items not yet linked to inventory ──
  const unlinkedLocationItems: UnlinkedLocationItem[] = []
  ;(
    (locationsRes.data ?? []) as {
      id: string
      name: string
      inv_location_items: { item_name: string; specific_location: string | null; inventory_item_id: string | null; sort_order: number }[]
    }[]
  ).forEach((loc) => {
    ;[...(loc.inv_location_items || [])]
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .forEach((li) => {
        if (!li.inventory_item_id) {
          unlinkedLocationItems.push({
            locationId: loc.id,
            locationName: loc.name,
            itemName: li.item_name,
            specificLocation: li.specific_location || '',
          })
        }
      })
  })

  // ── Quotes expiring within the alert window (and already expired) ──
  let expiringQuotes: ExpiringQuote[] = []
  if (quoteExpiryAlertDays > 0) {
    const cutoff = new Date(now)
    cutoff.setDate(cutoff.getDate() + quoteExpiryAlertDays)
    const { data } = await supabase
      .from('inv_quotes')
      .select('id, vendor, quote_number, expiration_date, inv_quote_line_items(approval_status)')
      .not('expiration_date', 'is', null)
      .lte('expiration_date', cutoff.toISOString())
      .order('expiration_date', { ascending: true })
    expiringQuotes = (
      (data ?? []) as {
        id: string
        vendor: string | null
        quote_number: string | null
        expiration_date: string
        inv_quote_line_items: { approval_status: string }[]
      }[]
    ).map((q) => ({
      id: q.id,
      vendor: q.vendor,
      quoteNumber: q.quote_number,
      expirationDate: q.expiration_date,
      daysLeft: Math.ceil((new Date(q.expiration_date).getTime() - now.getTime()) / DAY_MS),
      approvedCount: (q.inv_quote_line_items || []).filter((li) => li.approval_status === 'approved').length,
    }))
  }

  // ── Prepaid deliveries: this month's delivery not logged yet / term ending soon ──
  const todayKey = dayKey(now)
  const { data: prepaidRows } = await supabase
    .from('inv_prepaid_deliveries')
    .select('id, vendor, item, reference_number, quantity_per_month, unit, start_date, end_date, delivery_day, inv_prepaid_delivery_logs(received_at)')
    .lte('start_date', todayKey)
    .gte('end_date', todayKey)
    .order('end_date', { ascending: true })
  const monthKey = todayKey.slice(0, 7)
  const prepaidAlerts: PrepaidAlert[] = (
    (prepaidRows ?? []) as {
      id: string
      vendor: string
      item: string
      reference_number: string | null
      quantity_per_month: number
      unit: string | null
      start_date: string
      end_date: string
      delivery_day: number | null
      inv_prepaid_delivery_logs: { received_at: string }[]
    }[]
  )
    .map((p) => {
      const loggedThisMonth = (p.inv_prepaid_delivery_logs || []).some((l) => dayKey(l.received_at).slice(0, 7) === monthKey)
      const awaitingDelivery = !loggedThisMonth && (p.delivery_day == null || now.getDate() >= p.delivery_day)
      const [y, m, d] = p.end_date.slice(0, 10).split('-').map(Number)
      const endDay = new Date(y, m - 1, d)
      const daysToEnd = Math.round((endDay.getTime() - todayStart.getTime()) / DAY_MS)
      const endsInDays = quoteExpiryAlertDays > 0 && daysToEnd <= quoteExpiryAlertDays ? daysToEnd : null
      return {
        id: p.id,
        vendor: p.vendor,
        item: p.item,
        referenceNumber: p.reference_number,
        quantityPerMonth: Number(p.quantity_per_month) || 0,
        unit: p.unit,
        endDate: p.end_date,
        awaitingDelivery,
        endsInDays,
      }
    })
    .filter((p) => p.awaitingDelivery || p.endsInDays !== null)

  return {
    greetName: greetingName(who.linkedName, who.email),
    lowStockAlertEnabled,
    lowInventoryItems,
    onOrderMap,
    upcomingDeliveries,
    recentOrders,
    cycleCountDueItems: dueItems.slice(0, 6),
    totalCycleCountsDue: dueItems.length,
    cycleCountsThisWeek: weekCounts.slice(0, 5),
    countedThisWeek,
    weekStart: weekStart.toISOString(),
    unlinkedLocationItems,
    expiringQuotes,
    quoteExpiryAlertDays,
    prepaidAlerts,
    consumption,
  }
}
