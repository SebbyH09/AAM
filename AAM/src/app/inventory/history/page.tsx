import Link from 'next/link'
import { BarChart3 } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import Header from '@/components/layout/Header'
import { distinctHistoryUsers, historyItemOptions } from '@/lib/inventory/history'
import HistoryClient from './HistoryClient'

export const dynamic = 'force-dynamic'

export default async function InventoryHistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const supabase = await createClient()
  const sp = await searchParams
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''

  const [itemsResult, users] = await Promise.all([
    historyItemOptions(supabase).then(
      (list) => ({ list, error: null as string | null }),
      () => ({ list: [] as { id: string; item: string }[], error: 'Failed to load the item list' }),
    ),
    distinctHistoryUsers(supabase),
  ])
  const items = itemsResult.list
  const loadError = itemsResult.error

  return (
    <div>
      <Header
        title="Inventory History"
        subtitle="Every quantity change, order, count and edit"
        actions={
          <Link
            href="/inventory/analytics"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <BarChart3 className="h-4 w-4" />
            <span className="hidden sm:inline">View analytics</span>
          </Link>
        }
      />
      <div className="p-4 sm:p-6">
        <HistoryClient
          items={items}
          users={users}
          loadError={loadError}
          initial={{
            itemId: first(sp.item) || first(sp.itemId),
            changeType: first(sp.type) || first(sp.changeType),
            user: first(sp.user),
            search: first(sp.q),
          }}
        />
      </div>
    </div>
  )
}
