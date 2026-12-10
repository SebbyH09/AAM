import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { getActor, getInventorySettings } from '@/lib/inventory/server'
import { fetchAllRows, peopleNames } from '@/lib/inventory/orders'
import type { InvItem } from '@/types/inventory'
import OrderCartClient, { type InventoryIndex } from './OrderCartClient'
import RequisitionCartPanel from '@/components/inventory/RequisitionCartPanel'

export const dynamic = 'force-dynamic'

/**
 * The cart itself lives in the browser (localStorage); current inventory data
 * is sent along so the page can show fresh stock, cost and alternates.
 */
export default async function OrderCartPage() {
  const supabase = await createClient()
  let index: InventoryIndex | null = null
  let error: string | null = null
  let people: string[] = []
  let linkedName: string | null = null

  try {
    const settings = await getInventorySettings(supabase)
    const [rows, actor] = await Promise.all([
      fetchAllRows<InvItem>((from, to) =>
        supabase
          .from('inv_items')
          .select('id, item, brand, vendor, catalog, current_quantity, minimum_quantity, maximum_quantity, cost, alternate_items')
          .eq('is_active', true)
          .range(from, to),
      ),
      getActor(supabase, settings),
    ])
    people = peopleNames(settings.people)
    linkedName = actor.linkedName
    index = {}
    for (const it of rows) {
      index[it.id] = {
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
      }
    }
  } catch {
    index = null
    error = 'Failed to load current inventory data'
  }

  return (
    <div>
      <Header title="Order Cart" subtitle="Review quantities and variants, then submit your order" />
      <div className="p-4 sm:p-6">
        <RequisitionCartPanel />
        <OrderCartClient index={index} error={error} people={people} linkedName={linkedName} />
      </div>
    </div>
  )
}
