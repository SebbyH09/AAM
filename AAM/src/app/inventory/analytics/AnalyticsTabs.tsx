'use client'

import { useState } from 'react'
import { Boxes, ClipboardList } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { AnalyticsFilterOptions } from '@/lib/inventory/analytics'
import type { RequisitionFilterOptions } from '@/lib/inventory/requisitions/analytics'
import AnalyticsClient from './AnalyticsClient'
import RequisitionAnalyticsClient from './RequisitionAnalyticsClient'

export type AnalyticsView = 'inventory' | 'requisitions'

const TABS: { id: AnalyticsView; label: string; icon: typeof Boxes }[] = [
  { id: 'inventory', label: 'Inventory', icon: Boxes },
  { id: 'requisitions', label: 'Requisitions', icon: ClipboardList },
]

/** Query parameters both tabs understand, carried over when switching tabs. */
const SHARED_KEYS = ['range', 'start', 'end'] as const

/** The inventory tab reads one value per key (lists are comma-joined). */
function singleValues(q: Record<string, string[]>): Record<string, string> {
  return Object.fromEntries(Object.entries(q).map(([k, v]) => [k, v[0]]))
}

export default function AnalyticsTabs({
  initialView,
  initialQuery,
  inventoryOptions,
  inventoryError,
  requisitionOptions,
  requisitionError,
}: {
  initialView: AnalyticsView
  initialQuery: Record<string, string[]>
  inventoryOptions: AnalyticsFilterOptions
  inventoryError: string | null
  requisitionOptions: RequisitionFilterOptions
  requisitionError: string | null
}) {
  const [view, setView] = useState(initialView)
  const [query, setQuery] = useState(initialQuery)

  function switchTo(next: AnalyticsView) {
    if (next === view) return
    // Each tab keeps its own filters in the URL; keep the date range when switching.
    const current = new URLSearchParams(window.location.search)
    const carried: Record<string, string[]> = {}
    SHARED_KEYS.forEach((k) => {
      const v = current.get(k)
      if (v) carried[k] = [v]
    })
    setQuery(carried)
    setView(next)
  }

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Analytics" className="flex gap-1 border-b border-gray-200">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`analytics-tab-${id}`}
            aria-selected={view === id}
            aria-controls="analytics-panel"
            onClick={() => switchTo(id)}
            className={cn(
              '-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium transition-colors',
              view === id
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent text-gray-600 hover:border-gray-300 hover:text-gray-900',
            )}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="analytics-panel" aria-labelledby={`analytics-tab-${view}`}>
        {view === 'inventory' ? (
          <AnalyticsClient
            key="inventory"
            filterOptions={inventoryOptions}
            initialQuery={singleValues(query)}
            loadError={inventoryError}
          />
        ) : (
          <RequisitionAnalyticsClient
            key="requisitions"
            filterOptions={requisitionOptions}
            initialQuery={query}
            loadError={requisitionError}
          />
        )}
      </div>
    </div>
  )
}
