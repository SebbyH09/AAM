'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ClipboardList, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { formatDate } from '@/lib/utils'
import { formatMoney } from '@/lib/inventory/ordersShared'
import { PriceReviewModal } from '@/components/inventory/requisitions/PriceReviewModal'
import {
  fetchPendingRequisitionLines,
  pullRequisitionLinesIntoCart,
  setRequisitionLineStatus,
  type PendingRequisitionLine,
} from '@/lib/inventory/requisitionCart'

/**
 * Shown on the Order Cart page: requisition lines (from order emails) whose
 * part # matched an inventory item, waiting to be pulled into the cart.
 * A line priced above the inventory price must have the increase confirmed
 * (one-time or new primary) before it can be added.
 */

function needsPriceConfirmation(line: PendingRequisitionLine): boolean {
  return line.price_status === 'pending'
}
export default function RequisitionCartPanel() {
  const [lines, setLines] = useState<PendingRequisitionLine[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [reviewing, setReviewing] = useState<PendingRequisitionLine | null>(null)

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
  const ready = lines.filter((l) => !needsPriceConfirmation(l))
  const blocked = lines.length - ready.length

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
              {blocked > 0 && (
                <span className="font-medium text-amber-800">
                  {blocked} price increase{blocked !== 1 ? 's' : ''} to confirm before adding.{' '}
                </span>
              )}
              <Link href="/inventory/orders/requisitions" className="font-medium text-blue-600 hover:underline">
                See all requisitions
              </Link>
            </p>
          </div>
        </div>
        {ready.length > 0 && (
          <Button size="sm" onClick={() => pull(ready)} loading={busy}>
            {blocked ? `Add ${ready.length} to cart` : 'Add all to cart'}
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
              {Number(line.price_difference) !== 0 && line.price_status && line.price_status !== 'none' && line.price_status !== 'ignored' && (
                <div className={`text-xs font-medium ${Number(line.price_difference) > 0 ? 'text-red-600' : 'text-green-700'}`}>
                  {formatMoney(line.unit_price)} vs inventory {formatMoney(line.reference_price)} ·{' '}
                  {Number(line.price_impact) > 0 ? `+${formatMoney(line.price_impact)}` : `saving ${formatMoney(-Number(line.price_impact))}`}
                  {line.price_status === 'one_time' && ' (one-time, confirmed)'}
                  {line.price_status === 'new_primary' && ' (new primary price)'}
                </div>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm text-gray-700">Qty {Number(line.quantity) || 1}</span>
              {needsPriceConfirmation(line) ? (
                <Button size="sm" variant="outline" onClick={() => setReviewing(line)} disabled={busy} className="border-amber-300 text-amber-800">
                  Confirm price
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => pull([line])} disabled={busy}>
                  Add
                </Button>
              )}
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
      {reviewing && (
        <PriceReviewModal
          line={{
            id: reviewing.id,
            itemName: reviewing.inv_items.item,
            matched_variant: reviewing.matched_variant,
            part_number: reviewing.part_number,
            vendor: reviewing.vendor,
            quantity: reviewing.quantity,
            unit_price: reviewing.unit_price,
            reference_price: reviewing.reference_price,
            price_difference: reviewing.price_difference,
            price_impact: reviewing.price_impact,
            price_status: reviewing.price_status,
            requisition_number: reviewing.inv_requisitions?.requisition_number ?? null,
          }}
          onClose={() => setReviewing(null)}
          onDone={async (text) => {
            setReviewing(null)
            setMessage({ type: 'success', text })
            await load()
          }}
        />
      )}
    </Card>
  )
}
