import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { loadOpenOrders } from '@/lib/inventory/orders'
import type { InvOrder } from '@/types/inventory'
import ReceiveClient from './ReceiveClient'

export const dynamic = 'force-dynamic'

export default async function ReceiveOrderPage() {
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
      <Header title="Receive Items" subtitle="Mark items received against open orders" />
      <div className="p-4 sm:p-6">
        <ReceiveClient orders={orders} error={error} />
      </div>
    </div>
  )
}
