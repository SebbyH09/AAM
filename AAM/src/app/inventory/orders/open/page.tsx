import Link from 'next/link'
import { Plus } from 'lucide-react'
import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { loadOpenOrders } from '@/lib/inventory/orders'
import type { InvOrder } from '@/types/inventory'
import OpenOrdersClient from './OpenOrdersClient'

export const dynamic = 'force-dynamic'

export default async function OpenOrdersPage() {
  const supabase = await createClient()
  let orders: InvOrder[] = []
  let error: string | null = null
  try {
    orders = await loadOpenOrders(supabase)
  } catch {
    error = 'Failed to load orders'
  }

  return (
    <div>
      <Header
        title="Open Orders"
        subtitle="Track orders awaiting receipt"
        actions={
          <Link
            href="/inventory/orders/new"
            className="hidden items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 sm:inline-flex"
          >
            <Plus className="h-4 w-4" />
            New Order
          </Link>
        }
      />
      <div className="p-4 sm:p-6">
        <OpenOrdersClient orders={orders} error={error} />
      </div>
    </div>
  )
}
