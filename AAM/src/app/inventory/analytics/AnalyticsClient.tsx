'use client'

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, Download, History, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'
import type { AnalyticsData, AnalyticsFilterOptions, Granularity } from '@/lib/inventory/analytics'
import { DonutChart, HBarChart, LineChart, Meter, SERIES, STATUS } from './charts'
import { MultiSelect, type MultiOption } from './MultiSelect'

// ─────────────────────────────────────────────────────────────────────────────
// Filter state, presets and URL sync (so a filtered view can be bookmarked)
// ─────────────────────────────────────────────────────────────────────────────

const BUDGET_KEY = 'vfp_analyticsMonthlyBudget'
const DEFAULT_PRESET = '30d'
const PRESETS = [
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: 'month', label: 'This month' },
  { id: 'lastmonth', label: 'Last month' },
  { id: 'ytd', label: 'Year to date' },
  { id: '12m', label: '12 months' },
] as const

const LIST_KEYS = ['items', 'categories', 'vendors', 'users'] as const
type ListKey = (typeof LIST_KEYS)[number]

interface FilterState {
  preset: string
  start: string
  end: string
  items: string[]
  categories: string[]
  vendors: string[]
  users: string[]
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function parseIsoDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function presetRange(preset: string): { start: string; end: string } | null {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const start = new Date(today)
  let end = new Date(today)
  switch (preset) {
    case '7d':
      start.setDate(today.getDate() - 6)
      break
    case '30d':
      start.setDate(today.getDate() - 29)
      break
    case '90d':
      start.setDate(today.getDate() - 89)
      break
    case 'month':
      start.setDate(1)
      break
    case 'lastmonth':
      start.setMonth(today.getMonth() - 1, 1)
      end = new Date(today.getFullYear(), today.getMonth(), 0)
      break
    case 'ytd':
      start.setMonth(0, 1)
      break
    case '12m':
      start.setFullYear(today.getFullYear() - 1)
      start.setDate(start.getDate() + 1)
      break
    default:
      return null
  }
  return { start: toIsoDate(start), end: toIsoDate(end) }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function stateFromQuery(q: Record<string, string>): FilterState {
  const lists = Object.fromEntries(
    LIST_KEYS.map((k) => [k, q[k] ? [...new Set(q[k].split(',').filter(Boolean))] : []]),
  ) as Record<ListKey, string[]>
  if (q.range && presetRange(q.range)) return { preset: q.range, ...presetRange(q.range)!, ...lists }
  if (q.start && q.end && DATE_RE.test(q.start) && DATE_RE.test(q.end)) {
    const [start, end] = q.start <= q.end ? [q.start, q.end] : [q.end, q.start]
    return { preset: 'custom', start, end, ...lists }
  }
  return { preset: DEFAULT_PRESET, ...presetRange(DEFAULT_PRESET)!, ...lists }
}

function urlQuery(s: FilterState): string {
  const p = new URLSearchParams()
  if (s.preset !== 'custom') {
    if (s.preset !== DEFAULT_PRESET) p.set('range', s.preset)
  } else {
    p.set('start', s.start)
    p.set('end', s.end)
  }
  LIST_KEYS.forEach((k) => s[k].length && p.set(k, s[k].join(',')))
  return p.toString()
}

// Monthly budget lives in localStorage (per browser), as in the old app.
const budgetListeners = new Set<() => void>()
function subscribeBudget(cb: () => void) {
  budgetListeners.add(cb)
  window.addEventListener('storage', cb)
  return () => {
    budgetListeners.delete(cb)
    window.removeEventListener('storage', cb)
  }
}
function readBudget(): string {
  try {
    return localStorage.getItem(BUDGET_KEY) ?? ''
  } catch {
    return ''
  }
}
function writeBudget(v: string) {
  try {
    localStorage.setItem(BUDGET_KEY, v)
  } catch {
    /* storage unavailable */
  }
  budgetListeners.forEach((l) => l())
}

// ─────────────────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────────────────

const money = (v: number) =>
  '$' + Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const moneyAxis = (v: number) =>
  '$' + (Math.abs(v) >= 10_000 ? `${+(v / 1000).toFixed(1)}K` : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }))
const num = (v: number) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })
const pct = (v: number) => `${v > 0 ? '+' : ''}${Number(v || 0).toFixed(1)}%`

function formatDateLabel(s: string): string {
  return parseIsoDate(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatBucket(key: string, g: Granularity): string {
  if (g === 'month') {
    const [y, m] = key.split('-').map(Number)
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
  }
  const label = parseIsoDate(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return g === 'week' ? `Wk of ${label}` : label
}

const GRANULARITY_WORD: Record<Granularity, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' }

function budgetForPeriod(monthly: number, days: number): number {
  return monthly * (days / 30.4375)
}

// ─────────────────────────────────────────────────────────────────────────────
// Layout pieces
// ─────────────────────────────────────────────────────────────────────────────

type Tone = 'danger' | 'warning' | 'good' | 'info' | ''

const TONE_BORDER: Record<Tone, string> = {
  danger: 'border-l-red-500',
  warning: 'border-l-amber-400',
  good: 'border-l-green-500',
  info: 'border-l-blue-500',
  '': 'border-l-gray-200',
}

function Kpi({ label, value, sub, tone = '' }: { label: string; value: string; sub?: React.ReactNode; tone?: Tone }) {
  return (
    <div className={cn('rounded-xl border border-l-4 border-gray-200 bg-white p-4 shadow-sm', TONE_BORDER[tone])}>
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-gray-900">{value}</p>
      {sub && <div className="mt-1 text-xs text-gray-500">{sub}</div>}
    </div>
  )
}

/** upIsBad: true = increase shown red, false = increase green, null = neutral. */
function Delta({ value, upIsBad }: { value: number; upIsBad: boolean | null }) {
  if (!value) return <span className="text-gray-500">no change</span>
  const Icon = value > 0 ? ArrowUpRight : ArrowDownRight
  const bad = upIsBad === null ? null : upIsBad ? value > 0 : value < 0
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 font-medium',
        bad === null ? 'text-gray-700' : bad ? 'text-red-600' : 'text-green-700',
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {pct(value)}
    </span>
  )
}

function Tile({
  title,
  subtitle,
  wide,
  children,
}: {
  title: string
  subtitle?: React.ReactNode
  wide?: boolean
  children: React.ReactNode
}) {
  return (
    <Card className={cn('flex min-w-0 flex-col p-4 sm:p-5', wide && 'lg:col-span-2')}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {subtitle && <span className="text-xs text-gray-500">{subtitle}</span>}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </Card>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="flex h-full min-h-[6rem] items-center justify-center text-center text-sm text-gray-500">{children}</p>
}

function DataTable({
  headers,
  rows,
  empty,
  numeric = [],
  initialRows = 10,
}: {
  headers: string[]
  rows: React.ReactNode[][]
  empty: string
  /** Column indexes to right-align. */
  numeric?: number[]
  initialRows?: number
}) {
  const [showAll, setShowAll] = useState(false)
  if (!rows.length) return <Empty>{empty}</Empty>
  const shown = showAll ? rows : rows.slice(0, initialRows)
  return (
    <div>
      <div className="-mx-4 overflow-x-auto sm:-mx-5">
        <table className="w-full text-sm">
          <thead className="border-y border-gray-200 bg-gray-50 text-gray-600">
            <tr>
              {headers.map((h, i) => (
                <th
                  key={h}
                  className={cn(
                    'whitespace-nowrap px-3 py-2 font-medium first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5',
                    numeric.includes(i) ? 'text-right' : 'text-left',
                  )}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {shown.map((r, ri) => (
              <tr key={ri} className="hover:bg-gray-50">
                {r.map((c, ci) => (
                  <td
                    key={ci}
                    className={cn(
                      'px-3 py-2 first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5',
                      numeric.includes(ci) ? 'whitespace-nowrap text-right tabular-nums' : 'text-gray-800',
                    )}
                  >
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > initialRows && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 text-xs font-medium text-blue-600 hover:underline"
        >
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  )
}

function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="scroll-mt-20 pt-2 text-base font-semibold text-gray-900">
      {children}
    </h2>
  )
}

function StatusKey() {
  const items = [
    { color: STATUS.critical, label: '≤ 7 days' },
    { color: STATUS.warning, label: '≤ 30 days' },
    { color: STATUS.good, label: '> 30 days' },
  ]
  return (
    <div className="mb-2 flex flex-wrap gap-3 text-xs text-gray-600">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

export default function AnalyticsClient({
  filterOptions,
  initialQuery,
  loadError,
}: {
  filterOptions: AnalyticsFilterOptions
  initialQuery: Record<string, string>
  loadError: string | null
}) {
  const [filters, setFilters] = useState<FilterState>(() => stateFromQuery(initialQuery))
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const budgetRaw = useSyncExternalStore(subscribeBudget, readBudget, () => '')
  const monthlyBudget = parseFloat(budgetRaw) || 0

  const itemById = useMemo(() => new Map(filterOptions.items.map((i) => [i.id, i])), [filterOptions.items])

  const optionsFor = (key: ListKey, f: FilterState = filters): MultiOption[] => {
    switch (key) {
      case 'items': {
        // Narrow the item list to the chosen categories / vendors
        const cats = new Set(f.categories)
        const vends = new Set(f.vendors)
        return filterOptions.items
          .filter((i) => (!cats.size || cats.has(i.type)) && (!vends.size || vends.has(i.vendor)))
          .map((i) => ({ value: i.id, label: i.name, hint: [i.type, i.vendor].filter(Boolean).join(' · ') }))
      }
      case 'categories':
        return filterOptions.categories.map((c) => ({ value: c, label: c }))
      case 'vendors':
        return filterOptions.vendors.map((v) => ({ value: v, label: v }))
      case 'users':
        return filterOptions.users.map((u) => ({ value: u, label: u }))
    }
  }

  const labelFor = (key: ListKey, value: string) =>
    key === 'items' ? (itemById.get(value)?.name ?? 'Unknown item') : value

  function update(patch: Partial<FilterState>) {
    setFilters((prev) => {
      const next = { ...prev, ...patch }
      // Drop selected items that the category/vendor filters now exclude
      const allowed = new Set(optionsFor('items', next).map((o) => o.value))
      next.items = next.items.filter((id) => allowed.has(id))
      return next
    })
  }

  // Refresh (debounced) whenever a filter changes, and mirror the filters in the URL.
  useEffect(() => {
    const qs = urlQuery(filters)
    window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : ''))

    const ac = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      setError(null)
      const params = new URLSearchParams({ start: filters.start, end: filters.end })
      LIST_KEYS.forEach((k) => filters[k].length && params.set(k, filters[k].join(',')))
      try {
        const res = await fetch(`/api/inventory/analytics?${params}`, { signal: ac.signal })
        const result = await res.json()
        if (!res.ok || !result.success) throw new Error(result.error || 'Failed to load analytics')
        setData(result as AnalyticsData)
        setLoading(false)
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
        console.error('Analytics error:', err)
        setError('Could not load analytics. Please try again.')
        setLoading(false)
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [filters])

  const filtered = LIST_KEYS.some((k) => filters[k].length > 0)

  async function exportToExcel() {
    if (!data) {
      alert('Analytics are still loading. Please try again in a moment.')
      return
    }
    setExporting(true)
    try {
      const XLSX = await import('xlsx')
      const d = data
      const wb = XLSX.utils.book_new()
      const add = (name: string, rows: unknown[][]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name)
      const budget = budgetForPeriod(monthlyBudget, d.period.days)
      const listLabel = (k: ListKey) => (filters[k].length ? filters[k].map((v) => labelFor(k, v)).join(', ') : 'All')

      add('Summary', [
        ['VFP Inventory Analytics'],
        ['Period', `${d.period.start} to ${d.period.end}`, `${d.period.days} days`],
        ['Items', listLabel('items')],
        ['Categories', listLabel('categories')],
        ['Vendors', listLabel('vendors')],
        ['Users', listLabel('users')],
        [],
        ['Metric', 'Value'],
        ['Spend', d.spending.periodSpend],
        ['Spend (previous period)', d.spending.previousSpend],
        ['Spend change (%)', d.spending.spendChange],
        ['Budget (prorated)', budget > 0 ? +budget.toFixed(2) : 'Not set'],
        ['Units consumed', d.consumption.totalConsumed],
        ['Units consumed (previous period)', d.consumption.previousConsumed],
        ['Inventory value', d.inventory.totalInventoryValue],
        ['Total items', d.inventory.totalItems],
        ['Low stock items', d.inventory.lowStockCount],
        ['Below reorder point', d.inventory.belowReorderCount],
        ['Stock-outs', d.inventory.stockOutCount],
        ['Turnover rate (annualized)', d.inventory.turnoverRate],
        ['Orders placed', d.cycleCounts.ordersPlaced],
        ['Cycle counts completed', d.cycleCounts.completed],
        ['Cycle counts overdue', d.cycleCounts.overdueCount],
        ['Count accuracy (%)', d.cycleCounts.accuracyRate === null ? 'N/A' : d.cycleCounts.accuracyRate],
        ['Estimated reorder cost', d.spending.totalReorderCost],
      ])
      add('Spend Trend', [['Period', 'Spend'], ...d.spending.spendTrend.map((i) => [i.bucket, i.spend])])
      add('Spend by Category', [['Category', 'Spend'], ...d.spending.spendByCategory.map((i) => [i.category, i.spend])])
      add('Spend by Vendor', [['Vendor', 'Spend'], ...d.spending.spendByVendor.map((i) => [i.vendor, i.spend])])
      add('Top Spend Items', [['Item', 'Spend'], ...d.spending.topSpendItems.map((i) => [i.item, i.spend])])
      add('Cost Per Unit', [['Period', 'Avg Cost Per Unit'], ...d.spending.costPerUnitTrend.map((i) => [i.bucket, i.avgCost])])
      add('Usage Trend', [['Period', 'Units Consumed'], ...d.consumption.usageTrends.map((i) => [i.bucket, i.consumed])])
      add('Consumption Rate', [
        ['Item', 'Total Consumed', 'Per Day', 'Per Week', 'Per Month', 'On Hand', 'Unit Cost', 'Total Cost'],
        ...d.consumption.rates.map((i) => [i.item, i.totalConsumed, i.perDay, i.perWeek, i.perMonth, i.currentQty, i.cost, i.totalCost]),
      ])
      add('Consumption by User', [
        ['User', 'Units Consumed', 'Spend', 'Events'],
        ...d.consumption.byUser.map((u) => [u.user, u.totalConsumed, u.totalSpend, u.eventCount]),
      ])
      add('Days of Supply', [
        ['Item', 'On Hand', 'Daily Rate', 'Days Remaining'],
        ...d.inventory.daysOfSupply.map((i) => [i.item, i.currentQty, i.dailyRate, i.daysRemaining]),
      ])
      add('Low Stock', [
        ['Item', 'Current', 'Minimum', 'Vendor', 'Category', 'Cost'],
        ...d.inventory.lowStockItems.map((i) => [i.item, i.current, i.minimum, i.vendor, i.type, i.cost]),
      ])
      add('Stock-Outs', [
        ['Item', 'Vendor', 'Category', 'Cost'],
        ...d.inventory.stockOutItems.map((i) => [i.item, i.vendor, i.type, i.cost]),
      ])
      add('Reorder Forecast', [
        ['Item', 'On Hand', 'Min', 'Max', 'To Order', 'Unit Cost', 'Est. Cost', 'Daily Use', 'Days Until Stockout'],
        ...d.spending.reorderForecast.map((i) => [
          i.item, i.currentQty, i.minQty, i.maxQty, i.deficit, i.unitCost, i.estimatedCost, i.dailyConsumption, i.daysUntilStockout,
        ]),
        [],
        ['Total Estimated Reorder Cost', d.spending.totalReorderCost],
      ])
      add('Overdue Cycle Counts', [
        ['Item', 'Last Count', 'Interval (Days)'],
        ...d.cycleCounts.overdueItems.map((i) => [i.item, i.lastCount || 'Never', i.interval]),
      ])
      add('Avg Reorder Time', [
        ['Item', 'Orders', 'Avg Days Between'],
        ...d.cycleCounts.avgTimeBetweenReorders.map((i) => [i.item, i.orderCount, i.avgDays]),
      ])
      XLSX.writeFile(wb, `VFP_Analytics_${d.period.start}_to_${d.period.end}.xlsx`)
    } catch (err) {
      console.error('Excel export failed:', err)
      alert('Could not create the Excel file. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  const chips = LIST_KEYS.flatMap((k) => filters[k].map((v) => ({ key: k, value: v, label: labelFor(k, v) })))

  return (
    <div className="space-y-5">
      {loadError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{loadError}</div>
      )}

      {/* Period + actions */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-gray-600" aria-live="polite">
          {data
            ? `${formatDateLabel(data.period.start)} – ${formatDateLabel(data.period.end)} (${data.period.days} day${data.period.days !== 1 ? 's' : ''})${filtered ? ' · filtered' : ''}`
            : 'Loading…'}
        </p>
        <div className="flex gap-2">
          <Link
            href="/inventory/history"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <History className="h-4 w-4" />
            History log
          </Link>
          <Button onClick={exportToExcel} loading={exporting} disabled={!data}>
            {!exporting && <Download className="h-4 w-4" />}
            Export to Excel
          </Button>
        </div>
      </div>

      {/* Filters: every change refreshes the dashboard */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div role="group" aria-label="Date range" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 xl:pb-0">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => update({ preset: p.id, ...presetRange(p.id)! })}
                aria-pressed={filters.preset === p.id}
                className={cn(
                  'shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                  filters.preset === p.id ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <label className="flex items-center gap-2">
              From
              <input
                type="date"
                value={filters.start}
                onChange={(e) => {
                  const v = e.target.value
                  if (!v) return
                  update(v <= filters.end ? { preset: 'custom', start: v } : { preset: 'custom', start: filters.end, end: v })
                }}
                className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="flex items-center gap-2">
              To
              <input
                type="date"
                value={filters.end}
                onChange={(e) => {
                  const v = e.target.value
                  if (!v) return
                  update(v >= filters.start ? { preset: 'custom', end: v } : { preset: 'custom', start: v, end: filters.start })
                }}
                className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
              />
            </label>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-6 lg:items-center">
          {(
            [
              ['items', 'All items', 'items'],
              ['categories', 'All categories', 'categories'],
              ['vendors', 'All vendors', 'vendors'],
              ['users', 'All users', 'users'],
            ] as const
          ).map(([key, allLabel, noun]) => (
            <MultiSelect
              key={key}
              options={optionsFor(key)}
              selected={filters[key]}
              onChange={(next) => update({ [key]: next })}
              allLabel={allLabel}
              noun={noun}
              labelFor={(v) => labelFor(key, v)}
            />
          ))}
          <label className="flex items-center gap-2 text-sm text-gray-600">
            <span className="whitespace-nowrap">Monthly budget</span>
            <span className="relative flex-1">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400">$</span>
              <input
                type="number"
                min={0}
                step={100}
                placeholder="0"
                value={budgetRaw}
                onChange={(e) => writeBudget(e.target.value)}
                className="w-full rounded-lg border border-gray-300 py-2 pl-6 pr-2 text-sm"
              />
            </span>
          </label>
          <button
            type="button"
            onClick={() => update({ preset: DEFAULT_PRESET, ...presetRange(DEFAULT_PRESET)!, items: [], categories: [], vendors: [], users: [] })}
            className="justify-self-start rounded-lg px-2 py-1.5 text-sm font-medium text-blue-600 hover:bg-blue-50"
          >
            Reset filters
          </button>
        </div>
        {chips.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {chips.map((c) => (
              <span
                key={`${c.key}:${c.value}`}
                className="inline-flex max-w-full items-center gap-1 rounded-full bg-blue-50 py-0.5 pl-2.5 pr-1 text-xs font-medium text-blue-800"
              >
                <span className="truncate">{c.label}</span>
                <button
                  type="button"
                  aria-label={`Remove filter ${c.label}`}
                  onClick={() => update({ [c.key]: filters[c.key].filter((v) => v !== c.value) })}
                  className="rounded-full p-0.5 hover:bg-blue-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </Card>

      <nav aria-label="Sections" className="-mx-1 flex gap-1 overflow-x-auto px-1 text-sm">
        {[
          ['overview', 'Overview'],
          ['spending', 'Spending'],
          ['consumption', 'Consumption'],
          ['inventory-health', 'Inventory health'],
          ['cycle', 'Cycle counts & ordering'],
        ].map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            className="shrink-0 rounded-full border border-gray-200 bg-white px-3 py-1 text-gray-600 hover:border-gray-300 hover:text-gray-900"
          >
            {label}
          </a>
        ))}
      </nav>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {!data ? (
        !error && <p className="py-16 text-center text-sm text-gray-500">Loading analytics…</p>
      ) : (
        <div className={cn('space-y-5 transition-opacity', loading && 'pointer-events-none opacity-60')}>
          <Dashboard data={data} monthlyBudget={monthlyBudget} />
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Dashboard body
// ─────────────────────────────────────────────────────────────────────────────

function Dashboard({ data, monthlyBudget }: { data: AnalyticsData; monthlyBudget: number }) {
  const { spending: s, consumption: c, inventory: inv, cycleCounts: cc, period } = data
  const g = period.granularity
  const budget = budgetForPeriod(monthlyBudget, period.days)
  const usersByName = new Map(c.byUser.map((u) => [u.user, u]))

  return (
    <>
      {/* Overview */}
      <section aria-labelledby="overview" className="space-y-3">
        <SectionTitle id="overview">Overview</SectionTitle>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          <Kpi
            label="Spend"
            value={money(s.periodSpend)}
            sub={
              <>
                <Delta value={s.spendChange} upIsBad /> vs previous {period.days} days
                {budget > 0 && ` · ${((s.periodSpend / budget) * 100).toFixed(0)}% of budget`}
              </>
            }
            tone={budget > 0 && s.periodSpend > budget ? 'danger' : ''}
          />
          <Kpi
            label="Units consumed"
            value={num(c.totalConsumed)}
            sub={
              <>
                <Delta value={c.consumedChange} upIsBad={null} /> vs previous {period.days} days
              </>
            }
          />
          <Kpi label="Inventory value" value={money(inv.totalInventoryValue)} sub="Current on-hand value" tone="info" />
          <Kpi
            label="Total items"
            value={num(inv.totalItems)}
            sub={`+${inv.itemsCreated} created · −${inv.itemsDeleted} deleted in period`}
          />
          <Kpi
            label="Low stock"
            value={num(inv.lowStockCount)}
            sub={inv.lowStockCount ? `${inv.belowReorderCount} below reorder point` : 'All items adequately stocked'}
            tone={inv.lowStockCount ? 'warning' : 'good'}
          />
          <Kpi
            label="Stock-outs"
            value={num(inv.stockOutCount)}
            sub={inv.stockOutCount ? 'Items at zero quantity' : 'No stock-outs'}
            tone={inv.stockOutCount ? 'danger' : 'good'}
          />
          <Kpi label="Turnover rate" value={`${inv.turnoverRate}x`} sub="Annualized from this period" />
          <Kpi label="Orders placed" value={num(cc.ordersPlaced)} sub="Order line items in period" />
          <Kpi
            label="Cycle counts"
            value={num(cc.completed)}
            sub={`${cc.overdueCount} overdue now`}
            tone={cc.overdueCount ? 'warning' : ''}
          />
          <Kpi
            label="Count accuracy"
            value={cc.accuracyRate === null ? '—' : `${cc.accuracyRate}%`}
            sub={cc.accuracyRate === null ? 'No cycle counts in period' : `Across ${cc.completed} cycle counts`}
            tone={cc.accuracyRate === null ? '' : cc.accuracyRate >= 95 ? 'good' : cc.accuracyRate >= 80 ? 'warning' : 'danger'}
          />
        </div>
      </section>

      {/* Spending */}
      <section aria-labelledby="spending" className="space-y-3">
        <SectionTitle id="spending">Spending</SectionTitle>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Tile title="Spend over time" subtitle={`${GRANULARITY_WORD[g]} · total ${money(s.periodSpend)}`} wide>
            {s.spendTrend.some((i) => i.spend > 0) ? (
              <LineChart
                points={s.spendTrend.map((i) => ({ label: formatBucket(i.bucket, g), value: i.spend }))}
                seriesName="spend"
                color={SERIES[0]}
                formatValue={money}
                formatAxis={moneyAxis}
                ariaLabel={`${GRANULARITY_WORD[g]} spend over the period`}
              />
            ) : (
              <Empty>No spend recorded in this period.</Empty>
            )}
          </Tile>
          <Tile title="Spend by category">
            {s.spendByCategory.length ? (
              <DonutChart
                slices={s.spendByCategory.map((i) => ({ label: i.category, value: i.spend }))}
                formatValue={money}
                ariaLabel="Spend by category"
              />
            ) : (
              <Empty>No category spend in this period.</Empty>
            )}
          </Tile>
          <Tile title="Spend by vendor" subtitle="Top 10">
            {s.spendByVendor.length ? (
              <HBarChart
                rows={s.spendByVendor.slice(0, 10).map((i) => ({ label: i.vendor, values: [i.spend] }))}
                series={[{ name: 'spend', color: SERIES[0] }]}
                formatValue={money}
                formatAxis={moneyAxis}
                ariaLabel="Spend by vendor, top 10"
              />
            ) : (
              <Empty>No vendor spend in this period.</Empty>
            )}
          </Tile>
          <Tile title="Top spend items" subtitle="Top 10">
            {s.topSpendItems.length ? (
              <HBarChart
                rows={s.topSpendItems.slice(0, 10).map((i) => ({ label: i.item, values: [i.spend] }))}
                series={[{ name: 'spend', color: SERIES[0] }]}
                formatValue={money}
                formatAxis={moneyAxis}
                ariaLabel="Top spend items"
              />
            ) : (
              <Empty>No item spend in this period.</Empty>
            )}
          </Tile>
          <Tile
            title="Budget vs. actual"
            subtitle={
              budget > 0
                ? `${((s.periodSpend / budget) * 100).toFixed(1)}% used · ${
                    budget - s.periodSpend >= 0
                      ? `${money(budget - s.periodSpend)} remaining`
                      : `${money(s.periodSpend - budget)} over`
                  }`
                : undefined
            }
          >
            {budget > 0 ? (
              <div className="space-y-4 py-2">
                <Meter value={s.periodSpend} max={budget} label="Spend against prorated budget" />
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-gray-500">Budget (prorated)</dt>
                    <dd className="text-lg font-semibold text-gray-900">{money(budget)}</dd>
                    <dd className="text-xs text-gray-500">
                      {money(monthlyBudget)}/month × {period.days} days
                    </dd>
                  </div>
                  <div>
                    <dt className="text-gray-500">Actual</dt>
                    <dd className="text-lg font-semibold text-gray-900">{money(s.periodSpend)}</dd>
                    <dd
                      className={cn(
                        'inline-flex items-center gap-1 text-xs font-medium',
                        s.periodSpend > budget ? 'text-red-600' : 'text-green-700',
                      )}
                    >
                      {s.periodSpend > budget ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                      {s.periodSpend > budget ? 'Over budget' : 'Within budget'}
                    </dd>
                  </div>
                </dl>
              </div>
            ) : (
              <Empty>Enter a monthly budget in the filters above to compare.</Empty>
            )}
          </Tile>
          <Tile title="Average cost per unit" subtitle={GRANULARITY_WORD[g]}>
            {s.costPerUnitTrend.length ? (
              <LineChart
                points={s.costPerUnitTrend.map((i) => ({ label: formatBucket(i.bucket, g), value: i.avgCost }))}
                seriesName="avg. cost per unit"
                color={SERIES[2]}
                formatValue={money}
                formatAxis={moneyAxis}
                height={220}
                ariaLabel="Average cost per unit over time"
              />
            ) : (
              <Empty>No cost data in this period.</Empty>
            )}
          </Tile>
        </div>
      </section>

      {/* Consumption */}
      <section aria-labelledby="consumption" className="space-y-3">
        <SectionTitle id="consumption">Consumption</SectionTitle>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Tile title="Consumption over time" subtitle={`${GRANULARITY_WORD[g]} · ${num(c.totalConsumed)} units`} wide>
            {c.usageTrends.some((i) => i.consumed > 0) ? (
              <LineChart
                points={c.usageTrends.map((i) => ({ label: formatBucket(i.bucket, g), value: i.consumed }))}
                seriesName="units"
                color={SERIES[6]}
                formatValue={num}
                ariaLabel={`${GRANULARITY_WORD[g]} units consumed`}
              />
            ) : (
              <Empty>No consumption recorded in this period.</Empty>
            )}
          </Tile>
          <Tile title="Top consumed items" subtitle="Top 10">
            {c.topConsumed.length ? (
              <HBarChart
                rows={c.topConsumed.slice(0, 10).map((i) => ({ label: i.item, values: [i.totalConsumed] }))}
                series={[{ name: 'units', color: SERIES[6] }]}
                formatValue={num}
                ariaLabel="Top consumed items"
              />
            ) : (
              <Empty>No consumption in this period.</Empty>
            )}
          </Tile>
          <Tile title="Consumption by user">
            {c.byUser.length ? (
              <DonutChart
                slices={c.byUser.map((u) => ({ label: u.user, value: u.totalConsumed }))}
                formatValue={(v) => `${num(v)} units`}
                describe={(name) => {
                  const u = usersByName.get(name)
                  return u ? `${num(u.totalConsumed)} units · ${money(u.totalSpend)} · ${u.eventCount} events` : null
                }}
                ariaLabel="Units consumed by user"
              />
            ) : (
              <Empty>No consumption by any user in this period.</Empty>
            )}
          </Tile>
          <Tile title="Consumption rate by item" subtitle={`${c.rates.length} items`} wide>
            <DataTable
              headers={['Item', 'Consumed', 'Per day', 'Per week', 'Per month', 'On hand', 'Unit cost', 'Total cost']}
              numeric={[1, 2, 3, 4, 5, 6, 7]}
              rows={c.rates.map((i) => [
                i.item,
                num(i.totalConsumed),
                num(i.perDay),
                num(i.perWeek),
                num(i.perMonth),
                num(i.currentQty),
                money(i.cost),
                money(i.totalCost),
              ])}
              empty="No consumption in this period."
            />
          </Tile>
        </div>
      </section>

      {/* Inventory health */}
      <section aria-labelledby="inventory-health" className="space-y-3">
        <SectionTitle id="inventory-health">Inventory health</SectionTitle>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Tile title="Days of supply remaining" subtitle="At this period's usage rate">
            {inv.daysOfSupply.length ? (
              <>
                <StatusKey />
                <HBarChart
                  rows={inv.daysOfSupply.slice(0, 15).map((i) => ({
                    label: i.item,
                    values: [i.daysRemaining],
                    color: i.daysRemaining <= 7 ? STATUS.critical : i.daysRemaining <= 30 ? STATUS.warning : STATUS.good,
                    note: `${num(i.currentQty)} on hand · ${num(i.dailyRate)}/day`,
                  }))}
                  series={[{ name: 'days', color: STATUS.good }]}
                  formatValue={(v) => `${num(v)} d`}
                  ariaLabel="Days of supply remaining"
                />
              </>
            ) : (
              <Empty>Needs consumption in this period to estimate.</Empty>
            )}
          </Tile>
          <Tile title="Quantity deficit" subtitle="Low stock items">
            {inv.quantityDeficits.length ? (
              <HBarChart
                rows={inv.quantityDeficits.slice(0, 15).map((i) => ({
                  label: i.item,
                  values: [i.current, i.minimum],
                  note: `Short by ${num(i.deficit)} · ≈ ${money(i.estimatedCost)}`,
                }))}
                series={[
                  { name: 'Current', color: SERIES[0] },
                  { name: 'Minimum', color: '#a3a3a3' },
                ]}
                formatValue={num}
                ariaLabel="Current versus minimum quantity for low stock items"
              />
            ) : (
              <Empty>No deficits — all items adequately stocked.</Empty>
            )}
          </Tile>
          <Tile
            title="Reorder cost forecast"
            subtitle={
              <>
                Estimated total: <strong className="text-gray-900">{money(s.totalReorderCost)}</strong>
              </>
            }
            wide
          >
            <DataTable
              headers={['Item', 'On hand', 'Min', 'Max', 'To order', 'Unit cost', 'Est. cost', 'Daily use', 'Stockout in']}
              numeric={[1, 2, 3, 4, 5, 6, 7, 8]}
              rows={s.reorderForecast.map((i) => [
                i.item,
                num(i.currentQty),
                num(i.minQty),
                num(i.maxQty),
                <span key="d" className="font-medium text-red-600">{num(i.deficit)}</span>,
                money(i.unitCost),
                <strong key="c">{money(i.estimatedCost)}</strong>,
                num(i.dailyConsumption),
                i.daysUntilStockout === null ? (
                  '—'
                ) : (
                  <span key="s" className={cn(i.daysUntilStockout <= 7 && 'font-medium text-red-600')}>
                    {num(i.daysUntilStockout)} days
                  </span>
                ),
              ])}
              empty="No low-stock items need reordering."
            />
          </Tile>
        </div>
      </section>

      {/* Cycle counts & ordering */}
      <section aria-labelledby="cycle" className="space-y-3">
        <SectionTitle id="cycle">Cycle counts &amp; ordering</SectionTitle>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Tile title="Overdue cycle counts" subtitle={`${cc.overdueItems.length} overdue`}>
            <DataTable
              headers={['Item', 'Last counted', 'Interval']}
              numeric={[2]}
              rows={cc.overdueItems.map((i) => [
                i.item,
                i.lastCount ? new Date(i.lastCount).toLocaleDateString() : 'Never',
                `${i.interval} days`,
              ])}
              empty="All cycle counts are up to date."
            />
          </Tile>
          <Tile title="Average time between reorders">
            <DataTable
              headers={['Item', 'Orders', 'Avg days between']}
              numeric={[1, 2]}
              rows={cc.avgTimeBetweenReorders.map((i) => [i.item, num(i.orderCount), `${num(i.avgDays)} days`])}
              empty="Needs 2+ orders of an item within this period."
            />
          </Tile>
        </div>
      </section>
    </>
  )
}
