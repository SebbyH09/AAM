import { createClient } from '@/lib/supabase/server'
import Header from '@/components/layout/Header'
import { loadAnalyticsFilterOptions, type AnalyticsFilterOptions } from '@/lib/inventory/analytics'
import AnalyticsClient from './AnalyticsClient'

export const dynamic = 'force-dynamic'

export default async function InventoryAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const supabase = await createClient()
  const sp = await searchParams
  const initialQuery: Record<string, string> = {}
  for (const [k, v] of Object.entries(sp)) {
    const value = Array.isArray(v) ? v[0] : v
    if (value) initialQuery[k] = value
  }

  let filterOptions: AnalyticsFilterOptions = { items: [], users: [], categories: [], vendors: [] }
  let error: string | null = null
  try {
    filterOptions = await loadAnalyticsFilterOptions(supabase)
  } catch (e) {
    console.error('[inventory/analytics] filter options failed:', e)
    error = 'Failed to load filter options'
  }

  return (
    <div>
      <Header title="Inventory Analytics" subtitle="Spending, consumption, stock health and ordering" />
      <div className="p-4 sm:p-6">
        <AnalyticsClient filterOptions={filterOptions} initialQuery={initialQuery} loadError={error} />
      </div>
    </div>
  )
}
