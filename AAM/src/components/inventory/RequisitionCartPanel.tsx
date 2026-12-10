'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ClipboardList, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { formatDate } from '@/lib/utils'
import {
  fetchPendingRequisitionLines,
  pullRequisitionLinesIntoCart,
  setRequisitionLineStatus,
  type PendingRequisitionLine,
} from '@/lib/inventory/requisitionCart'

/**
 * Shown on the Order Cart page: requisition lines (from order emails) whose
 * part # matched an inventory item, waiting to be pulled into the cart.
 */
export default function RequisitionCartPanel() {
  const [lines, setLines] = useState<PendingRequisitionLine[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      setLines(await fetchPendingRequisitionLines())
    } catch {
      setLines([])
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function pull(selected: PendingRequisitionLine[]) {
    setBusy(true)
    setMessage(null)
    try {
      const added = await pullRequisitionLinesIntoCart(selected)
      const missed = selected.length - added
      setMessage({
        type: 'success',
        text:
          `Added ${added} item${added !== 1 ? 's' : ''} to the cart.` +
          (missed ? ` ${missed} had already been added by someone else.` : ''),
      })
      await load()
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  async function dismiss(line: PendingRequisitionLine) {
    setBusy(true)
    setMessage(null)
    try {
      await setRequisitionLineStatus([line.id], 'dismissed')
      await load()
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }

  if (!lines || (lines.length === 0 && !message)) return null

  return (
    <Card className="mb-4 border-amber-200">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-5 w-5 text-amber-700" />
          <div>
            <h2 className="font-semibold text-gray-900">
              {lines.length > 0
                ? `${lines.length} requisition item${lines.length !== 1 ? 's' : ''} match your inventory`
                : 'Requisition items'}
            </h2>
            <p className="text-xs text-gray-600">
              From order emails.{' '}
              <Link href="/inventory/orders/requisitions" className="font-medium text-blue-600 hover:underline">
                See all requisitions
              </Link>
            </p>
          </div>
        </div>
        {lines.length > 0 && (
          <Button size="sm" onClick={() => pull(lines)} loading={busy}>
            Add all to cart
          </Button>
        )}
      </div>
      {message && (
        <p className={`px-4 pt-3 text-sm ${message.type === 'success' ? 'text-green-700' : 'text-red-600'}`}>{message.text}</p>
      )}
      <div className="divide-y divide-gray-100">
        {lines.map((line) => (
          <div key={line.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="font-medium text-gray-900">
                {line.inv_items.item}
                {line.matched_variant && line.matched_variant !== 'Primary' && (
                  <span className="ml-2 rounded bg-purple-100 px-1.5 text-xs font-medium text-purple-700">{line.matched_variant}</span>
                )}
              </div>
              <div className="text-xs text-gray-500">
                Req {line.inv_requisitions?.requisition_number ?? '—'} · {line.submitted_by || 'Unknown submitter'}
                {line.inv_requisitions?.submitted_date ? ` · ${formatDate(line.inv_requisitions.submitted_date)}` : ''}
              </div>
              <div className="text-xs text-gray-500">
                Part # {line.part_number || '—'}
                {line.vendor ? ` · ${line.vendor}` : ''}
                {line.department ? ` · ${line.department}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-gray-700">Qty {Number(line.quantity) || 1}</span>
              <Button size="sm" variant="outline" onClick={() => pull([line])} disabled={busy}>
                Add
              </Button>
              <button
                type="button"
                title="Don't add this item"
                aria-label="Dismiss"
                onClick={() => dismiss(line)}
                disabled={busy}
                className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}
