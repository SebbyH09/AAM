'use client'

import { useEffect, useState } from 'react'
import { getRememberedName, rememberName } from '@/lib/inventory/cart'
import { cn } from '@/lib/utils'

/**
 * "Your name" dropdown for recording who used items / placed an order.
 * - linkedName set → shows "Recording as X" and value is always X.
 * - people non-empty → dropdown; last pick on this device is pre-selected.
 * - no people → renders nothing; value is '' (server records the signed-in email).
 *
 * Controlled: pass `value` / `onChange`. Set `invalid` to highlight when the
 * caller found it empty on submit.
 */
interface NamePickerProps {
  people: string[]
  linkedName: string | null
  value: string
  onChange: (name: string) => void
  invalid?: boolean
  className?: string
}

export default function NamePicker({ people, linkedName, value, onChange, invalid, className }: NamePickerProps) {
  const [initialised, setInitialised] = useState(false)

  useEffect(() => {
    if (initialised) return
    setInitialised(true)
    if (linkedName) {
      onChange(linkedName)
      return
    }
    const last = getRememberedName()
    if (!value && last && people.includes(last)) onChange(last)
  }, [initialised, linkedName, people, value, onChange])

  if (linkedName) {
    return (
      <p className={cn('text-sm text-gray-600', className)}>
        Recording as <strong className="text-gray-900">{linkedName}</strong>
      </p>
    )
  }
  if (people.length === 0) return null

  return (
    <label className={cn('flex items-center gap-2 text-sm', className)}>
      <span className="font-medium text-gray-700">Your name</span>
      <select
        value={value}
        onChange={(e) => {
          rememberName(e.target.value)
          onChange(e.target.value)
        }}
        className={cn(
          'rounded-lg border bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500',
          invalid ? 'border-red-500 ring-2 ring-red-200' : 'border-gray-300',
        )}
      >
        <option value="">— Choose your name —</option>
        {people.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  )
}

/** True when a name is required but missing (names configured, none linked, none picked). */
export function nameMissing(people: string[], linkedName: string | null, value: string): boolean {
  return !linkedName && people.length > 0 && !value
}
