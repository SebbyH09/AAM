'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'
import type { CartVariant } from '@/lib/inventory/cart'
import { variantOptions, type VariantBase } from '@/lib/inventory/ordersShared'

/**
 * "Choose product variant" modal used by the New Order and Order Cart pages
 * (port of orderVariantPicker.js). Items with alternates ask which product is
 * being ordered before they go into the cart.
 *
 *   const picker = useVariantPicker()
 *   const v = await picker.choose(base)          // variant | null (cancelled)
 *   const picks = await picker.chooseMany(bases) // stops at the first cancel
 *   return <>{picker.modal}</>
 */
export function useVariantPicker() {
  const [state, setState] = useState<{ base: VariantBase; options: CartVariant[]; selected: number } | null>(null)
  const resolver = useRef<((v: CartVariant | null) => void) | null>(null)

  const finish = useCallback((variant: CartVariant | null) => {
    const resolve = resolver.current
    resolver.current = null
    setState(null)
    resolve?.(variant)
  }, [])

  // Escape cancels, like the old modal
  const open = !!state
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, finish])

  const choose = useCallback((base: VariantBase, current?: CartVariant | null): Promise<CartVariant | null> => {
    const options = variantOptions(base)
    if (options.length === 1) return Promise.resolve(options[0])
    let selected = 0
    if (current && !current.isPrimary) {
      const idx = options.findIndex((o) => o.label === current.label)
      if (idx > 0) selected = idx
    }
    return new Promise((resolve) => {
      resolver.current = resolve
      setState({ base, options, selected })
    })
  }, [])

  const chooseMany = useCallback(
    async <T extends VariantBase>(bases: T[]): Promise<{ baseItem: T; variant: CartVariant }[]> => {
      const results: { baseItem: T; variant: CartVariant }[] = []
      for (const base of bases) {
        const variant = await choose(base)
        if (!variant) break
        results.push({ baseItem: base, variant })
      }
      return results
    },
    [choose],
  )

  const modal = (
    <Modal open={!!state} onClose={() => finish(null)} title={state ? `Choose variant for "${state.base.name}"` : ''}>
      {state && (
        <div className="space-y-4">
          <p className="text-sm text-gray-500">This item has alternate options. Pick which one you&apos;re ordering.</p>
          <div className="space-y-2">
            {state.options.map((opt, idx) => {
              const selected = idx === state.selected
              return (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => setState((s) => (s ? { ...s, selected: idx } : s))}
                  onDoubleClick={() => finish(opt)}
                  className={cn(
                    'w-full rounded-lg border p-3 text-left transition-colors',
                    selected ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600' : 'border-gray-200 hover:bg-gray-50',
                  )}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-semibold text-gray-900">
                      {opt.label}
                      {opt.isPrimary && <span className="ml-2 text-xs font-normal text-gray-500">(default)</span>}
                    </span>
                    <span
                      className={cn(
                        'flex h-5 w-5 items-center justify-center rounded-full border',
                        selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300',
                      )}
                    >
                      {selected && <Check className="h-3 w-3" />}
                    </span>
                  </div>
                  <dl className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-3">
                    {(
                      [
                        ['Brand', opt.brand],
                        ['Vendor', opt.vendor],
                        ['Catalog #', opt.catalog],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-gray-500">{label}</dt>
                        <dd className="font-medium text-gray-900">{value || '—'}</dd>
                      </div>
                    ))}
                  </dl>
                </button>
              )
            })}
          </div>
          <div className="flex justify-end gap-2 border-t border-gray-200 pt-4">
            <Button variant="outline" onClick={() => finish(null)}>
              Cancel
            </Button>
            <Button autoFocus onClick={() => finish(state.options[state.selected] ?? state.options[0])}>
              Use this option
            </Button>
          </div>
        </div>
      )}
    </Modal>
  )

  return { choose, chooseMany, modal }
}
