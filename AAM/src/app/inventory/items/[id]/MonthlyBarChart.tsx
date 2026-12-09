'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'

/** Simple 12-month bar chart with a hover / focus tooltip (port of itemDetail.js). */
export default function MonthlyBarChart({
  title,
  bars,
  barClassName = 'bg-blue-500',
}: {
  title: string
  bars: { key: string; label: string; value: number; tip: string }[]
  barClassName?: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const max = Math.max(0, ...bars.map((b) => b.value))

  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-gray-700">{title}</h3>
        <span className="min-h-[1.25rem] text-xs font-medium text-gray-900" aria-live="polite">
          {active != null ? bars[active].tip : ''}
        </span>
      </div>
      <div className="flex h-36 items-end gap-1 border-b border-gray-200" role="img" aria-label={`${title}, last 12 months`}>
        {bars.map((b, i) => {
          const h = max > 0 ? Math.max(b.value > 0 ? 2 : 0, (b.value / max) * 100) : 0
          return (
            <div
              key={b.key}
              tabIndex={0}
              title={b.tip}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className="flex h-full flex-1 items-end rounded-sm outline-none focus:bg-gray-100"
            >
              <div
                className={cn('w-full rounded-t-sm transition-opacity', barClassName, active != null && active !== i && 'opacity-50')}
                style={{ height: `${h.toFixed(1)}%` }}
              />
            </div>
          )
        })}
      </div>
      <div className="mt-1 flex gap-1">
        {bars.map((b) => (
          <span key={b.key} className="flex-1 text-center text-[10px] text-gray-500">
            {b.label.split(' ')[0]}
          </span>
        ))}
      </div>
    </div>
  )
}
