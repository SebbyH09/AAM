'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { cn, formatDate } from '@/lib/utils'
import { createRankedFilter } from '@/lib/inventory/ordersShared'
import type { InvOrder, InvOrderItem } from '@/types/inventory'

type SortField = 'createdAt' | 'orderNumber' | 'status' | 'itemCount'

export function OrderStatusBadge({ status }: { status: InvOrder['status'] }) {
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-xs font-medium',
        status === 'partial' ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-700',
      )}
    >
      {status === 'partial' ? 'Partially Received' : 'Open'}
    </span>
  )
}

function itemStatus(i: InvOrderItem) {
  if (i.quantity_received >= i.quantity_ordered) return { label: 'Received', cls: 'bg-green-100 text-green-700', row: 'bg-green-50/50' }
  if (i.quantity_received > 0) return { label: 'Partial', cls: 'bg-amber-100 text-amber-800', row: 'bg-amber-50/50' }
  return { label: 'Pending', cls: 'bg-gray-100 text-gray-700', row: '' }
}

export default function OpenOrdersClient({ orders, error }: { orders: InvOrder[]; error: string | null }) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<'all' | 'open' | 'partial'>('all')
  const [sortField, setSortField] = useState<SortField>('createdAt')
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc')
  const [removed, setRemoved] = useState<Set<string>>(new Set())

  const [pending, setPending] = useState<InvOrder | null>(null)
  const [reason, setReason] = useState('')
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const live = useMemo(() => orders.filter((o) => !removed.has(o.id)), [orders, removed])

  // Ranked fuzzy matcher over order number, creator and item names.
  const matcher = useMemo(
    () =>
      createRankedFilter(
        live.map((o) => ({
          key: o.id,
          text: [o.order_number, o.created_by, ...(o.inv_order_items ?? []).map((i) => i.item_name)].filter(Boolean).join(' '),
        })),
      ),
    [live],
  )

  const visible = useMemo(() => {
    const ranked = matcher(query)
    const list = live.filter((o) => (status === 'all' || o.status === status) && (!ranked || ranked.set.has(o.id)))
    // While searching, order by relevance; otherwise by the chosen field.
    if (ranked) {
      const rank = new Map(ranked.order.map((id, i) => [id, i]))
      return list.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity))
    }
    return list.sort((a, b) => {
      let cmp: number
      switch (sortField) {
        case 'orderNumber':
          cmp = a.order_number.localeCompare(b.order_number)
          break
        case 'status':
          cmp = a.status.localeCompare(b.status)
          break
        case 'itemCount':
          cmp = (a.inv_order_items?.length ?? 0) - (b.inv_order_items?.length ?? 0)
          break
        default:
          cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      }
      return direction === 'asc' ? cmp : -cmp
    })
  }, [live, matcher, query, status, sortField, direction])

  function openDelete(order: InvOrder) {
    setPending(order)
    setReason('')
    setDeleteError(null)
  }

  async function confirmDelete() {
    if (!pending) return
    const r = reason.trim()
    if (!r) {
      setDeleteError('Please enter a reason before closing this order.')
      return
    }
    setDeleting(true)
    setDeleteError(null)
    try {
      const res = await fetch(`/api/inventory/orders/${pending.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: r }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setDeleteError(data.message || 'Failed to delete order.')
        return
      }
      setRemoved((s) => new Set(s).add(pending.id))
      setPending(null)
      router.refresh()
    } catch {
      setDeleteError('Network error. Please try again.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by order #, item, or user..."
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as typeof status)}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
        >
          <option value="all">All Statuses</option>
          <option value="open">Open</option>
          <option value="partial">Partially Received</option>
        </select>
        <div className="flex items-center gap-2 text-sm text-gray-600">
          <label htmlFor="sortField">Sort by:</label>
          <select
            id="sortField"
            value={sortField}
            onChange={(e) => setSortField(e.target.value as SortField)}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
          >
            <option value="createdAt">Date Created</option>
            <option value="orderNumber">Order Number</option>
            <option value="status">Status</option>
            <option value="itemCount">Item Count</option>
          </select>
          <button
            type="button"
            onClick={() => setDirection((d) => (d === 'desc' ? 'asc' : 'desc'))}
            title={direction === 'desc' ? 'Descending' : 'Ascending'}
            className="rounded-lg border border-gray-300 p-2 text-gray-600 hover:bg-gray-50"
          >
            {direction === 'desc' ? <ArrowDown className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white py-12 text-center text-sm text-gray-500">
          No open orders found.
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((order) => (
            <div key={order.id} className="rounded-xl border border-gray-200 bg-white shadow-sm">
              <div className="flex flex-col gap-2 border-b border-gray-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-gray-900">{order.order_number}</span>
                  <OrderStatusBadge status={order.status} />
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500">
                  <span>{formatDate(order.created_at)}</span>
                  <span>by {order.created_by}</span>
                  {order.expected_delivery_date && <span>Expected {formatDate(order.expected_delivery_date)}</span>}
                  <button
                    type="button"
                    onClick={() => openDelete(order)}
                    title="Delete order"
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                  >
                    <X className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              </div>
              {order.notes && <div className="border-b border-gray-100 px-4 py-2 text-sm text-gray-600">Notes: {order.notes}</div>}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-4 py-2 font-medium">Item</th>
                      <th className="px-4 py-2 font-medium">Brand</th>
                      <th className="px-4 py-2 text-right font-medium">Ordered</th>
                      <th className="px-4 py-2 text-right font-medium">Received</th>
                      <th className="px-4 py-2 text-right font-medium">Remaining</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(order.inv_order_items ?? []).map((item) => {
                      const s = itemStatus(item)
                      return (
                        <tr key={item.id} className={s.row}>
                          <td className="px-4 py-2 text-gray-900">
                            {item.item_name}
                            {item.variant_is_primary === false && (
                              <span className="ml-2 rounded bg-purple-100 px-1.5 text-xs font-medium text-purple-700">
                                {item.variant_label || 'Alternate'}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-gray-600">{item.brand || ''}</td>
                          <td className="px-4 py-2 text-right">{item.quantity_ordered}</td>
                          <td className="px-4 py-2 text-right">{item.quantity_received}</td>
                          <td className="px-4 py-2 text-right">{item.quantity_ordered - item.quantity_received}</td>
                          <td className="px-4 py-2">
                            <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', s.cls)}>{s.label}</span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={!!pending} onClose={() => setPending(null)} title="Close Order" size="sm">
        {pending && (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              You are closing order <strong className="text-gray-900">{pending.order_number}</strong>. This action cannot be undone.
            </p>
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-gray-700">
                Reason for closing <span className="text-red-600">*</span>
              </span>
              <textarea
                autoFocus
                rows={4}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Enter a reason why this order is being closed..."
                className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </label>
            {deleteError && <p className="text-sm text-red-600">{deleteError}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPending(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={confirmDelete} loading={deleting}>
                {deleting ? 'Closing...' : 'Close Order'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
