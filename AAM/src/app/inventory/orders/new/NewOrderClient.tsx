'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, Check, Minus, Package, Plus, Search, ShoppingCart } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  addToOrderCart,
  removeFromOrderCart,
  updateOrderCartItem,
  useOrderCart,
  type CartVariant,
} from '@/lib/inventory/cart'
import { createRankedFilter, formatMoney, primaryVariant } from '@/lib/inventory/ordersShared'
import { useVariantPicker } from '../_components/useVariantPicker'

export interface ShopItem {
  id: string
  name: string
  brand: string
  vendor: string
  catalog: string
  currentQty: number
  minQty: number
  maxQty: number
  cost: number
  alternates: { brand: string; vendor: string; catalog_number: string }[]
  onOrder: { quantity: number; orderNumbers: string[] } | null
}

type Filter = 'all' | 'low' | 'onorder' | 'incart'
type Sort = 'name' | 'stock' | 'price-asc' | 'price-desc'

const isLow = (i: ShopItem) => i.minQty > 0 && i.currentQty <= i.minQty
const byName = (a: ShopItem, b: ShopItem) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
/** How well stocked an item is relative to its minimum (lower = more urgent). */
const stockRatio = (i: ShopItem) => (i.minQty > 0 ? i.currentQty / i.minQty : i.currentQty + 1000)
const sorters: Record<Sort, (a: ShopItem, b: ShopItem) => number> = {
  name: byName,
  stock: (a, b) => stockRatio(a) - stockRatio(b) || byName(a, b),
  'price-asc': (a, b) => a.cost - b.cost || byName(a, b),
  'price-desc': (a, b) => b.cost - a.cost || byName(a, b),
}

export default function NewOrderClient({ items, error }: { items: ShopItem[]; error: string | null }) {
  const cart = useOrderCart()
  const picker = useVariantPicker()
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('name')
  const [toast, setToast] = useState<string | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 120)
    return () => clearTimeout(t)
  }, [query])
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
  }, [])

  const lowCount = useMemo(() => items.filter(isLow).length, [items])
  const onOrderCount = useMemo(() => items.filter((i) => i.onOrder).length, [items])
  const cartEntries = Object.values(cart)
  const cartCount = cartEntries.length
  const cartTotal = cartEntries.reduce((s, e) => s + (e.cost || 0) * (e.quantity || 0), 0)

  const matcher = useMemo(
    () => createRankedFilter(items.map((i) => ({ key: i.id, text: [i.name, i.brand, i.vendor, i.catalog].filter(Boolean).join(' ') }))),
    [items],
  )

  const visible = useMemo(() => {
    const ranked = matcher(debounced)
    const list = items.filter((i) => {
      if (filter === 'low' && !isLow(i)) return false
      if (filter === 'incart' && !cart[i.id]) return false
      if (filter === 'onorder' && !(i.onOrder && i.onOrder.quantity > 0)) return false
      return ranked ? ranked.set.has(i.id) : true
    })
    if (ranked) {
      const rank = new Map(ranked.order.map((id, i) => [id, i]))
      return list.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
    }
    return list.sort(sorters[sort])
  }, [items, matcher, debounced, filter, sort, cart])

  function showToast(msg: string) {
    setToast(msg)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2500)
  }

  function addEntry(item: ShopItem, variant: CartVariant) {
    addToOrderCart({
      itemId: item.id,
      name: item.name,
      brand: item.brand,
      vendor: item.vendor,
      catalog: item.catalog,
      quantity: 1,
      cost: item.cost,
      currentQty: item.currentQty,
      minQty: item.minQty,
      maxQty: item.maxQty,
      alternates: item.alternates,
      selectedVariant: variant,
    })
  }

  /** Adds items to the cart, asking for a variant where alternates exist. */
  async function addItems(toConsider: ShopItem[]) {
    const fresh = toConsider.filter((i) => !cart[i.id])
    const direct = fresh.filter((i) => i.alternates.length === 0)
    const needChoice = fresh.filter((i) => i.alternates.length > 0)
    direct.forEach((i) => addEntry(i, primaryVariant(i)))
    const chosen = needChoice.length ? await picker.chooseMany(needChoice) : []
    chosen.forEach(({ baseItem, variant }) => addEntry(baseItem, variant))

    const added = [...direct, ...chosen.map((c) => c.baseItem)]
    if (added.length > 0) {
      showToast(added.length === 1 ? `${added[0].name} added to cart` : `${added.length} items added to cart`)
    }
  }

  function setQuantity(itemId: string, qty: number) {
    if (qty <= 0) removeFromOrderCart(itemId)
    else updateOrderCartItem(itemId, { quantity: qty })
  }

  const chips: { key: Filter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: items.length },
    { key: 'low', label: 'Low stock', count: lowCount },
    { key: 'onorder', label: 'On order', count: onOrderCount },
    { key: 'incart', label: 'In cart', count: cartCount },
  ]

  return (
    <div className="space-y-4">
      {picker.modal}

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="flex justify-end">
        <Link
          href="/inventory/orders/cart"
          className="inline-flex items-center gap-3 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-blue-700"
        >
          <ShoppingCart className="h-5 w-5" />
          <span className="flex flex-col leading-tight">
            <span>View Cart</span>
            <span className="text-xs font-normal text-blue-100">{formatMoney(cartTotal)}</span>
          </span>
          <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-white px-1.5 text-xs font-semibold text-blue-700">
            {cartCount}
          </span>
        </Link>
      </div>

      {lowCount > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div className="text-sm">
              <p className="font-semibold text-amber-900">Time to restock</p>
              <p className="text-amber-800">
                {lowCount} item{lowCount !== 1 ? 's are' : ' is'} at or below minimum quantity
              </p>
            </div>
          </div>
          <div className="flex gap-2 sm:ml-auto">
            <button
              type="button"
              onClick={() => {
                setFilter('low')
                gridRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-medium text-amber-800 hover:bg-amber-100"
            >
              Show items
            </button>
            <button
              type="button"
              onClick={() => addItems(items.filter(isLow))}
              className="rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-600"
            >
              Add all to cart
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search items, brand, vendor or catalog #..."
            autoComplete="off"
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter products">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => setFilter(c.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium',
                filter === c.key
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50',
              )}
            >
              {c.label}
              <span
                className={cn(
                  'rounded-full px-1.5 text-xs',
                  filter === c.key ? 'bg-blue-500 text-white' : 'bg-gray-100 text-gray-600',
                )}
              >
                {c.count}
              </span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          <span>Sort</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="name">Name (A–Z)</option>
            <option value="stock">Lowest stock first</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
          </select>
        </label>
      </div>

      {items.length > 0 && (
        <p className="text-sm text-gray-500">
          Showing {visible.length} of {items.length} item{items.length !== 1 ? 's' : ''}
        </p>
      )}

      <div ref={gridRef} className="grid scroll-mt-4 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {visible.map((item) => (
          <ProductCard
            key={item.id}
            item={item}
            entry={cart[item.id]}
            onAdd={() => addItems([item])}
            onQuantity={(q) => setQuantity(item.id, q)}
          />
        ))}
      </div>

      {visible.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white py-12 text-gray-500">
          <Search className="h-10 w-10 text-gray-300" />
          <p className="text-sm">
            {items.length === 0
              ? 'No inventory items available.'
              : filter === 'incart' && !debounced
                ? 'Your cart is empty.'
                : 'No items match your search.'}
          </p>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-gray-900 px-4 py-2 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  )
}

function ProductCard({
  item,
  entry,
  onAdd,
  onQuantity,
}: {
  item: ShopItem
  entry: { quantity: number; selectedVariant?: CartVariant } | undefined
  onAdd: () => void
  onQuantity: (q: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const low = isLow(item)
  const stock =
    item.currentQty <= 0
      ? { label: 'Out of stock', cls: 'bg-red-100 text-red-700' }
      : low
        ? { label: 'Low stock', cls: 'bg-amber-100 text-amber-800' }
        : { label: 'In stock', cls: 'bg-green-100 text-green-700' }
  const variant = entry?.selectedVariant

  return (
    <article
      className={cn(
        'flex flex-col rounded-xl border bg-white p-4 shadow-sm',
        entry ? 'border-blue-300 ring-1 ring-blue-200' : 'border-gray-200',
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', stock.cls)}>{stock.label}</span>
        {item.alternates.length > 0 && (
          <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-700" title="Has alternate product options">
            {item.alternates.length} alt
          </span>
        )}
      </div>
      <h3 className="font-semibold text-gray-900">{item.name}</h3>
      <div className="mt-1 flex flex-wrap gap-x-2 text-xs text-gray-500">
        {item.brand && <span>{item.brand}</span>}
        {item.catalog && <span className="font-mono">#{item.catalog}</span>}
      </div>
      {item.vendor && <div className="mt-0.5 text-xs text-gray-500">{item.vendor}</div>}
      <div className="mt-3 flex gap-3 text-sm text-gray-600">
        <span>
          <strong className="text-gray-900">{item.currentQty}</strong> on hand
        </span>
        {item.minQty > 0 && <span>Min {item.minQty}</span>}
      </div>
      {item.onOrder && (
        <div
          className="mt-2 flex items-center gap-1.5 rounded-md bg-blue-50 px-2 py-1 text-xs text-blue-700"
          title={`Open order${item.onOrder.orderNumbers.length !== 1 ? 's' : ''}: ${item.onOrder.orderNumbers.join(', ')}`}
        >
          <Package className="h-3.5 w-3.5" />
          <span>
            <strong>{item.onOrder.quantity}</strong> on order · {item.onOrder.orderNumbers.length} open order
            {item.onOrder.orderNumbers.length !== 1 ? 's' : ''}
          </span>
        </div>
      )}
      <div className="mt-auto flex items-end justify-between gap-2 pt-4">
        <span className="text-lg font-semibold text-gray-900">{formatMoney(item.cost)}</span>
        {!entry ? (
          <button
            type="button"
            onClick={onAdd}
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            Add to cart
          </button>
        ) : (
          <div className="flex flex-col items-end gap-1">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700">
              <Check className="h-3.5 w-3.5" />
              In cart
              {variant && !variant.isPrimary && (
                <span className="rounded bg-purple-100 px-1.5 text-purple-700">{variant.label}</span>
              )}
            </span>
            <div className="flex items-center rounded-lg border border-gray-300">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => onQuantity((entry.quantity || 1) - 1)}
                className="px-2 py-1 text-gray-600 hover:bg-gray-100"
              >
                <Minus className="h-4 w-4" />
              </button>
              <input
                type="number"
                min={1}
                aria-label="Quantity"
                value={draft ?? String(entry.quantity)}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => {
                  const v = parseInt(draft ?? '', 10)
                  if (v > 0) onQuantity(v)
                  setDraft(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                }}
                className="w-12 border-x border-gray-300 py-1 text-center text-sm focus:outline-none"
              />
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => onQuantity((entry.quantity || 1) + 1)}
                className="px-2 py-1 text-gray-600 hover:bg-gray-100"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  )
}
