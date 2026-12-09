'use client'

import { useState } from 'react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { varianceClass, varianceText } from '@/lib/inventory/cycleCounts'
import { cn } from '@/lib/utils'

export interface CycleCountTarget {
  id: string
  item: string
  catalog: string | null
  current_quantity: number
}

/** "Update Cycle Count" modal used by the dashboard's "Due next" list. */
export default function CycleCountModal({
  target,
  onClose,
  onSaved,
}: {
  target: CycleCountTarget | null
  onClose: () => void
  onSaved: () => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  function close() {
    setValue('')
    setError('')
    onClose()
  }

  async function submit() {
    if (!target) return
    const qty = Number(value)
    if (value === '' || !Number.isInteger(qty) || qty < 0) {
      setError('Please enter a whole number of 0 or more')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/inventory/cycle-counts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId: target.id, newQuantity: qty, date: new Date().toISOString(), source: 'dashboard' }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        setError('Failed to update cycle count: ' + (err.message || 'Unknown error'))
        return
      }
      setValue('')
      setError('')
      onSaved()
    } catch {
      setError('Error updating cycle count')
    } finally {
      setSaving(false)
    }
  }

  const variance = value !== '' && Number.isFinite(Number(value)) && target ? Number(value) - target.current_quantity : null

  return (
    <Modal open={!!target} onClose={close} title="Update Cycle Count" size="sm">
      {target && (
        <form
          className="space-y-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="font-medium text-gray-500">Item</dt>
            <dd className="text-gray-900">{target.item}</dd>
            <dt className="font-medium text-gray-500">Catalog #</dt>
            <dd className="text-gray-900">{target.catalog || 'N/A'}</dd>
            <dt className="font-medium text-gray-500">Current quantity</dt>
            <dd className="tabular-nums text-gray-900">{target.current_quantity}</dd>
          </dl>
          <div className="space-y-1">
            <label htmlFor="cc-modal-qty" className="block font-medium text-gray-700">
              Counted quantity
            </label>
            <input
              id="cc-modal-qty"
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              autoFocus
              required
              value={value}
              onChange={(e) => {
                setValue(e.target.value)
                setError('')
              }}
              placeholder="Enter counted quantity"
              className={cn(
                'block w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-blue-500',
                error ? 'border-red-500' : 'border-gray-300 focus:border-blue-500',
              )}
            />
            {variance !== null && <p className={cn('text-xs font-medium', varianceClass(variance))}>Variance: {varianceText(variance)}</p>}
            {error && <p className="text-xs text-red-600">{error}</p>}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Submit
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
