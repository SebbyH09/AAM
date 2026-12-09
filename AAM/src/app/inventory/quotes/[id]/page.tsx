import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import Header from '@/components/layout/Header'
import { getInventorySettings } from '@/lib/inventory/server'
import { loadLines, loadQuote } from '@/lib/inventory/quotesServer'
import QuoteDetailClient, { type DetailItemOption } from './QuoteDetailClient'

export const dynamic = 'force-dynamic'

export default async function QuoteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const quote = await loadQuote(supabase, id)

  if (!quote) {
    return (
      <div>
        <Header title="Quote" />
        <div className="p-4 sm:p-6">
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            Quote not found.{' '}
            <Link href="/inventory/quotes" className="font-medium underline">
              Back to all quotes
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const [lines, settings, { data: items }] = await Promise.all([
    loadLines(supabase, id),
    getInventorySettings(supabase),
    // Inventory items offered in the "tie to item" dropdowns.
    supabase
      .from('inv_items')
      .select('id, item, brand, vendor, catalog, cost')
      .eq('is_active', true)
      .order('item', { ascending: true }),
  ])

  return (
    <div>
      <Header title="Vendor Quote" subtitle={quote.file_name || 'Uploaded quote'} />
      <div className="p-4 sm:p-6">
        <QuoteDetailClient
          quote={quote}
          lines={lines}
          items={(items ?? []) as DetailItemOption[]}
          expiryAlertDays={settings.quote_expiry_alert_days ?? 30}
        />
      </div>
    </div>
  )
}
