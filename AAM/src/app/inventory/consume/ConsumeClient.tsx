'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Activity, Package, Search, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import NamePicker, { nameMissing } from '@/components/inventory/NamePicker'
import { clearConsumeCart, useConsumeCart } from '@/lib/inventory/cart'
import { cn } from '@/lib/utils'
import { rankedSearch } from './search'

export interface ConsumeItem {
  id: string
  item: string
  brand: string | null
  catalog: string | null
  current_quantity: number
}

interface Selected {
  id: string
  name: string
  brand: string
  currentQuantity: number
  consumeQuantity: number
}

const isMobile = () => typeof window !== 'undefined' && window.innerWidth <= 768

export default function ConsumeClient({
  items,
  people,
  linkedName,
  error,
}: {
  items: ConsumeItem[]
  people: string[]
  linkedName: string | null
  error: string | null
}) {
  const router = useRouter()
  const cart = useConsumeCart()
  const [query, setQuery] = useState('')
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<Selected[]>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [personName, setPersonName] = useState('')
  const [nameInvalid, setNameInvalid] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [mobileTab, setMobileTab] = useState<'inventory' | 'selected'>('inventory')

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const records = useMemo(() => items.map((i) => ({ key: i.id, text: `${i.item} ${i.brand || ''} ${i.catalog || ''}` })), [items])

  const visibleItems = useMemo(() => {
    const ranked = rankedSearch(records, query)
    if (!ranked) return items
    return ranked.map((id) => byId.get(id)!).filter(Boolean)
  }, [records, query, items, byId])

  // Load items from the shared consume cart into the selection, then clear
  // the cart (port of consumeCartIntegration.js).
  useEffect(() => {
    const entries = Object.values(cart)
    if (entries.length === 0) return
    const have = new Set(selected.map((s) => s.id))
    const additions: Selected[] = []
    for (const entry of entries) {
      if (have.has(entry.itemId)) continue
      const fresh = byId.get(entry.itemId)
      const currentQty = fresh ? fresh.current_quantity : entry.currentQty
      if (!(currentQty > 0)) continue
      additions.push({
        id: entry.itemId,
        name: entry.name,
        brand: entry.brand || '',
        currentQuantity: currentQty,
        consumeQuantity: Math.min(entry.consumeQuantity || 1, currentQty),
      })
      have.add(entry.itemId)
    }
    if (additions.length === 0) return
    setSelected((prev) => [...prev, ...additions.filter((a) => !prev.some((p) => p.id === a.id))])
    clearConsumeCart()
    if (isMobile()) setMobileTab('selected')
  }, [cart, byId, selected])

  function toggle(id: string) {
    setChecked((c) => {
      const n = new Set(c)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  }

  function addSelectedItems() {
    if (checked.size === 0) {
      alert('Please select at least one item to add.')
      return
    }
    setSelected((prev) => {
      const have = new Set(prev.map((s) => s.id))
      const next = [...prev]
      for (const item of items) {
        if (!checked.has(item.id) || have.has(item.id)) continue
        next.push({ id: item.id, name: item.item, brand: item.brand || '', currentQuantity: item.current_quantity, consumeQuantity: 1 })
      }
      return next
    })
    setChecked(new Set())
    if (isMobile()) setMobileTab('selected')
  }

  function removeItem(id: string) {
    setSelected((s) => s.filter((x) => x.id !== id))
    setDrafts((d) => {
      const n = { ...d }
      delete n[id]
      return n
    })
  }

  function commitQuantity(item: Selected) {
    const raw = drafts[item.id]
    if (raw === undefined) return
    const quantity = parseInt(raw, 10)
    if (quantity > 0 && quantity <= item.currentQuantity) {
      setSelected((s) => s.map((x) => (x.id === item.id ? { ...x, consumeQuantity: quantity } : x)))
    } else {
      alert(`Please enter a quantity between 1 and ${item.currentQuantity}`)
    }
    setDrafts((d) => {
      const n = { ...d }
      delete n[item.id]
      return n
    })
  }

  async function consumeItems() {
    if (selected.length === 0) {
      alert('No items to consume. Please add items first.')
      return
    }
    if (nameMissing(people, linkedName, personName)) {
      setNameInvalid(true)
      alert('Please choose your name first.')
      return
    }
    const who = linkedName || personName
    if (!confirm(`Are you sure you want to consume ${selected.length} item(s)` + (who ? ` as ${who}?` : '?'))) return

    setSubmitting(true)
    try {
      const res = await fetch('/api/inventory/consume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consumedItems: selected.map((s) => ({ itemId: s.id, quantityConsumed: s.consumeQuantity })),
          personName: who,
        }),
      })
      const result = await res.json().catch(() => ({}))
      if (res.ok) {
        const failed: { itemId: string; message: string }[] = result.results?.errors ?? []
        const failedText = failed.length
          ? '\n\nNot consumed:\n' + failed.map((f) => `• ${selected.find((s) => s.id === f.itemId)?.name ?? f.itemId}: ${f.message}`).join('\n')
          : ''
        alert((result.message || 'Items consumed') + failedText)
        setSelected([])
        setDrafts({})
        router.refresh()
      } else {
        alert('Failed to consume items: ' + (result.message || 'Unknown error'))
      }
    } catch {
      alert('Error consuming items. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {/* Mobile tab bar */}
      <div className="flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 md:hidden">
        {(
          [
            ['inventory', 'Inventory'],
            ['selected', `Selected Items${selected.length ? ` (${selected.length})` : ''}`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMobileTab(key)}
            className={cn(
              'flex-1 rounded-md px-3 py-2 text-sm font-medium',
              mobileTab === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* Available inventory */}
        <section
          className={cn('flex min-h-0 flex-col rounded-xl border border-gray-200 bg-white shadow-sm', mobileTab !== 'inventory' && 'hidden md:flex')}
        >
          <div className="border-b border-gray-200 p-4">
            <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-gray-900">
              <Package className="h-4 w-4 text-gray-500" />
              Available Inventory
            </h3>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search items, brand or catalog..."
                  aria-label="Search inventory"
                  className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <Button variant="outline" onClick={() => setQuery('')} disabled={!query}>
                Clear
              </Button>
            </div>
          </div>

          <div className="max-h-[60vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-gray-50 text-left text-xs uppercase text-gray-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Item</th>
                  <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Brand</th>
                  <th className="hidden px-4 py-2.5 font-medium lg:table-cell">Catalog #</th>
                  <th className="px-4 py-2.5 text-right font-medium">Qty</th>
                  <th className="px-4 py-2.5 text-center font-medium">Select</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-gray-500">
                      No inventory items available
                    </td>
                  </tr>
                )}
                {items.length > 0 && visibleItems.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-gray-500">
                      No items match your search
                    </td>
                  </tr>
                )}
                {visibleItems.map((item) => {
                  const isChecked = checked.has(item.id)
                  const inSelection = selected.some((s) => s.id === item.id)
                  return (
                    <tr
                      key={item.id}
                      onClick={() => toggle(item.id)}
                      className={cn('cursor-pointer hover:bg-gray-50', isChecked && 'bg-blue-50 hover:bg-blue-50')}
                    >
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-gray-900">{item.item}</p>
                        <p className="text-xs text-gray-500 sm:hidden">{[item.brand, item.catalog].filter(Boolean).join(' · ')}</p>
                        <p className="hidden text-xs text-gray-500 sm:block lg:hidden">{item.catalog}</p>
                        {inSelection && <p className="text-xs text-emerald-700">In list to consume</p>}
                      </td>
                      <td className="hidden px-4 py-2.5 text-gray-700 sm:table-cell">{item.brand}</td>
                      <td className="hidden px-4 py-2.5 text-gray-700 lg:table-cell">{item.catalog || ''}</td>
                      <td className={cn('px-4 py-2.5 text-right tabular-nums', item.current_quantity <= 0 ? 'text-red-600' : 'text-gray-900')}>
                        {item.current_quantity}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggle(item.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Select ${item.item}`}
                          className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="border-t border-gray-200 p-4">
            <Button className="w-full" onClick={addSelectedItems}>
              Add Items{checked.size ? ` (${checked.size})` : ''}
            </Button>
          </div>
        </section>

        {/* Items to consume */}
        <section
          className={cn('flex flex-col rounded-xl border border-gray-200 bg-white shadow-sm', mobileTab !== 'selected' && 'hidden md:flex')}
        >
          <div className="space-y-3 border-b border-gray-200 p-4">
            <h3 className="flex items-center gap-2 text-base font-semibold text-gray-900">
              <Activity className="h-4 w-4 text-gray-500" />
              Items to Consume
            </h3>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <NamePicker
                people={people}
                linkedName={linkedName}
                value={personName}
                onChange={(n) => {
                  setPersonName(n)
                  setNameInvalid(false)
                }}
                invalid={nameInvalid}
              />
              <Button variant="danger" onClick={consumeItems} loading={submitting} disabled={selected.length === 0}>
                Consume Selected
              </Button>
            </div>
          </div>

          <div className="flex-1 space-y-3 p-4">
            {selected.length === 0 ? (
              <p className="py-10 text-center text-sm text-gray-500">No items selected. Check items from the list and click &quot;Add Items&quot;.</p>
            ) : (
              selected.map((item) => (
                <div key={item.id} className="rounded-lg border border-gray-200 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900">{item.name}</p>
                      <p className="text-xs text-gray-500">
                        Brand: {item.brand || 'N/A'} · Current quantity: <span className="tabular-nums">{item.currentQuantity}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                      title="Remove"
                      aria-label={`Remove ${item.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <label className="mt-2 flex items-center gap-2 text-sm">
                    <span className="text-gray-700">Quantity to consume</span>
                    <input
                      type="number"
                      min={1}
                      max={item.currentQuantity}
                      step={1}
                      inputMode="numeric"
                      value={drafts[item.id] ?? String(item.consumeQuantity)}
                      onChange={(e) => setDrafts((d) => ({ ...d, [item.id]: e.target.value }))}
                      onBlur={() => commitQuantity(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitQuantity(item)
                      }}
                      className="w-24 rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </label>
                </div>
              ))
            )}
            {selected.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelected([])
                  setDrafts({})
                }}
                className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-red-600"
              >
                <X className="h-3 w-3" /> Clear list
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
