import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import Header from '@/components/layout/Header'
import { Card } from '@/components/ui/Card'
import { getInventorySettings } from '@/lib/inventory/server'
import { fetchAllRows, getItem, loadLocationInfo } from '@/lib/inventory/items'
import { buildItemDetails, type DetailOrder, type DetailPrepaid } from '@/lib/inventory/itemsDetails'
import { resolveStored, UUID_RE } from '@/lib/inventory/itemsShared'
import type { InvChangeType, InvHistory } from '@/types/inventory'
import { cn } from '@/lib/utils'
import ItemDetailActions from './ItemDetailActions'
import MonthlyBarChart from './MonthlyBarChart'

export const dynamic = 'force-dynamic'

const HISTORY_LIMIT = 5000
const HISTORY_SHOWN = 250

const money = (n: number | null | undefined) =>
  '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num = (n: number | null | undefined, d = 1) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: d })
const day = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'
const dayUtc = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—'
const dateTime = (d: string | null | undefined) =>
  d
    ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '—'

const TYPE_LABELS: Record<InvChangeType, string> = {
  quantity_change: 'Quantity Change',
  quantity_consumed: 'Consumed',
  item_used: 'Item Used',
  order_placed: 'Order Placed',
  order_cancelled: 'Order Cancelled',
  prepaid_received: 'Prepaid Received',
  cycle_count: 'Cycle Count',
  item_created: 'Created',
  item_updated: 'Updated',
  item_deleted: 'Deleted',
}

const TYPE_COLORS: Partial<Record<InvChangeType, string>> = {
  quantity_consumed: 'bg-orange-100 text-orange-800',
  item_used: 'bg-orange-100 text-orange-800',
  quantity_change: 'bg-blue-100 text-blue-800',
  order_placed: 'bg-purple-100 text-purple-800',
  order_cancelled: 'bg-gray-100 text-gray-700',
  prepaid_received: 'bg-emerald-100 text-emerald-800',
  cycle_count: 'bg-indigo-100 text-indigo-800',
  item_created: 'bg-green-100 text-green-800',
  item_updated: 'bg-sky-100 text-sky-800',
  item_deleted: 'bg-red-100 text-red-800',
}

function Info({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-gray-500">{k}</dt>
          <dd className="min-w-0 break-words text-gray-900">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function Flag({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{children}</span>
}

function Muted({ children }: { children: React.ReactNode }) {
  return <span className="text-gray-500">{children}</span>
}

function SectionTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-base font-semibold text-gray-900">{title}</h2>
      {sub && <p className="mt-0.5 text-sm text-gray-500">{sub}</p>}
    </div>
  )
}

const th = 'px-3 py-2 text-left text-xs font-medium uppercase tracking-wider text-gray-500'
const td = 'px-3 py-2 text-gray-700'

export default async function ItemDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) redirect('/inventory/items')
  const supabase = await createClient()

  const item = await getItem(supabase, id).catch(() => null)
  if (!item) redirect('/inventory/items')

  const [settings, history, ordersRes, prepaidRes, locationInfo] = await Promise.all([
    getInventorySettings(supabase),
    fetchAllRows<InvHistory>(
      (from, to) =>
        supabase
          .from('inv_history')
          .select('*')
          .eq('item_id', id)
          .order('change_date', { ascending: false })
          .range(from, to),
      HISTORY_LIMIT,
    ).catch(() => [] as InvHistory[]),
    supabase
      .from('inv_orders')
      .select('id, order_number, created_at, created_by, expected_delivery_date, inv_order_items!inner(item_id, quantity_ordered, quantity_received)')
      .in('status', ['open', 'partial'])
      .eq('inv_order_items.item_id', id)
      .order('created_at', { ascending: false }),
    supabase
      .from('inv_prepaid_deliveries')
      .select('id, vendor, reference_number, quantity_per_month, start_date, end_date, inv_prepaid_delivery_logs(id)')
      .eq('inventory_item_id', id)
      .order('end_date', { ascending: false }),
    loadLocationInfo(supabase),
  ])

  const details = buildItemDetails({
    item,
    history,
    openOrders: (ordersRes.data ?? []) as DetailOrder[],
    prepaid: (prepaidRes.data ?? []) as DetailPrepaid[],
    settings,
  })

  const o = details.outlook
  const stored = resolveStored(item)
  const stocked = item.stocked_in_locations || []
  const current = Number(item.current_quantity) || 0
  const stockTone = current === 0 ? 'bad' : o.belowMin ? 'warn' : 'ok'
  const priceSourceLabel = { prepaid: 'prepaid price', quote: 'quote price', cost: 'item cost' }[details.price.source]
  const active = item.is_active !== false
  const shownHistory = history.slice(0, HISTORY_SHOWN)
  const aq = item.active_quote?.quote_id ? item.active_quote : null
  const ap = item.active_prepaid?.prepaid_id ? item.active_prepaid : null
  const alternates = item.alternate_items || []

  const kpis: { label: string; value: string; sub: string; tone?: string }[] = [
    {
      label: 'On hand',
      value: num(current, 0),
      sub: `Min ${num(item.minimum_quantity, 0)} · Max ${num(item.maximum_quantity, 0)}`,
      tone: stockTone,
    },
    {
      label: 'Days of stock left',
      value: o.daysOfStock == null ? '—' : num(o.daysOfStock, 0),
      sub: o.stockoutDate ? `Runs out ~${day(o.stockoutDate)}` : 'No recent usage',
    },
    {
      label: 'Used, last 30 days',
      value: num(details.windows[0].used, 0),
      sub: `~${num(o.avgMonthly)} / month (last ${o.lookbackDays} days)`,
    },
    {
      label: 'Spend, last 30 days',
      value: money(details.windows[0].spend),
      sub: `${money(details.windows[2].spend)} in the last year`,
    },
    {
      label: 'On order',
      value: num(details.onOrder, 0),
      sub: `${details.incoming.length} open order${details.incoming.length === 1 ? '' : 's'}`,
    },
  ]

  return (
    <div>
      <Header
        title={item.item}
        subtitle={[item.brand, item.vendor, item.catalog ? `Cat# ${item.catalog}` : null].filter(Boolean).join(' · ') || 'No brand / vendor set'}
        actions={
          <ItemDetailActions
            item={item}
            categories={settings.categories || []}
            locationNames={locationInfo.locationNames}
            defaults={{
              minQuantity: Number(settings.default_min_quantity) || 0,
              maxQuantity: Number(settings.default_max_quantity) || 0,
              cycleCountInterval: settings.default_cycle_count_interval || 90,
              orderFrequencyPeriod: settings.default_order_frequency_period || 30,
            }}
          />
        }
      />

      <div className="space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/inventory/items" className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700">
            <ArrowLeft className="h-4 w-4" /> Inventory Items
          </Link>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-xs font-medium',
              active ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-600',
            )}
          >
            {active ? 'Active' : 'Inactive'}
          </span>
          {item.type && <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">{item.type}</span>}
        </div>

        {/* Headline numbers */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {kpis.map((k) => (
            <div
              key={k.label}
              className={cn(
                'rounded-xl border bg-white p-4 shadow-sm',
                k.tone === 'bad' ? 'border-red-300 bg-red-50' : k.tone === 'warn' ? 'border-amber-300 bg-amber-50' : 'border-gray-200',
              )}
            >
              <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{k.label}</p>
              <p className="mt-1 text-2xl font-bold text-gray-900">{k.value}</p>
              <p className="mt-1 text-xs text-gray-500">{k.sub}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Item information */}
          <Card className="p-5">
            <SectionTitle title="Item information" />
            <Info
              rows={[
                ['Item', item.item],
                ['Brand', item.brand || '—'],
                ['Vendor', item.vendor || '—'],
                ['Catalog #', item.catalog || '—'],
                ['Category', item.type || '—'],
                ['Stored', stored.join(', ') || '—'],
                ['Stocked in', stocked.join(', ') || '—'],
                ['Current / Min / Max', `${num(current, 0)} / ${num(item.minimum_quantity, 0)} / ${num(item.maximum_quantity, 0)}`],
                ['Cost per unit', money(item.cost)],
                [
                  'Price used for spend',
                  <>
                    {money(details.price.cost)} <Muted>({priceSourceLabel})</Muted>
                  </>,
                ],
                ['Cycle counts', item.use_cycle_count === false ? 'Off' : `Every ${item.cycle_count_interval || 90} days`],
                ['Last cycle count', day(item.last_cycle_count)],
                ['Last used', day(item.last_used_date)],
                ['Order frequency period', `${item.order_frequency_period || 30} days`],
                ['Last reviewed', day(item.last_reviewed_date)],
                ['Added', day(item.created_at)],
                ['Last updated', day(item.updated_at)],
              ]}
            />

            {alternates.length > 0 && (
              <>
                <h3 className="mb-2 mt-5 text-sm font-semibold text-gray-900">Alternates</h3>
                <ul className="space-y-1 text-sm text-gray-700">
                  {alternates.map((a, i) => (
                    <li key={i}>
                      {[a.brand, a.vendor, a.catalog_number ? `Cat# ${a.catalog_number}` : null].filter(Boolean).join(' · ') || '—'}
                    </li>
                  ))}
                </ul>
              </>
            )}

            {(aq || ap) && (
              <>
                <h3 className="mb-2 mt-5 text-sm font-semibold text-gray-900">Pricing</h3>
                <ul className="space-y-1 text-sm text-gray-700">
                  {aq && (
                    <li>
                      <Link href={`/inventory/quotes/${aq.quote_id}`} className="text-blue-600 hover:underline">
                        Quote #{aq.quote_number || '—'}
                      </Link>{' '}
                      from {aq.vendor || 'vendor'}: <strong>{aq.quoted_price != null ? money(aq.quoted_price) : '—'}</strong>{' '}
                      <Muted>expires {day(aq.expiration_date)}</Muted>
                    </li>
                  )}
                  {ap && (
                    <li>
                      <Link href="/inventory/quotes#prepaid" className="text-blue-600 hover:underline">
                        Prepaid{ap.reference_number ? ` #${ap.reference_number}` : ''}
                      </Link>{' '}
                      from {ap.vendor || 'vendor'}: <strong>{ap.unit_price != null ? money(ap.unit_price) : '—'}</strong> / unit{' '}
                      <Muted>
                        {dayUtc(ap.start_date)} – {dayUtc(ap.end_date)}
                      </Muted>
                    </li>
                  )}
                </ul>
              </>
            )}
          </Card>

          {/* Future outlook */}
          <Card className="p-5">
            <SectionTitle
              title="Future outlook"
              sub={`Based on average usage over the last ${o.lookbackDays} days and a ${o.leadTimeDays}-day lead time.`}
            />
            {o.avgDaily <= 0 && (
              <p className="mb-4 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">
                No usage recorded in the last {o.lookbackDays} days, so there&apos;s nothing to project from yet.
              </p>
            )}
            <Info
              rows={[
                ['Average usage', `${num(o.avgDaily * 7)} / week · ${num(o.avgMonthly)} / month`],
                ['Stock lasts', o.daysOfStock == null ? '—' : `${num(o.daysOfStock, 0)} days (until ~${day(o.stockoutDate)})`],
                ['Including on order', o.daysOfStockWithOrders == null ? '—' : `${num(o.daysOfStockWithOrders, 0)} days`],
                ['Hits minimum', o.belowMin ? <Flag>At or below minimum now</Flag> : o.minDate ? `~${day(o.minDate)}` : '—'],
                [
                  'Reorder by',
                  o.reorderNow ? (
                    <>
                      <Flag>Now</Flag> {o.reorderBy && <Muted>(lead time is {o.leadTimeDays} days)</Muted>}
                    </>
                  ) : o.reorderBy ? (
                    <>
                      ~{day(o.reorderBy)} {o.onOrder > 0 && <Muted>(counting {num(o.onOrder, 0)} on order)</Muted>}
                    </>
                  ) : (
                    '—'
                  ),
                ],
                [
                  'Suggested order',
                  <>
                    {o.suggestedOrder > 0 ? `${num(o.suggestedOrder, 0)} units` : 'None needed'}{' '}
                    {o.onOrder > 0 && <Muted>(after {num(o.onOrder, 0)} on order)</Muted>}
                  </>,
                ],
                ...(o.prepaidMonthlyQty > 0
                  ? ([['Prepaid deliveries', `${num(o.prepaidMonthlyQty, 0)} / month still to come`]] as [string, React.ReactNode][])
                  : []),
                ['Projected spend', `${money(o.projectedSpend30)} next 30 days · ${money(o.projectedSpend90)} next 90 days`],
                [
                  'Next cycle count',
                  item.use_cycle_count === false ? (
                    'Off'
                  ) : !item.last_cycle_count ? (
                    <Flag>Never counted</Flag>
                  ) : o.cycleCountOverdue ? (
                    <Flag>Overdue since {day(o.nextCycleCount)}</Flag>
                  ) : (
                    day(o.nextCycleCount)
                  ),
                ],
              ]}
            />
          </Card>
        </div>

        {/* Usage & spend */}
        <Card className="p-5">
          <SectionTitle title="Usage & spend" />
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className={th} />
                  <th className={th}>Last 30 days</th>
                  <th className={th}>Last 90 days</th>
                  <th className={th}>Last 365 days</th>
                  <th className={th}>All time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                <tr>
                  <th className={cn(td, 'text-left font-medium')}>Used</th>
                  {details.windows.map((w) => (
                    <td key={w.days} className={td}>
                      {num(w.used, 0)}
                    </td>
                  ))}
                  <td className={td}>{num(details.totals.used, 0)}</td>
                </tr>
                <tr>
                  <th className={cn(td, 'text-left font-medium')}>Spend</th>
                  {details.windows.map((w) => (
                    <td key={w.days} className={td}>
                      {money(w.spend)}
                    </td>
                  ))}
                  <td className={td}>{money(details.totals.spend)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="mt-6 grid grid-cols-1 gap-8 md:grid-cols-2">
            <MonthlyBarChart
              title="Units used per month"
              bars={details.months.map((m) => ({ key: m.key, label: m.label, value: m.used, tip: `${m.label}: ${num(m.used, 0)} used` }))}
            />
            <MonthlyBarChart
              title="Spend per month"
              barClassName="bg-emerald-500"
              bars={details.months.map((m) => ({ key: m.key, label: m.label, value: m.spend, tip: `${m.label}: ${money(m.spend)}` }))}
            />
          </div>
        </Card>

        {/* Open orders + prepaid */}
        {(details.incoming.length > 0 || details.prepaid.length > 0) && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="p-5">
              <SectionTitle title="Open orders" />
              {details.incoming.length ? (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className={th}>Order</th>
                        <th className={th}>Placed</th>
                        <th className={th}>By</th>
                        <th className={th}>Still to arrive</th>
                        <th className={th}>Expected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {details.incoming.map((x) => (
                        <tr key={x.orderId}>
                          <td className={td}>{x.orderNumber}</td>
                          <td className={td}>{day(x.createdAt)}</td>
                          <td className={td}>{x.createdBy || '—'}</td>
                          <td className={td}>{num(x.remaining, 0)}</td>
                          <td className={td}>{day(x.expectedDeliveryDate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-gray-500">No open orders.</p>
              )}
            </Card>
            <Card className="p-5">
              <SectionTitle title="Prepaid deliveries" />
              {details.prepaid.length ? (
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        <th className={th}>Vendor</th>
                        <th className={th}>Qty / month</th>
                        <th className={th}>Term</th>
                        <th className={th}>Received</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {details.prepaid.map((p) => (
                        <tr key={p.id}>
                          <td className={td}>
                            {p.vendor}
                            {p.referenceNumber ? ` #${p.referenceNumber}` : ''}
                          </td>
                          <td className={td}>{num(p.quantityPerMonth, 0)}</td>
                          <td className={cn(td, 'whitespace-nowrap')}>
                            {dayUtc(p.startDate)} – {dayUtc(p.endDate)}
                          </td>
                          <td className={td}>
                            {p.received}/{p.totalMonths}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-gray-500">No prepaid deliveries.</p>
              )}
            </Card>
          </div>
        )}

        {/* History */}
        <Card className="p-5">
          <SectionTitle
            title="History"
            sub={
              history.length > shownHistory.length
                ? `Latest ${shownHistory.length} of ${history.length}${history.length >= HISTORY_LIMIT ? '+' : ''} records`
                : `${history.length} record${history.length === 1 ? '' : 's'}`
            }
          />
          {shownHistory.length ? (
            <div className="max-h-[32rem] overflow-auto rounded-lg border border-gray-200">
              <table className="min-w-full text-sm">
                <thead className="sticky top-0 bg-gray-50">
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>Change</th>
                    <th className={th}>Qty change</th>
                    <th className={th}>Before → After</th>
                    <th className={th}>Cost</th>
                    <th className={th}>By</th>
                    <th className={th}>Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {shownHistory.map((h) => {
                    const q = h.quantity_change == null ? null : Number(h.quantity_change)
                    const cost =
                      (q || 0) < 0 ? (Number(h.total_cost) > 0 ? Number(h.total_cost) : Math.abs(q || 0) * (Number(h.cost_per_unit) || 0)) : null
                    return (
                      <tr key={h.id}>
                        <td className={cn(td, 'whitespace-nowrap')}>{dateTime(h.change_date)}</td>
                        <td className={td}>
                          <span
                            className={cn(
                              'whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
                              TYPE_COLORS[h.change_type] || 'bg-gray-100 text-gray-700',
                            )}
                          >
                            {TYPE_LABELS[h.change_type] || h.change_type}
                          </span>
                        </td>
                        <td
                          className={cn(
                            td,
                            'text-right tabular-nums',
                            q != null && q > 0 && 'text-green-700',
                            q != null && q < 0 && 'text-red-700',
                          )}
                        >
                          {q == null ? '' : `${q > 0 ? '+' : ''}${num(q, 2)}`}
                        </td>
                        <td className={cn(td, 'whitespace-nowrap')}>
                          {h.previous_quantity != null && h.new_quantity != null
                            ? `${num(h.previous_quantity, 2)} → ${num(h.new_quantity, 2)}`
                            : ''}
                        </td>
                        <td className={cn(td, 'text-right tabular-nums')}>{cost ? money(cost) : ''}</td>
                        <td className={td}>{h.user_id || ''}</td>
                        <td className={cn(td, 'min-w-[12rem]')}>{h.notes || ''}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-gray-500">No history yet.</p>
          )}
        </Card>
      </div>
    </div>
  )
}
