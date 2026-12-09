import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { getActor, getInventorySettings } from '@/lib/inventory/server'
import { fetchAllRows, peopleNames } from '@/lib/inventory/orders'
import type { InvItem, InvPurchaseOrder } from '@/types/inventory'
import IncomingClient, { type IncomingInvItem } from './IncomingClient'

export const dynamic = 'force-dynamic'

export default async function IncomingOrdersPage() {
  const supabase = await createClient()
  let pos: InvPurchaseOrder[] = []
  let items: IncomingInvItem[] = []
  let people: string[] = []
  let linkedName: string | null = null
  let error: string | null = null

  try {
    const settings = await getInventorySettings(supabase)
    const [poRes, rows, actor] = await Promise.all([
      supabase
        .from('inv_purchase_orders')
        .select('id, source, email_metadata, parsed_data, status, created_at, email_received_at')
        .eq('status', 'pending_review')
        .order('created_at', { ascending: false }),
      fetchAllRows<InvItem>((from, to) =>
        supabase.from('inv_items').select('id, item, brand, catalog, vendor, cost').order('item').range(from, to),
      ),
      getActor(supabase, settings),
    ])
    if (poRes.error) throw new Error(poRes.error.message)
    pos = (poRes.data ?? []) as InvPurchaseOrder[]
    items = rows.map((it) => ({
      id: it.id,
      name: it.item,
      brand: it.brand || '',
      catalog: it.catalog || '',
      vendor: it.vendor || '',
      cost: Number(it.cost) || 0,
    }))
    people = peopleNames(settings.people)
    linkedName = actor.linkedName
  } catch {
    error = 'Failed to load incoming orders'
  }

  return (
    <div>
      <Header title="Incoming Orders" subtitle="Review purchase orders from Prendio and turn them into open orders" />
      <div className="p-4 sm:p-6">
        <IncomingClient pos={pos} items={items} people={people} linkedName={linkedName} error={error} />
      </div>
    </div>
  )
}
