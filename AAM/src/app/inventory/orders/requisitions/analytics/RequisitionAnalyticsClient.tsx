'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, ClipboardList, Download, X } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'
import type {
  PartSummary,
  RequisitionAnalyticsData,
  RequisitionFilterOptions,
  Submitter,
  UserSummary,
} from '@/lib/inventory/requisitions/analytics'
import { comparePeople, displayName, PRICE_STATUS_LABEL, type NameOrder } from '@/lib/inventory/requisitions/shared'
import { DonutChart, HBarChart, LineChart, SERIES } from '@/app/inventory/analytics/charts'
import { MultiSelect, type MultiOption } from '@/app/inventory/analytics/MultiSelect'
import {
  DataTable,
  DEFAULT_PRESET,
  Delta,
  Empty,
  formatBucket,
  formatDateLabel,
  GRANULARITY_WORD,
  Kpi,
  money,
  moneyAxis,
  num,
  presetRange,
  PRESETS,
  SectionTitle,
  Tile,
} from '@/app/inventory/analytics/ui'

const REQUISITIONS_URL = '/inventory/orders/requisitions'

// ─────────────────────────────────────────────────────────────────────────────
// Filters (mirrored in the URL; list filters repeat their parameter because
// names and vendors can contain commas)
// ─────────────────────────────────────────────────────────────────────────────

const LIST_KEYS = ['user', 'vendor', 'department'] as const
type ListKey = (typeof LIST_KEYS)[number]

interface FilterState {
  preset: string
  start: string
  end: string
  user: string[]
  vendor: string[]
  department: string[]
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function stateFromQuery(q: Record<string, string[]>): FilterState {
  const lists = Object.fromEntries(LIST_KEYS.map((k) => [k, [...new Set(q[k] ?? [])]])) as Record<ListKey, string[]>
  const range = q.range?.[0]
  const start = q.start?.[0]
  const end = q.end?.[0]
  if (range && presetRange(range)) return { preset: range, ...presetRange(range)!, ...lists }
  if (start && end && DATE_RE.test(start) && DATE_RE.test(end)) {
    const [s, e] = start <= end ? [start, end] : [end, start]
    return { preset: 'custom', start: s, end: e, ...lists }
  }
  return { preset: DEFAULT_PRESET, ...presetRange(DEFAULT_PRESET)!, ...lists }
}

function filterParams(s: FilterState, forUrl: boolean): URLSearchParams {
  const p = new URLSearchParams()
  if (forUrl && s.preset !== 'custom') {
    if (s.preset !== DEFAULT_PRESET) p.set('range', s.preset)
  } else {
    p.set('start', s.start)
    p.set('end', s.end)
  }
  LIST_KEYS.forEach((k) => s[k].forEach((v) => p.append(k, v)))
  return p
}

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

export default function RequisitionAnalyticsClient({
  filterOptions,
  initialQuery,
  loadError,
}: {
  filterOptions: RequisitionFilterOptions
  initialQuery: Record<string, string[]>
  loadError: string | null
}) {
  const [filters, setFilters] = useState<FilterState>(() => stateFromQuery(initialQuery))
  const [nameOrder, setNameOrder] = useState<NameOrder>(() => (initialQuery.names?.[0] === 'last' ? 'last' : 'first'))
  const [data, setData] = useState<RequisitionAnalyticsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const userByKey = useMemo(() => new Map(filterOptions.users.map((u) => [u.key, u])), [filterOptions.users])
  const nameOf = (u: Submitter | undefined, key: string) => (u ? displayName({ ...u, full: u.key }, nameOrder) : key)

  const optionsFor = (key: ListKey): MultiOption[] => {
    switch (key) {
      case 'user':
        return [...filterOptions.users]
          .sort((a, b) => comparePeople({ ...a, full: a.key }, { ...b, full: b.key }, nameOrder))
          .map((u) => ({ value: u.key, label: nameOf(u, u.key) }))
      case 'vendor':
        return filterOptions.vendors.map((v) => ({ value: v, label: v }))
      case 'department':
        return filterOptions.departments.map((d) => ({ value: d, label: d }))
    }
  }
  const labelFor = (key: ListKey, value: string) => (key === 'user' ? nameOf(userByKey.get(value), value) : value)

  function update(patch: Partial<FilterState>) {
    setFilters((prev) => ({ ...prev, ...patch }))
  }

  useEffect(() => {
    const urlParams = filterParams(filters, true)
    if (nameOrder === 'last') urlParams.set('names', 'last')
    const qs = urlParams.toString()
    window.history.replaceState(window.history.state, '', window.location.pathname + (qs ? `?${qs}` : ''))
  }, [filters, nameOrder])

  useEffect(() => {
    const ac = new AbortController()
    const timer = setTimeout(async () => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(`/api/inventory/requisitions/analytics?${filterParams(filters, false)}`, { signal: ac.signal })
        const result = await res.json()
        if (!res.ok || !result.success) throw new Error(result.error || 'Failed to load analytics')
        setData(result as RequisitionAnalyticsData)
        setLoading(false)
      } catch (err) {
        if ((err as Error).name === 'AbortError') return
        console.error('Requisition analytics error:', err)
        setError('Could not load requisition analytics. Please try again.')
        setLoading(false)
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [filters])

  const filtered = LIST_KEYS.some((k) => filters[k].length > 0)
  const chips = LIST_KEYS.flatMap((k) => filters[k].map((v) => ({ key: k, value: v, label: labelFor(k, v) })))

  async function exportToExcel() {
    if (!data) return
    setExporting(true)
    try {
      const XLSX = await import('xlsx')
      const d = data
      const t = d.totals
      const wb = XLSX.utils.book_new()
      const add = (name: string, rows: unknown[][]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name)
      const listLabel = (k: ListKey) => (filters[k].length ? filters[k].map((v) => labelFor(k, v)).join('; ') : 'All')
      add('Summary', [
        ['Requisition Analytics'],
        ['Period', `${d.period.start} to ${d.period.end}`, `${d.period.days} days`],
        ['Submitters', listLabel('user')],
        ['Vendors', listLabel('vendor')],
        ['Departments', listLabel('department')],
        [],
        ['Metric', 'Value'],
        ['Requisitioned spend', t.spend],
        ['Spend (previous period)', t.previousSpend],
        ['Spend change (%)', t.spendChange],
        ['Requisitions', t.requisitions],
        ['Average requisition', t.avgRequisition],
        ['Line items', t.lines],
        ['Units', t.quantity],
        ['Submitters', t.submitters],
        ['Vendors', t.vendors],
        ['Lines matched to inventory', t.matchedLines],
        ['Inventory coverage (% of lines)', t.matchRate],
        ['Savings', t.savings],
        ['Confirmed price increases', t.increases],
        ['Price increases awaiting confirmation', t.pendingIncreases],
        ['Net price impact (+ = paid more)', t.netPriceImpact],
      ])
      add('By Person', [
        ['First name', 'Last name', 'Requisitions', 'Lines', 'Units', 'Spend', 'Inventory lines', 'Savings', 'Increases', 'Awaiting confirmation', 'Top vendor', 'Top department', 'Last requisition'],
        ...sortUsers(d.byUser, nameOrder, 'name', 'asc').map((u) => [
          u.first ?? '', u.last ?? '', u.requisitions, u.lines, u.quantity, u.spend, u.matchedLines, u.savings, u.increases, u.pendingIncreases, u.topVendor ?? '', u.topDepartment ?? '', u.lastDate,
        ]),
      ])
      add('Spend Trend', [['Period', 'Spend', 'Requisitions'], ...d.spendTrend.map((i) => [i.bucket, i.spend, i.requisitions])])
      add('By Vendor', [['Vendor', 'Spend', 'Lines', 'Requisitions'], ...d.byVendor.map((i) => [i.vendor, i.spend, i.lines, i.requisitions])])
      add('By Department', [['Department', 'Spend', 'Lines'], ...d.byDepartment.map((i) => [i.department, i.spend, i.lines])])
      add('By GL Account', [['GL account', 'Spend', 'Lines'], ...d.byGlAccount.map((i) => [i.glAccount, i.spend, i.lines])])
      add('By Program', [['Program', 'Spend', 'Lines'], ...d.byProgram.map((i) => [i.program, i.spend, i.lines])])
      const partRows = (rows: PartSummary[]) =>
        rows.map((p) => [p.item ?? '', p.part_number ?? '', p.description ?? '', p.vendor ?? '', p.lines, p.quantity, p.spend, p.avgUnitPrice ?? '', p.minUnitPrice ?? '', p.maxUnitPrice ?? '', p.requesters, p.lastDate])
      const partHeader = ['Inventory item', 'Part #', 'Description', 'Vendor', 'Lines', 'Units', 'Spend', 'Avg unit price', 'Lowest', 'Highest', 'Requesters', 'Last requested']
      add('Items', [partHeader, ...partRows(d.topParts)])
      add('Not in Inventory', [partHeader, ...partRows(d.notInInventory)])
      add('Price Changes', [
        ['Date', 'Requisition', 'First name', 'Last name', 'Item', 'Variant', 'Part #', 'Qty', 'Requisition price', 'Inventory price', 'Difference / unit', 'Impact', 'Status'],
        ...d.priceChanges.map((r) => [
          r.date, r.requisition ?? '', r.submitter.first ?? '', r.submitter.last ?? '', r.item ?? '', r.variant ?? '', r.part_number ?? '', r.quantity, r.unitPrice, r.referencePrice, r.difference, r.impact, PRICE_STATUS_LABEL[r.status] || r.status,
        ]),
      ])
      XLSX.writeFile(wb, `Requisition_Analytics_${d.period.start}_to_${d.period.end}.xlsx`)
    } catch (err) {
      console.error('Excel export failed:', err)
      alert('Could not create the Excel file. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-5">
      {loadError && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{loadError}</div>}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-gray-600" aria-live="polite">
          {data
            ? `${formatDateLabel(data.period.start)} – ${formatDateLabel(data.period.end)} (${data.period.days} day${data.period.days !== 1 ? 's' : ''})${filtered ? ' · filtered' : ''}`
            : 'Loading…'}
        </p>
        <div className="flex gap-2">
          <Link
            href={REQUISITIONS_URL}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <ClipboardList className="h-4 w-4" />
            Requisitions
          </Link>
          <Button onClick={exportToExcel} loading={exporting} disabled={!data}>
            {!exporting && <Download className="h-4 w-4" />}
            Export to Excel
          </Button>
        </div>
      </div>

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
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto_auto] lg:items-center">
          {(
            [
              ['user', 'All submitters', 'submitters'],
              ['vendor', 'All vendors', 'vendors'],
              ['department', 'All departments', 'departments'],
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
          <div role="group" aria-label="Show names as" className="flex items-center gap-1 text-sm">
            <span className="mr-1 whitespace-nowrap text-gray-600">Names</span>
            {(
              [
                ['first', 'First Last'],
                ['last', 'Last, First'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={nameOrder === value}
                onClick={() => setNameOrder(value)}
                className={cn(
                  'whitespace-nowrap rounded-lg px-2.5 py-1.5 font-medium transition-colors',
                  nameOrder === value ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => update({ preset: DEFAULT_PRESET, ...presetRange(DEFAULT_PRESET)!, user: [], vendor: [], department: [] })}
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
          ['spend', 'Spend'],
          ['people', 'People'],
          ['items', 'Items'],
          ['prices', 'Savings & price increases'],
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
          <Dashboard
            data={data}
            nameOrder={nameOrder}
            onPickUser={(key) => update({ user: [key] })}
          />
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// People table sorting
// ─────────────────────────────────────────────────────────────────────────────

type UserSortKey = 'name' | 'requisitions' | 'lines' | 'spend' | 'savings' | 'increases' | 'lastDate'
type SortDir = 'asc' | 'desc'

function sortUsers(rows: UserSummary[], nameOrder: NameOrder, key: UserSortKey, dir: SortDir): UserSummary[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    let c: number
    if (key === 'name') c = comparePeople({ ...a, full: a.key }, { ...b, full: b.key }, nameOrder)
    else if (key === 'lastDate') c = a.lastDate.localeCompare(b.lastDate)
    else c = (a[key] as number) - (b[key] as number)
    return c * sign || comparePeople({ ...a, full: a.key }, { ...b, full: b.key }, nameOrder)
  })
}

function SortHeader({
  label,
  active,
  dir,
  onClick,
  numeric,
}: {
  label: string
  active: boolean
  dir: SortDir
  onClick: () => void
  numeric?: boolean
}) {
  const Icon = dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <th
      aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('whitespace-nowrap px-3 py-2 font-medium first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5', numeric ? 'text-right' : 'text-left')}
    >
      <button type="button" onClick={onClick} className={cn('inline-flex items-center gap-1 hover:text-gray-900', active && 'text-gray-900')}>
        {label}
        {active && <Icon className="h-3 w-3" />}
      </button>
    </th>
  )
}

function PeopleTable({
  rows,
  nameOrder,
  onPickUser,
}: {
  rows: UserSummary[]
  nameOrder: NameOrder
  onPickUser: (key: string) => void
}) {
  const [sort, setSort] = useState<{ key: UserSortKey; dir: SortDir }>({ key: 'spend', dir: 'desc' })
  const [showAll, setShowAll] = useState(false)
  if (!rows.length) return <Empty>No requisitions in this period.</Empty>
  const sorted = sortUsers(rows, nameOrder, sort.key, sort.dir)
  const shown = showAll ? sorted : sorted.slice(0, 15)
  const header = (label: string, key: UserSortKey, numeric = false) => (
    <SortHeader
      label={label}
      numeric={numeric}
      active={sort.key === key}
      dir={sort.dir}
      onClick={() =>
        setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : 'desc' }))
      }
    />
  )
  return (
    <div>
      <div className="-mx-4 overflow-x-auto sm:-mx-5">
        <table className="w-full text-sm">
          <thead className="border-y border-gray-200 bg-gray-50 text-gray-600">
            <tr>
              {header(nameOrder === 'last' ? 'Name (last, first)' : 'Name (first last)', 'name')}
              {header('Requisitions', 'requisitions', true)}
              {header('Lines', 'lines', true)}
              {header('Spend', 'spend', true)}
              <th className="whitespace-nowrap px-3 py-2 text-right font-medium">In inventory</th>
              {header('Savings', 'savings', true)}
              {header('Increases', 'increases', true)}
              <th className="whitespace-nowrap px-3 py-2 text-left font-medium">Top vendor</th>
              {header('Last requisition', 'lastDate')}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {shown.map((u) => (
              <tr key={u.key} className="hover:bg-gray-50">
                <td className="px-3 py-2 pl-4 sm:pl-5">
                  <button
                    type="button"
                    onClick={() => onPickUser(u.key)}
                    title="Show only this person"
                    className="whitespace-nowrap text-left font-medium text-blue-600 hover:underline"
                  >
                    {displayName({ ...u, full: u.key }, nameOrder)}
                  </button>
                  {u.topDepartment && <span className="block text-xs text-gray-500">{u.topDepartment}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(u.requisitions)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{num(u.lines)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">{money(u.spend)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                  {u.lines ? `${Math.round((u.matchedLines / u.lines) * 100)}%` : '—'}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-green-700">{u.savings ? money(u.savings) : '—'}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                  {u.increases ? <span className="text-red-600">{money(u.increases)}</span> : '—'}
                  {u.pendingIncreases > 0 && (
                    <span className="block text-xs text-amber-700">+{money(u.pendingIncreases)} to confirm</span>
                  )}
                </td>
                <td className="px-3 py-2 text-gray-700">{u.topVendor ?? '—'}</td>
                <td className="whitespace-nowrap px-3 py-2 pr-4 text-gray-700 sm:pr-5">{formatDateLabel(u.lastDate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 15 && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-xs font-medium text-blue-600 hover:underline">
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Dashboard body
// ─────────────────────────────────────────────────────────────────────────────

function partLabel(p: PartSummary): string {
  return p.item || p.description || p.part_number || 'Unknown item'
}

function priceRange(p: PartSummary): string {
  if (p.minUnitPrice == null || p.maxUnitPrice == null) return '—'
  if (Math.abs(p.maxUnitPrice - p.minUnitPrice) < 0.005) return money(p.minUnitPrice)
  return `${money(p.minUnitPrice)} – ${money(p.maxUnitPrice)}`
}

const STATUS_CLS: Record<string, string> = {
  saving: 'bg-green-100 text-green-800',
  pending: 'bg-amber-100 text-amber-800',
  one_time: 'bg-orange-100 text-orange-800',
  new_primary: 'bg-blue-100 text-blue-800',
  ignored: 'bg-gray-100 text-gray-500',
}

function Dashboard({
  data,
  nameOrder,
  onPickUser,
}: {
  data: RequisitionAnalyticsData
  nameOrder: NameOrder
  onPickUser: (key: string) => void
}) {
  const { totals: t, period } = data
  const g = period.granularity
  const priceBuckets = data.priceTrend.filter((b) => b.savings > 0 || b.increases > 0)

  return (
    <>
      {/* Overview */}
      <section aria-labelledby="overview" className="space-y-3">
        <SectionTitle id="overview">Overview</SectionTitle>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi
            label="Requisitioned spend"
            value={money(t.spend)}
            sub={
              <>
                <Delta value={t.spendChange} upIsBad /> vs previous {period.days} days
              </>
            }
          />
          <Kpi label="Requisitions" value={num(t.requisitions)} sub={`Average ${money(t.avgRequisition)} each`} />
          <Kpi label="Line items" value={num(t.lines)} sub={`${num(t.quantity)} units · ${num(t.vendors)} vendor${t.vendors !== 1 ? 's' : ''}`} />
          <Kpi label="Submitters" value={num(t.submitters)} sub="People who submitted requisitions" />
          <Kpi
            label="In inventory"
            value={`${t.matchRate}%`}
            sub={`${num(t.matchedLines)} of ${num(t.lines)} lines · ${money(t.matchedSpend)}`}
            tone="info"
          />
          <Kpi
            label="Savings"
            value={money(t.savings)}
            sub={t.savingsCount ? `${t.savingsCount} line${t.savingsCount !== 1 ? 's' : ''} below inventory price` : 'No lines below inventory price'}
            tone={t.savings > 0 ? 'good' : ''}
          />
          <Kpi
            label="Price increases"
            value={money(t.increases)}
            sub={t.increasesCount ? `${t.increasesCount} confirmed line${t.increasesCount !== 1 ? 's' : ''}` : 'No confirmed increases'}
            tone={t.increases > 0 ? 'danger' : ''}
          />
          <Kpi
            label="Awaiting confirmation"
            value={money(t.pendingIncreases)}
            sub={
              t.pendingCount ? (
                <Link href={`${REQUISITIONS_URL}?filter=price`} className="font-medium text-blue-600 hover:underline">
                  Review {t.pendingCount} price increase{t.pendingCount !== 1 ? 's' : ''} →
                </Link>
              ) : (
                'Nothing to confirm'
              )
            }
            tone={t.pendingCount ? 'warning' : ''}
          />
        </div>
      </section>

      {/* Spend */}
      <section aria-labelledby="spend" className="space-y-3">
        <SectionTitle id="spend">Spend</SectionTitle>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Tile title="Requisitioned spend over time" subtitle={`${GRANULARITY_WORD[g]} · total ${money(t.spend)}`} wide>
            {data.spendTrend.some((i) => i.spend > 0) ? (
              <LineChart
                points={data.spendTrend.map((i) => ({ label: formatBucket(i.bucket, g), value: i.spend }))}
                seriesName="spend"
                color={SERIES[0]}
                formatValue={money}
                formatAxis={moneyAxis}
                ariaLabel={`${GRANULARITY_WORD[g]} requisitioned spend`}
              />
            ) : (
              <Empty>No requisitions in this period.</Empty>
            )}
          </Tile>
          <Tile title="Spend by person" subtitle="Top 10">
            {data.byUser.length ? (
              <HBarChart
                rows={data.byUser.slice(0, 10).map((u) => ({
                  label: displayName({ ...u, full: u.key }, nameOrder),
                  values: [u.spend],
                  note: `${u.requisitions} requisition${u.requisitions !== 1 ? 's' : ''} · ${u.lines} line${u.lines !== 1 ? 's' : ''}`,
                }))}
                series={[{ name: 'spend', color: SERIES[0] }]}
                formatValue={money}
                formatAxis={moneyAxis}
                ariaLabel="Requisitioned spend by person, top 10"
              />
            ) : (
              <Empty>No requisitions in this period.</Empty>
            )}
          </Tile>
          <Tile title="Spend by vendor" subtitle="Top 10">
            {data.byVendor.length ? (
              <HBarChart
                rows={data.byVendor.slice(0, 10).map((v) => ({
                  label: v.vendor,
                  values: [v.spend],
                  note: `${v.requisitions} requisition${v.requisitions !== 1 ? 's' : ''}`,
                }))}
                series={[{ name: 'spend', color: SERIES[0] }]}
                formatValue={money}
                formatAxis={moneyAxis}
                ariaLabel="Requisitioned spend by vendor, top 10"
              />
            ) : (
              <Empty>No vendor spend in this period.</Empty>
            )}
          </Tile>
          <Tile title="Spend by department">
            {data.byDepartment.some((d) => d.spend > 0) ? (
              <DonutChart
                slices={data.byDepartment.map((d) => ({ label: d.department, value: d.spend }))}
                formatValue={money}
                ariaLabel="Requisitioned spend by department"
              />
            ) : (
              <Empty>No department spend in this period.</Empty>
            )}
          </Tile>
          <Tile title="Spend by GL account" subtitle="Top 10">
            {data.byGlAccount.length ? (
              <HBarChart
                rows={data.byGlAccount.slice(0, 10).map((d) => ({ label: d.glAccount, values: [d.spend] }))}
                series={[{ name: 'spend', color: SERIES[0] }]}
                formatValue={money}
                formatAxis={moneyAxis}
                ariaLabel="Requisitioned spend by GL account, top 10"
              />
            ) : (
              <Empty>No GL account spend in this period.</Empty>
            )}
          </Tile>
        </div>
      </section>

      {/* People */}
      <section aria-labelledby="people" className="space-y-3">
        <SectionTitle id="people">People</SectionTitle>
        <Tile title="Requisitions by person" subtitle="Click a column to sort · click a name to filter">
          <PeopleTable rows={data.byUser} nameOrder={nameOrder} onPickUser={onPickUser} />
        </Tile>
      </section>

      {/* Items */}
      <section aria-labelledby="items" className="space-y-3">
        <SectionTitle id="items">Items</SectionTitle>
        <div className="grid grid-cols-1 gap-4">
          <Tile title="Most requisitioned items" subtitle="By spend">
            <DataTable
              headers={['Item', 'Part #', 'Vendor', 'Lines', 'Units', 'Spend', 'Unit price', 'People', 'Last']}
              numeric={[3, 4, 5, 6, 7]}
              empty="No requisitions in this period."
              rows={data.topParts.map((p) => [
                p.itemId ? (
                  <Link key="i" href={`/inventory/items/${p.itemId}`} className="text-blue-600 hover:underline">
                    {partLabel(p)}
                  </Link>
                ) : (
                  <span key="i">
                    {partLabel(p)}
                    <span className="ml-1.5 rounded bg-gray-100 px-1.5 text-xs text-gray-600">Not in inventory</span>
                  </span>
                ),
                <span key="p" className="font-mono text-xs">{p.part_number || '—'}</span>,
                p.vendor || '—',
                num(p.lines),
                num(p.quantity),
                money(p.spend),
                priceRange(p),
                num(p.requesters),
                formatDateLabel(p.lastDate),
              ])}
            />
          </Tile>
          <Tile
            title="Requisitioned but not in inventory"
            subtitle="Candidates to add as a new item or as an alternative"
          >
            <DataTable
              headers={['Description', 'Part #', 'Vendor', 'Lines', 'Units', 'Spend', '']}
              numeric={[3, 4, 5]}
              empty="Every requisitioned item in this period is in inventory."
              rows={data.notInInventory.map((p) => [
                p.description || '—',
                <span key="p" className="font-mono text-xs">{p.part_number || '—'}</span>,
                p.vendor || '—',
                num(p.lines),
                num(p.quantity),
                money(p.spend),
                <Link
                  key="a"
                  href={`${REQUISITIONS_URL}?filter=unmatched&q=${encodeURIComponent(p.part_number || p.description || '')}`}
                  className="whitespace-nowrap text-xs font-medium text-blue-600 hover:underline"
                >
                  Add to inventory →
                </Link>,
              ])}
            />
          </Tile>
        </div>
      </section>

      {/* Prices */}
      <section aria-labelledby="prices" className="space-y-3">
        <SectionTitle id="prices">Savings &amp; price increases</SectionTitle>
        <p className="text-sm text-gray-600">
          Requisition prices compared with the inventory price of the matched item. Lower prices count as savings straight away;
          higher prices count once someone confirms them as a one-time purchase or a new primary price.
        </p>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Tile title="Net price impact" subtitle={t.netPriceImpact > 0 ? 'Paid more than inventory prices' : t.netPriceImpact < 0 ? 'Paid less than inventory prices' : undefined}>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-600">Savings</span>
                <span className="font-medium tabular-nums text-green-700">−{money(t.savings)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-600">Confirmed increases</span>
                <span className="font-medium tabular-nums text-red-600">+{money(t.increases)}</span>
              </div>
              <div className="flex justify-between border-t border-gray-200 pt-2">
                <span className="font-medium text-gray-900">Net</span>
                <span className="font-semibold tabular-nums text-gray-900">
                  {t.netPriceImpact > 0 ? '+' : t.netPriceImpact < 0 ? '−' : ''}
                  {money(Math.abs(t.netPriceImpact))}
                </span>
              </div>
              {t.pendingCount > 0 && (
                <p className="text-xs text-amber-700">
                  Not included: {money(t.pendingIncreases)} across {t.pendingCount} increase{t.pendingCount !== 1 ? 's' : ''} waiting for
                  confirmation.
                </p>
              )}
            </div>
          </Tile>
          <Tile title="Savings and increases over time" subtitle={GRANULARITY_WORD[g]}>
            {priceBuckets.length ? (
              <HBarChart
                rows={priceBuckets.map((b) => ({ label: formatBucket(b.bucket, g), values: [b.savings, b.increases] }))}
                series={[
                  { name: 'Savings', color: SERIES[2] },
                  { name: 'Increases', color: SERIES[1] },
                ]}
                formatValue={money}
                formatAxis={moneyAxis}
                ariaLabel="Savings and confirmed price increases by period"
              />
            ) : (
              <Empty>No savings or confirmed increases in this period.</Empty>
            )}
          </Tile>
          <Tile title="Price differences" subtitle="Awaiting confirmation first" wide>
            <DataTable
              headers={['Date', 'Item', 'Submitted by', 'Qty', 'Req. price', 'Inventory price', 'Per unit', 'Impact', 'Status']}
              numeric={[3, 4, 5, 6, 7]}
              empty="No price differences in this period."
              rows={data.priceChanges.map((r) => [
                <span key="d" className="whitespace-nowrap">{formatDateLabel(r.date)}</span>,
                <span key="i">
                  {r.itemId ? (
                    <Link href={`/inventory/items/${r.itemId}`} className="text-blue-600 hover:underline">
                      {r.item ?? 'Inventory item'}
                    </Link>
                  ) : (
                    (r.item ?? '—')
                  )}
                  <span className="block text-xs text-gray-500">
                    {[r.variant, r.part_number, r.requisition ? `Req ${r.requisition}` : null].filter(Boolean).join(' · ')}
                  </span>
                </span>,
                displayName({ ...r.submitter, full: r.submitter.key }, nameOrder),
                num(r.quantity),
                money(r.unitPrice),
                money(r.referencePrice),
                <span key="u" className={r.difference < 0 ? 'text-green-700' : 'text-red-600'}>
                  {r.difference > 0 ? '+' : '−'}
                  {money(Math.abs(r.difference))}
                </span>,
                <span key="m" className={cn('font-medium', r.difference < 0 ? 'text-green-700' : 'text-red-600')}>
                  {r.impact > 0 ? '+' : '−'}
                  {money(Math.abs(r.impact))}
                </span>,
                r.status === 'pending' ? (
                  <Link
                    key="s"
                    href={`${REQUISITIONS_URL}?filter=price&q=${encodeURIComponent(r.requisition ?? '')}`}
                    className={cn('whitespace-nowrap rounded px-1.5 text-xs font-medium hover:underline', STATUS_CLS.pending)}
                  >
                    Confirm →
                  </Link>
                ) : (
                  <span key="s" className={cn('whitespace-nowrap rounded px-1.5 text-xs font-medium', STATUS_CLS[r.status])}>
                    {PRICE_STATUS_LABEL[r.status]}
                  </span>
                ),
              ])}
            />
          </Tile>
        </div>
      </section>
    </>
  )
}
