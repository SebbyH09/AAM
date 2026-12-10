/**
 * Requisition analytics: spend by submitter / vendor / department, items
 * requested, inventory coverage and price savings / increases, for a date
 * range. The computation is a pure function over requisition lines so it can
 * be tested without a database; loadRequisitionAnalytics fetches the rows.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvRequisitionCartStatus, InvRequisitionPriceStatus } from '@/types/inventory'
import { fetchAllRows } from '@/lib/inventory/orders'
import { bucketGranularity, bucketKey, bucketKeys, isoDay, parseDay, type Granularity } from '@/lib/inventory/analytics'
import { normalizePartNumber } from './parser'
import { countedIncrease, countedSaving, pendingIncrease, splitPersonName } from './shared'

const DAY_MS = 86_400_000

export interface RequisitionAnalyticsRow {
  id: string
  requisition_id: string
  quantity: number | null
  part_number: string | null
  description: string | null
  unit_price: number | null
  amount: number | null
  department: string | null
  gl_account: string | null
  program: string | null
  vendor: string | null
  submitted_by: string | null
  submitted_first_name?: string | null
  submitted_last_name?: string | null
  matched_item_id: string | null
  matched_variant: string | null
  cart_status: InvRequisitionCartStatus
  reference_price?: number | null
  price_difference?: number | null
  price_impact?: number | null
  price_status?: InvRequisitionPriceStatus | null
  created_at: string
  inv_requisitions: { requisition_number: string; submitted_date: string | null } | null
  inv_items: { item: string } | null
}

export interface RequisitionAnalyticsFilters {
  start?: string | null
  end?: string | null
  /** submitted_by values */
  users?: string[]
  vendors?: string[]
  departments?: string[]
}

export interface Submitter {
  /** The submitted_by text, used as the filter value. */
  key: string
  first: string | null
  last: string | null
}

export interface RequisitionFilterOptions {
  users: Submitter[]
  vendors: string[]
  departments: string[]
}

export interface UserSummary extends Submitter {
  requisitions: number
  lines: number
  quantity: number
  spend: number
  matchedLines: number
  savings: number
  increases: number
  pendingIncreases: number
  topVendor: string | null
  topDepartment: string | null
  lastDate: string
}

export interface PartSummary {
  key: string
  part_number: string | null
  description: string | null
  itemId: string | null
  item: string | null
  vendor: string | null
  lines: number
  quantity: number
  spend: number
  avgUnitPrice: number | null
  minUnitPrice: number | null
  maxUnitPrice: number | null
  requesters: number
  lastDate: string
}

export interface PriceChangeRow {
  lineId: string
  date: string
  requisition: string | null
  submitter: Submitter
  item: string | null
  itemId: string | null
  variant: string | null
  part_number: string | null
  quantity: number
  unitPrice: number
  referencePrice: number
  difference: number
  impact: number
  status: InvRequisitionPriceStatus
}

export interface RequisitionAnalyticsData {
  period: { start: string; end: string; days: number; previousStart: string; granularity: Granularity }
  totals: {
    spend: number
    previousSpend: number
    spendChange: number
    requisitions: number
    previousRequisitions: number
    lines: number
    quantity: number
    submitters: number
    vendors: number
    avgRequisition: number
    matchedLines: number
    matchedSpend: number
    matchRate: number
    savings: number
    savingsCount: number
    increases: number
    increasesCount: number
    pendingIncreases: number
    pendingCount: number
    netPriceImpact: number
  }
  spendTrend: { bucket: string; spend: number; requisitions: number }[]
  priceTrend: { bucket: string; savings: number; increases: number }[]
  byUser: UserSummary[]
  byVendor: { vendor: string; spend: number; lines: number; requisitions: number }[]
  byDepartment: { department: string; spend: number; lines: number }[]
  byGlAccount: { glAccount: string; spend: number; lines: number }[]
  byProgram: { program: string; spend: number; lines: number }[]
  topParts: PartSummary[]
  notInInventory: PartSummary[]
  priceChanges: PriceChangeRow[]
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

export function lineAmount(l: Pick<RequisitionAnalyticsRow, 'amount' | 'unit_price' | 'quantity'>): number {
  if (l.amount != null && Number.isFinite(Number(l.amount))) return Number(l.amount)
  return (Number(l.unit_price) || 0) * (Number(l.quantity) || 0)
}

/** The day a line counts on: the requisition's submitted date, else when it arrived. */
export function lineDay(l: Pick<RequisitionAnalyticsRow, 'inv_requisitions' | 'created_at'>): string {
  return l.inv_requisitions?.submitted_date || l.created_at.slice(0, 10)
}

export function submitterOf(l: Pick<RequisitionAnalyticsRow, 'submitted_by' | 'submitted_first_name' | 'submitted_last_name'>): Submitter {
  const key = (l.submitted_by || '').trim() || 'Unknown'
  if (l.submitted_first_name || l.submitted_last_name) {
    return { key, first: l.submitted_first_name ?? null, last: l.submitted_last_name ?? null }
  }
  const split = splitPersonName(l.submitted_by)
  return { key, first: split.first ?? (key === 'Unknown' ? 'Unknown' : null), last: split.last }
}

function increment<K>(map: Map<K, number>, key: K, by = 1) {
  map.set(key, (map.get(key) || 0) + by)
}

function topKey(map: Map<string, number> | undefined): string | null {
  if (!map) return null
  let best: string | null = null
  let bestV = -Infinity
  for (const [k, v] of map) if (v > bestV) [best, bestV] = [k, v]
  return best
}

function pctChange(now: number, before: number): number {
  if (!before) return now ? 100 : 0
  return Math.round(((now - before) / before) * 1000) / 10
}

function groupSpend<K extends string>(
  lines: RequisitionAnalyticsRow[],
  keyOf: (l: RequisitionAnalyticsRow) => string | null,
  name: K,
  fallback: string,
): ({ [P in K]: string } & { spend: number; lines: number })[] {
  const map = new Map<string, { spend: number; lines: number }>()
  for (const l of lines) {
    const k = (keyOf(l) || '').trim() || fallback
    const g = map.get(k) ?? { spend: 0, lines: 0 }
    g.spend += lineAmount(l)
    g.lines++
    map.set(k, g)
  }
  return [...map.entries()]
    .map(([k, g]) => ({ [name]: k, spend: round2(g.spend), lines: g.lines }) as { [P in K]: string } & { spend: number; lines: number })
    .sort((a, b) => b.spend - a.spend)
}

function summarizeParts(lines: RequisitionAnalyticsRow[]): PartSummary[] {
  const map = new Map<
    string,
    { s: PartSummary; prices: number[]; people: Set<string> }
  >()
  for (const l of lines) {
    const key = l.matched_item_id
      ? `item:${l.matched_item_id}`
      : normalizePartNumber(l.part_number)
        ? `part:${normalizePartNumber(l.part_number)}`
        : `desc:${(l.description || '').trim().toLowerCase()}`
    let g = map.get(key)
    if (!g) {
      g = {
        s: {
          key,
          part_number: l.part_number,
          description: l.description,
          itemId: l.matched_item_id,
          item: l.inv_items?.item ?? null,
          vendor: l.vendor,
          lines: 0,
          quantity: 0,
          spend: 0,
          avgUnitPrice: null,
          minUnitPrice: null,
          maxUnitPrice: null,
          requesters: 0,
          lastDate: '',
        },
        prices: [],
        people: new Set(),
      }
      map.set(key, g)
    }
    const day = lineDay(l)
    g.s.lines++
    g.s.quantity += Number(l.quantity) || 0
    g.s.spend += lineAmount(l)
    if (l.unit_price != null && Number.isFinite(Number(l.unit_price))) g.prices.push(Number(l.unit_price))
    g.people.add(submitterOf(l).key)
    if (day >= g.s.lastDate) {
      g.s.lastDate = day
      // Latest wording / vendor wins
      g.s.description = l.description || g.s.description
      g.s.vendor = l.vendor || g.s.vendor
      g.s.part_number = l.part_number || g.s.part_number
    }
  }
  return [...map.values()]
    .map(({ s, prices, people }) => {
      const qty = s.quantity
      return {
        ...s,
        spend: round2(s.spend),
        quantity: Math.round(qty * 100) / 100,
        avgUnitPrice: qty > 0 ? round2(s.spend / qty) : prices.length ? round2(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
        minUnitPrice: prices.length ? Math.min(...prices) : null,
        maxUnitPrice: prices.length ? Math.max(...prices) : null,
        requesters: people.size,
      }
    })
    .sort((a, b) => b.spend - a.spend || b.lines - a.lines)
}

/** Resolve the inclusive date range (default: last 30 days ending today). */
export function resolvePeriod(f: Pick<RequisitionAnalyticsFilters, 'start' | 'end'>, now = new Date()) {
  const today = parseDay(isoDay(now))!
  let start = parseDay(f.start)
  let endInclusive = parseDay(f.end) ?? today
  if (!start) {
    start = new Date(endInclusive)
    start.setUTCDate(start.getUTCDate() - 29)
  }
  if (start > endInclusive) [start, endInclusive] = [endInclusive, start]
  const end = new Date(endInclusive.getTime() + DAY_MS) // exclusive
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS))
  const prevStart = new Date(start.getTime() - days * DAY_MS)
  return { start, end, endInclusive, days, prevStart, granularity: bucketGranularity(days) }
}

export function computeRequisitionAnalytics(
  rows: RequisitionAnalyticsRow[],
  f: RequisitionAnalyticsFilters,
  now = new Date(),
): RequisitionAnalyticsData {
  const p = resolvePeriod(f, now)
  const startDay = isoDay(p.start)
  const endDay = isoDay(p.endInclusive)
  const prevStartDay = isoDay(p.prevStart)

  const users = new Set(f.users ?? [])
  const vendors = new Set(f.vendors ?? [])
  const departments = new Set(f.departments ?? [])
  const scoped = rows.filter(
    (l) =>
      (!users.size || users.has(submitterOf(l).key)) &&
      (!vendors.size || vendors.has((l.vendor || '').trim())) &&
      (!departments.size || departments.has((l.department || '').trim())),
  )
  const lines = scoped.filter((l) => {
    const d = lineDay(l)
    return d >= startDay && d <= endDay
  })
  const previous = scoped.filter((l) => {
    const d = lineDay(l)
    return d >= prevStartDay && d < startDay
  })

  // ── Totals ──
  const spend = lines.reduce((s, l) => s + lineAmount(l), 0)
  const previousSpend = previous.reduce((s, l) => s + lineAmount(l), 0)
  const reqIds = new Set(lines.map((l) => l.requisition_id))
  const matched = lines.filter((l) => l.matched_item_id)
  const priceOf = (l: RequisitionAnalyticsRow) => ({ price_status: l.price_status ?? 'none', price_impact: l.price_impact ?? null })
  const savings = lines.reduce((s, l) => s + countedSaving(priceOf(l)), 0)
  const increases = lines.reduce((s, l) => s + countedIncrease(priceOf(l)), 0)
  const pending = lines.reduce((s, l) => s + pendingIncrease(priceOf(l)), 0)

  // ── Trends ──
  const keys = bucketKeys(p.start, p.end, p.granularity)
  const spendBuckets = new Map(keys.map((k) => [k, { spend: 0, reqs: new Set<string>() }]))
  const priceBuckets = new Map(keys.map((k) => [k, { savings: 0, increases: 0 }]))
  for (const l of lines) {
    const k = bucketKey(`${lineDay(l)}T00:00:00Z`, p.granularity)
    const b = spendBuckets.get(k)
    if (b) {
      b.spend += lineAmount(l)
      b.reqs.add(l.requisition_id)
    }
    const pb = priceBuckets.get(k)
    if (pb) {
      pb.savings += countedSaving(priceOf(l))
      pb.increases += countedIncrease(priceOf(l))
    }
  }

  // ── By user ──
  const userMap = new Map<
    string,
    { u: UserSummary; reqs: Set<string>; vendors: Map<string, number>; depts: Map<string, number> }
  >()
  for (const l of lines) {
    const who = submitterOf(l)
    let g = userMap.get(who.key)
    if (!g) {
      g = {
        u: {
          ...who,
          requisitions: 0,
          lines: 0,
          quantity: 0,
          spend: 0,
          matchedLines: 0,
          savings: 0,
          increases: 0,
          pendingIncreases: 0,
          topVendor: null,
          topDepartment: null,
          lastDate: '',
        },
        reqs: new Set(),
        vendors: new Map(),
        depts: new Map(),
      }
      userMap.set(who.key, g)
    }
    const amt = lineAmount(l)
    g.reqs.add(l.requisition_id)
    g.u.lines++
    g.u.quantity += Number(l.quantity) || 0
    g.u.spend += amt
    if (l.matched_item_id) g.u.matchedLines++
    g.u.savings += countedSaving(priceOf(l))
    g.u.increases += countedIncrease(priceOf(l))
    g.u.pendingIncreases += pendingIncrease(priceOf(l))
    if (l.vendor) increment(g.vendors, l.vendor.trim(), amt)
    if (l.department) increment(g.depts, l.department.trim(), amt)
    const day = lineDay(l)
    if (day > g.u.lastDate) g.u.lastDate = day
  }
  const byUser = [...userMap.values()]
    .map(({ u, reqs, vendors: v, depts }) => ({
      ...u,
      requisitions: reqs.size,
      spend: round2(u.spend),
      savings: round2(u.savings),
      increases: round2(u.increases),
      pendingIncreases: round2(u.pendingIncreases),
      topVendor: topKey(v),
      topDepartment: topKey(depts),
    }))
    .sort((a, b) => b.spend - a.spend)

  // ── By vendor ──
  const vendorMap = new Map<string, { spend: number; lines: number; reqs: Set<string> }>()
  for (const l of lines) {
    const k = (l.vendor || '').trim() || 'Unknown vendor'
    const g = vendorMap.get(k) ?? { spend: 0, lines: 0, reqs: new Set<string>() }
    g.spend += lineAmount(l)
    g.lines++
    g.reqs.add(l.requisition_id)
    vendorMap.set(k, g)
  }
  const byVendor = [...vendorMap.entries()]
    .map(([vendor, g]) => ({ vendor, spend: round2(g.spend), lines: g.lines, requisitions: g.reqs.size }))
    .sort((a, b) => b.spend - a.spend)

  // ── Items ──
  const parts = summarizeParts(lines)

  // ── Price changes ──
  const priceChanges: PriceChangeRow[] = lines
    .filter((l) => l.matched_item_id && (l.price_status ?? 'none') !== 'none' && Number(l.price_difference))
    .map((l) => ({
      lineId: l.id,
      date: lineDay(l),
      requisition: l.inv_requisitions?.requisition_number ?? null,
      submitter: submitterOf(l),
      item: l.inv_items?.item ?? null,
      itemId: l.matched_item_id,
      variant: l.matched_variant,
      part_number: l.part_number,
      quantity: Number(l.quantity) || 0,
      unitPrice: Number(l.unit_price) || 0,
      referencePrice: Number(l.reference_price) || 0,
      difference: Number(l.price_difference) || 0,
      impact: Number(l.price_impact) || 0,
      status: (l.price_status ?? 'none') as InvRequisitionPriceStatus,
    }))
    .sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.date.localeCompare(a.date))

  const count = (fn: (l: RequisitionAnalyticsRow) => number) => lines.filter((l) => fn(l) > 0).length

  return {
    period: {
      start: startDay,
      end: endDay,
      days: p.days,
      previousStart: prevStartDay,
      granularity: p.granularity,
    },
    totals: {
      spend: round2(spend),
      previousSpend: round2(previousSpend),
      spendChange: pctChange(spend, previousSpend),
      requisitions: reqIds.size,
      previousRequisitions: new Set(previous.map((l) => l.requisition_id)).size,
      lines: lines.length,
      quantity: Math.round(lines.reduce((s, l) => s + (Number(l.quantity) || 0), 0) * 100) / 100,
      submitters: userMap.size,
      vendors: vendorMap.size,
      avgRequisition: reqIds.size ? round2(spend / reqIds.size) : 0,
      matchedLines: matched.length,
      matchedSpend: round2(matched.reduce((s, l) => s + lineAmount(l), 0)),
      matchRate: lines.length ? Math.round((matched.length / lines.length) * 1000) / 10 : 0,
      savings: round2(savings),
      savingsCount: count((l) => countedSaving(priceOf(l))),
      increases: round2(increases),
      increasesCount: count((l) => countedIncrease(priceOf(l))),
      pendingIncreases: round2(pending),
      pendingCount: count((l) => pendingIncrease(priceOf(l))),
      netPriceImpact: round2(increases - savings),
    },
    spendTrend: keys.map((k) => ({ bucket: k, spend: round2(spendBuckets.get(k)!.spend), requisitions: spendBuckets.get(k)!.reqs.size })),
    priceTrend: keys.map((k) => ({ bucket: k, savings: round2(priceBuckets.get(k)!.savings), increases: round2(priceBuckets.get(k)!.increases) })),
    byUser,
    byVendor,
    byDepartment: groupSpend(lines, (l) => l.department, 'department', 'No department'),
    byGlAccount: groupSpend(lines, (l) => l.gl_account, 'glAccount', 'No GL account'),
    byProgram: groupSpend(lines, (l) => l.program, 'program', 'No program'),
    topParts: parts,
    notInInventory: parts.filter((x) => !x.itemId),
    priceChanges,
  }
}

// ─────────────────────────────────────────────
// Loading
// ─────────────────────────────────────────────

const BASE_COLUMNS =
  'id, requisition_id, quantity, part_number, description, unit_price, amount, department, gl_account, program, vendor, submitted_by, matched_item_id, matched_variant, cart_status, created_at, inv_requisitions(requisition_number, submitted_date), inv_items(item)'
const NEW_COLUMNS = 'submitted_first_name, submitted_last_name, reference_price, price_difference, price_impact, price_status'

/** True when the analytics migration's columns are missing. */
function missingColumn(err: unknown): boolean {
  return /column|PGRST204|42703/i.test(String((err as Error)?.message ?? err))
}

/** Lines that could fall in [prevStart, end]. Falls back to the base columns before the migration. */
export async function loadRequisitionRows(supabase: SupabaseClient, since: Date | null): Promise<RequisitionAnalyticsRow[]> {
  const load = (columns: string) =>
    fetchAllRows<RequisitionAnalyticsRow>((from, to) => {
      let q = supabase.from('inv_requisition_lines').select(columns)
      // A line is created when its email arrives, on or after the day it was submitted.
      if (since) q = q.gte('created_at', since.toISOString())
      return q
        .order('created_at', { ascending: false })
        .order('sort_order', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: RequisitionAnalyticsRow[] | null; error: { message: string } | null }>
    })
  try {
    return await load(`${BASE_COLUMNS}, ${NEW_COLUMNS}`)
  } catch (err) {
    if (!missingColumn(err)) throw err
    return load(BASE_COLUMNS)
  }
}

export async function loadRequisitionAnalytics(
  supabase: SupabaseClient,
  f: RequisitionAnalyticsFilters,
): Promise<RequisitionAnalyticsData> {
  const p = resolvePeriod(f)
  const rows = await loadRequisitionRows(supabase, p.prevStart)
  return computeRequisitionAnalytics(rows, f)
}

/** Everyone who has submitted a requisition, every vendor and department. */
export async function loadRequisitionFilterOptions(supabase: SupabaseClient): Promise<RequisitionFilterOptions> {
  const rows = await loadRequisitionRows(supabase, null)
  const users = new Map<string, Submitter>()
  const vendors = new Set<string>()
  const departments = new Set<string>()
  for (const l of rows) {
    const who = submitterOf(l)
    if (!users.has(who.key)) users.set(who.key, who)
    if (l.vendor?.trim()) vendors.add(l.vendor.trim())
    if (l.department?.trim()) departments.add(l.department.trim())
  }
  const sortCi = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })
  return {
    users: [...users.values()].sort((a, b) => sortCi(a.first || a.key, b.first || b.key)),
    vendors: [...vendors].sort(sortCi),
    departments: [...departments].sort(sortCi),
  }
}
