'use client'

import { useCallback, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, CheckCircle2 } from 'lucide-react'
import type { InvCategory } from '@/types/inventory'
import Header from '@/components/layout/Header'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import LocationListInput, { collectLocations } from '@/components/inventory/items/LocationListInput'
import Toast, { type ToastMessage } from '@/components/inventory/items/Toast'
import { itemsApi } from '@/components/inventory/items/api'
import { UPDATE_TIMEFRAMES } from '@/lib/inventory/itemsShared'

export interface FlaggedItem {
  id: string
  item: string
  brand: string
  vendor: string
  catalog: string
  type: string
  cost: number
  storedLocations: string[]
  stockedInLocations: string[]
  missingFields: string[]
  isStale: boolean
  daysSince: number | null
}

interface UpdateClientProps {
  items: FlaggedItem[]
  months: number
  totalActive: number
  categories: InvCategory[]
  locationNames: string[]
  error: string | null
}

function Chip({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-gray-50 px-2 py-1 text-xs text-gray-700 ring-1 ring-gray-200">
      <span className="font-medium text-gray-500">{label}</span>
      {value}
    </span>
  )
}

export default function UpdateClient({ items, months, totalActive, categories, locationNames, error }: UpdateClientProps) {
  const router = useRouter()
  const [removed, setRemoved] = useState<Set<string>>(() => new Set())
  const [busyId, setBusyId] = useState<string | null>(null)
  const [editing, setEditing] = useState<FlaggedItem | null>(null)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const showToast = useCallback(
    (text: string, type: 'success' | 'error' = 'success') => setToast({ id: Date.now(), text, type }),
    [],
  )
  const clearToast = useCallback(() => setToast(null), [])

  const visible = useMemo(() => items.filter((i) => !removed.has(i.id)), [items, removed])
  const missingCount = visible.filter((i) => i.missingFields.length > 0).length
  const staleCount = visible.filter((i) => i.isStale).length

  async function acknowledge(item: FlaggedItem) {
    setBusyId(item.id)
    try {
      await itemsApi(`/api/inventory/update/${item.id}/acknowledge`, 'POST')
      setRemoved((prev) => new Set(prev).add(item.id))
    } catch {
      showToast('Failed to mark item as reviewed. Please try again.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div>
      <Header
        title="Update"
        subtitle="Items with missing information or details that haven't been reviewed recently"
        actions={
          <label className="flex items-center gap-2 text-sm text-gray-600">
            <span className="hidden sm:inline">Not reviewed in:</span>
            <select
              value={months}
              onChange={(e) => router.push(`/inventory/update?months=${e.target.value}`)}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Not reviewed in"
            >
              {UPDATE_TIMEFRAMES.map((o) => (
                <option key={o.months} value={o.months}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        }
      />

      <div className="space-y-6 p-4 sm:p-6">
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            {
              n: visible.length,
              label: `item${visible.length !== 1 ? 's' : ''} need${visible.length === 1 ? 's' : ''} attention`,
              sub: `of ${totalActive} active`,
            },
            { n: missingCount, label: 'missing information' },
            { n: staleCount, label: `not reviewed in ${months} month${months !== 1 ? 's' : ''}` },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
              <p className="text-3xl font-bold text-gray-900">{s.n}</p>
              <p className="text-sm text-gray-500">
                {s.label}
                {s.sub && <span className="text-gray-400"> · {s.sub}</span>}
              </p>
            </div>
          ))}
        </div>

        {visible.length > 0 ? (
          <div className="space-y-3">
            {visible.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm md:flex-row md:items-center md:justify-between"
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-gray-900">{item.item}</h3>
                    {item.missingFields.length > 0 && (
                      <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800">
                        Missing: {item.missingFields.join(', ')}
                      </span>
                    )}
                    {item.isStale && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                        {item.daysSince !== null ? `Not reviewed in ${item.daysSince} days` : 'Never reviewed'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Chip label="Brand" value={item.brand || '—'} />
                    <Chip label="Vendor" value={item.vendor || '—'} />
                    <Chip label="Catalog" value={item.catalog || '—'} />
                    <Chip label="Type" value={item.type || '—'} />
                    <Chip label="Price" value={item.cost > 0 ? `$${item.cost.toFixed(2)}` : '—'} />
                    <Chip label="Stored" value={item.storedLocations.length ? item.storedLocations.join(', ') : '—'} />
                    <Chip label="Stocked In" value={item.stockedInLocations.length ? item.stockedInLocations.join(', ') : '—'} />
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditing(item)}>
                    Update Info
                  </Button>
                  <Button
                    size="sm"
                    className="bg-green-600 hover:bg-green-700"
                    loading={busyId === item.id}
                    disabled={busyId === item.id}
                    onClick={() => acknowledge(item)}
                  >
                    {busyId !== item.id && <Check className="h-4 w-4" />} OK
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center rounded-xl border border-dashed border-gray-300 bg-white py-16 text-center">
            <CheckCircle2 className="mb-3 h-12 w-12 text-green-500" />
            <h3 className="font-semibold text-gray-900">{items.length === 0 ? "Everything's up to date" : 'All caught up'}</h3>
            <p className="mt-1 text-sm text-gray-500">
              {items.length === 0
                ? 'No items are missing information or overdue for review in the selected timeframe.'
                : 'No items left needing attention in this timeframe.'}
            </p>
          </div>
        )}
      </div>

      {editing && (
        <UpdateInfoModal
          key={editing.id}
          item={editing}
          categories={categories}
          locationNames={locationNames}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            showToast('Item updated')
            // Reload to reflect the item's new state against the current filter
            router.refresh()
          }}
        />
      )}
      <Toast toast={toast} onDone={clearToast} />
    </div>
  )
}

function UpdateInfoModal({
  item,
  categories,
  locationNames,
  onClose,
  onSaved,
}: {
  item: FlaggedItem
  categories: InvCategory[]
  locationNames: string[]
  onClose: () => void
  onSaved: () => void
}) {
  const [brand, setBrand] = useState(item.brand)
  const [vendor, setVendor] = useState(item.vendor)
  const [catalog, setCatalog] = useState(item.catalog)
  const [type, setType] = useState(item.type)
  const [cost, setCost] = useState(item.cost > 0 ? String(item.cost) : '')
  const [stored, setStored] = useState<string[]>(item.storedLocations.length ? item.storedLocations : [''])
  const [stocked, setStocked] = useState<string[]>(item.stockedInLocations.length ? item.stockedInLocations : [''])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const typeKnown = !type || categories.some((c) => c.value === type)

  async function save() {
    setSaving(true)
    setError('')
    try {
      await itemsApi('/api/inventory/items', 'POST', {
        newItems: [],
        updatedItems: [
          {
            id: item.id,
            changes: {
              brand: brand.trim(),
              vendor: vendor.trim(),
              catalog: catalog.trim(),
              type: type.trim(),
              cost: parseFloat(cost) || 0,
              stored_locations: collectLocations(stored),
              stocked_in_locations: collectLocations(stocked),
            },
          },
        ],
      })
      onSaved()
    } catch {
      setSaving(false)
      setError('Failed to save changes. Please try again.')
    }
  }

  return (
    <Modal open onClose={onClose} title="Update Item Info" size="lg">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <p className="text-sm font-medium text-gray-700">{item.item}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input id="up-brand" label="Brand" value={brand} onChange={(e) => setBrand(e.target.value)} />
          <Input id="up-vendor" label="Vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} />
          <Input id="up-catalog" label="Catalog #" value={catalog} onChange={(e) => setCatalog(e.target.value)} />
          <div className="space-y-1">
            <label htmlFor="up-type" className="block text-sm font-medium text-gray-700">
              Type
            </label>
            <select
              id="up-type"
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="">Select Type</option>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.name}
                </option>
              ))}
              {!typeKnown && <option value={type}>{type}</option>}
            </select>
          </div>
          <Input
            id="up-cost"
            label="Cost per Unit"
            type="number"
            step="0.01"
            min={0}
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-1 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 sm:grid-cols-2">
          <LocationListInput label="Stored" values={stored} onChange={setStored} locationNames={locationNames} />
          <LocationListInput label="Stocked In" values={stocked} onChange={setStocked} locationNames={locationNames} />
        </div>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 border-t border-gray-200 pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {saving ? 'Saving...' : 'Save Changes'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
