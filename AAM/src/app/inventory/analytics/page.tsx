import { createClient } from '@/lib/supabase/server'
import Header from '@/components/layout/Header'
import { loadAnalyticsFilterOptions, type AnalyticsFilterOptions } from '@/lib/inventory/analytics'
import { loadRequisitionFilterOptions, type RequisitionFilterOptions } from '@/lib/inventory/requisitions/analytics'
import AnalyticsTabs, { type AnalyticsView } from './AnalyticsTabs'

export const dynamic = 'force-dynamic'

/**
 * Inventory and requisition analytics on one page, as two tabs. The tab is in
 * the `view` query parameter (`?view=requisitions`) so either can be linked to.
 */
export default async function InventoryAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const supabase = await createClient()
  const sp = await searchParams
  const query: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(sp)) {
    const values = (Array.isArray(v) ? v : [v]).filter((x): x is string => !!x)
    if (values.length) query[k] = values
  }
  const view: AnalyticsView = query.view?.[0] === 'requisitions' ? 'requisitions' : 'inventory'
  delete query.view

  const [inventory, requisitions] = await Promise.all([
    loadAnalyticsFilterOptions(supabase).then(
      (options) => ({ options, error: null }),
      (e) => {
        console.error('[inventory/analytics] filter options failed:', e)
        return { options: { items: [], users: [], categories: [], vendors: [] } as AnalyticsFilterOptions, error: 'Failed to load filter options' }
      },
    ),
    loadRequisitionFilterOptions(supabase).then(
      (options) => ({ options, error: null }),
      (e) => {
        console.error('[requisitions/analytics] filter options failed:', e)
        return {
          options: { users: [], vendors: [], departments: [] } as RequisitionFilterOptions,
          error: 'Failed to load requisitions. Has the add_requisitions_and_weekly_digest migration been run?',
        }
      },
    ),
  ])

  return (
    <div>
      <Header title="Analytics" subtitle="Inventory spending, consumption and stock health, and who is requisitioning what" />
      <div className="p-4 sm:p-6">
        <AnalyticsTabs
          initialView={view}
          initialQuery={query}
          inventoryOptions={inventory.options}
          inventoryError={inventory.error}
          requisitionOptions={requisitions.options}
          requisitionError={requisitions.error}
        />
      </div>
    </div>
  )
}
