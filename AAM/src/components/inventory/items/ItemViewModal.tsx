'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Check, Layers, X } from 'lucide-react'
import type { InvItem } from '@/types/inventory'
import type { Recommendation } from '@/lib/inventory/itemsDetails'
import { daysBetween, resolveStored } from '@/lib/inventory/itemsShared'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import CartButtons from './CartButtons'
import QuoteTags from './QuoteTags'
import { itemsApi } from './api'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-gray-900">{children}</dd>
    </div>
  )
}

/**
 * Read-only item view opened by clicking a row: all fields, min/max
 * recommendation (adopt / ignore), alternates and cart buttons.
 * Mount with `key={item.id}` so state resets per item.
 */
export default function ItemViewModal({
  item,
  openOrders,
  now,
  onClose,
  onEdit,
  onToast,
}: {
  item: InvItem
  openOrders: number
  now: number
  onClose: () => void
  onEdit: () => void
  onToast: (text: string, type?: 'success' | 'error') => void
}) {
  const router = useRouter()
  const [rec, setRec] = useState<Recommendation | null>(null)
  const [recHidden, setRecHidden] = useState(false)
  const [adopt, setAdopt] = useState<'idle' | 'saving' | 'done' | 'error'>('idle')
  const [minMax, setMinMax] = useState({ min: Number(item.minimum_quantity) || 0, max: Number(item.maximum_quantity) || 0 })

  useEffect(() => {
    let cancelled = false
    fetch(`/api/inventory/items/${item.id}/recommendations`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Recommendation | null) => {
        if (!cancelled) setRec(data)
      })
      .catch(() => {
        if (!cancelled) setRec(null)
      })
    return () => {
      cancelled = true
    }
  }, [item.id])

  async function adoptRecommendation() {
    if (!rec || rec.recommendedMin == null || rec.recommendedMax == null) return
    setAdopt('saving')
    try {
      await itemsApi(`/api/inventory/items/${item.id}/adopt-recommendations`, 'PATCH', {
        minimum_quantity: rec.recommendedMin,
        maximum_quantity: rec.recommendedMax,
      })
      setAdopt('done')
      setMinMax({ min: rec.recommendedMin, max: rec.recommendedMax })
      router.refresh()
    } catch {
      setAdopt('error')
    }
  }

  const stored = resolveStored(item)
  const stocked = item.stocked_in_locations || []
  const daysSinceUse = daysBetween(item.last_used_date, now)
  const active = item.is_active !== false
  const showRec = !!rec && rec.hasRecommendation && rec.hasData && !recHidden
  const alternates = item.alternate_items || []

  return (
    <Modal open onClose={onClose} title="Item Details" size="lg">
      <div className="space-y-5">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
          <Field label="Item">{item.item || '-'}</Field>
          <Field label="Brand">{item.brand || '-'}</Field>
          <Field label="Vendor">{item.vendor || '-'}</Field>
          <Field label="Catalog #">{item.catalog || '-'}</Field>
          <Field label="Current Quantity">{Number(item.current_quantity) || 0}</Field>
          <Field label="Minimum Quantity">{minMax.min}</Field>
          <Field label="Max Quantity">{minMax.max}</Field>
          <Field label="Stored">{stored.length ? stored.join(', ') : '-'}</Field>
          <Field label="Stocked In">{stocked.length ? stocked.join(', ') : '-'}</Field>
          <Field label="Type">{item.type || '-'}</Field>
          <Field label="Days Since Last Use">{daysSinceUse == null ? 'Never' : daysSinceUse}</Field>
          <Field label="Open Orders">{openOrders}</Field>
          <Field label="Last Cycle Count">
            {item.last_cycle_count ? new Date(item.last_cycle_count).toLocaleDateString() : 'Never'}
          </Field>
          <Field label="Cycle Interval (days)">{item.cycle_count_interval || 90}</Field>
          <Field label="Status">
            <span className={active ? 'font-medium text-green-700' : 'text-gray-500'}>{active ? 'Active' : 'Inactive'}</span>
          </Field>
          <Field label="Cost per Unit">${(Number(item.cost) || 0).toFixed(2)}</Field>
          {(item.active_quote?.quote_id || item.active_prepaid?.prepaid_id) && (
            <div className="col-span-2">
              <dt className="mb-1 text-xs font-medium uppercase tracking-wide text-gray-500">Quote / Prepaid</dt>
              <QuoteTags item={item} now={now} className="flex-row flex-wrap" />
            </div>
          )}
        </dl>

        {showRec && rec && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-900">
              <Layers className="h-4 w-4" /> Recommended Min / Max
            </h3>
            <div className="mt-3 flex items-center justify-center gap-4 text-center">
              <div>
                <p className="text-xs font-medium uppercase text-gray-500">Current</p>
                <p className="mt-1 text-sm text-gray-700">
                  Min <strong>{rec.currentMin}</strong> · Max <strong>{rec.currentMax}</strong>
                </p>
              </div>
              <ArrowRight className="h-5 w-5 shrink-0 text-amber-500" />
              <div>
                <p className="text-xs font-medium uppercase text-gray-500">Recommended</p>
                <p className="mt-1 text-sm text-amber-900">
                  Min <strong>{rec.recommendedMin}</strong> · Max <strong>{rec.recommendedMax}</strong>
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs text-gray-600">
              Based on {rec.totalConsumed} units consumed over {rec.lookbackDays} days ({rec.dailyRate}/day) across{' '}
              {rec.consumptionEvents} events.
            </p>
            <div className="mt-3 flex gap-2">
              <Button
                size="sm"
                onClick={adoptRecommendation}
                loading={adopt === 'saving'}
                disabled={adopt === 'saving' || adopt === 'done'}
                className={adopt === 'done' ? 'bg-green-600 hover:bg-green-600' : undefined}
              >
                <Check className="h-4 w-4" />
                {adopt === 'done' ? 'Adopted!' : adopt === 'error' ? 'Error - Retry' : adopt === 'saving' ? 'Saving...' : 'Adopt'}
              </Button>
              {adopt !== 'done' && (
                <Button size="sm" variant="outline" onClick={() => setRecHidden(true)}>
                  <X className="h-4 w-4" /> Ignore
                </Button>
              )}
            </div>
          </div>
        )}

        {alternates.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold text-gray-900">Alternate Items</h3>
            <div className="space-y-2">
              {alternates.map((alt, idx) => (
                <div key={idx} className="grid grid-cols-[auto_1fr_1fr_1fr] gap-3 rounded-lg border border-gray-200 p-3">
                  <span className="text-xs font-semibold text-gray-400">#{idx + 1}</span>
                  <Field label="Brand">{alt.brand || '-'}</Field>
                  <Field label="Vendor">{alt.vendor || '-'}</Field>
                  <Field label="Catalog #">{alt.catalog_number || '-'}</Field>
                </div>
              ))}
            </div>
          </div>
        )}

        <CartButtons item={item} onAdded={(t) => onToast(t)} className="flex-col sm:flex-row" />

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-4">
          <Link href={`/inventory/items/${item.id}`} className="text-sm font-medium text-blue-600 hover:text-blue-700">
            View full details →
          </Link>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onEdit}>
              Edit
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
