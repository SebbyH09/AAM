import { createClient } from '@/lib/supabase/server'
import Header from '@/components/layout/Header'
import { getInventorySettings } from '@/lib/inventory/server'
import type { InvQuote } from '@/types/inventory'
import QuotesClient, { type QuoteListRow, type PrepaidRow, type ItemOption } from './QuotesClient'

export const dynamic = 'force-dynamic'

export default async function QuotesPage() {
  const supabase = await createClient()

  const [settings, quotesRes, prepaidRes, itemsRes] = await Promise.all([
    getInventorySettings(supabase),
    supabase
      .from('inv_quotes')
      .select(
        'id, vendor, quote_number, quote_date, expiration_date, status, file_name, created_at, inv_quote_line_items(approval_status)',
      )
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('inv_prepaid_deliveries')
      .select('*, inv_prepaid_delivery_logs(id, received_at, quantity, spend)')
      .order('end_date', { ascending: true }),
    supabase
      .from('inv_items')
      .select('id, item, vendor, catalog')
      .eq('is_active', true)
      .order('item', { ascending: true }),
  ])

  const loadError = quotesRes.error || prepaidRes.error || itemsRes.error
  if (loadError) console.error('[quotes] List error:', loadError.message)

  const quotes: QuoteListRow[] = ((quotesRes.data ?? []) as (InvQuote & {
    inv_quote_line_items: { approval_status: string }[]
  })[]).map((q) => ({
    id: q.id,
    vendor: q.vendor,
    quote_number: q.quote_number,
    quote_date: q.quote_date,
    expiration_date: q.expiration_date,
    status: q.status,
    file_name: q.file_name,
    created_at: q.created_at,
    total: q.inv_quote_line_items?.length ?? 0,
    approved: (q.inv_quote_line_items ?? []).filter((li) => li.approval_status === 'approved').length,
  }))

  return (
    <div>
      <Header
        title="Vendor Quotes"
        subtitle="Upload a quote, then link its items to inventory and enter the prices beside a preview"
      />
      <div className="space-y-6 p-4 sm:p-6">
        <QuotesClient
          quotes={quotes}
          prepaid={(prepaidRes.data ?? []) as PrepaidRow[]}
          items={(itemsRes.data ?? []) as ItemOption[]}
          expiryAlertDays={settings.quote_expiry_alert_days ?? 30}
          loadError={loadError ? 'Failed to load quotes.' : null}
        />
      </div>
    </div>
  )
}
