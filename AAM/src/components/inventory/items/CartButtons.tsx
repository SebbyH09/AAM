'use client'

import { Check, PackageMinus, ShoppingCart } from 'lucide-react'
import type { InvItem } from '@/types/inventory'
import { addToConsumeCart, addToOrderCart, useConsumeCart, useOrderCart } from '@/lib/inventory/cart'
import { cn } from '@/lib/utils'

type CartItem = Pick<
  InvItem,
  | 'id'
  | 'item'
  | 'brand'
  | 'vendor'
  | 'catalog'
  | 'cost'
  | 'current_quantity'
  | 'minimum_quantity'
  | 'maximum_quantity'
  | 'alternate_items'
>

export function addItemToOrderCart(item: CartItem) {
  addToOrderCart({
    itemId: item.id,
    name: item.item,
    brand: item.brand || '',
    vendor: item.vendor || '',
    catalog: item.catalog || '',
    quantity: 1,
    cost: Number(item.cost) || 0,
    currentQty: Number(item.current_quantity) || 0,
    minQty: Number(item.minimum_quantity) || 0,
    maxQty: Number(item.maximum_quantity) || 0,
    alternates: item.alternate_items || [],
  })
}

export function addItemToConsumeCart(item: CartItem) {
  addToConsumeCart({
    itemId: item.id,
    name: item.item,
    brand: item.brand || '',
    catalog: item.catalog || '',
    consumeQuantity: 1,
    currentQty: Number(item.current_quantity) || 0,
  })
}

/**
 * "Add to Order Cart" / "Add to Consume Cart" buttons. `compact` renders
 * icon-only buttons for table rows; otherwise labelled buttons.
 */
export default function CartButtons({
  item,
  compact = false,
  onAdded,
  className,
}: {
  item: CartItem
  compact?: boolean
  onAdded?: (text: string) => void
  className?: string
}) {
  const inOrder = !!useOrderCart()[item.id]
  const inConsume = !!useConsumeCart()[item.id]
  const outOfStock = (Number(item.current_quantity) || 0) <= 0

  const base = compact
    ? 'inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors disabled:cursor-default'
    : 'inline-flex flex-1 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors disabled:cursor-default'

  return (
    <div className={cn('flex gap-2', className)}>
      <button
        type="button"
        disabled={inOrder}
        title={inOrder ? 'In order cart' : 'Add to order cart'}
        onClick={() => {
          addItemToOrderCart(item)
          onAdded?.(`${item.item} added to order cart`)
        }}
        className={cn(
          base,
          inOrder
            ? 'border-green-200 bg-green-50 text-green-700'
            : 'border-blue-200 bg-white text-blue-700 hover:bg-blue-50',
        )}
      >
        {inOrder ? <Check className="h-4 w-4" /> : <ShoppingCart className="h-4 w-4" />}
        {!compact && (inOrder ? 'In Order Cart' : 'Add to Order Cart')}
      </button>
      <button
        type="button"
        disabled={inConsume || outOfStock}
        title={outOfStock ? 'Out of stock' : inConsume ? 'In consume cart' : 'Add to consume cart'}
        onClick={() => {
          addItemToConsumeCart(item)
          onAdded?.(`${item.item} added to consume cart`)
        }}
        className={cn(
          base,
          inConsume
            ? 'border-green-200 bg-green-50 text-green-700'
            : outOfStock
              ? 'border-gray-200 bg-gray-50 text-gray-300'
              : 'border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50',
        )}
      >
        {inConsume ? <Check className="h-4 w-4" /> : <PackageMinus className="h-4 w-4" />}
        {!compact && (inConsume ? 'In Consume Cart' : 'Add to Consume Cart')}
      </button>
    </div>
  )
}
