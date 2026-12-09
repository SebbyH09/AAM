'use client'

import { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, ArrowDown, ArrowUp, ChevronsUpDown, FileSpreadsheet, Package, Plus, Search } from 'lucide-react'
import type { InvCategory, InvItem } from '@/types/inventory'
import Header from '@/components/layout/Header'
import { Button } from '@/components/ui/Button'
import ItemFormModal, { type ItemDefaults } from '@/components/inventory/items/ItemFormModal'
import ItemViewModal from '@/components/inventory/items/ItemViewModal'
import CartButtons from '@/components/inventory/items/CartButtons'
import QuoteTags from '@/components/inventory/items/QuoteTags'
import Toast, { type ToastMessage } from '@/components/inventory/items/Toast'
import { createRankedFuzzyFilter } from '@/lib/inventory/fuzzySearch'
import {
  cycleCountState,
  daysBetween,
  itemLocations,
  listStockState,
  resolveStored,
} from '@/lib/inventory/itemsShared'
import { cn } from '@/lib/utils'

interface ItemsClientProps {
  items: InvItem[]
  openOrderCounts: Record<string, number>
  categories: InvCategory[]
  locationNames: string[]
  unlinkedLocationCount: number
  defaults: ItemDefaults
  now: string
  error: string | null
}

type StockFilter = '' | 'low' | 'out' | 'ok' | 'inactive'
type SortKey =
  | 'item' | 'brand' | 'vendor' | 'catalog' | 'current' | 'min' | 'max' | 'stored' | 'stocked'
  | 'type' | 'cost' | 'quote' | 'daysSinceUse' | 'openOrders' | 'lastCycleCount' | 'status'

interface Row {
  item: InvItem
  stored: string[]
  stocked: string[]
  locations: string[]
  daysSinceUse: number | null
  openOrders: number
  cycleState: ReturnType<typeof cycleCountState>
  stock: ReturnType<typeof listStockState>
  active: boolean
}

const STOCK_FILTERS: { value: StockFilter; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'low', label: 'Low Stock' },
  { value: 'out', label: 'Out Of Stock' },
  { value: 'ok', label: 'In Stock' },
  { value: 'inactive', label: 'Inactive' },
]

const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: 'item', label: 'Item', className: 'min-w-[12rem]' },
  { key: 'brand', label: 'Brand' },
  { key: 'vendor', label: 'Vendor' },
  { key: 'catalog', label: 'Catalog #' },
  { key: 'current', label: 'Current Qty' },
  { key: 'min', label: 'Min Qty' },
  { key: 'max', label: 'Max Qty' },
  { key: 'stored', label: 'Stored' },
  { key: 'stocked', label: 'Stocked In' },
  { key: 'type', label: 'Type' },
  { key: 'cost', label: 'Cost per Unit' },
  { key: 'quote', label: 'Quote' },
  { key: 'daysSinceUse', label: 'Days Since Last Use' },
  { key: 'openOrders', label: 'Open Orders' },
  { key: 'lastCycleCount', label: 'Last Cycle Count' },
  { key: 'status', label: 'Status' },
]

function sortValue(row: Row, key: SortKey): string | number {
  const it = row.item
  switch (key) {
    case 'item': return it.item || ''
    case 'brand': return it.brand || ''
    case 'vendor': return it.vendor || ''
    case 'catalog': return it.catalog || ''
    case 'current': return Number(it.current_quantity) || 0
    case 'min': return Number(it.minimum_quantity) || 0
    case 'max': return Number(it.maximum_quantity) || 0
    case 'stored': return row.stored.join(', ')
    case 'stocked': return row.stocked.join(', ')
    case 'type': return it.type || ''
    case 'cost': return Number(it.cost) || 0
    case 'quote': {
      const price = it.active_quote?.quote_id ? it.active_quote.quoted_price : it.active_prepaid?.prepaid_id ? it.active_prepaid.unit_price : null
      return price == null ? -1 : Number(price)
    }
    // Never used sorts last ascending
    case 'daysSinceUse': return row.daysSinceUse == null ? Number.MAX_SAFE_INTEGER : row.daysSinceUse
    case 'openOrders': return row.openOrders
    // Never counted sorts first ascending
    case 'lastCycleCount': return it.last_cycle_count ? new Date(it.last_cycle_count).getTime() : 0
    case 'status': return row.active ? 'Active' : 'Inactive'
  }
}

function compare(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), undefined, { numeric: true })
}

function searchText(it: InvItem, stored: string[], stocked: string[]): string {
  return [
    it.item, it.brand, it.vendor, it.catalog, ...stored, ...stocked, it.type,
    it.active_quote?.quote_id ? it.active_quote.quote_number : null,
    it.active_prepaid?.prepaid_id ? it.active_prepaid.reference_number : null,
    ...(it.alternate_items || []).flatMap((a) => [a.brand, a.vendor, a.catalog_number]),
    it.is_active !== false ? 'Active' : 'Inactive',
  ]
    .filter(Boolean)
    .join(' ')
}

export default function ItemsClient({
  items,
  openOrderCounts,
  categories,
  locationNames,
  unlinkedLocationCount,
  defaults,
  now: nowIso,
  error,
}: ItemsClientProps) {
  const router = useRouter()
  const now = useMemo(() => new Date(nowIso).getTime(), [nowIso])
  const [search, setSearch] = useState('')
  const [stockFilter, setStockFilter] = useState<StockFilter>('')
  const [category, setCategory] = useState('')
  const [location, setLocation] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<InvItem | null>(null)
  const [viewing, setViewing] = useState<InvItem | null>(null)
  const [toast, setToast] = useState<ToastMessage | null>(null)

  const showToast = useCallback((text: string, type: 'success' | 'error' = 'success') => {
    setToast({ id: Date.now(), text, type })
  }, [])
  const clearToast = useCallback(() => setToast(null), [])

  const rows = useMemo<Row[]>(
    () =>
      items.map((item) => {
        const stored = resolveStored(item)
        const stocked = item.stocked_in_locations || []
        return {
          item,
          stored,
          stocked,
          locations: itemLocations(item),
          daysSinceUse: daysBetween(item.last_used_date, now),
          openOrders: openOrderCounts[item.id] || 0,
          cycleState: cycleCountState(item, now),
          stock: listStockState(item),
          active: item.is_active !== false,
        }
      }),
    [items, openOrderCounts, now],
  )

  const matcher = useMemo(
    () => createRankedFuzzyFilter(rows.map((r) => ({ key: r.item.id, text: searchText(r.item, r.stored, r.stocked) }))),
    [rows],
  )

  const allLocations = useMemo(() => {
    const set = new Set<string>()
    rows.forEach((r) => r.locations.forEach((l) => set.add(l)))
    return Array.from(set).sort()
  }, [rows])

  const visible = useMemo(() => {
    const ranked = matcher(search)
    let list = rows.filter((r) => {
      if (ranked && !ranked.set.has(r.item.id)) return false
      if (category && (r.item.type || '').trim() !== category) return false
      if (location && !r.locations.includes(location)) return false
      // Inactive items only show under the Inactive filter
      if (stockFilter === 'inactive') return !r.active
      if (!r.active) return false
      if (stockFilter === 'out') return r.stock === 'out'
      if (stockFilter === 'low') return r.stock === 'low'
      if (stockFilter === 'ok') return (Number(r.item.current_quantity) || 0) >= (Number(r.item.minimum_quantity) || 0)
      return true
    })
    if (ranked) {
      // Best matches first while searching
      const pos = new Map(ranked.order.map((id, i) => [id, i]))
      list = [...list].sort((a, b) => (pos.get(a.item.id) ?? 0) - (pos.get(b.item.id) ?? 0))
    } else if (sort) {
      const dir = sort.dir === 'asc' ? 1 : -1
      list = [...list].sort((a, b) => dir * compare(sortValue(a, sort.key), sortValue(b, sort.key)))
    }
    return list
  }, [rows, matcher, search, category, location, stockFilter, sort])

  function toggleSort(key: SortKey) {
    setSort((prev) => ({ key, dir: prev?.key === key && prev.dir === 'asc' ? 'desc' : 'asc' }))
  }

  function afterWrite(message: string) {
    setAdding(false)
    setEditing(null)
    setViewing(null)
    showToast(message)
    router.refresh()
  }

  function openRow(e: React.MouseEvent, item: InvItem) {
    const target = e.target as HTMLElement
    if (target.closest('button, a, input, select')) return
    setViewing(item)
  }

  const pill = (activeState: boolean) =>
    cn(
      'whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
      activeState ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50',
    )

  return (
    <div>
      <Header
        title="Inventory Items"
        subtitle="Manage consumable inventory stock"
        actions={
          <div className="flex items-center gap-2">
            <Link
              href="/inventory/upload"
              className="hidden items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 sm:inline-flex"
            >
              <FileSpreadsheet className="h-4 w-4" /> Upload
            </Link>
            <Button onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" /> <span className="hidden sm:inline">Add Item</span>
            </Button>
          </div>
        }
      />

      <div className="space-y-4 p-4 sm:p-6">
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

        {unlinkedLocationCount > 0 && (
          <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>
                {unlinkedLocationCount} item{unlinkedLocationCount !== 1 ? 's' : ''}
              </strong>{' '}
              in the Locations directory {unlinkedLocationCount !== 1 ? 'are' : 'is'} not yet added to inventory.{' '}
              <Link href="/inventory/locations" className="font-semibold underline">
                View on Locations page →
              </Link>
            </span>
          </div>
        )}

        {/* Search + stock status */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder="Search items, SKU, vendor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-10 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {STOCK_FILTERS.map((f) => (
              <button key={f.value} type="button" onClick={() => setStockFilter(f.value)} className={pill(stockFilter === f.value)}>
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {/* Category pills + location */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button type="button" onClick={() => setCategory('')} className={pill(category === '')}>
              All
            </button>
            {categories.map((c) => (
              <button key={c.value} type="button" onClick={() => setCategory(c.value)} className={pill(category === c.value)}>
                {c.name}
              </button>
            ))}
          </div>
          {allLocations.length > 0 && (
            <select
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Filter by location"
            >
              <option value="">All locations</option>
              {allLocations.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          )}
        </div>

        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white py-16 text-center">
            <Package className="mb-3 h-12 w-12 text-gray-300" />
            <h3 className="text-sm font-semibold text-gray-700">No items found</h3>
            <p className="mt-1 text-sm text-gray-500">Add your first inventory item to get started</p>
            <Button className="mt-4" onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" /> Add Item
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 bg-white py-12 text-center text-sm text-gray-500">
            No items match your search or filters.
          </div>
        ) : (
          <>
            <p className="text-xs text-gray-500">
              Showing {visible.length} of {items.length} item{items.length !== 1 ? 's' : ''}
            </p>

            {/* Mobile cards */}
            <div className="space-y-3 md:hidden">
              {visible.map((r) => (
                <div
                  key={r.item.id}
                  onClick={(e) => openRow(e, r.item)}
                  className={cn('rounded-xl border border-gray-200 bg-white p-4 shadow-sm', !r.active && 'opacity-60')}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900">{r.item.item}</p>
                      <p className="truncate text-xs text-gray-500">
                        {[r.item.brand, r.item.vendor, r.item.catalog ? `Cat# ${r.item.catalog}` : null].filter(Boolean).join(' · ') || '—'}
                      </p>
                    </div>
                    <QtyBadge row={r} />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                    <span>Min {Number(r.item.minimum_quantity) || 0} · Max {Number(r.item.maximum_quantity) || 0}</span>
                    {r.stored.length > 0 && <span>Stored: {r.stored.join(', ')}</span>}
                    {r.stocked.length > 0 && <span>Stocked: {r.stocked.join(', ')}</span>}
                    {r.openOrders > 0 && <span className="font-medium text-blue-700">{r.openOrders} on order</span>}
                    {!r.active && <span className="font-medium">Inactive</span>}
                  </div>
                  {(r.item.active_quote?.quote_id || r.item.active_prepaid?.prepaid_id) && (
                    <QuoteTags item={r.item} now={now} className="mt-2 flex-row flex-wrap" />
                  )}
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <CartButtons item={r.item} compact onAdded={showToast} />
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditing(r.item)}>
                        Edit
                      </Button>
                      <Link
                        href={`/inventory/items/${r.item.id}`}
                        className="inline-flex items-center rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                      >
                        Details
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm md:block">
              <div className="max-h-[calc(100vh-16rem)] overflow-auto">
                <table className="min-w-full divide-y divide-gray-200 text-sm">
                  <thead className="sticky top-0 z-10 bg-gray-50">
                    <tr>
                      <th className="px-3 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">#</th>
                      {COLUMNS.map((c) => {
                        const activeSort = sort?.key === c.key && !search.trim()
                        return (
                          <th
                            key={c.key}
                            onClick={() => toggleSort(c.key)}
                            className={cn(
                              'cursor-pointer select-none whitespace-nowrap px-3 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500 hover:text-gray-900',
                              c.className,
                            )}
                          >
                            <span className="inline-flex items-center gap-1">
                              {c.label}
                              {activeSort ? (
                                sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />
                              ) : (
                                <ChevronsUpDown className="h-3 w-3 opacity-30" />
                              )}
                            </span>
                          </th>
                        )
                      })}
                      <th className="px-3 py-3 text-left text-xs font-medium uppercase tracking-wider text-gray-500">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {visible.map((r, index) => (
                      <tr
                        key={r.item.id}
                        onClick={(e) => openRow(e, r.item)}
                        className={cn('cursor-pointer transition-colors hover:bg-blue-50', !r.active && 'bg-gray-50 text-gray-400')}
                      >
                        <td className="px-3 py-2 text-gray-400">{index + 1}</td>
                        <td className="px-3 py-2 font-medium text-gray-900">{r.item.item}</td>
                        <td className="px-3 py-2 text-gray-600">{r.item.brand}</td>
                        <td className="px-3 py-2 text-gray-600">{r.item.vendor}</td>
                        <td className="px-3 py-2 text-gray-600">{r.item.catalog}</td>
                        <td
                          className={cn(
                            'px-3 py-2 text-center font-medium',
                            r.stock === 'out' && 'bg-red-200 text-red-900',
                            r.stock === 'low' && 'bg-red-50 text-red-700',
                          )}
                        >
                          {Number(r.item.current_quantity) || 0}
                        </td>
                        <td className="px-3 py-2 text-center text-gray-600">{Number(r.item.minimum_quantity) || 0}</td>
                        <td className="px-3 py-2 text-center text-gray-600">{Number(r.item.maximum_quantity) || 0}</td>
                        <td className="px-3 py-2 text-gray-600">{r.stored.join(', ')}</td>
                        <td className="px-3 py-2 text-gray-600">{r.stocked.join(', ')}</td>
                        <td className="px-3 py-2 text-gray-600">{r.item.type || ''}</td>
                        <td className="px-3 py-2 text-gray-600">${(Number(r.item.cost) || 0).toFixed(2)}</td>
                        <td className="px-3 py-2">
                          <QuoteTags item={r.item} now={now} />
                        </td>
                        <td
                          className={cn(
                            'px-3 py-2 text-center',
                            r.daysSinceUse == null && 'italic text-gray-400',
                            r.daysSinceUse != null && r.daysSinceUse > 180 && 'font-medium text-red-600',
                            r.daysSinceUse != null && r.daysSinceUse > 90 && r.daysSinceUse <= 180 && 'text-amber-600',
                          )}
                        >
                          {r.daysSinceUse == null ? 'Never' : r.daysSinceUse}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {r.openOrders > 0 ? (
                            <span className="inline-flex min-w-6 justify-center rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">
                              {r.openOrders}
                            </span>
                          ) : (
                            <span className="text-gray-400">0</span>
                          )}
                        </td>
                        <td
                          className={cn(
                            'whitespace-nowrap px-3 py-2',
                            r.cycleState === 'overdue' && 'bg-red-50 text-red-700',
                            r.cycleState === 'due' && 'bg-orange-50 font-medium text-orange-700',
                            r.cycleState === 'warning' && 'bg-amber-50 text-amber-700',
                          )}
                        >
                          {r.item.last_cycle_count ? new Date(r.item.last_cycle_count).toLocaleDateString() : 'Never'}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={cn(
                              'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                              r.active ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600',
                            )}
                          >
                            {r.active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <CartButtons item={r.item} compact onAdded={showToast} />
                            <button
                              type="button"
                              onClick={() => setEditing(r.item)}
                              className="rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                              Edit
                            </button>
                            <Link
                              href={`/inventory/items/${r.item.id}`}
                              className="rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                            >
                              Details
                            </Link>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      {adding && (
        <ItemFormModal
          categories={categories}
          locationNames={locationNames}
          defaults={defaults}
          onClose={() => setAdding(false)}
          onDone={afterWrite}
        />
      )}
      {editing && (
        <ItemFormModal
          key={editing.id}
          item={editing}
          categories={categories}
          locationNames={locationNames}
          defaults={defaults}
          onClose={() => setEditing(null)}
          onDone={afterWrite}
        />
      )}
      {viewing && !editing && (
        <ItemViewModal
          key={viewing.id}
          item={viewing}
          openOrders={openOrderCounts[viewing.id] || 0}
          now={now}
          onClose={() => setViewing(null)}
          onEdit={() => {
            setEditing(viewing)
            setViewing(null)
          }}
          onToast={showToast}
        />
      )}
      <Toast toast={toast} onDone={clearToast} />
    </div>
  )
}

function QtyBadge({ row }: { row: Row }) {
  const qty = Number(row.item.current_quantity) || 0
  return (
    <span
      className={cn(
        'shrink-0 rounded-lg px-2.5 py-1 text-sm font-semibold',
        row.stock === 'out' && 'bg-red-200 text-red-900',
        row.stock === 'low' && 'bg-red-50 text-red-700',
        row.stock === 'ok' && 'bg-gray-100 text-gray-800',
      )}
    >
      {qty}
    </span>
  )
}
