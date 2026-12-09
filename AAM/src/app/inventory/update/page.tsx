import { createClient } from '@/lib/supabase/server'
import { getInventorySettings } from '@/lib/inventory/server'
import { loadAllItems, loadLocationInfo } from '@/lib/inventory/items'
import { computeMissingFields, DEFAULT_UPDATE_MONTHS, nowIso, resolveStored, UPDATE_TIMEFRAMES } from '@/lib/inventory/itemsShared'
import UpdateClient, { type FlaggedItem } from './UpdateClient'

export const dynamic = 'force-dynamic'

export default async function InventoryUpdatePage({ searchParams }: { searchParams: Promise<{ months?: string }> }) {
  const sp = await searchParams
  let months = parseInt(sp.months ?? '', 10)
  if (!UPDATE_TIMEFRAMES.some((o) => o.months === months)) months = DEFAULT_UPDATE_MONTHS

  const now = new Date(nowIso())
  const cutoff = new Date(now)
  cutoff.setMonth(cutoff.getMonth() - months)

  const supabase = await createClient()
  const settings = await getInventorySettings(supabase)

  const flagged: FlaggedItem[] = []
  let totalActive = 0
  let locationNames: string[] = []
  let error: string | null = null
  try {
    const [items, locationInfo] = await Promise.all([loadAllItems(supabase, true), loadLocationInfo(supabase)])
    totalActive = items.length
    locationNames = locationInfo.locationNames
    for (const item of items) {
      const missingFields = computeMissingFields(item)
      const refDate = item.last_reviewed_date || item.updated_at || item.created_at || null
      const isStale = refDate ? new Date(refDate) < cutoff : true
      const daysSince = refDate ? Math.floor((now.getTime() - new Date(refDate).getTime()) / 86_400_000) : null
      if (missingFields.length > 0 || isStale) {
        flagged.push({
          id: item.id,
          item: item.item,
          brand: item.brand || '',
          vendor: item.vendor || '',
          catalog: item.catalog || '',
          type: item.type || '',
          cost: Number(item.cost) || 0,
          storedLocations: resolveStored(item),
          stockedInLocations: item.stocked_in_locations || [],
          missingFields,
          isStale,
          daysSince,
        })
      }
    }
    // Missing-info items first (most missing fields first), then most stale
    flagged.sort((a, b) => {
      const am = a.missingFields.length
      const bm = b.missingFields.length
      if (bm > 0 !== am > 0) return (bm > 0 ? 1 : 0) - (am > 0 ? 1 : 0)
      if (bm !== am) return bm - am
      return (b.daysSince || 0) - (a.daysSince || 0)
    })
  } catch (e) {
    console.error('[inventory/update] load failed:', e)
    error = 'Failed to load update data'
  }

  return (
    <UpdateClient
      items={flagged}
      months={months}
      totalActive={totalActive}
      categories={settings.categories || []}
      locationNames={locationNames}
      error={error}
    />
  )
}
