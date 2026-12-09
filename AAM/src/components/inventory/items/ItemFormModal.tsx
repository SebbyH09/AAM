'use client'

import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import type { InvAlternateItem, InvCategory, InvItem } from '@/types/inventory'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { ALTERNATE_ITEMS_MAX, cleanAlternates, resolveStored, type ItemChanges } from '@/lib/inventory/itemsShared'
import LocationListInput, { collectLocations } from './LocationListInput'
import { itemsApi } from './api'

export interface ItemDefaults {
  minQuantity: number
  maxQuantity: number
  cycleCountInterval: number
  orderFrequencyPeriod: number
}

interface ItemFormModalProps {
  /** Item to edit; omit to add a new item. */
  item?: InvItem | null
  categories: InvCategory[]
  locationNames: string[]
  defaults: ItemDefaults
  onClose: () => void
  /** Called after a successful save / delete / status change with a message to show. */
  onDone: (message: string, kind: 'created' | 'updated' | 'deleted' | 'status') => void
}

interface FormState {
  item: string
  brand: string
  vendor: string
  catalog: string
  current: string
  min: string
  max: string
  stored: string[]
  stocked: string[]
  type: string
  cost: string
  cycleInterval: string
  useCycleCount: boolean
  altEnabled: boolean
  alternates: InvAlternateItem[]
}

function initialState(item: InvItem | null | undefined, defaults: ItemDefaults): FormState {
  if (!item) {
    return {
      item: '', brand: '', vendor: '', catalog: '', current: '',
      min: String(defaults.minQuantity ?? 0), max: String(defaults.maxQuantity ?? 0),
      stored: [''], stocked: [''], type: '', cost: '0',
      cycleInterval: String(defaults.cycleCountInterval || 90), useCycleCount: true,
      altEnabled: false, alternates: [],
    }
  }
  const alternates = item.alternate_items || []
  return {
    item: item.item || '',
    brand: item.brand || '',
    vendor: item.vendor || '',
    catalog: item.catalog || '',
    current: String(Number(item.current_quantity) || 0),
    min: String(Number(item.minimum_quantity) || 0),
    max: String(Number(item.maximum_quantity) || 0),
    stored: resolveStored(item).length ? [...resolveStored(item)] : [''],
    stocked: item.stocked_in_locations?.length ? [...item.stocked_in_locations] : [''],
    type: item.type || '',
    cost: String(Number(item.cost) || 0),
    cycleInterval: String(item.cycle_count_interval || 90),
    useCycleCount: item.use_cycle_count !== false,
    altEnabled: alternates.length > 0,
    alternates: alternates.map((a) => ({ ...a })),
  }
}

const int = (v: string, fallback: number) => parseInt(v, 10) || fallback
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Add Item / Edit Item modal (port of TableRowAdd.js + editModal.js). */
export default function ItemFormModal({ item, categories, locationNames, defaults, onClose, onDone }: ItemFormModalProps) {
  const editing = !!item
  const [f, setF] = useState<FormState>(() => initialState(item, defaults))
  const [busy, setBusy] = useState<null | 'save' | 'toggle' | 'delete'>(null)
  const [error, setError] = useState('')

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setF((prev) => ({ ...prev, [key]: value }))

  function setAlt(i: number, field: keyof InvAlternateItem, value: string) {
    setF((prev) => ({
      ...prev,
      alternates: prev.alternates.map((a, idx) => (idx === i ? { ...a, [field]: value } : a)),
    }))
  }

  function toggleAlternates(on: boolean) {
    setF((prev) => ({
      ...prev,
      altEnabled: on,
      alternates: on && prev.alternates.length === 0 ? [{ brand: '', vendor: '', catalog_number: '' }] : prev.alternates,
    }))
  }

  const collectedAlternates = () => (f.altEnabled ? cleanAlternates(f.alternates) : [])

  async function submit() {
    setError('')
    if (!editing) {
      if (!f.item.trim()) {
        setError('Please enter an item name')
        return
      }
      const newItem: ItemChanges & { item: string } = {
        item: f.item.trim(),
        brand: f.brand.trim(),
        vendor: f.vendor.trim(),
        catalog: f.catalog.trim(),
        current_quantity: int(f.current, 0),
        minimum_quantity: int(f.min, 0),
        maximum_quantity: int(f.max, 0),
        stored_locations: collectLocations(f.stored),
        stocked_in_locations: collectLocations(f.stocked),
        type: f.type,
        cost: parseFloat(f.cost) || 0,
        cycle_count_interval: int(f.cycleInterval, defaults.cycleCountInterval || 90),
        order_frequency_period: defaults.orderFrequencyPeriod || 30,
        use_cycle_count: f.useCycleCount,
        alternate_items: collectedAlternates(),
        is_active: true,
      }
      setBusy('save')
      try {
        const res = await itemsApi('/api/inventory/items', 'POST', { newItems: [newItem], updatedItems: [] })
        onDone(res.message || 'Item added successfully!', 'created')
      } catch (e) {
        setError('Failed to add item: ' + (e as Error).message)
        setBusy(null)
      }
      return
    }

    // Edit: send only what changed
    const orig = item!
    const changes: ItemChanges = {}
    const newItem = f.item.trim()
    if (!newItem) {
      setError('Item name is required')
      return
    }
    if (newItem !== (orig.item || '')) changes.item = newItem
    if (f.brand.trim() !== (orig.brand || '')) changes.brand = f.brand.trim()
    if (f.vendor.trim() !== (orig.vendor || '')) changes.vendor = f.vendor.trim()
    if (f.catalog.trim() !== (orig.catalog || '')) changes.catalog = f.catalog.trim()
    const qty = int(f.current, 0)
    if (qty !== (Number(orig.current_quantity) || 0)) changes.current_quantity = qty
    const min = int(f.min, 0)
    if (min !== (Number(orig.minimum_quantity) || 0)) changes.minimum_quantity = min
    const max = int(f.max, 0)
    if (max !== (Number(orig.maximum_quantity) || 0)) changes.maximum_quantity = max
    const stored = collectLocations(f.stored)
    if (!same(stored, resolveStored(orig))) changes.stored_locations = stored
    const stocked = collectLocations(f.stocked)
    if (!same(stocked, orig.stocked_in_locations || [])) changes.stocked_in_locations = stocked
    if (f.type.trim() !== (orig.type || '')) changes.type = f.type.trim()
    const cost = parseFloat(f.cost) || 0
    if (cost !== (Number(orig.cost) || 0)) changes.cost = cost
    const interval = int(f.cycleInterval, 90)
    if (interval !== (orig.cycle_count_interval || 90)) changes.cycle_count_interval = interval
    if (f.useCycleCount !== (orig.use_cycle_count !== false)) changes.use_cycle_count = f.useCycleCount
    const alternates = collectedAlternates()
    if (!same(alternates, cleanAlternates(orig.alternate_items || []))) changes.alternate_items = alternates

    if (Object.keys(changes).length === 0) {
      onClose()
      return
    }
    setBusy('save')
    try {
      const res = await itemsApi(`/api/inventory/items/${orig.id}`, 'PATCH', { changes })
      onDone(res.message || 'Item updated successfully!', 'updated')
    } catch (e) {
      setError('Failed to update item: ' + (e as Error).message)
      setBusy(null)
    }
  }

  async function toggleActive() {
    if (!item) return
    const active = item.is_active !== false
    if (!confirm(`Are you sure you want to ${active ? 'mark as inactive' : 'reactivate'} this item?`)) return
    setBusy('toggle')
    setError('')
    try {
      const res = await itemsApi<{ message: string }>(`/api/inventory/items/${item.id}/toggle-active`, 'PATCH')
      onDone(res.message, 'status')
    } catch (e) {
      setError('Failed to update status: ' + (e as Error).message)
      setBusy(null)
    }
  }

  async function remove() {
    if (!item) return
    if (!confirm('Are you sure you want to delete this item?')) return
    setBusy('delete')
    setError('')
    try {
      await itemsApi(`/api/inventory/items/${item.id}`, 'DELETE')
      onDone('Item deleted successfully!', 'deleted')
    } catch (e) {
      setError('Failed to delete item: ' + (e as Error).message)
      setBusy(null)
    }
  }

  const selectClass =
    'block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500'
  const typeKnown = !f.type || categories.some((c) => c.value === f.type)

  return (
    <Modal open onClose={onClose} title={editing ? 'Edit Item' : 'Add New Item'} size="lg">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            id="item-name"
            label={editing ? 'Item' : 'Item *'}
            value={f.item}
            onChange={(e) => set('item', e.target.value)}
            required={!editing}
            autoFocus={!editing}
          />
          <Input id="item-brand" label="Brand" value={f.brand} onChange={(e) => set('brand', e.target.value)} />
          <Input id="item-vendor" label="Vendor" value={f.vendor} onChange={(e) => set('vendor', e.target.value)} />
          <Input id="item-catalog" label="Catalog #" value={f.catalog} onChange={(e) => set('catalog', e.target.value)} />
          <Input
            id="item-current"
            label="Current Quantity"
            type="number"
            min={0}
            value={f.current}
            onChange={(e) => set('current', e.target.value)}
          />
          <Input
            id="item-min"
            label="Minimum Quantity"
            type="number"
            min={0}
            value={f.min}
            onChange={(e) => set('min', e.target.value)}
          />
          <Input
            id="item-max"
            label="Max Quantity"
            type="number"
            min={0}
            value={f.max}
            onChange={(e) => set('max', e.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 sm:grid-cols-2">
          <LocationListInput label="Stored" values={f.stored} onChange={(v) => set('stored', v)} locationNames={locationNames} />
          <LocationListInput
            label="Stocked In"
            values={f.stocked}
            onChange={(v) => set('stocked', v)}
            locationNames={locationNames}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="item-type" className="block text-sm font-medium text-gray-700">
              Type
            </label>
            <select id="item-type" value={f.type} onChange={(e) => set('type', e.target.value)} className={selectClass}>
              <option value="">Select Type</option>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.name}
                </option>
              ))}
              {!typeKnown && <option value={f.type}>{f.type}</option>}
            </select>
          </div>
          <Input
            id="item-cost"
            label="Cost per Unit"
            type="number"
            step="0.01"
            min={0}
            value={f.cost}
            onChange={(e) => set('cost', e.target.value)}
          />
          <Input
            id="item-cycle"
            label="Cycle Interval (days)"
            type="number"
            min={1}
            value={f.cycleInterval}
            onChange={(e) => set('cycleInterval', e.target.value)}
          />
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={f.useCycleCount}
              onChange={(e) => set('useCycleCount', e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-blue-600"
            />
            Use Cycle Count
          </label>
        </div>

        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={f.altEnabled}
              onChange={(e) => toggleAlternates(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300 text-blue-600"
            />
            Alternate Items
          </label>
          {f.altEnabled && (
            <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
              {f.alternates.map((a, i) => (
                <div key={i} className="flex flex-col gap-2 rounded-lg sm:flex-row sm:items-center">
                  <span className="text-xs font-medium text-gray-500 sm:w-6">#{i + 1}</span>
                  {(['brand', 'vendor', 'catalog_number'] as const).map((field) => (
                    <input
                      key={field}
                      placeholder={field === 'catalog_number' ? 'Catalog #' : field === 'brand' ? 'Brand' : 'Vendor'}
                      value={a[field]}
                      onChange={(e) => setAlt(i, field, e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  ))}
                  <button
                    type="button"
                    title="Remove"
                    onClick={() => set('alternates', f.alternates.filter((_, idx) => idx !== i))}
                    className="self-end rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-red-600 sm:self-auto"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ))}
              {f.alternates.length < ALTERNATE_ITEMS_MAX && (
                <button
                  type="button"
                  onClick={() => set('alternates', [...f.alternates, { brand: '', vendor: '', catalog_number: '' }])}
                  className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700"
                >
                  <Plus className="h-4 w-4" /> Add Alternate
                </button>
              )}
            </div>
          )}
        </div>

        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        {editing && (
          <div className="flex flex-wrap gap-2 border-t border-gray-200 pt-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={busy === 'toggle'}
              disabled={!!busy}
              onClick={toggleActive}
              className={item!.is_active !== false ? 'text-amber-700' : 'text-green-700'}
            >
              {item!.is_active !== false ? 'Mark Inactive' : 'Reactivate'}
            </Button>
            <Button type="button" variant="danger" size="sm" loading={busy === 'delete'} disabled={!!busy} onClick={remove}>
              Delete
            </Button>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-gray-200 pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy === 'save'}>
            Cancel
          </Button>
          <Button type="submit" loading={busy === 'save'} disabled={!!busy}>
            {editing ? 'Save Changes' : 'Add Item'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
