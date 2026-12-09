'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export interface MultiOption {
  value: string
  label: string
  hint?: string
}

/** Searchable checkbox dropdown used by the analytics filters. */
export function MultiSelect({
  options,
  selected,
  onChange,
  allLabel,
  noun,
  labelFor,
}: {
  options: MultiOption[]
  selected: string[]
  onChange: (next: string[]) => void
  allLabel: string
  noun: string
  labelFor: (value: string) => string
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    searchRef.current?.focus()
    const dismiss = () => {
      setOpen(false)
      setQuery('')
    }
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) dismiss()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function close() {
    setOpen(false)
    setQuery('')
  }

  const q = query.trim().toLowerCase()
  const visible = q
    ? options.filter((o) => o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q))
    : options
  const selectedSet = new Set(selected)

  const buttonLabel =
    selected.length === 0 ? allLabel : selected.length === 1 ? labelFor(selected[0]) : `${selected.length} ${noun}`

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm shadow-sm transition-colors',
          selected.length ? 'border-blue-300 bg-blue-50 text-blue-800' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50',
        )}
      >
        <span className="truncate">{buttonLabel}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-1 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-gray-200 bg-white shadow-lg">
          <div className="border-b border-gray-100 p-2">
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${noun}…`}
              autoComplete="off"
              className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
            <div className="mt-2 flex justify-between text-xs">
              <button
                type="button"
                className="font-medium text-blue-600 hover:underline"
                onClick={() => onChange([...new Set([...selected, ...visible.map((o) => o.value)])])}
              >
                Select shown
              </button>
              <button type="button" className="font-medium text-gray-600 hover:underline" onClick={() => onChange([])}>
                Clear
              </button>
            </div>
          </div>
          <div role="listbox" aria-multiselectable="true" className="max-h-64 overflow-y-auto p-1">
            {visible.length === 0 ? (
              <p className="px-2 py-3 text-center text-sm text-gray-500">No {noun} found</p>
            ) : (
              visible.map((o) => {
                const checked = selectedSet.has(o.value)
                return (
                  <label
                    key={o.value}
                    className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-gray-50"
                  >
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={checked}
                      onChange={() =>
                        onChange(checked ? selected.filter((v) => v !== o.value) : [...selected, o.value])
                      }
                    />
                    <span
                      aria-hidden
                      className={cn(
                        'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                        checked ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 bg-white',
                      )}
                    >
                      {checked && <Check className="h-3 w-3" strokeWidth={3} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block break-words text-gray-800">{o.label}</span>
                      {o.hint && <span className="block text-xs text-gray-500">{o.hint}</span>}
                    </span>
                  </label>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}
