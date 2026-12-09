'use client'

import { useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import type { AnnotatedCycleItem } from '@/lib/inventory/cycleCounts'
import { varianceClass, varianceText } from '@/lib/inventory/cycleCounts'
import type { WeekCount } from '@/lib/inventory/dashboard'
import { cn } from '@/lib/utils'
import { badgeTone, fmtLong, fmtLongWeekdayDate, fmtWeekdayDate, fmtWeekdayTime, shortUser, useClientReady } from '../_dashboard/format'

export type CycleRow = AnnotatedCycleItem & { locations: string[] }

type Row = CycleRow & { done?: boolean }
type Tab = 'due' | 'upcoming' | 'all'

interface DoneEntry {
  id: string
  item_name: string
  change_date: string
  by: string
  before: number | null
  counted: number | null
  variance: number
}

function Pill({ tone, children }: { tone: keyof typeof badgeTone; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', badgeTone[tone])}>{children}</span>
  )
}

function StatusBadge({ row }: { row: Row }) {
  if (row.done) return <Pill tone="good">Counted</Pill>
  switch (row.cycleStatus) {
    case 'never':
      return <Pill tone="critical">Never counted</Pill>
    case 'overdue':
      return <Pill tone="critical">{row.daysOverdue}d overdue</Pill>
    case 'due':
      return <Pill tone="warning">Due today</Pill>
    case 'upcoming':
      return <Pill tone="info">Due in {row.dueInDays}d</Pill>
    default:
      return <Pill tone="neutral">OK · {row.dueInDays}d</Pill>
  }
}

/** Mobile-only label shown before a cell's value (the table header is hidden on phones). */
function CellLabel({ children }: { children: React.ReactNode }) {
  return <span className="mr-2 inline-block w-28 shrink-0 text-xs font-medium uppercase text-gray-400 md:hidden">{children}</span>
}

export default function CycleCountsClient({
  items,
  weekCounts,
  weekStart,
  upcomingWindowDays,
  error,
}: {
  items: CycleRow[]
  weekCounts: WeekCount[]
  weekStart: string
  upcomingWindowDays: number
  error: string | null
}) {
  const local = useClientReady()
  const [rows, setRows] = useState<Row[]>(items)
  const [tab, setTab] = useState<Tab>('due')
  const [query, setQuery] = useState('')
  const [location, setLocation] = useState('')
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [invalid, setInvalid] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState<Record<string, boolean>>({})
  const [countedIds, setCountedIds] = useState<Set<string>>(() => new Set(weekCounts.map((r) => r.item_id).filter((x): x is string => !!x)))
  const [done, setDone] = useState<DoneEntry[]>(() =>
    weekCounts.map((r) => ({
      id: r.id,
      item_name: r.item_name,
      change_date: r.change_date,
      by: shortUser(r.user_id) || '—',
      before: r.previous_quantity,
      counted: r.new_quantity,
      variance: Number(r.quantity_change) || 0,
    })),
  )
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({})

  const locations = useMemo(() => [...new Set(items.flatMap((i) => i.locations))].sort((a, b) => a.localeCompare(b)), [items])

  const stats = useMemo(() => {
    const due = rows.filter((r) => r.isDue).length
    return {
      due,
      never: rows.filter((r) => !r.done && r.cycleStatus === 'never').length,
      overdue: rows.filter((r) => !r.done && r.cycleStatus === 'overdue').length,
      upcoming: rows.filter((r) => r.cycleStatus === 'upcoming').length,
      total: rows.length,
    }
  }, [rows])
  const tabCounts: Record<Tab, number> = { due: stats.due, upcoming: stats.upcoming, all: stats.total }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter((row) => {
      let show: boolean
      if (row.done) show = tab !== 'upcoming'
      else if (tab === 'due') show = row.isDue
      else if (tab === 'upcoming') show = row.cycleStatus === 'upcoming'
      else show = true
      if (show && q) show = [row.item, row.brand, row.catalog, row.vendor].filter(Boolean).join(' ').toLowerCase().includes(q)
      if (show && location) show = row.locations.includes(location)
      return show
    })
  }, [rows, tab, query, location])

  async function saveCount(row: Row) {
    const raw = inputs[row.id] ?? ''
    const qty = Number(raw)
    if (raw === '' || !Number.isInteger(qty) || qty < 0) {
      setInvalid((v) => ({ ...v, [row.id]: true }))
      inputRefs.current[row.id]?.focus()
      return
    }

    const before = Number(row.current_quantity)
    setSaving((s) => ({ ...s, [row.id]: true }))
    try {
      const nowIso = new Date().toISOString()
      const res = await fetch('/api/inventory/cycle-counts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: row.id, newQuantity: qty, date: nowIso, source: 'cycle-counts' }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.message || 'Unknown error')
      }

      setRows((rs) =>
        rs.map((r) =>
          r.id === row.id
            ? {
                ...r,
                done: true,
                isDue: false,
                cycleStatus: 'ok',
                current_quantity: qty,
                last_cycle_count: nowIso,
                daysSinceCount: 0,
                dueInDays: r.cycle_count_interval,
                daysOverdue: 0,
              }
            : r,
        ),
      )
      setInputs((v) => ({ ...v, [row.id]: '' }))
      setDone((d) => [
        { id: `local-${row.id}-${nowIso}`, item_name: row.item, change_date: nowIso, by: 'You', before, counted: qty, variance: qty - before },
        ...d,
      ])
      setCountedIds((ids) => new Set(ids).add(row.id))

      // Move focus to the next visible, not-yet-counted row to keep counting quickly
      const idx = visible.findIndex((r) => r.id === row.id)
      const next = visible.slice(idx + 1).find((r) => !r.done)
      if (next) setTimeout(() => inputRefs.current[next.id]?.focus(), 0)
    } catch (e) {
      alert('Failed to save count: ' + (e instanceof Error ? e.message : 'Unknown error'))
    } finally {
      setSaving((s) => ({ ...s, [row.id]: false }))
    }
  }

  const coverage = stats.total ? Math.round(((stats.total - stats.due) / stats.total) * 100) : 100

  return (
    <div className="space-y-6">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Cycle count summary">
        {[
          { label: 'Due now', value: stats.due, sub: `${stats.overdue} overdue · ${stats.never} never counted` },
          { label: 'Coming up', value: stats.upcoming, sub: `due in the next ${upcomingWindowDays} days` },
          { label: 'Counted this week', value: countedIds.size, sub: `since ${fmtWeekdayDate(weekStart, local)}` },
          { label: 'Up to date', value: `${coverage}%`, sub: `of ${stats.total} active items` },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <span className="text-xs font-medium uppercase tracking-wide text-gray-500">{k.label}</span>
            <p className="mt-1 text-3xl font-bold tabular-nums text-gray-900">{k.value}</p>
            <span className="text-xs text-gray-500">{k.sub}</span>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-gray-200 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="inline-flex self-start rounded-lg border border-gray-200 bg-gray-50 p-0.5" role="tablist" aria-label="Which items">
            {(
              [
                ['due', 'Due'],
                ['upcoming', 'Coming up'],
                ['all', 'All items'],
              ] as [Tab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                  tab === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800',
                )}
              >
                {label} <span className="ml-1 rounded-full bg-gray-200 px-1.5 text-xs tabular-nums text-gray-700">{tabCounts[key]}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative sm:w-72">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search item, brand, catalog…"
                aria-label="Search items"
                className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            {locations.length > 0 && (
              <select
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                aria-label="Filter by location"
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="">All locations</option>
                {locations.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="hidden border-b border-gray-200 bg-gray-50 text-left text-xs uppercase text-gray-500 md:table-header-group">
              <tr>
                <th className="px-4 py-2.5 font-medium">Item</th>
                <th className="px-4 py-2.5 font-medium">Location</th>
                <th className="px-4 py-2.5 font-medium">Last counted</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 text-right font-medium">System qty</th>
                <th className="px-4 py-2.5 font-medium">Counted qty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.map((row) => {
                const value = inputs[row.id] ?? ''
                const variance = value !== '' && Number.isFinite(Number(value)) ? Number(value) - Number(row.current_quantity) : null
                return (
                  <tr key={row.id} className={cn('block px-4 py-3 md:table-row md:p-0', row.done && 'bg-green-50/50')}>
                    <td className="block md:table-cell md:px-4 md:py-2.5">
                      <p className="font-medium text-gray-900">{row.item}</p>
                      <p className="text-xs text-gray-500">{[row.brand, row.catalog].filter(Boolean).join(' · ') || '—'}</p>
                    </td>
                    <td className="flex items-center pt-1 text-gray-700 md:table-cell md:px-4 md:py-2.5">
                      <CellLabel>Location</CellLabel>
                      {row.locations.join(', ') || '—'}
                    </td>
                    <td className="flex items-center pt-1 md:table-cell md:px-4 md:py-2.5">
                      <CellLabel>Last counted</CellLabel>
                      <div>
                        <p className="text-gray-700">{row.done ? 'Today' : row.last_cycle_count ? fmtLong(row.last_cycle_count, local) : 'Never'}</p>
                        <p className="text-xs text-gray-500">every {row.cycle_count_interval} days</p>
                      </div>
                    </td>
                    <td className="flex items-center pt-1 md:table-cell md:px-4 md:py-2.5">
                      <CellLabel>Status</CellLabel>
                      <StatusBadge row={row} />
                    </td>
                    <td className="flex items-center pt-1 tabular-nums text-gray-900 md:table-cell md:px-4 md:py-2.5 md:text-right">
                      <CellLabel>System qty</CellLabel>
                      {row.current_quantity}
                    </td>
                    <td className="block pt-2 md:table-cell md:px-4 md:py-2.5">
                      <form
                        className="flex items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault()
                          saveCount(row)
                        }}
                      >
                        <input
                          ref={(el) => {
                            inputRefs.current[row.id] = el
                          }}
                          type="number"
                          min={0}
                          step={1}
                          inputMode="numeric"
                          placeholder={row.done ? String(row.current_quantity) : 'Qty'}
                          aria-label={`Counted quantity for ${row.item}`}
                          value={value}
                          onChange={(e) => {
                            setInputs((v) => ({ ...v, [row.id]: e.target.value }))
                            setInvalid((v) => ({ ...v, [row.id]: false }))
                          }}
                          className={cn(
                            'w-24 rounded-lg border px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500',
                            invalid[row.id] ? 'border-red-500 ring-1 ring-red-300' : 'border-gray-300 focus:border-blue-500',
                          )}
                        />
                        <span className={cn('w-12 text-xs font-medium tabular-nums', variance !== null && varianceClass(variance))} aria-live="polite">
                          {variance !== null ? varianceText(variance) : ''}
                        </span>
                        <Button type="submit" size="sm" loading={!!saving[row.id]}>
                          {saving[row.id] ? 'Saving…' : 'Save'}
                        </Button>
                      </form>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {visible.length === 0 && <p className="py-10 text-center text-sm text-gray-500">No items match.</p>}
        </div>
      </section>

      <section id="done" className="scroll-mt-4 rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-4 py-3">
          <h2 className="text-base font-semibold text-gray-900">Completed this week</h2>
          <p className="text-sm text-gray-500">Every count recorded since {fmtLongWeekdayDate(weekStart, local)}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="hidden border-b border-gray-200 bg-gray-50 text-left text-xs uppercase text-gray-500 md:table-header-group">
              <tr>
                <th className="px-4 py-2.5 font-medium">Item</th>
                <th className="px-4 py-2.5 font-medium">When</th>
                <th className="px-4 py-2.5 font-medium">By</th>
                <th className="px-4 py-2.5 text-right font-medium">Before</th>
                <th className="px-4 py-2.5 text-right font-medium">Counted</th>
                <th className="px-4 py-2.5 text-right font-medium">Variance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {done.map((r) => (
                <tr key={r.id} className="block px-4 py-3 md:table-row md:p-0">
                  <td className="block font-medium text-gray-900 md:table-cell md:px-4 md:py-2.5">{r.item_name}</td>
                  <td className="flex md:table-cell md:px-4 md:py-2.5">
                    <CellLabel>When</CellLabel>
                    {fmtWeekdayTime(r.change_date, local)}
                  </td>
                  <td className="flex md:table-cell md:px-4 md:py-2.5">
                    <CellLabel>By</CellLabel>
                    {r.by}
                  </td>
                  <td className="flex tabular-nums md:table-cell md:px-4 md:py-2.5 md:text-right">
                    <CellLabel>Before</CellLabel>
                    {r.before ?? '—'}
                  </td>
                  <td className="flex tabular-nums md:table-cell md:px-4 md:py-2.5 md:text-right">
                    <CellLabel>Counted</CellLabel>
                    {r.counted ?? '—'}
                  </td>
                  <td className="flex tabular-nums md:table-cell md:px-4 md:py-2.5 md:text-right">
                    <CellLabel>Variance</CellLabel>
                    <span className={cn('font-medium', varianceClass(r.variance))}>{varianceText(r.variance)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {done.length === 0 && <p className="py-8 text-center text-sm text-gray-500">No counts recorded yet this week.</p>}
        </div>
      </section>
    </div>
  )
}
