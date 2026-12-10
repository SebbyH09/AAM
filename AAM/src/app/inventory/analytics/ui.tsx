'use client'

/**
 * Layout pieces, formatting and date presets shared by the analytics pages
 * (the Inventory and Requisitions tabs of the Analytics page).
 */

import { useState } from 'react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { cn } from '@/lib/utils'
import type { Granularity } from '@/lib/inventory/analytics'

// ─────────────────────────────────────────────────────────────────────────────
// Date presets
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_PRESET = '30d'
export const PRESETS = [
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: 'month', label: 'This month' },
  { id: 'lastmonth', label: 'Last month' },
  { id: 'ytd', label: 'Year to date' },
  { id: '12m', label: '12 months' },
] as const


export function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function parseIsoDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function presetRange(preset: string): { start: string; end: string } | null {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const start = new Date(today)
  let end = new Date(today)
  switch (preset) {
    case '7d':
      start.setDate(today.getDate() - 6)
      break
    case '30d':
      start.setDate(today.getDate() - 29)
      break
    case '90d':
      start.setDate(today.getDate() - 89)
      break
    case 'month':
      start.setDate(1)
      break
    case 'lastmonth':
      start.setMonth(today.getMonth() - 1, 1)
      end = new Date(today.getFullYear(), today.getMonth(), 0)
      break
    case 'ytd':
      start.setMonth(0, 1)
      break
    case '12m':
      start.setFullYear(today.getFullYear() - 1)
      start.setDate(start.getDate() + 1)
      break
    default:
      return null
  }
  return { start: toIsoDate(start), end: toIsoDate(end) }
}


// ─────────────────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────────────────

export const money = (v: number) =>
  '$' + Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const moneyAxis = (v: number) =>
  '$' + (Math.abs(v) >= 10_000 ? `${+(v / 1000).toFixed(1)}K` : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }))
export const num = (v: number) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })
export const pct = (v: number) => `${v > 0 ? '+' : ''}${Number(v || 0).toFixed(1)}%`

export function formatDateLabel(s: string): string {
  return parseIsoDate(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatBucket(key: string, g: Granularity): string {
  if (g === 'month') {
    const [y, m] = key.split('-').map(Number)
    return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
  }
  const label = parseIsoDate(key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return g === 'week' ? `Wk of ${label}` : label
}

export const GRANULARITY_WORD: Record<Granularity, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly' }


// ─────────────────────────────────────────────────────────────────────────────
// Layout pieces
// ─────────────────────────────────────────────────────────────────────────────

export type Tone = 'danger' | 'warning' | 'good' | 'info' | ''

const TONE_BORDER: Record<Tone, string> = {
  danger: 'border-l-red-500',
  warning: 'border-l-amber-400',
  good: 'border-l-green-500',
  info: 'border-l-blue-500',
  '': 'border-l-gray-200',
}

export function Kpi({ label, value, sub, tone = '' }: { label: string; value: string; sub?: React.ReactNode; tone?: Tone }) {
  return (
    <div className={cn('rounded-xl border border-l-4 border-gray-200 bg-white p-4 shadow-sm', TONE_BORDER[tone])}>
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-gray-900">{value}</p>
      {sub && <div className="mt-1 text-xs text-gray-500">{sub}</div>}
    </div>
  )
}

/** upIsBad: true = increase shown red, false = increase green, null = neutral. */
export function Delta({ value, upIsBad }: { value: number; upIsBad: boolean | null }) {
  if (!value) return <span className="text-gray-500">no change</span>
  const Icon = value > 0 ? ArrowUpRight : ArrowDownRight
  const bad = upIsBad === null ? null : upIsBad ? value > 0 : value < 0
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 font-medium',
        bad === null ? 'text-gray-700' : bad ? 'text-red-600' : 'text-green-700',
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {pct(value)}
    </span>
  )
}

export function Tile({
  title,
  subtitle,
  wide,
  children,
}: {
  title: string
  subtitle?: React.ReactNode
  wide?: boolean
  children: React.ReactNode
}) {
  return (
    <Card className={cn('flex min-w-0 flex-col p-4 sm:p-5', wide && 'lg:col-span-2')}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {subtitle && <span className="text-xs text-gray-500">{subtitle}</span>}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </Card>
  )
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="flex h-full min-h-[6rem] items-center justify-center text-center text-sm text-gray-500">{children}</p>
}

export function DataTable({
  headers,
  rows,
  empty,
  numeric = [],
  initialRows = 10,
}: {
  headers: string[]
  rows: React.ReactNode[][]
  empty: string
  /** Column indexes to right-align. */
  numeric?: number[]
  initialRows?: number
}) {
  const [showAll, setShowAll] = useState(false)
  if (!rows.length) return <Empty>{empty}</Empty>
  const shown = showAll ? rows : rows.slice(0, initialRows)
  return (
    <div>
      <div className="-mx-4 overflow-x-auto sm:-mx-5">
        <table className="w-full text-sm">
          <thead className="border-y border-gray-200 bg-gray-50 text-gray-600">
            <tr>
              {headers.map((h, i) => (
                <th
                  key={h}
                  className={cn(
                    'whitespace-nowrap px-3 py-2 font-medium first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5',
                    numeric.includes(i) ? 'text-right' : 'text-left',
                  )}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {shown.map((r, ri) => (
              <tr key={ri} className="hover:bg-gray-50">
                {r.map((c, ci) => (
                  <td
                    key={ci}
                    className={cn(
                      'px-3 py-2 first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5',
                      numeric.includes(ci) ? 'whitespace-nowrap text-right tabular-nums' : 'text-gray-800',
                    )}
                  >
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > initialRows && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          className="mt-2 text-xs font-medium text-blue-600 hover:underline"
        >
          {showAll ? 'Show fewer' : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  )
}

export function SectionTitle({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="scroll-mt-20 pt-2 text-base font-semibold text-gray-900">
      {children}
    </h2>
  )
}
