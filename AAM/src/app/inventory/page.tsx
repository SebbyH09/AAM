import Link from 'next/link'
import { ClipboardCheck, Plus } from 'lucide-react'
import Header from '@/components/layout/Header'
import { createClient } from '@/lib/supabase/server'
import { emptyDashboard, loadDashboard, type DashboardData } from '@/lib/inventory/dashboard'
import DashboardClient from './_dashboard/DashboardClient'

export const dynamic = 'force-dynamic'

export default async function InventoryDashboardPage() {
  const supabase = await createClient()
  let data: DashboardData
  try {
    data = await loadDashboard(supabase)
  } catch (error) {
    console.error('Inventory dashboard error:', error)
    data = emptyDashboard('Failed to load dashboard data')
  }

  return (
    <div>
      <Header
        title="Inventory Dashboard"
        subtitle="Stock alerts, deliveries, consumption and cycle counts"
        actions={
          <div className="hidden items-center gap-2 sm:flex">
            <Link
              href="/inventory/cycle-counts"
              className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              <ClipboardCheck className="h-4 w-4" />
              Cycle counts
            </Link>
            <Link
              href="/inventory/orders/new"
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              New order
            </Link>
          </div>
        }
      />
      <div className="p-4 sm:p-6">
        <div className="mb-4 flex gap-2 sm:hidden">
          <Link
            href="/inventory/cycle-counts"
            className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-center text-sm font-medium text-gray-700"
          >
            Cycle counts
          </Link>
          <Link href="/inventory/orders/new" className="flex-1 rounded-lg bg-blue-600 px-3 py-2 text-center text-sm font-medium text-white">
            New order
          </Link>
        </div>
        <DashboardClient data={data} />
      </div>
    </div>
  )
}
