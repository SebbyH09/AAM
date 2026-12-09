'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { cn, formatDate } from '@/lib/utils'
import type { InvOrder } from '@/types/inventory'

type Tab = 'orders' | 'receive'

export default function ReceiveClient({ orders, error }: { orders: InvOrder[]; error: string | null }) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('orders')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [receiving, setReceiving] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string; details?: string[] } | null>(null)

  const selected = orders.find((o) => o.id === selectedId) ?? null
  const items = selected?.inv_order_items ?? []
  const hasReceivable = items.some((i) => i.quantity_received < i.quantity_ordered)

  function select(order: InvOrder) {
    setSelectedId(order.id)
    setQuantities({})
    setMessage(null)
    setTab('receive') // auto-switch on mobile
  }

  async function receive() {
    if (!selected) return
    const receivedItems = items
      .map((i) => ({ orderItemId: i.id, quantity: parseInt(quantities[i.id] || '0', 10) }))
      .filter((r) => r.quantity > 0)
    if (receivedItems.length === 0) {
      setMessage({ type: 'error', text: 'Enter a quantity for at least one item to receive.' })
      return
    }

    setReceiving(true)
    setMessage(null)
    try {
      const res = await fetch('/api/inventory/orders/receive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: selected.id, receivedItems }),
      })
      const result = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMessage({ type: 'error', text: 'Error: ' + (result.message || 'Failed to receive items') })
        return
      }
      const details: string[] = (result.results?.errors ?? []).map((e: { message: string }) => e.message)
      setQuantities({})
      if (result.orderStatus === 'received') {
        // Order fully received — it drops off the list
        setSelectedId(null)
        setMessage({ type: 'success', text: `${result.message}. Order fully received! Select another order.`, details })
      } else {
        setMessage({ type: details.length ? 'error' : 'success', text: result.message, details })
      }
      router.refresh()
    } catch {
      setMessage({ type: 'error', text: 'Network error. Please try again.' })
    } finally {
      setReceiving(false)
    }
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {/* Mobile tab bar */}
      <div className="flex rounded-lg border border-gray-200 bg-white p-1 md:hidden">
        {(['orders', 'receive'] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={cn(
              'flex-1 rounded-md py-2 text-sm font-medium',
              tab === t ? 'bg-blue-600 text-white' : 'text-gray-600',
            )}
          >
            {t === 'orders' ? 'Orders' : 'Receive Items'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[320px_1fr]">
        {/* Left: order selection */}
        <div className={cn('rounded-xl border border-gray-200 bg-white shadow-sm', tab !== 'orders' && 'hidden md:block')}>
          <h3 className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 font-semibold text-gray-900">
            <MessageSquare className="h-4 w-4 text-gray-500" />
            Open Orders
          </h3>
          <div className="max-h-[70vh] space-y-2 overflow-y-auto p-3">
            {orders.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-500">No open orders to receive.</p>
            ) : (
              orders.map((order) => (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => select(order)}
                  className={cn(
                    'w-full rounded-lg border p-3 text-left transition-colors',
                    order.id === selectedId ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600' : 'border-gray-200 hover:bg-gray-50',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-gray-900">{order.order_number}</span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-xs font-medium',
                        order.status === 'partial' ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-700',
                      )}
                    >
                      {order.status === 'partial' ? 'Partial' : 'Open'}
                    </span>
                  </div>
                  <div className="mt-1 flex justify-between text-xs text-gray-500">
                    <span>{formatDate(order.created_at)}</span>
                    <span>{order.inv_order_items?.length ?? 0} item(s)</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right: receive items */}
        <div className={cn('rounded-xl border border-gray-200 bg-white shadow-sm', tab !== 'receive' && 'hidden md:block')}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-3">
            <h3 className="font-semibold text-gray-900">
              {selected ? `Receive: ${selected.order_number}` : 'Select an order to receive'}
            </h3>
            <Button onClick={receive} disabled={!selected || !hasReceivable} loading={receiving}>
              {receiving ? 'Receiving...' : 'Receive Selected'}
            </Button>
          </div>

          {message && (
            <div
              className={cn(
                'mx-4 mt-4 rounded-lg border px-3 py-2 text-sm',
                message.type === 'success' ? 'border-green-200 bg-green-50 text-green-800' : 'border-red-200 bg-red-50 text-red-700',
              )}
            >
              {message.text}
              {message.details && message.details.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {message.details.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="p-4">
            {!selected ? (
              <p className="py-6 text-center text-sm text-gray-500">Click an order to view its items.</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {items.map((item) => {
                  const remaining = item.quantity_ordered - item.quantity_received
                  const full = remaining <= 0
                  const status = full ? 'Received' : item.quantity_received > 0 ? 'Partial' : 'Pending'
                  return (
                    <div
                      key={item.id}
                      className={cn('rounded-lg border p-3', full ? 'border-green-200 bg-green-50/50' : 'border-gray-200')}
                    >
                      <div className="mb-2 flex items-start justify-between gap-2">
                        <span className="font-medium text-gray-900">
                          {item.item_name}
                          {item.variant_is_primary === false && (
                            <span className="ml-2 rounded bg-purple-100 px-1.5 text-xs font-medium text-purple-700">
                              {item.variant_label || 'Alternate'}
                            </span>
                          )}
                        </span>
                        <span
                          className={cn(
                            'shrink-0 rounded-full px-2 py-0.5 text-xs font-medium',
                            full ? 'bg-green-100 text-green-700' : item.quantity_received > 0 ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-700',
                          )}
                        >
                          {status}
                        </span>
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                        <dt className="text-gray-500">Brand:</dt>
                        <dd>{item.brand}</dd>
                        {item.catalog && (
                          <>
                            <dt className="text-gray-500">Catalog #:</dt>
                            <dd>{item.catalog}</dd>
                          </>
                        )}
                        <dt className="text-gray-500">Ordered:</dt>
                        <dd>{item.quantity_ordered}</dd>
                        <dt className="text-gray-500">Received:</dt>
                        <dd>{item.quantity_received}</dd>
                        <dt className="text-gray-500">Remaining:</dt>
                        <dd>{remaining}</dd>
                      </dl>
                      {!full && (
                        <label className="mt-3 flex items-center gap-2 text-sm">
                          <span className="font-medium text-gray-700">Receive Qty:</span>
                          <input
                            type="number"
                            min={0}
                            max={remaining}
                            value={quantities[item.id] ?? '0'}
                            onChange={(e) => setQuantities((q) => ({ ...q, [item.id]: e.target.value }))}
                            onFocus={(e) => e.target.select()}
                            className="w-24 rounded-lg border border-gray-300 px-2 py-1 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                          />
                          <button
                            type="button"
                            onClick={() => setQuantities((q) => ({ ...q, [item.id]: String(remaining) }))}
                            className="text-xs font-medium text-blue-600 hover:underline"
                          >
                            All
                          </button>
                        </label>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
