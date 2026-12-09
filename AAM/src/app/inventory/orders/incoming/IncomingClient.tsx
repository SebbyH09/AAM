'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Inbox, RefreshCw, Upload } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import NamePicker, { nameMissing } from '@/components/inventory/NamePicker'
import { cn, formatDate } from '@/lib/utils'
import { createRankedFilter } from '@/lib/inventory/ordersShared'
import type { InvPOLineItem, InvPurchaseOrder } from '@/types/inventory'

export interface IncomingInvItem {
  id: string
  name: string
  brand: string
  catalog: string
  vendor: string
  cost: number
}

interface LineState {
  selectedId: string
  quantity: string
  skip: boolean
  search: string
  error: boolean
}

type Tab = 'pos' | 'match'
type Msg = { type: 'success' | 'error'; text: string } | null

/** Suggest an inventory match by exact catalog number, else first description word in the name. */
function suggestMatch(line: InvPOLineItem, items: IncomingInvItem[]): IncomingInvItem | null {
  const cat = (line.catalog_number || '').toLowerCase().trim()
  const desc = (line.description || '').toLowerCase().trim()
  if (cat) {
    const exact = items.find((inv) => (inv.catalog || '').toLowerCase().trim() === cat)
    if (exact) return exact
  }
  if (desc) {
    const firstWord = desc.split(/\s+/)[0]
    if (firstWord.length >= 4) {
      const byName = items.find((inv) => inv.name.toLowerCase().includes(firstWord))
      if (byName) return byName
    }
  }
  return null
}

function optionLabel(inv: IncomingInvItem) {
  let label = inv.name
  if (inv.brand) label += ' — ' + inv.brand
  if (inv.catalog) label += ' (' + inv.catalog + ')'
  return label
}

export default function IncomingClient({
  pos,
  items,
  people,
  linkedName,
  error,
}: {
  pos: InvPurchaseOrder[]
  items: IncomingInvItem[]
  people: string[]
  linkedName: string | null
  error: string | null
}) {
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<Tab>('pos')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [lines, setLines] = useState<LineState[]>([])
  const [notes, setNotes] = useState('')
  const [personName, setPersonName] = useState('')
  const [nameInvalid, setNameInvalid] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState<Msg>(null)
  const [toolMsg, setToolMsg] = useState<Msg>(null)
  const [polling, setPolling] = useState(false)
  const [uploading, setUploading] = useState(false)

  const visiblePOs = pos.filter((p) => !submitted.has(p.id))
  const selected = visiblePOs.find((p) => p.id === selectedId) ?? null
  const lineItems = selected?.parsed_data?.line_items ?? []

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const matcher = useMemo(
    () => createRankedFilter(items.map((i) => ({ key: i.id, text: [i.name, i.brand, i.catalog, i.vendor].filter(Boolean).join(' ') }))),
    [items],
  )

  function selectPO(po: InvPurchaseOrder) {
    setSelectedId(po.id)
    setMessage(null)
    setLines(
      (po.parsed_data?.line_items ?? []).map((li) => ({
        selectedId: suggestMatch(li, items)?.id ?? '',
        quantity: String(li.quantity || 1),
        skip: false,
        search: '',
        error: false,
      })),
    )
    setTab('match')
  }

  function updateLine(i: number, changes: Partial<LineState>) {
    setLines((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...changes } : l)))
  }

  function onSearch(i: number, search: string) {
    const ranked = matcher(search)
    const line = lines[i]
    // Clear the selection if the chosen item is filtered out
    const keep = !ranked || !line.selectedId || ranked.set.has(line.selectedId)
    updateLine(i, { search, selectedId: keep ? line.selectedId : '' })
  }

  async function submit() {
    if (!selected) return
    let unresolved = false
    const matchedItems: { lineIndex: number; inventoryItemId: string; quantity: number; unitPrice: number }[] = []
    const next = lines.map((l, idx) => {
      if (l.skip) return { ...l, error: false }
      if (!l.selectedId) {
        unresolved = true
        return { ...l, error: true }
      }
      matchedItems.push({
        lineIndex: idx,
        inventoryItemId: l.selectedId,
        quantity: parseInt(l.quantity, 10) || 1,
        unitPrice: lineItems[idx]?.unit_price || 0,
      })
      return { ...l, error: false }
    })
    setLines(next)

    if (unresolved) {
      setMessage({ type: 'error', text: 'Please match all items or mark them as skipped before submitting.' })
      return
    }
    if (matchedItems.length === 0) {
      setMessage({ type: 'error', text: 'At least one item must be matched to an inventory item.' })
      return
    }
    if (nameMissing(people, linkedName, personName)) {
      setNameInvalid(true)
      setMessage({ type: 'error', text: 'Please choose your name.' })
      return
    }

    setSubmitting(true)
    setMessage(null)
    try {
      const res = await fetch(`/api/inventory/orders/incoming/${selected.id}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchedItems, notes, personName }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Failed to submit order')

      setMessage({ type: 'success', text: `Order ${data.orderNumber} created successfully! Redirecting to Open Orders…` })
      setSubmitted((s) => new Set(s).add(selected.id))
      setTimeout(() => router.push('/inventory/orders/open'), 1800)
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message || 'Error submitting order. Please try again.' })
      setSubmitting(false)
    }
  }

  async function checkInbox() {
    setPolling(true)
    setToolMsg(null)
    try {
      const res = await fetch('/api/inventory/purchase-orders/poll', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Poll failed')
      const extra = data.errors?.length ? ` (${data.errors.length} problem${data.errors.length !== 1 ? 's' : ''}: ${data.errors.join('; ')})` : ''
      setToolMsg({ type: data.errors?.length ? 'error' : 'success', text: data.message + extra })
      router.refresh()
    } catch (err) {
      setToolMsg({ type: 'error', text: (err as Error).message })
    } finally {
      setPolling(false)
    }
  }

  async function upload(file: File) {
    setUploading(true)
    setToolMsg(null)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch('/api/inventory/purchase-orders/upload', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Upload failed')
      const po = data.purchaseOrder
      const warn = po?.warnings?.length ? ` Parser warnings: ${po.warnings.join('; ')}.` : ''
      setToolMsg({
        type: warn ? 'error' : 'success',
        text: `Uploaded ${file.name}: PO ${po?.po_number || '(no number)'}, ${po?.line_items ?? 0} line item(s).${warn}`,
      })
      router.refresh()
    } catch (err) {
      setToolMsg({ type: 'error', text: (err as Error).message })
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="space-y-4">
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) upload(f)
          }}
        />
        <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} loading={uploading}>
          {!uploading && <Upload className="h-4 w-4" />}
          Upload PO PDF
        </Button>
        <Button variant="outline" size="sm" onClick={checkInbox} loading={polling}>
          {!polling && <RefreshCw className="h-4 w-4" />}
          Check inbox now
        </Button>
        {toolMsg && (
          <span className={cn('text-sm', toolMsg.type === 'success' ? 'text-green-700' : 'text-red-600')}>{toolMsg.text}</span>
        )}
      </div>

      {/* Mobile tab bar */}
      <div className="flex rounded-lg border border-gray-200 bg-white p-1 md:hidden">
        {(['pos', 'match'] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={cn('flex-1 rounded-md py-2 text-sm font-medium', tab === t ? 'bg-blue-600 text-white' : 'text-gray-600')}
          >
            {t === 'pos' ? 'Incoming POs' : 'Match Items'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[320px_1fr]">
        {/* Left: pending purchase orders */}
        <div className={cn('rounded-xl border border-gray-200 bg-white shadow-sm', tab !== 'pos' && 'hidden md:block')}>
          <h3 className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 font-semibold text-gray-900">
            <Inbox className="h-4 w-4 text-gray-500" />
            Pending Purchase Orders
          </h3>
          <div className="max-h-[70vh] space-y-2 overflow-y-auto p-3">
            {visiblePOs.length === 0 ? (
              <div className="py-6 text-center text-sm text-gray-500">
                <p>No incoming orders to review.</p>
                <p className="mt-1 text-xs">
                  Orders appear here when a purchase order email is received and processed, or when you upload a PO PDF.
                </p>
              </div>
            ) : (
              visiblePOs.map((po) => {
                const pd = po.parsed_data || { line_items: [], warnings: [] }
                return (
                  <button
                    key={po.id}
                    type="button"
                    onClick={() => selectPO(po)}
                    className={cn(
                      'w-full rounded-lg border p-3 text-left transition-colors',
                      po.id === selectedId ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600' : 'border-gray-200 hover:bg-gray-50',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold text-gray-900">{pd.po_number || 'No PO #'}</span>
                      <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-700">Pending Review</span>
                    </div>
                    <div className="mt-1 flex justify-between gap-2 text-xs text-gray-500">
                      <span className="truncate">{pd.vendor || 'Unknown Vendor'}</span>
                      <span className="shrink-0">{pd.line_items?.length ?? 0} item(s)</span>
                    </div>
                    <div className="flex justify-between text-xs text-gray-500">
                      <span>{formatDate(po.created_at)}</span>
                      {pd.total ? <span>${Number(pd.total).toFixed(2)}</span> : null}
                    </div>
                    {(po.email_metadata?.subject || (po.source === 'manual_upload' && po.email_metadata?.filename)) && (
                      <div className="mt-1 truncate text-xs italic text-gray-400">
                        {po.email_metadata?.subject || `Uploaded: ${po.email_metadata?.filename}`}
                      </div>
                    )}
                  </button>
                )
              })
            )}
          </div>
        </div>

        {/* Right: item matching */}
        <div className={cn('rounded-xl border border-gray-200 bg-white shadow-sm', tab !== 'match' && 'hidden md:block')}>
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-gray-200 px-4 py-3">
            <div>
              <h3 className="font-semibold text-gray-900">Match Items to Inventory</h3>
              <p className="text-sm text-gray-500">
                {selected
                  ? `PO: ${selected.parsed_data?.po_number || 'N/A'}  |  Vendor: ${selected.parsed_data?.vendor || 'N/A'}${
                      selected.parsed_data?.order_date ? '  |  Date: ' + selected.parsed_data.order_date : ''
                    }`
                  : 'Select a purchase order from the list to begin.'}
              </p>
            </div>
            <Button onClick={submit} disabled={!selected || submitted.has(selected.id)} loading={submitting}>
              {submitting ? 'Submitting…' : 'Submit Order'}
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
            </div>
          )}

          {selected && (
            <div className="flex flex-col gap-3 border-b border-gray-100 px-4 py-3 sm:flex-row sm:items-center">
              <NamePicker
                people={people}
                linkedName={linkedName}
                value={personName}
                onChange={(n) => {
                  setPersonName(n)
                  if (n) setNameInvalid(false)
                }}
                invalid={nameInvalid}
              />
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Order notes (optional)..."
                className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          )}

          <div className="p-4">
            {!selected ? (
              <p className="py-6 text-center text-sm text-gray-500">
                Select a purchase order from the left panel. You will then be able to match each line item to an inventory item
                before submitting to Open Orders.
              </p>
            ) : lineItems.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-500">This purchase order has no line items to match.</p>
            ) : (
              <div className="space-y-3">
                {lineItems.map((li, idx) => {
                  const line = lines[idx]
                  if (!line) return null
                  const ranked = matcher(line.search)
                  const options = ranked
                    ? ranked.order.map((id) => byId.get(id)!).filter(Boolean)
                    : items
                  const suggested = suggestMatch(li, items)
                  return (
                    <div
                      key={idx}
                      className={cn(
                        'grid grid-cols-1 gap-3 rounded-lg border p-3 lg:grid-cols-2',
                        line.error ? 'border-red-400 bg-red-50' : line.skip ? 'border-gray-200 bg-gray-50 opacity-60' : 'border-gray-200',
                      )}
                    >
                      <div>
                        <div className="font-medium text-gray-900">{li.description || 'No description'}</div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
                          {li.line_number ? <span>Line {li.line_number}</span> : null}
                          {li.catalog_number && <span>Cat#: {li.catalog_number}</span>}
                          <span>Qty: {li.quantity || 0}</span>
                          {li.unit_price ? <span>Unit: ${Number(li.unit_price).toFixed(2)}</span> : null}
                          {li.total_price ? <span>Total: ${Number(li.total_price).toFixed(2)}</span> : null}
                        </div>
                      </div>
                      <div className="space-y-2 text-sm">
                        <input
                          type="text"
                          value={line.search}
                          disabled={line.skip}
                          onChange={(e) => onSearch(idx, e.target.value)}
                          placeholder="Search inventory…"
                          className="w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 disabled:bg-gray-100"
                        />
                        <select
                          value={line.selectedId}
                          disabled={line.skip}
                          onChange={(e) => updateLine(idx, { selectedId: e.target.value, error: false })}
                          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none disabled:bg-gray-100"
                        >
                          <option value="">-- Select Inventory Item --</option>
                          {options.map((inv) => (
                            <option key={inv.id} value={inv.id}>
                              {optionLabel(inv)}
                            </option>
                          ))}
                        </select>
                        {suggested && (
                          <p className="text-xs text-gray-500">
                            Suggested match: <strong className="text-gray-700">{suggested.name}</strong>
                          </p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2">
                            <span className="text-gray-700">Quantity to order:</span>
                            <input
                              type="number"
                              min={1}
                              value={line.quantity}
                              disabled={line.skip}
                              onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                              className="w-20 rounded-lg border border-gray-300 px-2 py-1 text-sm focus:border-blue-500 focus:outline-none disabled:bg-gray-100"
                            />
                          </label>
                          <label className="flex items-center gap-2 text-gray-600">
                            <input
                              type="checkbox"
                              checked={line.skip}
                              onChange={(e) => updateLine(idx, { skip: e.target.checked, error: false })}
                              className="h-4 w-4 rounded border-gray-300"
                            />
                            Skip this item (no inventory match)
                          </label>
                        </div>
                      </div>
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
