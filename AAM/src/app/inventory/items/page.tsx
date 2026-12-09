import { createClient } from '@/lib/supabase/server'
import { getInventorySettings } from '@/lib/inventory/server'
import { loadAllItems, loadLocationInfo, loadOpenOrderCounts } from '@/lib/inventory/items'
import { nowIso } from '@/lib/inventory/itemsShared'
import type { InvItem } from '@/types/inventory'
import ItemsClient from './ItemsClient'

export const dynamic = 'force-dynamic'

export default async function InventoryItemsPage() {
  const supabase = await createClient()
  const settings = await getInventorySettings(supabase)

  let items: InvItem[] = []
  let openOrderCounts: Record<string, number> = {}
  let locationInfo = { locationNames: [] as string[], unlinkedLocationCount: 0 }
  let error: string | null = null
  try {
    ;[items, openOrderCounts, locationInfo] = await Promise.all([
      loadAllItems(supabase),
      loadOpenOrderCounts(supabase),
      loadLocationInfo(supabase),
    ])
  } catch (e) {
    console.error('[inventory/items] load failed:', e)
    error = 'Failed to load inventory data'
  }

  return (
    <ItemsClient
      items={items}
      openOrderCounts={openOrderCounts}
      categories={settings.categories || []}
      locationNames={locationInfo.locationNames}
      unlinkedLocationCount={locationInfo.unlinkedLocationCount}
      defaults={{
        minQuantity: Number(settings.default_min_quantity) || 0,
        maxQuantity: Number(settings.default_max_quantity) || 0,
        cycleCountInterval: settings.default_cycle_count_interval || 90,
        orderFrequencyPeriod: settings.default_order_frequency_period || 30,
      }}
      now={nowIso()}
      error={error}
    />
  )
}
