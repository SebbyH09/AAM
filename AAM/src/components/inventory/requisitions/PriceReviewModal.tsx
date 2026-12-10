'use client'

import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { InvRequisitionPriceStatus } from '@/types/inventory'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'
import { formatMoney } from '@/lib/inventory/ordersShared'
import { PRICE_STATUS_LABEL } from '@/lib/inventory/requisitions/shared'

/** The fields of a requisition line the price review needs. */
export interface PriceReviewLine {
  id: string
  itemName: string | null
  matched_variant: string | null
  part_number: string | null
  vendor: string | null
  quantity: number | null
  unit_price: number | null
  reference_price: number | null
  price_difference: number | null
  price_impact: number | null
  price_status: InvRequisitionPriceStatus
  requisition_number: string | null
}

type Choice = 'one_time' | 'new_primary' | 'ignored' | 'saving' | 'reset'

/**
 * Confirm what a price difference between a requisition and the inventory
 * price means. Increases are only counted (or applied to the item) once
 * someone picks one of these.
 */
export function PriceReviewModal({
  line,
  onClose,
  onDone,
}: {
  line: PriceReviewLine
  onClose: () => void
  onDone: (message: string) => void
}) {
  const diff = Number(line.price_difference) || 0
  const impact = Number(line.price_impact) || 0
  const isIncrease = diff > 0
  const isAlternate = /^Alternate \d+$/.test(line.matched_variant || '')
  const unit = Number(line.unit_price) || 0
  const ref = Number(line.reference_price) || 0
  const applied = line.price_status === 'new_primary'

  const defaultChoice: Choice | null =
    line.price_status === 'pending' ? null : line.price_status === 'saving' ? 'saving' : null
  const [choice, setChoice] = useState<Choice | null>(defaultChoice)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const product = [line.vendor, line.part_number].filter(Boolean).join(' · ')
  const options: { value: Choice; title: string; body: string; confirm: string }[] = []
  if (isIncrease) {
    options.push({
      value: 'one_time',
      title: 'One-time purchase',
      body: `For example, an alternative bought because the primary was out of stock. The item keeps its price of ${formatMoney(ref)}; ${formatMoney(impact)} is counted as a one-time price increase.`,
      confirm: 'Confirm one-time increase',
    })
  } else {
    options.push({
      value: 'saving',
      title: 'Count as a saving',
      body: `${formatMoney(-impact)} is counted as a saving. The item keeps its price of ${formatMoney(ref)}.`,
      confirm: 'Count as a saving',
    })
  }
  options.push(
    isAlternate
      ? {
          value: 'new_primary',
          title: 'Make this the new primary choice',
          body: `${product || 'This product'} becomes the item's primary product at ${formatMoney(unit)}; the current primary moves to ${line.matched_variant}. Future requisitions are compared with ${formatMoney(unit)}.${isIncrease ? ` ${formatMoney(impact)} is counted as a price increase.` : ''}`,
          confirm: 'Make new primary',
        }
      : {
          value: 'new_primary',
          title: `Update the item's price to ${formatMoney(unit)}`,
          body: `The vendor's price has changed. Future requisitions are compared with ${formatMoney(unit)}.${isIncrease ? ` ${formatMoney(impact)} is counted as a price increase.` : ''}`,
          confirm: 'Update item price',
        },
    {
      value: 'ignored',
      title: 'Not a real price change',
      body: 'For example a different pack size or a typo on the requisition. Not counted as a saving or an increase.',
      confirm: 'Ignore difference',
    },
  )
  if (isIncrease && (line.price_status === 'one_time' || line.price_status === 'ignored')) {
    options.push({
      value: 'reset',
      title: 'Undo — ask again later',
      body: 'Put this increase back in the list waiting for confirmation.',
      confirm: 'Undo',
    })
  }
  const selected = options.find((o) => o.value === choice)

  async function confirm() {
    if (!choice) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/inventory/requisitions/lines/${line.id}/price`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: choice }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.message || 'Could not update the price')
      onDone(data.message || 'Price updated')
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={isIncrease ? 'Confirm price increase' : 'Price difference'} size="md">
      <div className="space-y-4">
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
          <p className="font-medium text-gray-900">
            {line.itemName ?? 'Inventory item'}
            {isAlternate && (
              <span className="ml-2 rounded bg-purple-100 px-1.5 text-xs font-medium text-purple-700">{line.matched_variant}</span>
            )}
          </p>
          <p className="text-xs text-gray-500">
            {[product, line.requisition_number ? `Req ${line.requisition_number}` : null, `Qty ${Number(line.quantity) || 1}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div>
              <dt className="text-xs text-gray-500">Requisition</dt>
              <dd className="font-semibold tabular-nums text-gray-900">{formatMoney(unit)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Inventory price</dt>
              <dd className="font-semibold tabular-nums text-gray-900">{formatMoney(ref)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">{isIncrease ? 'Extra cost' : 'Saving'}</dt>
              <dd className={cn('font-semibold tabular-nums', isIncrease ? 'text-red-600' : 'text-green-700')}>
                {formatMoney(Math.abs(impact))}
                <span className="block text-xs font-normal text-gray-500">
                  {isIncrease ? '+' : '−'}
                  {formatMoney(Math.abs(diff))}/unit
                </span>
              </dd>
            </div>
          </dl>
        </div>

        {applied ? (
          <p className="text-sm text-gray-700">
            This price was applied to the item ({PRICE_STATUS_LABEL.new_primary.toLowerCase()}). To change it back, edit the item.
          </p>
        ) : (
          <>
            {line.price_status !== 'pending' && line.price_status !== 'none' && (
              <p className="text-xs text-gray-500">Currently: {PRICE_STATUS_LABEL[line.price_status]}</p>
            )}
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium text-gray-700">
                {isIncrease ? 'What is this price increase?' : 'How should this lower price count?'}
              </legend>
              {options.map((o) => (
                <label
                  key={o.value}
                  className={cn(
                    'flex cursor-pointer gap-3 rounded-lg border p-3 text-sm transition-colors',
                    choice === o.value ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:bg-gray-50',
                  )}
                >
                  <input
                    type="radio"
                    name="price-choice"
                    value={o.value}
                    checked={choice === o.value}
                    onChange={() => setChoice(o.value)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="block font-medium text-gray-900">{o.title}</span>
                    <span className="block text-gray-600">{o.body}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {choice === 'new_primary' && (
              <p className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                This changes the inventory item{isAlternate ? "'s primary product and" : "'s"} price. It is recorded in the item&apos;s history.
              </p>
            )}
          </>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-3">
          {!applied && (
            <Button onClick={confirm} loading={busy} disabled={!selected || (choice !== 'reset' && choice === line.price_status)}>
              {selected?.confirm ?? 'Choose an option'}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {applied ? 'Close' : 'Cancel'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
