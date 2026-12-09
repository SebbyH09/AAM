'use client'

import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import type { ConsumptionData } from '@/lib/inventory/dashboard'
import { labelForDay } from './format'

function niceMax(v: number): number {
  if (v <= 4) return Math.max(4, Math.ceil(v))
  const pow = Math.pow(10, Math.floor(Math.log10(v)))
  for (const step of [1, 2, 2.5, 5, 10]) {
    const m = Math.ceil(v / (step * pow)) * step * pow
    if (m / (step * pow) <= 5) return m
  }
  return Math.ceil(v)
}

/** "Items consumed" panel: daily bar chart, window switcher, top items and a table view. */
export default function ConsumptionChart({ data }: { data: ConsumptionData }) {
  const windows = data.windows.length ? data.windows : [7, 30, 90]
  const [windowDays, setWindowDays] = useState(windows.includes(30) ? 30 : windows[0])
  const [hover, setHover] = useState<number | null>(null)

  const days = useMemo(() => data.days.slice(-windowDays), [data.days, windowDays])
  const total = days.reduce((s, d) => s + d.total, 0)
  const top = data.top[windowDays] || []
  const max = niceMax(Math.max(0, ...days.map((d) => d.total)))
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f * 100) / 100)
  const labelEvery = Math.max(1, Math.ceil(days.length / 8))

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm lg:col-span-2" aria-labelledby="consumption-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="consumption-title" className="text-base font-semibold text-gray-900">
            Items consumed
          </h2>
          <p className="text-sm text-gray-500">
            <span className="font-medium text-gray-900">{total.toLocaleString()}</span> units in the last {windowDays} days
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5" role="group" aria-label="Time range">
          {windows.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setWindowDays(w)}
              aria-pressed={w === windowDays}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                w === windowDays ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800',
              )}
            >
              {w}d
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 grid gap-6 md:grid-cols-[1fr_220px]">
        {/* Chart */}
        <div className="flex gap-2" role="img" aria-label={`Units consumed per day over the last ${windowDays} days`}>
          <div className="relative h-48 w-8 shrink-0 text-right text-[11px] text-gray-500">
            {ticks.map((t) => (
              <span key={t} className="absolute right-0 leading-none" style={{ bottom: `${(t / max) * 100}%`, transform: 'translateY(50%)' }}>
                {t.toLocaleString()}
              </span>
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="relative h-48 border-b border-gray-200">
              {ticks.slice(1).map((t) => (
                <div key={t} className="absolute inset-x-0 border-t border-gray-100" style={{ bottom: `${(t / max) * 100}%` }} />
              ))}
              <div className="absolute inset-0 flex items-end gap-[2px]" onMouseLeave={() => setHover(null)}>
                {days.map((d, i) => (
                  <div
                    key={d.date}
                    className="relative flex h-full min-w-0 flex-1 items-end justify-center"
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                    tabIndex={0}
                    aria-label={`${labelForDay(d.date, true)}: ${d.total} unit${d.total === 1 ? '' : 's'}`}
                  >
                    <div
                      className={cn(
                        'w-full max-w-[18px] rounded-t-[4px] transition-colors',
                        hover === i ? 'bg-blue-800' : 'bg-blue-600',
                      )}
                      style={{ height: d.total > 0 ? `max(2px, ${(d.total / max) * 100}%)` : 0 }}
                    />
                    {hover === i && (
                      <div
                        className={cn(
                          'pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-xs text-white shadow',
                          i < days.length / 4 ? 'left-0' : i > (days.length * 3) / 4 ? 'right-0' : 'left-1/2 -translate-x-1/2',
                        )}
                      >
                        <div className="font-medium">{labelForDay(d.date, true)}</div>
                        <div>
                          {d.total.toLocaleString()} unit{d.total === 1 ? '' : 's'}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-1 flex gap-[2px] text-[11px] text-gray-500">
              {days.map((d, i) => (
                <div key={d.date} className="relative min-w-0 flex-1">
                  {i % labelEvery === 0 && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{labelForDay(d.date, false)}</span>}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Top items */}
        <div className="pt-4 md:pt-0">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Top items</h3>
          {top.length === 0 ? (
            <p className="text-sm text-gray-500">No consumption logged</p>
          ) : (
            <ol className="space-y-1.5">
              {top.map((t) => (
                <li key={t.name} className="flex items-center justify-between gap-3 text-sm">
                  <span className="truncate text-gray-700" title={t.name}>
                    {t.name}
                  </span>
                  <span className="font-medium tabular-nums text-gray-900">{t.total.toLocaleString()}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>

      <details className="mt-6 text-sm">
        <summary className="cursor-pointer text-gray-500 hover:text-gray-800">View as table</summary>
        <div className="mt-2 max-h-64 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white text-left text-xs uppercase text-gray-500">
              <tr>
                <th className="py-1.5 font-medium">Date</th>
                <th className="py-1.5 text-right font-medium">Units consumed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {days
                .slice()
                .reverse()
                .map((d) => (
                  <tr key={d.date}>
                    <td className="py-1.5 text-gray-700">{labelForDay(d.date, true)}</td>
                    <td className="py-1.5 text-right tabular-nums text-gray-900">{d.total}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}
