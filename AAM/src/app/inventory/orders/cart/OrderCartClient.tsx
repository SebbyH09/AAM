'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { CheckCircle2, ChevronLeft, Minus, Plus, ShoppingCart } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import NamePicker, { nameMissing } from '@/components/inventory/NamePicker'
import { cn } from '@/lib/utils'
import {
  clearOrderCart,
  getOrderCart,
  removeFromOrderCart,
  updateOrderCartItem,
  useOrderCart,
  type CartVariant,
  type OrderCartEntry,
} from '@/lib/inventory/cart'
import { formatMoney, primaryVariant } from '@/lib/inventory/ordersShared'
import { useVariantPicker } from '../_components/useVariantPicker'

export type InventoryIndex = Record<
  string,
  {
    name: string
    brand: string
    vendor: string
    catalog: string
    currentQty: number
    minQty: number
    maxQty: number
    cost: number
    alternates: { brand: string; vendor: string; catalog_number: string }[]
  }
>

const NO_VENDOR = 'No vendor'
const noop = () => () => {}

function variantOf(entry: OrderCartEntry): CartVariant {
  return entry.selectedVariant || primaryVariant(entry)
}

export default function OrderCartClient({
  index,
  error,
  people,
  linkedName,
}: {
  /** null = couldn't load fresh inventory data */
  index: InventoryIndex | null
  error: string | null
  people: string[]
  linkedName: string | null
}) {
  const cart = useOrderCart()
  const hydrated = useSyncExternalStore(noop, () => true, () => false)
  const picker = useVariantPicker()
  const [notes, setNotes] = useState('')
  const [personName, setPersonName] = useState('')
  const [nameInvalid, setNameInvalid] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [successNumber, setSuccessNumber] = useState<string | null>(null)

  // Refresh cart entries with current inventory data. Items added from other
  // pages don't carry vendor or alternates, and stock/cost may have changed.
  useEffect(() => {
    if (!index) return
    const current = getOrderCart()
    for (const [itemId, entry] of Object.entries(current)) {
      const fresh = index[itemId]
      if (!fresh) continue
      const variant = entry.selectedVariant
      const altIdx = variant && !variant.isPrimary ? parseInt(String(variant.label).replace(/\D/g, ''), 10) - 1 : -1
      const alt = altIdx >= 0 ? fresh.alternates[altIdx] : undefined
      updateOrderCartItem(itemId, {
        name: fresh.name,
        brand: fresh.brand,
        vendor: fresh.vendor,
        catalog: fresh.catalog,
        cost: fresh.cost,
        currentQty: fresh.currentQty,
        minQty: fresh.minQty,
        maxQty: fresh.maxQty,
        alternates: fresh.alternates,
        // Primary, or an alternate that no longer exists → primary
        selectedVariant: alt
          ? { label: variant!.label, brand: alt.brand, vendor: alt.vendor, catalog: alt.catalog_number, isPrimary: false }
          : primaryVariant(fresh),
      })
    }
  }, [index])

  const entries = Object.values(cart)

  // Group lines by the vendor they'll be ordered from.
  const groups = new Map<string, OrderCartEntry[]>()
  for (const e of entries) {
    const v = variantOf(e).vendor || NO_VENDOR
    groups.set(v, [...(groups.get(v) ?? []), e])
  }
  const vendors = [...groups.keys()].sort((a, b) => {
    if (a === NO_VENDOR) return 1
    if (b === NO_VENDOR) return -1
    return a.localeCompare(b, undefined, { sensitivity: 'base' })
  })
  const units = entries.reduce((s, e) => s + (e.quantity || 0), 0)
  const total = entries.reduce((s, e) => s + (e.cost || 0) * (e.quantity || 0), 0)

  async function changeVariant(entry: OrderCartEntry) {
    const v = await picker.choose(entry, variantOf(entry))
    if (v) updateOrderCartItem(entry.itemId, { selectedVariant: v })
  }

  async function submit() {
    const current = Object.values(getOrderCart())
    if (current.length === 0) return
    if (nameMissing(people, linkedName, personName)) {
      setNameInvalid(true)
      setSubmitError('Please choose your name.')
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    try {
      const res = await fetch('/api/inventory/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: current.map((e) => {
            const v = variantOf(e)
            return {
              itemId: e.itemId,
              quantity: e.quantity,
              variant: {
                label: v.label || 'Primary',
                brand: v.brand || '',
                vendor: v.vendor || '',
                catalog: v.catalog || '',
                isPrimary: v.isPrimary !== false,
              },
            }
          }),
          notes: notes.trim(),
          personName,
        }),
      })
      const result = await res.json().catch(() => ({}))
      if (res.ok) {
        clearOrderCart()
        setNotes('')
        setSuccessNumber(result.orderNumber)
      } else {
        setSubmitError(result.message || 'Failed to create order')
      }
    } catch {
      setSubmitError('Network error. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  if (successNumber) {
    return (
      <Card className="mx-auto max-w-lg p-8 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" />
        <h2 className="mt-3 text-lg font-semibold text-gray-900">Order submitted</h2>
        <p className="mt-1 text-sm text-gray-600">
          Order <strong>{successNumber}</strong> was created successfully.
        </p>
        <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
          <Link href="/inventory/orders/open" className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            View open orders
          </Link>
          <Link href="/inventory/orders/new" className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
            Start a new order
          </Link>
        </div>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      {picker.modal}
      <Link href="/inventory/orders/new" className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700">
        <ChevronLeft className="h-4 w-4" />
        Continue shopping
      </Link>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {hydrated && entries.length === 0 && (
        <Card className="mx-auto max-w-lg p-8 text-center">
          <ShoppingCart className="mx-auto h-12 w-12 text-gray-300" />
          <h2 className="mt-3 text-lg font-semibold text-gray-900">Your cart is empty</h2>
          <p className="mt-1 text-sm text-gray-600">Browse inventory and add the items you need to order.</p>
          <Link href="/inventory/orders/new" className="mt-6 inline-block rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
            Browse items
          </Link>
        </Card>
      )}

      {entries.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
          <section className="space-y-4" aria-label="Cart items">
            {vendors.map((vendor) => {
              const lines = [...groups.get(vendor)!].sort((a, b) => String(a.name).localeCompare(String(b.name)))
              const subtotal = lines.reduce((s, e) => s + (e.cost || 0) * (e.quantity || 0), 0)
              return (
                <Card key={vendor}>
                  <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
                    <h3 className="font-semibold text-gray-900">{vendor}</h3>
                    <span className="text-sm text-gray-500">
                      {lines.length} item{lines.length !== 1 ? 's' : ''} · {formatMoney(subtotal)}
                    </span>
                  </div>
                  <div className="divide-y divide-gray-100">
                    {lines.map((entry) => (
                      <CartLine
                        key={entry.itemId}
                        entry={entry}
                        missing={!!index && !index[entry.itemId]}
                        onChangeVariant={() => changeVariant(entry)}
                      />
                    ))}
                  </div>
                </Card>
              )
            })}
          </section>

          <aside>
            <Card className="space-y-4 p-4 lg:sticky lg:top-4">
              <h2 className="font-semibold text-gray-900">Order summary</h2>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-gray-500">Items</dt>
                  <dd className="font-medium">{entries.length}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-gray-500">Total units</dt>
                  <dd className="font-medium">{units}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-gray-500">Vendors</dt>
                  <dd className="font-medium">{vendors.length}</dd>
                </div>
                <div className="flex justify-between border-t border-gray-200 pt-2 text-base">
                  <dt className="font-semibold text-gray-900">Estimated total</dt>
                  <dd className="font-semibold text-gray-900">{formatMoney(total)}</dd>
                </div>
              </dl>
              <label className="block space-y-1 text-sm">
                <span className="font-medium text-gray-700">Order notes</span>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional notes for this order..."
                  className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </label>
              <NamePicker
                people={people}
                linkedName={linkedName}
                value={personName}
                onChange={(n) => {
                  setPersonName(n)
                  if (n) setNameInvalid(false)
                }}
                invalid={nameInvalid}
                className="flex-wrap"
              />
              {submitError && <p className="text-sm text-red-600">{submitError}</p>}
              <Button className="w-full" onClick={submit} loading={submitting}>
                {submitting ? 'Submitting...' : 'Submit Order'}
              </Button>
              <button
                type="button"
                onClick={() => {
                  if (confirm('Remove all items from the cart?')) clearOrderCart()
                }}
                className="w-full text-center text-sm text-gray-500 hover:text-red-600"
              >
                Clear cart
              </button>
            </Card>
          </aside>
        </div>
      )}
    </div>
  )
}

function CartLine({
  entry,
  missing,
  onChangeVariant,
}: {
  entry: OrderCartEntry
  missing: boolean
  onChangeVariant: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const variant = variantOf(entry)
  const low = entry.minQty > 0 && entry.currentQty <= entry.minQty
  const meta = [variant.brand, variant.catalog ? '#' + variant.catalog : ''].filter(Boolean).join(' · ')
  const hasAlternates = (entry.alternates || []).length > 0
  const qty = entry.quantity || 1

  return (
    <div className="grid grid-cols-[1fr_auto] gap-3 px-4 py-3 sm:grid-cols-[1fr_auto_auto_auto] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 font-medium text-gray-900">
          {entry.name}
          {!variant.isPrimary && (
            <span className="rounded bg-purple-100 px-1.5 text-xs font-medium text-purple-700">{variant.label}</span>
          )}
          {missing && (
            <span className="rounded bg-red-100 px-1.5 text-xs font-medium text-red-700">No longer active</span>
          )}
        </div>
        {meta && <div className="text-xs text-gray-500">{meta}</div>}
        <div className={cn('text-xs', low ? 'font-medium text-amber-700' : 'text-gray-500')}>
          {entry.currentQty || 0} on hand{entry.minQty > 0 ? ` · min ${entry.minQty}` : ''}
        </div>
        <div className="mt-1 flex gap-3 text-xs">
          {hasAlternates && (
            <button type="button" onClick={onChangeVariant} className="font-medium text-blue-600 hover:underline">
              Change variant
            </button>
          )}
          <button type="button" onClick={() => removeFromOrderCart(entry.itemId)} className="font-medium text-red-600 hover:underline">
            Remove
          </button>
        </div>
      </div>
      <div className="text-right text-sm text-gray-600 sm:order-none">
        {formatMoney(entry.cost)}
        <span className="text-xs text-gray-400"> each</span>
      </div>
      <div className="flex items-center rounded-lg border border-gray-300">
        <button
          type="button"
          aria-label="Decrease quantity"
          onClick={() => qty > 1 && updateOrderCartItem(entry.itemId, { quantity: qty - 1 })}
          className="px-2 py-1 text-gray-600 hover:bg-gray-100"
        >
          <Minus className="h-4 w-4" />
        </button>
        <input
          type="number"
          min={1}
          aria-label="Quantity"
          value={draft ?? String(qty)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const v = parseInt(draft ?? '', 10)
            if (v > 0) updateOrderCartItem(entry.itemId, { quantity: v })
            setDraft(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
          className="w-14 border-x border-gray-300 py-1 text-center text-sm focus:outline-none"
        />
        <button
          type="button"
          aria-label="Increase quantity"
          onClick={() => updateOrderCartItem(entry.itemId, { quantity: qty + 1 })}
          className="px-2 py-1 text-gray-600 hover:bg-gray-100"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
      <div className="text-right text-sm font-semibold text-gray-900 sm:w-24">{formatMoney((entry.cost || 0) * (entry.quantity || 0))}</div>
    </div>
  )
}
