'use client'

import Link from 'next/link'
import { ShoppingCart, PackageMinus } from 'lucide-react'
import { useConsumeCart, useOrderCart } from '@/lib/inventory/cart'

/** Floating order-cart / consume-cart buttons shown on every /inventory page. */
export default function FloatingCart() {
  const orderCount = Object.keys(useOrderCart()).length
  const consumeCount = Object.keys(useConsumeCart()).length
  if (orderCount === 0 && consumeCount === 0) return null

  return (
    <div className="fixed bottom-6 right-6 z-40 flex flex-col gap-3">
      {orderCount > 0 && (
        <Link
          href="/inventory/orders/cart"
          title="Order Cart"
          className="relative flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg hover:bg-blue-700"
        >
          <ShoppingCart className="h-6 w-6" />
          <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-semibold">
            {orderCount}
          </span>
        </Link>
      )}
      {consumeCount > 0 && (
        <Link
          href="/inventory/consume"
          title="Consume Cart"
          className="relative flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg hover:bg-emerald-700"
        >
          <PackageMinus className="h-6 w-6" />
          <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-semibold">
            {consumeCount}
          </span>
        </Link>
      )}
    </div>
  )
}
