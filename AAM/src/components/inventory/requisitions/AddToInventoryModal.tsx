'use client'

import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import type { InvAlternateItem, InvCategory } from '@/types/inventory'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { cn } from '@/lib/utils'
import { formatMoney } from '@/lib/inventory/ordersShared'
import { ALTERNATE_ITEMS_MAX } from '@/lib/inventory/itemsShared'
import { createRankedFuzzyFilter } from '@/lib/inventory/fuzzySearch'
import { comparePrice } from '@/lib/inventory/requisitions/shared'

/** An inventory item the line can be added to as an alternative. */
export interface PickableItem {
  id: string
  item: string
  brand: string | null
  vendor: string | null
  catalog: string | null
  /** Effective unit price (quote / prepaid / cost). */
  price: number
  alternate_items: InvAlternateItem[]
}

export interface AddToInventoryLine {
  id: string
  part_number: string | null
  description: string | null
  vendor: string | null
  quantity: number | null
  unit_price: number | null
  requisition_number: string | null
}

type Mode = 'new' | 'alternate'

/**
 * Add an unmatched requisition line to inventory: as a new item, or as an
 * alternative product of an existing item. Later requisitions with the same
 * part # then match automatically.
 */
export function AddToInventoryModal({
  line,
  items,
  categories,
  defaults,
  onClose,
  onDone,
}: {
  line: AddToInventoryLine
  items: PickableItem[]
  categories: InvCategory[]
  defaults: { minQuantity: number; maxQuantity: number }
  onClose: () => void
  onDone: (message: string) => void
}) {
  const [mode, setMode] = useState<Mode>('new')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [addToCart, setAddToCart] = useState(true)

  // New item
  const [name, setName] = useState(() => (line.description || '').slice(0, 200))
  const [brand, setBrand] = useState('')
  const [vendor, setVendor] = useState(line.vendor || '')
  const [catalog, setCatalog] = useState(line.part_number || '')
  const [type, setType] = useState('')
  const [cost, setCost] = useState(line.unit_price != null ? String(line.unit_price) : '')
  const [min, setMin] = useState(String(defaults.minQuantity || 0))
  const [max, setMax] = useState(String(defaults.maxQuantity || 0))

  // Alternative
  const [query, setQuery] = useState('')
  const [itemId, setItemId] = useState<string | null>(null)
  const [altBrand, setAltBrand] = useState('')
  const [altVendor, setAltVendor] = useState(line.vendor || '')
  const [altCatalog, setAltCatalog] = useState(line.part_number || '')

  const matcher = useMemo(
    () =>
      createRankedFuzzyFilter(
        items.map((i) => ({
          key: i.id,
          text: [i.item, i.brand, i.vendor, i.catalog, ...(i.alternate_items || []).map((a) => a.catalog_number)].filter(Boolean).join(' '),
        })),
        { threshold: 0.3 },
      ),
    [items],
  )
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const results = useMemo(() => {
    const r = matcher(query)
    return (r ? r.order : []).slice(0, 8).map((id) => byId.get(id)!)
  }, [matcher, query, byId])
  const chosen = itemId ? byId.get(itemId) : undefined
  const chosenFull = chosen && (chosen.alternate_items || []).length >= ALTERNATE_ITEMS_MAX
  const preview = chosen ? comparePrice(line.unit_price, chosen.price, line.quantity) : null

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const body =
        mode === 'new'
          ? {
              mode,
              addToCart,
              item: {
                item: name,
                brand,
                vendor,
                catalog,
                type,
                cost: cost === '' ? 0 : cost,
                minimum_quantity: min,
                maximum_quantity: max,
                current_quantity: 0,
              },
            }
          : { mode, addToCart, itemId, alternate: { brand: altBrand, vendor: altVendor, catalog_number: altCatalog } }
      const res = await fetch(`/api/inventory/requisitions/lines/${line.id}/inventory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Could not add to inventory')
      onDone(data.message || 'Added to inventory')
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const canSave = mode === 'new' ? name.trim().length > 0 : !!chosen && !!altCatalog.trim()

  return (
    <Modal open onClose={onClose} title="Add requisition item to inventory" size="lg">
      <div className="space-y-4">
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
          <p className="font-medium text-gray-900">{line.description || 'No description'}</p>
          <p className="text-xs text-gray-500">
            {[
              line.part_number ? `Part # ${line.part_number}` : null,
              line.vendor,
              line.unit_price != null ? `${formatMoney(line.unit_price)} each` : null,
              line.requisition_number ? `Req ${line.requisition_number}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        <div role="tablist" className="flex gap-1 rounded-lg bg-gray-100 p-1 text-sm">
          {(
            [
              ['new', 'New inventory item'],
              ['alternate', 'Alternative of an existing item'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              onClick={() => setMode(value)}
              className={cn(
                'flex-1 rounded-md px-3 py-1.5 font-medium transition-colors',
                mode === value ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'new' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Input label="Item name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <Input label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} />
            <Input label="Vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} />
            <Input label="Catalog #" value={catalog} onChange={(e) => setCatalog(e.target.value)} />
            <div className="space-y-1">
              <label htmlFor="req-item-type" className="block text-sm font-medium text-gray-700">
                Category
              </label>
              <select
                id="req-item-type"
                value={type}
                onChange={(e) => setType(e.target.value)}
                className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                <option value="">Choose…</option>
                {categories.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <Input label="Price" type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Min qty" type="number" min={0} value={min} onChange={(e) => setMin(e.target.value)} />
              <Input label="Max qty" type="number" min={0} value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
            <p className="text-xs text-gray-500 sm:col-span-2">
              Starts at quantity 0. Add locations and other details from the item page afterwards.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find the inventory item this replaces…"
                autoFocus
                className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            {query.trim() && (
              <div className="max-h-56 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
                {results.length === 0 ? (
                  <p className="px-3 py-3 text-center text-sm text-gray-500">No items found</p>
                ) : (
                  results.map((i) => (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => setItemId(i.id)}
                      className={cn('block w-full px-3 py-2 text-left text-sm hover:bg-gray-50', itemId === i.id && 'bg-blue-50')}
                    >
                      <span className="font-medium text-gray-900">{i.item}</span>
                      <span className="block text-xs text-gray-500">
                        {[i.brand, i.vendor, i.catalog, formatMoney(i.price)].filter(Boolean).join(' · ')}
                        {(i.alternate_items || []).length > 0 && ` · ${i.alternate_items.length} alternative(s)`}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
            {chosen && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
                <p>
                  Adding to <span className="font-medium">{chosen.item}</span>
                  <span className="text-gray-600"> — primary {[chosen.brand, chosen.vendor, chosen.catalog].filter(Boolean).join(' / ') || '—'} at {formatMoney(chosen.price)}</span>
                </p>
                {chosenFull && (
                  <p className="mt-1 text-red-600">This item already has {ALTERNATE_ITEMS_MAX} alternatives. Remove one from the item first.</p>
                )}
                {preview?.price_status === 'pending' && (
                  <p className="mt-1 text-amber-800">
                    The requisition price is {formatMoney(preview.price_difference ?? 0)} per unit more than the item&apos;s price. You&apos;ll be asked
                    to confirm the increase (one-time or new primary) afterwards.
                  </p>
                )}
                {preview?.price_status === 'saving' && (
                  <p className="mt-1 text-green-700">
                    {formatMoney(-(preview.price_difference ?? 0))} per unit cheaper than the item&apos;s price — counted as a saving of{' '}
                    {formatMoney(-(preview.price_impact ?? 0))}.
                  </p>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input label="Alternative brand" value={altBrand} onChange={(e) => setAltBrand(e.target.value)} />
              <Input label="Alternative vendor" value={altVendor} onChange={(e) => setAltVendor(e.target.value)} />
              <Input label="Alternative catalog #" value={altCatalog} onChange={(e) => setAltCatalog(e.target.value)} />
            </div>
          </div>
        )}

        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={addToCart} onChange={(e) => setAddToCart(e.target.checked)} />
          Queue this line for the Order Cart
        </label>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-3">
          <Button onClick={save} loading={busy} disabled={!canSave || !!chosenFull}>
            {mode === 'new' ? 'Create item' : 'Add alternative'}
          </Button>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  )
}
