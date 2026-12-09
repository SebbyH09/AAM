'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, History, RotateCcw, Search } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { cn, formatCurrency } from '@/lib/utils'
import {
  CHANGE_TYPES,
  CHANGE_TYPE_COLORS,
  HISTORY_PAGE_SIZES,
  changeTypeLabel,
  type HistorySortColumn,
} from '@/lib/inventory/history'
import type { InvChangeType, InvHistory } from '@/types/inventory'

interface Props {
  items: { id: string; item: string }[]
  users: string[]
  loadError: string | null
  initial: { itemId: string; changeType: string; user: string; search: string }
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function defaultRange() {
  const end = new Date()
  const start = new Date()
  start.setDate(start.getDate() - 30)
  return { start: toIsoDate(start), end: toIsoDate(end) }
}

/** Local YYYY-MM-DD → ISO timestamp of local midnight (plus `addDays`). */
function localDayToIso(day: string, addDays = 0): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d + addDays).toISOString()
}

function formatWhen(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function fmtQty(v: number | null | undefined): string {
  return v === null || v === undefined ? '—' : Number(v).toLocaleString()
}

function QtyChange({ value }: { value: number | null }) {
  if (value === null || value === undefined) return <span className="text-gray-400">—</span>
  const n = Number(value)
  return (
    <span
      className={cn(
        'font-semibold tabular-nums',
        n > 0 ? 'text-green-700' : n < 0 ? 'text-red-600' : 'text-gray-500',
      )}
    >
      {n > 0 ? '+' : ''}
      {n.toLocaleString()}
    </span>
  )
}

function TypeBadge({ type }: { type: string }) {
  return (
    <Badge className={CHANGE_TYPE_COLORS[type as InvChangeType] ?? 'bg-gray-100 text-gray-700'}>
      {changeTypeLabel(type)}
    </Badge>
  )
}

const selectClass =
  'block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500'

export default function HistoryClient({ items, users, loadError, initial }: Props) {
  const [range, setRange] = useState(defaultRange)
  const [itemId, setItemId] = useState(initial.itemId || 'all')
  const [changeType, setChangeType] = useState(initial.changeType || 'all')
  const [user, setUser] = useState(initial.user || 'all')
  const [searchInput, setSearchInput] = useState(initial.search)
  const [search, setSearch] = useState(initial.search)
  const [sort, setSort] = useState<{ column: HistorySortColumn; order: 'asc' | 'desc' }>({
    column: 'change_date',
    order: 'desc',
  })
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(50)

  const [rows, setRows] = useState<InvHistory[]>([])
  const [count, setCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)

  // Debounce the free-text search
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [searchInput])

  const load = useCallback(async () => {
    controller.current?.abort()
    const ac = new AbortController()
    controller.current = ac
    setLoading(true)
    setError(null)
    const params = new URLSearchParams({
      sortBy: sort.column,
      sortOrder: sort.order,
      page: String(page),
      pageSize: String(pageSize),
    })
    const from = localDayToIso(range.start)
    const to = localDayToIso(range.end, 1)
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    if (itemId !== 'all') params.set('itemId', itemId)
    if (changeType !== 'all') params.set('changeType', changeType)
    if (user !== 'all') params.set('user', user)
    if (search) params.set('search', search)
    try {
      const res = await fetch(`/api/inventory/history?${params}`, { signal: ac.signal })
      const result = await res.json()
      if (!res.ok || !result.success) throw new Error(result.error || 'Failed to load history data')
      setRows(result.data)
      setCount(result.count)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      console.error('Error loading history data:', err)
      setError('Error loading data. Please try again later.')
      setRows([])
      setCount(0)
    } finally {
      if (controller.current === ac) setLoading(false)
    }
  }, [range, itemId, changeType, user, search, sort, page, pageSize])

  useEffect(() => {
    load()
    return () => controller.current?.abort()
  }, [load])

  function changeFilter<T>(setter: (v: T) => void) {
    return (v: T) => {
      setter(v)
      setPage(1)
    }
  }

  function handleSort(column: HistorySortColumn) {
    setSort((s) => (s.column === column ? { column, order: s.order === 'asc' ? 'desc' : 'asc' } : { column, order: 'desc' }))
    setPage(1)
  }

  function resetFilters() {
    setRange(defaultRange())
    setItemId('all')
    setChangeType('all')
    setUser('all')
    setSearchInput('')
    setSearch('')
    setSort({ column: 'change_date', order: 'desc' })
    setPage(1)
  }

  const totalPages = Math.max(1, Math.ceil(count / pageSize))
  const firstRow = count === 0 ? 0 : (page - 1) * pageSize + 1
  const lastRow = Math.min(count, page * pageSize)

  const sortHeader = (column: HistorySortColumn, label: string, className?: string) => {
    const active = sort.column === column
    return (
      <th key={column} className={cn('px-4 py-3 text-left font-medium', className)} aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => handleSort(column)} className="inline-flex items-center gap-1 hover:text-gray-900">
          {label}
          {active ? (
            sort.order === 'asc' ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 opacity-0" />
          )}
        </button>
      </th>
    )
  }

  const itemLink = (r: InvHistory) =>
    r.item_id ? (
      <Link href={`/inventory/items/${r.item_id}`} className="font-medium text-blue-600 hover:underline">
        {r.item_name}
      </Link>
    ) : (
      <span className="font-medium text-gray-900">{r.item_name}</span>
    )

  return (
    <div className="space-y-4">
      {loadError && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{loadError}</div>}

      {/* Filters */}
      <Card className="p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <label className="space-y-1 text-sm">
            <span className="block font-medium text-gray-700">Start date</span>
            <input
              type="date"
              value={range.start}
              max={range.end || undefined}
              onChange={(e) => changeFilter(setRange)({ ...range, start: e.target.value })}
              className={selectClass}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="block font-medium text-gray-700">End date</span>
            <input
              type="date"
              value={range.end}
              min={range.start || undefined}
              onChange={(e) => changeFilter(setRange)({ ...range, end: e.target.value })}
              className={selectClass}
            />
          </label>
          <label className="col-span-2 space-y-1 text-sm md:col-span-1">
            <span className="block font-medium text-gray-700">Item</span>
            <select value={itemId} onChange={(e) => changeFilter(setItemId)(e.target.value)} className={selectClass}>
              <option value="all">All items</option>
              <option value="deleted">Deleted items</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.item}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="block font-medium text-gray-700">Change type</span>
            <select value={changeType} onChange={(e) => changeFilter(setChangeType)(e.target.value)} className={selectClass}>
              <option value="all">All types</option>
              {CHANGE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {changeTypeLabel(t)}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="block font-medium text-gray-700">User</span>
            <select value={user} onChange={(e) => changeFilter(setUser)(e.target.value)} className={selectClass}>
              <option value="all">All users</option>
              {users.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
              <option value="__none__">Not recorded</option>
            </select>
          </label>
          <label className="col-span-2 space-y-1 text-sm md:col-span-1">
            <span className="block font-medium text-gray-700">Search</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                placeholder="Item, notes or user…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className={cn(selectClass, 'pl-9')}
              />
            </span>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-gray-500">
          <span aria-live="polite">
            {loading ? 'Loading…' : `${count.toLocaleString()} record${count === 1 ? '' : 's'}`}
          </span>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset filters
          </button>
        </div>
      </Card>

      {/* Results */}
      <Card className={cn('overflow-hidden transition-opacity', loading && rows.length > 0 && 'opacity-60')}>
        {error ? (
          <p className="px-4 py-12 text-center text-sm text-red-600">{error}</p>
        ) : !loading && rows.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-14 text-center">
            <History className="mb-3 h-10 w-10 text-gray-300" />
            <p className="text-sm font-medium text-gray-700">No history records found for the selected filters.</p>
            <p className="mt-1 text-sm text-gray-500">History tracking records changes from the point it was enabled.</p>
          </div>
        ) : loading && rows.length === 0 ? (
          <p className="px-4 py-12 text-center text-sm text-gray-500">Loading history data…</p>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-gray-600">
                  <tr>
                    {sortHeader('change_date', 'Date')}
                    {sortHeader('item_name', 'Item')}
                    {sortHeader('change_type', 'Change type')}
                    <th className="px-4 py-3 text-right font-medium">Previous</th>
                    <th className="px-4 py-3 text-right font-medium">New</th>
                    {sortHeader('quantity_change', 'Change', 'text-right')}
                    <th className="px-4 py-3 text-right font-medium">Cost</th>
                    {sortHeader('user_id', 'User')}
                    <th className="px-4 py-3 text-left font-medium">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {rows.map((r) => (
                    <tr key={r.id} className="align-top hover:bg-gray-50">
                      <td className="whitespace-nowrap px-4 py-2.5 text-gray-600">{formatWhen(r.change_date)}</td>
                      <td className="px-4 py-2.5">{itemLink(r)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <TypeBadge type={r.change_type} />
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-gray-600">{fmtQty(r.previous_quantity)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-gray-600">{fmtQty(r.new_quantity)}</td>
                      <td className="px-4 py-2.5 text-right">
                        <QtyChange value={r.quantity_change} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-gray-600">
                        {r.total_cost ? formatCurrency(Number(r.total_cost)) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-gray-600">{r.user_id || '—'}</td>
                      <td className="max-w-xs px-4 py-2.5 text-gray-600">
                        <span className="line-clamp-3 break-words">{r.notes || '—'}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <ul className="divide-y divide-gray-100 md:hidden">
              {rows.map((r) => (
                <li key={r.id} className="space-y-1.5 px-4 py-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">{itemLink(r)}</div>
                    <QtyChange value={r.quantity_change} />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                    <TypeBadge type={r.change_type} />
                    <span>{formatWhen(r.change_date)}</span>
                    {r.user_id && <span>· {r.user_id}</span>}
                  </div>
                  {(r.previous_quantity != null || r.new_quantity != null) && (
                    <p className="text-xs text-gray-500">
                      Qty {fmtQty(r.previous_quantity)} → {fmtQty(r.new_quantity)}
                      {r.total_cost ? ` · ${formatCurrency(Number(r.total_cost))}` : ''}
                    </p>
                  )}
                  {r.notes && <p className="break-words text-xs text-gray-600">{r.notes}</p>}
                </li>
              ))}
            </ul>
          </>
        )}

        {/* Pagination */}
        {count > 0 && (
          <div className="flex flex-col gap-3 border-t border-gray-200 px-4 py-3 text-sm text-gray-600 sm:flex-row sm:items-center sm:justify-between">
            <span>
              Showing {firstRow.toLocaleString()}–{lastRow.toLocaleString()} of {count.toLocaleString()}
            </span>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2">
                <span className="hidden sm:inline">Rows</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value))
                    setPage(1)
                  }}
                  className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm"
                  aria-label="Rows per page"
                >
                  {HISTORY_PAGE_SIZES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-gray-300 p-1.5 hover:bg-gray-50 disabled:opacity-40"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-2 tabular-nums">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-lg border border-gray-300 p-1.5 hover:bg-gray-50 disabled:opacity-40"
                  aria-label="Next page"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
