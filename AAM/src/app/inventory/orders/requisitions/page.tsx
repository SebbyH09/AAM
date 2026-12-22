import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { fetchAllRows } from '@/lib/inventory/orders'
import { getInventorySettings } from '@/lib/inventory/server'
import { unitCost } from '@/lib/inventory/shared'
import type { InvCategory, InvItem } from '@/types/inventory'
import type { PickableItem } from '@/components/inventory/requisitions/AddToInventoryModal'
import RequisitionsClient, { type RequisitionLineRow } from './RequisitionsClient'

export const dynamic = 'force-dynamic'

/** How far back the page lists requisition lines. */
const LOOKBACK_DAYS = 365

const BASE_COLUMNS =
  'id, requisition_id, line_number, quantity, part_number, description, date_needed, unit_price, amount, department, gl_account, program, vendor, submitted_by, matched_item_id, matched_variant, cart_status, cart_updated_by, created_at, inv_requisitions(requisition_number, cart_number, submitted_date, source), inv_items(item)'
/** Added by add_requisition_analytics_and_pricing.sql. */
const PRICE_COLUMNS =
  'submitted_first_name, submitted_last_name, reference_price, price_difference, price_impact, price_status, price_reviewed_by'

function lookbackStart(): string {
  return new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString()
}

export default async function RequisitionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
  const supabase = await createClient()
  let lines: RequisitionLineRow[] = []
  let error: string | null = null
  let migrationNeeded = false
  let items: PickableItem[] = []
  let categories: InvCategory[] = []
  let defaults = { minQuantity: 0, maxQuantity: 0 }

  const since = lookbackStart()
  const load = (columns: string) =>
    fetchAllRows<RequisitionLineRow>((from, to) =>
      supabase
        .from('inv_requisition_lines')
        .select(columns)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .order('sort_order', { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: RequisitionLineRow[] | null; error: { message: string } | null }>,
    )

  try {
    try {
      lines = await load(`${BASE_COLUMNS}, ${PRICE_COLUMNS}`)
    } catch {
      lines = await load(BASE_COLUMNS)
      migrationNeeded = true
    }
  } catch {
    error = 'Failed to load requisitions. Has the add_requisitions_and_weekly_digest migration been run?'
  }

  try {
    const [settings, rows] = await Promise.all([
      getInventorySettings(supabase),
      fetchAllRows<Pick<InvItem, 'id' | 'item' | 'brand' | 'vendor' | 'catalog' | 'cost' | 'active_quote' | 'active_prepaid' | 'alternate_items'>>(
        (from, to) =>
          supabase
            .from('inv_items')
            .select('id, item, brand, vendor, catalog, cost, active_quote, active_prepaid, alternate_items')
            .eq('is_active', true)
            .order('item')
            .range(from, to),
      ),
    ])
    categories = settings.categories || []
    defaults = { minQuantity: settings.default_min_quantity || 0, maxQuantity: settings.default_max_quantity || 0 }
    items = rows.map((r) => ({
      id: r.id,
      item: r.item,
      brand: r.brand,
      vendor: r.vendor,
      catalog: r.catalog,
      price: unitCost(r),
      alternate_items: r.alternate_items || [],
    }))
  } catch (e) {
    console.error('[requisitions] could not load inventory items:', e)
  }

  return (
    <div>
      <Header title="Requisitions" subtitle="Items from order emails — matched items go to the Order Cart, everything is tracked here" />
      <div className="p-4 sm:p-6">
        <RequisitionsClient
          lines={lines}
          error={error}
          migrationNeeded={migrationNeeded}
          items={items}
          categories={categories}
          defaults={defaults}
          initialFilter={first(sp.filter)}
          initialSearch={first(sp.q)}
        />
      </div>
    </div>
  )
}
