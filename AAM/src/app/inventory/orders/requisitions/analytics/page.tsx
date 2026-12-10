import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { loadRequisitionFilterOptions, type RequisitionFilterOptions } from '@/lib/inventory/requisitions/analytics'
import RequisitionAnalyticsClient from './RequisitionAnalyticsClient'

export const dynamic = 'force-dynamic'

export default async function RequisitionAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const supabase = await createClient()
  const sp = await searchParams
  const initialQuery: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(sp)) {
    const values = (Array.isArray(v) ? v : [v]).filter((x): x is string => !!x)
    if (values.length) initialQuery[k] = values
  }

  let filterOptions: RequisitionFilterOptions = { users: [], vendors: [], departments: [] }
  let error: string | null = null
  try {
    filterOptions = await loadRequisitionFilterOptions(supabase)
  } catch (e) {
    console.error('[requisitions/analytics] filter options failed:', e)
    error = 'Failed to load requisitions. Has the add_requisitions_and_weekly_digest migration been run?'
  }

  return (
    <div>
      <Header title="Requisition Analytics" subtitle="Who is ordering what, from whom, and what prices are doing" />
      <div className="p-4 sm:p-6">
        <RequisitionAnalyticsClient filterOptions={filterOptions} initialQuery={initialQuery} loadError={error} />
      </div>
    </div>
  )
}
