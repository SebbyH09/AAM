import Link from 'next/link'
import type { InvItem } from '@/types/inventory'
import { cn } from '@/lib/utils'

const DAY_MS = 86_400_000

function money(n: number | null | undefined) {
  return '$' + Number(n || 0).toFixed(2)
}
function shortDate(d: Date, utc = false) {
  return d.toLocaleDateString('en-US', utc ? { timeZone: 'UTC' } : undefined)
}

/**
 * Active quote / prepaid price tags for an item (Quote column of the
 * Inventory list). Amber when ending within 30 days, red once expired.
 */
export default function QuoteTags({
  item,
  now,
  className,
}: {
  item: Pick<InvItem, 'active_quote' | 'active_prepaid'>
  now: number
  className?: string
}) {
  const aq = item.active_quote?.quote_id ? item.active_quote : null
  const ap = item.active_prepaid?.prepaid_id ? item.active_prepaid : null
  if (!aq && !ap) return <span className="text-gray-400">—</span>

  let quote: React.ReactNode = null
  if (aq) {
    const exp = aq.expiration_date ? new Date(aq.expiration_date) : null
    const daysLeft = exp ? Math.ceil((exp.getTime() - now) / DAY_MS) : null
    const tone = daysLeft == null ? 'ok' : daysLeft < 0 ? 'expired' : daysLeft <= 30 ? 'soon' : 'ok'
    quote = (
      <Link
        href={`/inventory/quotes/${aq.quote_id}`}
        title="View quote"
        className={cn(
          'block rounded-md border px-2 py-1 text-xs leading-tight hover:shadow-sm',
          tone === 'expired' && 'border-red-200 bg-red-50 text-red-800',
          tone === 'soon' && 'border-amber-200 bg-amber-50 text-amber-800',
          tone === 'ok' && 'border-blue-200 bg-blue-50 text-blue-800',
        )}
      >
        <span className="font-semibold">#{aq.quote_number || 'Quote'}</span>{' '}
        {aq.quoted_price != null && <span className="font-semibold">{money(aq.quoted_price)}</span>}{' '}
        {aq.original_price != null && aq.original_price !== aq.quoted_price && (
          <span className="text-gray-500 line-through">{money(aq.original_price)}</span>
        )}
        {exp && (
          <span className="block opacity-80">
            exp {shortDate(exp)}
            {daysLeft != null && daysLeft < 0 ? ' (expired)' : daysLeft != null && daysLeft <= 30 ? ` (${daysLeft}d)` : ''}
          </span>
        )}
      </Link>
    )
  }

  let prepaid: React.ReactNode = null
  if (ap) {
    const end = ap.end_date ? new Date(ap.end_date) : null
    const start = ap.start_date ? new Date(ap.start_date) : null
    const today = new Date(now)
    today.setHours(0, 0, 0, 0)
    const daysLeft = end ? Math.ceil((end.getTime() - today.getTime()) / DAY_MS) : null
    const upcoming = !!start && start > today
    const tone = daysLeft != null && daysLeft < 0 ? 'expired' : daysLeft != null && daysLeft <= 30 ? 'soon' : 'ok'
    prepaid = (
      <Link
        href="/inventory/quotes#prepaid"
        title="View prepaid delivery"
        className={cn(
          'block rounded-md border px-2 py-1 text-xs leading-tight hover:shadow-sm',
          tone === 'expired' && 'border-red-200 bg-red-50 text-red-800',
          tone === 'soon' && 'border-amber-200 bg-amber-50 text-amber-800',
          tone === 'ok' && 'border-emerald-200 bg-emerald-50 text-emerald-800',
        )}
      >
        <span className="font-semibold">Prepaid{ap.reference_number ? ` #${ap.reference_number}` : ''}</span>{' '}
        {ap.unit_price != null && <span className="font-semibold">{money(ap.unit_price)}</span>}
        {end && (
          <span className="block opacity-80">
            {upcoming && start ? `starts ${shortDate(start, true)}` : `ends ${shortDate(end, true)}`}
            {daysLeft != null && daysLeft < 0 ? ' (ended)' : !upcoming && daysLeft != null && daysLeft <= 30 ? ` (${daysLeft}d)` : ''}
          </span>
        )}
      </Link>
    )
  }

  return (
    <div className={cn('flex min-w-[8rem] flex-col gap-1', className)}>
      {quote}
      {prepaid}
    </div>
  )
}
