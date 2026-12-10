'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ClipboardList, ShoppingCart, PackageMinus } from 'lucide-react'
import { useConsumeCart, useOrderCart } from '@/lib/inventory/cart'
import { REQUISITIONS_EVENT, fetchPendingRequisitionLines } from '@/lib/inventory/requisitionCart'

/** Number of requisition lines waiting to be pulled into the Order Cart. */
function usePendingRequisitionCount(): number {
  const [count, setCount] = useState(0)
  useEffect(() => {
    let alive = true
    const refresh = () =>
      fetchPendingRequisitionLines()
        .then((lines) => alive && setCount(lines.length))
        .catch(() => {})
    refresh()
    window.addEventListener(REQUISITIONS_EVENT, refresh)
    return () => {
      alive = false
      window.removeEventListener(REQUISITIONS_EVENT, refresh)
    }
  }, [])
  return count
}

/** Floating order-cart / consume-cart buttons shown on every /inventory page. */
export default function FloatingCart() {
  const orderCount = Object.keys(useOrderCart()).length
  const consumeCount = Object.keys(useConsumeCart()).length
  const requisitionCount = usePendingRequisitionCount()
  const onCartPage = usePathname() === '/inventory/orders/cart'
  const showRequisitions = requisitionCount > 0 && !onCartPage
  if (orderCount === 0 && consumeCount === 0 && !showRequisitions) return null

  return (
    <div className="fixed bottom-6 right-6 z-40 flex flex-col gap-3">
      {showRequisitions && (
        <Link
          href="/inventory/orders/cart"
          title={`${requisitionCount} requisition item${requisitionCount !== 1 ? 's' : ''} to add to the Order Cart`}
          className="relative flex h-14 w-14 items-center justify-center rounded-full bg-amber-500 text-white shadow-lg hover:bg-amber-600"
        >
          <ClipboardList className="h-6 w-6" />
          <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-semibold">
            {requisitionCount}
          </span>
        </Link>
      )}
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
