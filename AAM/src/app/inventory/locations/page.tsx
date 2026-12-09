import { createClient } from '@/lib/supabase/server'
import { linkedItemsFor } from '@/lib/inventory/locations'
import type { InvItem, InvLocation, InvLocationItem } from '@/types/inventory'
import LocationsClient, { type LocationView, type LocationInventoryOption } from './LocationsClient'

export const dynamic = 'force-dynamic'

export default async function LocationsPage() {
  const supabase = await createClient()

  const [locRes, itemsRes] = await Promise.all([
    supabase
      .from('inv_locations')
      .select('*, inv_location_items(*)')
      .order('name', { ascending: true })
      .order('sort_order', { referencedTable: 'inv_location_items', ascending: true }),
    supabase
      .from('inv_items')
      .select('id, item, location, stored_locations, stocked_in_locations, current_quantity')
      .eq('is_active', true)
      .order('item', { ascending: true }),
  ])

  const error = locRes.error || itemsRes.error
  if (error) console.error('[locations] Load error:', error.message)

  const inventoryItems = (itemsRes.data ?? []) as Pick<
    InvItem,
    'id' | 'item' | 'location' | 'stored_locations' | 'stocked_in_locations' | 'current_quantity'
  >[]

  // Attach the inventory items tied to each location (by stored / stocked-in
  // location name), which is what lets a location auto-populate its items.
  const locations: LocationView[] = ((locRes.data ?? []) as (InvLocation & { inv_location_items: InvLocationItem[] })[]).map(
    (loc) => ({
      id: loc.id,
      name: loc.name,
      description: loc.description,
      items: [...(loc.inv_location_items ?? [])].sort(
        (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at),
      ),
      linkedItems: linkedItemsFor(loc.name, inventoryItems),
    }),
  )

  const options: LocationInventoryOption[] = inventoryItems.map((i) => ({ id: i.id, item: i.item, location: i.location }))

  return (
    <div>
      <LocationsClient
        locations={locations}
        inventoryItems={options}
        loadError={error ? 'Failed to load locations data' : null}
      />
    </div>
  )
}
