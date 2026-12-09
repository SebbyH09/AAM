'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Check, ChevronRight, ExternalLink, MapPin, Pencil, Plus, Trash2, X } from 'lucide-react'
import Header from '@/components/layout/Header'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Input, Textarea } from '@/components/ui/Input'
import type { LocationLinkedItem } from '@/lib/inventory/locations'
import type { InvLocationItem } from '@/types/inventory'

export interface LocationView {
  id: string
  name: string
  description: string
  items: InvLocationItem[]
  linkedItems: LocationLinkedItem[]
}

export interface LocationInventoryOption {
  id: string
  item: string
  location: string | null
}

async function api(url: string, method: string, body?: unknown): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    return { ok: res.ok, message: data.message || data.error || (res.ok ? 'Done' : 'Request failed') }
  } catch {
    return { ok: false, message: 'Request failed' }
  }
}

const th = 'px-3 py-2.5 text-left text-xs font-medium uppercase tracking-wider text-gray-500'
const td = 'px-3 py-2.5 text-sm text-gray-700'

type LocationForm = { id: string | null; name: string; description: string }
type ItemForm = { id: string | null; itemName: string; specificLocation: string; inventoryItemId: string }

export default function LocationsClient({
  locations,
  inventoryItems,
  loadError,
}: {
  locations: LocationView[]
  inventoryItems: LocationInventoryOption[]
  loadError: string | null
}) {
  const router = useRouter()
  const [detailId, setDetailId] = useState<string | null>(null)
  const [locForm, setLocForm] = useState<LocationForm | null>(null)
  const [itemForm, setItemForm] = useState<ItemForm | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const current = detailId ? locations.find((l) => l.id === detailId) ?? null : null

  // Close the top-most dialog on Escape.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (itemForm) setItemForm(null)
      else if (locForm) setLocForm(null)
      else if (detailId) setDetailId(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [itemForm, locForm, detailId])

  async function saveLocation() {
    if (!locForm) return
    const name = locForm.name.trim()
    if (!name) return alert('Location name is required.')
    setSaving(true)
    const r = locForm.id
      ? await api(`/api/inventory/locations/${locForm.id}`, 'PUT', { name, description: locForm.description.trim() })
      : await api('/api/inventory/locations', 'POST', { name, description: locForm.description.trim() })
    setSaving(false)
    if (!r.ok) return alert(r.message)
    setLocForm(null)
    router.refresh()
  }

  async function deleteLocation() {
    if (!current) return
    if (!confirm(`Delete location "${current.name}"? This cannot be undone.`)) return
    setDeleting(true)
    const r = await api(`/api/inventory/locations/${current.id}`, 'DELETE')
    setDeleting(false)
    if (!r.ok) return alert(r.message)
    setDetailId(null)
    router.refresh()
  }

  async function saveItem() {
    if (!itemForm || !current) return
    const itemName = itemForm.itemName.trim()
    if (!itemName) return alert('Item name is required.')
    const body = {
      item_name: itemName,
      specific_location: itemForm.specificLocation.trim(),
      inventory_item_id: itemForm.inventoryItemId,
    }
    setSaving(true)
    const r = itemForm.id
      ? await api(`/api/inventory/locations/${current.id}/items/${itemForm.id}`, 'PATCH', body)
      : await api(`/api/inventory/locations/${current.id}/items`, 'POST', body)
    setSaving(false)
    if (!r.ok) return alert(r.message)
    setItemForm(null)
    router.refresh()
  }

  async function removeItem(item: InvLocationItem) {
    if (!current) return
    if (!confirm(`Remove "${item.item_name}" from this location?`)) return
    const r = await api(`/api/inventory/locations/${current.id}/items/${item.id}`, 'DELETE')
    if (!r.ok) return alert(r.message)
    router.refresh()
  }

  return (
    <>
      <Header
        title="Locations"
        subtitle="Manage storage locations and the items stocked in each area"
        actions={
          <Button onClick={() => setLocForm({ id: null, name: '', description: '' })}>
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Add Location</span>
          </Button>
        }
      />
      <div className="space-y-4 p-4 sm:p-6">
        {loadError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{loadError}</div>
        )}

        {locations.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white py-16 text-center">
            <MapPin className="mb-3 h-12 w-12 text-gray-300" />
            <h3 className="text-sm font-semibold text-gray-700">No locations yet</h3>
            <p className="mt-1 text-sm text-gray-500">Add your first storage location to get started</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {locations.map((loc) => {
              const unlinkedCount = loc.items.filter((i) => !i.inventory_item_id).length
              const n = loc.linkedItems.length
              return (
                <button
                  key={loc.id}
                  type="button"
                  onClick={() => setDetailId(loc.id)}
                  className="group relative rounded-xl border border-gray-200 bg-white p-5 pr-10 text-left shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50/40 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <p className="text-base font-semibold text-gray-900">{loc.name}</p>
                  {loc.description && <p className="mt-1 line-clamp-2 text-sm text-gray-500">{loc.description}</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <Badge className="bg-blue-100 text-blue-800">
                      {n} inventory item{n !== 1 ? 's' : ''}
                    </Badge>
                    {loc.items.length > 0 && (
                      <Badge className="bg-gray-100 text-gray-700">{loc.items.length} directory</Badge>
                    )}
                    {unlinkedCount > 0 && (
                      <Badge className="bg-amber-100 text-amber-800">
                        <AlertTriangle className="mr-1 h-3 w-3" />
                        {unlinkedCount} not in inventory
                      </Badge>
                    )}
                  </div>
                  <ChevronRight className="absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-300 group-hover:text-blue-500" />
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Location detail */}
      <Modal open={!!current} onClose={() => setDetailId(null)} title={current?.name ?? 'Location'} size="xl">
        {current && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="text-base font-semibold text-gray-900">{current.name}</h3>
                {current.description && <p className="mt-1 text-sm text-gray-500">{current.description}</p>}
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setLocForm({ id: current.id, name: current.name, description: current.description || '' })}
                >
                  <Pencil className="h-4 w-4" />
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-red-300 text-red-600 hover:bg-red-50"
                  onClick={deleteLocation}
                  loading={deleting}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </Button>
              </div>
            </div>

            <section>
              <h4 className="mb-2 text-sm font-semibold text-gray-800">Inventory items here</h4>
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className={th}>Item</th>
                      <th className={th}>Assigned As</th>
                      <th className={th}>On Hand</th>
                      <th className={th}>
                        <span className="sr-only">View</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {current.linkedItems.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-sm text-gray-500">
                          No inventory items are assigned to this location yet. Set this location as an item&apos;s
                          &quot;Stored&quot; or &quot;Stocked In&quot; location on the Inventory page.
                        </td>
                      </tr>
                    ) : (
                      current.linkedItems.map((it) => (
                        <tr key={it.id}>
                          <td className={td}>{it.item}</td>
                          <td className={td}>
                            <div className="flex flex-wrap gap-1">
                              {it.stored && <Badge className="bg-indigo-100 text-indigo-800">Stored</Badge>}
                              {it.stocked && <Badge className="bg-teal-100 text-teal-800">Stocked In</Badge>}
                              {!it.stored && !it.stocked && '—'}
                            </div>
                          </td>
                          <td className={td}>{it.current_quantity != null ? it.current_quantity : '—'}</td>
                          <td className={`${td} text-right`}>
                            <Link
                              href={`/inventory/items/${it.id}`}
                              title="View on Inventory page"
                              className="inline-flex rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-blue-600"
                            >
                              <ExternalLink className="h-4 w-4" />
                            </Link>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold text-gray-800">Directory items</h4>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setItemForm({ id: null, itemName: '', specificLocation: '', inventoryItemId: '' })}
                >
                  <Plus className="h-4 w-4" />
                  Add Item
                </Button>
              </div>
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className={th}>Item Name</th>
                      <th className={th}>Specific Location</th>
                      <th className={th}>Inventory Status</th>
                      <th className={th}>Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 bg-white">
                    {current.items.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-6 text-center text-sm text-gray-500">
                          No items added yet
                        </td>
                      </tr>
                    ) : (
                      current.items.map((item) => (
                        <tr key={item.id}>
                          <td className={td}>
                            {item.inventory_item_id ? (
                              <Link href={`/inventory/items/${item.inventory_item_id}`} className="text-blue-600 hover:underline">
                                {item.item_name}
                              </Link>
                            ) : (
                              item.item_name
                            )}
                          </td>
                          <td className={td}>{item.specific_location || '—'}</td>
                          <td className={td}>
                            {item.inventory_item_id ? (
                              <Badge className="bg-green-100 text-green-800">
                                <Check className="mr-1 h-3 w-3" />
                                In Inventory
                              </Badge>
                            ) : (
                              <Badge className="bg-red-100 text-red-800">
                                <X className="mr-1 h-3 w-3" />
                                Not Added
                              </Badge>
                            )}
                          </td>
                          <td className={td}>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                title="Edit"
                                className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-blue-600"
                                onClick={() =>
                                  setItemForm({
                                    id: item.id,
                                    itemName: item.item_name,
                                    specificLocation: item.specific_location || '',
                                    inventoryItemId: item.inventory_item_id || '',
                                  })
                                }
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                title="Remove"
                                className="rounded-md p-1.5 text-gray-500 hover:bg-red-50 hover:text-red-600"
                                onClick={() => removeItem(item)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <div className="flex justify-end border-t border-gray-200 pt-4">
              <Button variant="outline" onClick={() => setDetailId(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add / edit location */}
      <Modal open={!!locForm} onClose={() => setLocForm(null)} title={locForm?.id ? 'Edit Location' : 'Add Location'}>
        {locForm && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              saveLocation()
            }}
          >
            <Input
              id="locationFormName"
              label="Location Name *"
              placeholder="e.g. Storage Room A"
              autoFocus
              value={locForm.name}
              onChange={(e) => setLocForm({ ...locForm, name: e.target.value })}
            />
            <Textarea
              id="locationFormDescription"
              label="Description"
              placeholder="Optional description"
              value={locForm.description}
              onChange={(e) => setLocForm({ ...locForm, description: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setLocForm(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                Save Location
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Add / edit directory item */}
      <Modal open={!!itemForm} onClose={() => setItemForm(null)} title={itemForm?.id ? 'Edit Item' : 'Add Item'}>
        {itemForm && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              saveItem()
            }}
          >
            <Input
              id="itemFormName"
              label="Item Name *"
              placeholder="e.g. Nitrile Gloves"
              autoFocus
              value={itemForm.itemName}
              onChange={(e) => setItemForm({ ...itemForm, itemName: e.target.value })}
            />
            <Input
              id="itemFormSpecificLocation"
              label="Specific Location"
              placeholder="e.g. Shelf 3, Bin A2"
              value={itemForm.specificLocation}
              onChange={(e) => setItemForm({ ...itemForm, specificLocation: e.target.value })}
            />
            <div className="space-y-1">
              <label htmlFor="itemFormInventoryLink" className="block text-sm font-medium text-gray-700">
                Link to Inventory Item (optional)
              </label>
              <select
                id="itemFormInventoryLink"
                className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                value={itemForm.inventoryItemId}
                onChange={(e) => setItemForm({ ...itemForm, inventoryItemId: e.target.value })}
              >
                <option value="">— Not linked to inventory —</option>
                {inventoryItems.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.item}
                    {inv.location ? ` (${inv.location})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setItemForm(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                Save Item
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  )
}
