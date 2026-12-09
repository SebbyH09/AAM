import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { fetchAllRows, loadOpenOrders } from '@/lib/inventory/orders'
import type { InvItem } from '@/types/inventory'
import NewOrderClient, { type ShopItem } from './NewOrderClient'

export const dynamic = 'force-dynamic'

export default async function NewOrderPage() {
  const supabase = await createClient()
  let items: ShopItem[] = []
  let error: string | null = null

  try {
    const [rows, openOrders] = await Promise.all([
      fetchAllRows<InvItem>((from, to) =>
        supabase
          .from('inv_items')
          .select('id, item, brand, vendor, catalog, current_quantity, minimum_quantity, maximum_quantity, cost, alternate_items')
          .eq('is_active', true)
          .order('item')
          .range(from, to),
      ),
      loadOpenOrders(supabase),
    ])

    // Outstanding quantity per item across open/partial orders, so the page
    // can flag items that are already on order.
    const onOrder = new Map<string, { quantity: number; orderNumbers: string[] }>()
    for (const order of openOrders) {
      for (const oi of order.inv_order_items ?? []) {
        const outstanding = (oi.quantity_ordered || 0) - (oi.quantity_received || 0)
        if (outstanding <= 0 || !oi.item_id) continue
        const entry = onOrder.get(oi.item_id) ?? { quantity: 0, orderNumbers: [] }
        entry.quantity += outstanding
        if (!entry.orderNumbers.includes(order.order_number)) entry.orderNumbers.push(order.order_number)
        onOrder.set(oi.item_id, entry)
      }
    }

    items = rows.map((it) => ({
      id: it.id,
      name: it.item,
      brand: it.brand || '',
      vendor: it.vendor || '',
      catalog: it.catalog || '',
      currentQty: Number(it.current_quantity) || 0,
      minQty: Number(it.minimum_quantity) || 0,
      maxQty: Number(it.maximum_quantity) || 0,
      cost: Number(it.cost) || 0,
      alternates: (it.alternate_items || []).map((a) => ({
        brand: a.brand || '',
        vendor: a.vendor || '',
        catalog_number: a.catalog_number || '',
      })),
      onOrder: onOrder.get(it.id) ?? null,
    }))
  } catch {
    error = 'Failed to load inventory data'
  }

  return (
    <div>
      <Header title="New Order" subtitle="Browse inventory and add what you need to your cart" />
      <div className="p-4 sm:p-6">
        <NewOrderClient items={items} error={error} />
      </div>
    </div>
  )
}
