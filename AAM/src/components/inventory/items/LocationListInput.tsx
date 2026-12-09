'use client'

import { Plus, X } from 'lucide-react'

/**
 * Multi-value location picker for an item's Stored / Stocked In lists.
 * Each row picks one of the locations defined on the Locations page (so the
 * item links back to it); values that aren't defined (legacy free text) are
 * kept and shown as "(custom)". Always shows at least one row.
 */
interface LocationListInputProps {
  label: string
  values: string[]
  onChange: (values: string[]) => void
  locationNames: string[]
}

export default function LocationListInput({ label, values, onChange, locationNames }: LocationListInputProps) {
  const rows = values.length ? values : ['']

  function setAt(i: number, v: string) {
    const next = [...rows]
    next[i] = v
    onChange(next)
  }
  function removeAt(i: number) {
    const next = rows.filter((_, idx) => idx !== i)
    onChange(next.length ? next : [''])
  }

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-gray-700">{label}</p>
      {rows.map((value, i) => {
        const custom = value && !locationNames.includes(value)
        return (
          <div key={i} className="flex items-center gap-2">
            <select
              value={value}
              onChange={(e) => setAt(i, e.target.value)}
              className="block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="">{locationNames.length ? 'Select location' : 'No locations defined'}</option>
              {locationNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
              {custom && <option value={value}>{value} (custom)</option>}
            </select>
            <button
              type="button"
              onClick={() => removeAt(i)}
              title="Remove"
              className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-red-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )
      })}
      <button
        type="button"
        onClick={() => onChange([...rows, ''])}
        className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700"
      >
        <Plus className="h-4 w-4" /> Add location
      </button>
    </div>
  )
}

/** Non-blank, trimmed values from a location list. */
export function collectLocations(values: string[]): string[] {
  return values.map((v) => v.trim()).filter(Boolean)
}
