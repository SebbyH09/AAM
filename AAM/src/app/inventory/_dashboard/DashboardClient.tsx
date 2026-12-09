'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CalendarDays, Check, ChevronRight, Clock, PackageCheck, ShoppingCart } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { addToOrderCart } from '@/lib/inventory/cart'
import type { DashboardData, LowStockItem, OnOrderDetail, RecentOrder, UpcomingDelivery } from '@/lib/inventory/dashboard'
import { varianceClass, varianceText } from '@/lib/inventory/cycleCounts'
import { cn, formatCurrency } from '@/lib/utils'
import ConsumptionChart from './ConsumptionChart'
import CycleCountModal, { type CycleCountTarget } from './CycleCountModal'
import {
  badgeTone,
  fmtShort,
  fmtWeekday,
  fmtWeekdayDate,
  relDay,
  shortUser,
  useClientReady,
} from './format'

function Pill({ tone, children, className }: { tone: keyof typeof badgeTone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', badgeTone[tone], className)}>
      {children}
    </span>
  )
}

function Panel({
  id,
  title,
  sub,
  link,
  children,
  className,
}: {
  id?: string
  title: string
  sub?: React.ReactNode
  link?: { href: string; label: string }
  children: React.ReactNode
  className?: string
}) {
  return (
    <section id={id} className={cn('scroll-mt-4 rounded-xl border border-gray-200 bg-white p-5 shadow-sm', className)}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          {sub && <p className="text-sm text-gray-500">{sub}</p>}
        </div>
        {link && (
          <Link href={link.href} className="whitespace-nowrap text-sm font-medium text-blue-600 hover:text-blue-700">
            {link.label} →
          </Link>
        )}
      </div>
      {children}
    </section>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <li className="py-6 text-center text-sm text-gray-500">{children}</li>
}

function Kpi({ href, label, value, sub }: { href: string; label: string; value: number; sub: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="flex flex-col rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-colors hover:border-blue-300 hover:bg-blue-50/30"
    >
      <span className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</span>
      <span className="mt-1 text-3xl font-bold tabular-nums text-gray-900">{value}</span>
      <span className="mt-1 text-xs text-gray-500">{sub}</span>
    </Link>
  )
}

function statusPill(status: string) {
  if (status === 'open') return <Pill tone="info">Open</Pill>
  if (status === 'partial') return <Pill tone="warning">Partial</Pill>
  return <Pill tone="good">Received</Pill>
}

export default function DashboardClient({ data }: { data: DashboardData }) {
  const router = useRouter()
  const local = useClientReady()

  const [cycleTarget, setCycleTarget] = useState<CycleCountTarget | null>(null)
  const [orderModal, setOrderModal] = useState<RecentOrder | null>(null)
  const [onOrderModal, setOnOrderModal] = useState<{ name: string; details: OnOrderDetail[] } | null>(null)
  const [editingDelivery, setEditingDelivery] = useState<string | null>(null)
  const [deliveryValue, setDeliveryValue] = useState('')
  const [savingDelivery, setSavingDelivery] = useState(false)
  const [added, setAdded] = useState<Record<string, boolean>>({})
  const [toast, setToast] = useState('')

  // Escape closes any open modal (the old dashboard supported this).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setCycleTarget(null)
      setOrderModal(null)
      setOnOrderModal(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 2500)
    return () => clearTimeout(t)
  }, [toast])

  const {
    lowInventoryItems,
    onOrderMap,
    upcomingDeliveries,
    recentOrders,
    expiringQuotes,
    unlinkedLocationItems,
    prepaidAlerts,
    lowStockAlertEnabled,
  } = data

  const deliveriesThisWeek = upcomingDeliveries.filter((d) => d.daysUntil <= 7).length
  const lateDeliveries = upcomingDeliveries.filter((d) => d.daysUntil < 0).length
  const lowOnOrder = lowInventoryItems.filter((i) => (onOrderMap[i.id] || []).length > 0).length
  const openRecent = recentOrders.filter((o) => o.status !== 'received').length
  const expiredQuotes = expiringQuotes.filter((q) => q.daysLeft < 0).length
  const weekTotal = data.countedThisWeek + data.totalCycleCountsDue
  const weekPct = weekTotal ? Math.round((data.countedThisWeek / weekTotal) * 100) : 100

  const hour = local ? new Date().getHours() : null
  const greetingPart =
    hour === null ? 'Hello' : hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  function addToCart(item: LowStockItem) {
    addToOrderCart({
      itemId: item.id,
      name: item.item,
      brand: item.brand || '',
      vendor: item.vendor || '',
      catalog: item.catalog || '',
      currentQty: item.current_quantity,
      minQty: item.minimum_quantity,
      maxQty: item.maximum_quantity,
      cost: item.cost,
      alternates: item.alternate_items || [],
      quantity: 1,
    })
    setToast(`${item.item} added to order cart`)
    setAdded((a) => ({ ...a, [item.id]: true }))
    setTimeout(() => setAdded((a) => ({ ...a, [item.id]: false })), 1500)
  }

  function startEditDelivery(d: UpcomingDelivery) {
    if (editingDelivery === d.id) {
      setEditingDelivery(null)
      return
    }
    setEditingDelivery(d.id)
    setDeliveryValue(d.expectedDay)
  }

  async function saveExpectedDelivery(orderId: string, value: string) {
    setSavingDelivery(true)
    try {
      const res = await fetch('/api/inventory/dashboard/expected-delivery', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, expectedDeliveryDate: value }),
      })
      if (res.ok) {
        setEditingDelivery(null)
        router.refresh()
      } else {
        const err = await res.json().catch(() => ({}))
        alert(err.message || 'Failed to update expected delivery')
      }
    } catch {
      alert('Error updating expected delivery')
    } finally {
      setSavingDelivery(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-gray-900">
          {greetingPart}
          {data.greetName ? `, ${data.greetName}` : ''}
        </h2>
        <p className="text-sm text-gray-500">{local ? new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }) : ' '}</p>
      </div>

      {data.error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{data.error}</div>}

      {/* Alerts (only when there is something to act on) */}
      {(expiringQuotes.length > 0 || unlinkedLocationItems.length > 0 || prepaidAlerts.length > 0) && (
        <div className="space-y-2">
          {expiringQuotes.length > 0 && (
            <details className="group rounded-lg border border-amber-200 bg-amber-50 text-sm">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 text-amber-900">
                <Clock className="h-4 w-4 shrink-0" />
                <span>
                  <strong>{expiringQuotes.length}</strong> quote{expiringQuotes.length === 1 ? '' : 's'} expiring soon
                  {expiredQuotes > 0 && ` (${expiredQuotes} expired)`}
                </span>
                <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
                <Link href="/inventory/quotes" className="ml-auto font-medium text-blue-700 hover:underline">
                  View quotes →
                </Link>
              </summary>
              <ul className="divide-y divide-amber-100 border-t border-amber-200 bg-white">
                {expiringQuotes.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <Link href={`/inventory/quotes/${q.id}`} className="text-blue-700 hover:underline">
                      {q.vendor || 'Unknown vendor'} · {q.quoteNumber || 'N/A'}
                    </Link>
                    <span className="flex items-center gap-2">
                      {q.approvedCount > 0 && (
                        <span className="text-xs text-gray-500">
                          {q.approvedCount} approved price{q.approvedCount === 1 ? '' : 's'}
                        </span>
                      )}
                      {q.daysLeft < 0 ? (
                        <Pill tone="critical">Expired {Math.abs(q.daysLeft)}d ago</Pill>
                      ) : (
                        <Pill tone="warning">{q.daysLeft}d left</Pill>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {prepaidAlerts.length > 0 && (
            <details className="group rounded-lg border border-amber-200 bg-amber-50 text-sm">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 text-amber-900">
                <PackageCheck className="h-4 w-4 shrink-0" />
                <span>
                  <strong>{prepaidAlerts.length}</strong> prepaid deliver{prepaidAlerts.length === 1 ? 'y needs' : 'ies need'} attention
                </span>
                <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
                <Link href="/inventory/quotes#prepaid" className="ml-auto font-medium text-blue-700 hover:underline">
                  Prepaid deliveries →
                </Link>
              </summary>
              <ul className="divide-y divide-amber-100 border-t border-amber-200 bg-white">
                {prepaidAlerts.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <span>
                      {p.item}{' '}
                      <span className="text-gray-500">
                        · {p.vendor}
                        {p.referenceNumber ? ` · ref ${p.referenceNumber}` : ''} · {p.quantityPerMonth}
                        {p.unit ? ` ${p.unit}` : ''}/month
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      {p.awaitingDelivery && <Pill tone="info">This month not logged</Pill>}
                      {p.endsInDays !== null && (
                        <Pill tone={p.endsInDays <= 7 ? 'critical' : 'warning'}>
                          {p.endsInDays === 0 ? 'Ends today' : `Ends in ${p.endsInDays}d`}
                        </Pill>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {unlinkedLocationItems.length > 0 && (
            <details className="group rounded-lg border border-amber-200 bg-amber-50 text-sm">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  <strong>{unlinkedLocationItems.length}</strong> location item{unlinkedLocationItems.length === 1 ? '' : 's'} not yet in
                  inventory
                </span>
                <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
                <Link href="/inventory/locations" className="ml-auto font-medium text-blue-700 hover:underline">
                  Manage locations →
                </Link>
              </summary>
              <ul className="max-h-72 divide-y divide-amber-100 overflow-y-auto border-t border-amber-200 bg-white">
                {unlinkedLocationItems.map((item, i) => (
                  <li key={`${item.locationId}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <span>
                      {item.itemName}{' '}
                      <span className="text-gray-500">
                        · {item.locationName}
                        {item.specificLocation ? ` / ${item.specificLocation}` : ''}
                      </span>
                    </span>
                    <Link href="/inventory/items" className="text-xs font-medium text-blue-700 hover:underline">
                      Add to inventory
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {/* KPI tiles */}
      <section
        className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3', lowStockAlertEnabled ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}
        aria-label="At a glance"
      >
        {lowStockAlertEnabled && (
          <Kpi href="#needToOrder" label="Need to order" value={lowInventoryItems.length} sub={`${lowOnOrder} already on order`} />
        )}
        <Kpi
          href="#deliveries"
          label="Arriving ≤ 7 days"
          value={deliveriesThisWeek}
          sub={
            <>
              {upcomingDeliveries.length} open order{upcomingDeliveries.length === 1 ? '' : 's'}
              {lateDeliveries > 0 && <span className="text-red-600"> · {lateDeliveries} late</span>}
            </>
          }
        />
        <Kpi href="#recentOrders" label="Orders (14 days)" value={recentOrders.length} sub={`${openRecent} still open`} />
        <Kpi href="/inventory/cycle-counts" label="Cycle counts due" value={data.totalCycleCountsDue} sub="Open cycle counts →" />
        <Kpi
          href="/inventory/cycle-counts#done"
          label="Counted this week"
          value={data.countedThisWeek}
          sub={`since ${fmtWeekdayDate(data.weekStart, local)}`}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <ConsumptionChart data={data.consumption} />

        {/* Expected deliveries */}
        <Panel id="deliveries" title="Expected deliveries" sub="Open orders by arrival date" link={{ href: '/inventory/orders/receive', label: 'Receive' }}>
          <ul className="divide-y divide-gray-100">
            {upcomingDeliveries.length === 0 && <Empty>Nothing on order</Empty>}
            {upcomingDeliveries.map((d) => {
              const tone =
                d.daysUntil < 0 ? 'bg-red-50 text-red-700 border-red-200' : d.daysUntil <= 2 ? 'bg-green-50 text-green-700 border-green-200' : 'bg-gray-50 text-gray-700 border-gray-200'
              return (
                <li key={d.id} className="py-2.5">
                  <div className="flex items-center gap-3">
                    <div className={cn('flex w-20 shrink-0 flex-col items-center rounded-lg border px-2 py-1 text-center', tone)}>
                      <span className="text-sm font-semibold">{fmtShort(d.expectedDate, local)}</span>
                      <span className="text-[11px]">{relDay(d.daysUntil)}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-gray-900">{d.orderNumber}</p>
                      <p className="truncate text-xs text-gray-500" title={d.itemNames.join(', ')}>
                        {d.itemNames.slice(0, 2).join(', ')}
                        {d.itemNames.length > 2 ? ` +${d.itemNames.length - 2} more` : ''} · {d.remainingUnits} unit
                        {d.remainingUnits === 1 ? '' : 's'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {d.status === 'partial' && <Pill tone="warning">Partial</Pill>}
                      {d.isEstimate && (
                        <span className="text-xs italic text-gray-400" title="Estimated from order date + lead time">
                          est.
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => startEditDelivery(d)}
                        className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
                        title="Set expected delivery date"
                        aria-label={`Set expected delivery date for ${d.orderNumber}`}
                      >
                        <CalendarDays className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  {editingDelivery === d.id && (
                    <form
                      className="mt-2 flex flex-wrap items-center gap-2 pl-0 sm:pl-[92px]"
                      onSubmit={(e) => {
                        e.preventDefault()
                        if (!deliveryValue) return
                        saveExpectedDelivery(d.id, deliveryValue)
                      }}
                    >
                      <input
                        type="date"
                        value={deliveryValue}
                        onChange={(e) => setDeliveryValue(e.target.value)}
                        aria-label="Expected delivery date"
                        autoFocus
                        className="rounded-lg border border-gray-300 px-2 py-1 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                      <Button type="submit" size="sm" loading={savingDelivery}>
                        Save
                      </Button>
                      {!d.isEstimate && (
                        <Button type="button" size="sm" variant="outline" disabled={savingDelivery} onClick={() => saveExpectedDelivery(d.id, '')}>
                          Clear
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="ghost" onClick={() => setEditingDelivery(null)}>
                        Cancel
                      </Button>
                    </form>
                  )}
                </li>
              )
            })}
          </ul>
        </Panel>

        {/* Need to order */}
        {lowStockAlertEnabled && (
          <Panel id="needToOrder" title="Need to order" sub="At or below minimum" link={{ href: '/inventory/orders/new', label: 'Shop' }}>
            <ul className="divide-y divide-gray-100">
              {lowInventoryItems.length === 0 && <Empty>Everything is stocked</Empty>}
              {lowInventoryItems.map((item) => {
                const itemOrders = onOrderMap[item.id] || []
                const isOnOrder = itemOrders.length > 0
                const nextEta = isOnOrder
                  ? itemOrders
                      .map((o) => o.expectedDate)
                      .filter((x): x is string => !!x)
                      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0]
                  : null
                const pct = item.minimum_quantity > 0 ? Math.min(100, Math.round((item.current_quantity / item.minimum_quantity) * 100)) : 0
                return (
                  <li key={item.id} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <Link href={`/inventory/items/${item.id}`} className="block truncate text-sm font-medium text-gray-900 hover:text-blue-700">
                        {item.item}
                      </Link>
                      <p className="truncate text-xs text-gray-500">{[item.brand, item.catalog].filter(Boolean).join(' · ') || '—'}</p>
                      <div
                        className="mt-1 h-1.5 w-full max-w-[160px] overflow-hidden rounded-full bg-gray-100"
                        title={`${item.current_quantity} of minimum ${item.minimum_quantity}`}
                      >
                        <div className="h-full rounded-full bg-red-500" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                    <span className="shrink-0 text-sm tabular-nums">
                      <strong className="text-red-600">{item.current_quantity}</strong>
                      <span className="text-gray-400"> / {item.minimum_quantity}</span>
                    </span>
                    {isOnOrder ? (
                      <button
                        type="button"
                        onClick={() => setOnOrderModal({ name: item.item, details: itemOrders })}
                        className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 hover:bg-blue-200"
                        title="View open orders for this item"
                      >
                        On order{nextEta ? ` · ${fmtShort(nextEta, local)}` : ''}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => addToCart(item)}
                        className={cn(
                          'shrink-0 rounded-lg p-1.5 transition-colors',
                          added[item.id] ? 'bg-green-100 text-green-700' : 'bg-blue-50 text-blue-600 hover:bg-blue-100',
                        )}
                        title="Add to order cart"
                        aria-label={`Add ${item.item} to order cart`}
                      >
                        {added[item.id] ? <Check className="h-4 w-4" /> : <ShoppingCart className="h-4 w-4" />}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          </Panel>
        )}

        {/* Recent orders */}
        <Panel id="recentOrders" title="Recent orders" sub="Past 14 days" link={{ href: '/inventory/orders/open', label: 'All orders' }}>
          <ul className="divide-y divide-gray-100">
            {recentOrders.length === 0 && <Empty>No orders in the past 14 days</Empty>}
            {recentOrders.map((order) => (
              <li key={order.id}>
                <button
                  type="button"
                  onClick={() => setOrderModal(order)}
                  className="flex w-full items-center gap-3 rounded-lg px-1 py-2.5 text-left hover:bg-gray-50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-900">{order.orderNumber}</p>
                    <p className="truncate text-xs text-gray-500">
                      {fmtShort(order.createdAt, local)} · {order.items.length} item{order.items.length === 1 ? '' : 's'} · {shortUser(order.createdBy)}
                    </p>
                  </div>
                  {statusPill(order.status)}
                </button>
              </li>
            ))}
          </ul>
        </Panel>

        {/* Cycle counts */}
        <Panel
          id="cycleCounts"
          title="Cycle counts"
          sub={`${data.totalCycleCountsDue} due · ${data.countedThisWeek} done this week`}
          link={{ href: '/inventory/cycle-counts', label: 'Open' }}
        >
          <div
            className="mb-4 h-2 overflow-hidden rounded-full bg-gray-100"
            title={`${data.countedThisWeek} counted this week, ${data.totalCycleCountsDue} still due`}
          >
            <div className="h-full rounded-full bg-green-500" style={{ width: `${weekPct}%` }} />
          </div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">Due next</h3>
          <ul className="mb-2 divide-y divide-gray-100">
            {data.cycleCountDueItems.length === 0 && <Empty>No cycle counts due</Empty>}
            {data.cycleCountDueItems.map((item) => (
              <li key={item.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-900">{item.item}</p>
                  <div className="mt-0.5">
                    {item.cycleStatus === 'never' ? (
                      <Pill tone="critical">Never counted</Pill>
                    ) : item.cycleStatus === 'overdue' ? (
                      <Pill tone="critical">{item.daysOverdue}d overdue</Pill>
                    ) : (
                      <Pill tone="warning">Due today</Pill>
                    )}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setCycleTarget({ id: item.id, item: item.item, catalog: item.catalog, current_quantity: Number(item.current_quantity) })
                  }
                >
                  Count
                </Button>
              </li>
            ))}
          </ul>
          {data.totalCycleCountsDue > data.cycleCountDueItems.length && (
            <Link href="/inventory/cycle-counts" className="mb-3 block text-sm font-medium text-blue-600 hover:text-blue-700">
              +{data.totalCycleCountsDue - data.cycleCountDueItems.length} more due
            </Link>
          )}
          <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Done this week</h3>
          <ul className="divide-y divide-gray-100">
            {data.cycleCountsThisWeek.length === 0 && <Empty>None yet this week</Empty>}
            {data.cycleCountsThisWeek.map((r) => {
              const v = Number(r.quantity_change) || 0
              return (
                <li key={r.id} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-gray-900">{r.item_name}</p>
                    <p className="truncate text-xs text-gray-500">
                      {fmtWeekday(r.change_date, local)} · {shortUser(r.user_id)}
                    </p>
                  </div>
                  <span className={cn('text-sm font-medium tabular-nums', varianceClass(v))}>{varianceText(v)}</span>
                </li>
              )
            })}
          </ul>
        </Panel>
      </div>

      {/* On-order details */}
      <Modal open={!!onOrderModal} onClose={() => setOnOrderModal(null)} title={`Open orders for ${onOrderModal?.name ?? ''}`} size="lg">
        {onOrderModal && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-gray-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Order #</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 text-right font-medium">Ordered</th>
                  <th className="py-2 pr-3 text-right font-medium">Remaining</th>
                  <th className="py-2 pr-3 font-medium">Placed</th>
                  <th className="py-2 font-medium">Expected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {onOrderModal.details.map((d, i) => (
                  <tr key={`${d.orderNumber}-${i}`}>
                    <td className="py-2 pr-3 text-gray-900">{d.orderNumber}</td>
                    <td className="py-2 pr-3">
                      <Pill tone={d.orderStatus === 'partial' ? 'warning' : 'info'}>
                        {d.orderStatus.charAt(0).toUpperCase() + d.orderStatus.slice(1)}
                      </Pill>
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{d.quantityOrdered}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{d.remaining}</td>
                    <td className="py-2 pr-3">{fmtShort(d.createdAt, local)}</td>
                    <td className="py-2">
                      {fmtShort(d.expectedDate, local)}
                      {d.isEstimate && <span className="ml-1 text-xs italic text-gray-400">est.</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* Recent order items */}
      <Modal open={!!orderModal} onClose={() => setOrderModal(null)} title={`Order ${orderModal?.orderNumber ?? ''}`} size="lg">
        {orderModal && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase text-gray-500">
                <tr>
                  <th className="py-2 pr-3 font-medium">Item</th>
                  <th className="py-2 pr-3 font-medium">Brand</th>
                  <th className="py-2 pr-3 text-right font-medium">Ordered</th>
                  <th className="py-2 pr-3 text-right font-medium">Received</th>
                  <th className="py-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {orderModal.items.map((it, i) => (
                  <tr key={i}>
                    <td className="py-2 pr-3 text-gray-900">{it.itemName}</td>
                    <td className="py-2 pr-3">{it.brand || 'N/A'}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{it.quantityOrdered}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{it.quantityReceived}</td>
                    <td className="py-2 text-right tabular-nums">{formatCurrency(it.cost || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      <CycleCountModal
        key={cycleTarget?.id ?? 'none'}
        target={cycleTarget}
        onClose={() => setCycleTarget(null)}
        onSaved={() => {
          setCycleTarget(null)
          router.refresh()
        }}
      />

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-gray-900 px-4 py-2 text-sm text-white shadow-lg" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}

