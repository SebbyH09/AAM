import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { getActor, getInventorySettings } from '@/lib/inventory/server'
import { fetchAllRows } from '@/lib/inventory/dashboard'
import ConsumeClient, { type ConsumeItem } from './ConsumeClient'

export const dynamic = 'force-dynamic'

export default async function ConsumePage() {
  const supabase = await createClient()
  let items: ConsumeItem[] = []
  let people: string[] = []
  let linkedName: string | null = null
  let error: string | null = null

  try {
    const settings = await getInventorySettings(supabase)
    const [rows, who] = await Promise.all([
      fetchAllRows<ConsumeItem>((from, to) =>
        supabase
          .from('inv_items')
          .select('id, item, brand, catalog, current_quantity')
          .eq('is_active', true)
          .order('item')
          .range(from, to),
      ),
      getActor(supabase, settings),
    ])
    items = rows.map((r) => ({ ...r, current_quantity: Number(r.current_quantity) || 0 }))
    people = (settings.people || []).map((p) => p.name).filter(Boolean)
    linkedName = who.linkedName
  } catch (e) {
    console.error('Consume page error:', e)
    error = 'Failed to load inventory data'
  }

  return (
    <div>
      <Header title="Consume Inventory" subtitle="Record items used or removed from stock" />
      <div className="p-4 sm:p-6">
        <ConsumeClient items={items} people={people} linkedName={linkedName} error={error} />
      </div>
    </div>
  )
}
