'use client'

import { useSyncExternalStore } from 'react'

const noopSubscribe = () => () => {}

/**
 * False during server render and hydration, true afterwards. Dates are
 * formatted in UTC until then (so server and client HTML match) and in the
 * viewer's own timezone once hydrated.
 */
export function useClientReady(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  )
}

function fmt(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions, local: boolean): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-US', local ? opts : { ...opts, timeZone: 'UTC' })
}

/** "Dec 9" */
export const fmtShort = (iso: string | null | undefined, local: boolean) => fmt(iso, { month: 'short', day: 'numeric' }, local)
/** "Dec 9, 2026" */
export const fmtLong = (iso: string | null | undefined, local: boolean) =>
  fmt(iso, { month: 'short', day: 'numeric', year: 'numeric' }, local)
/** "Wed" */
export const fmtWeekday = (iso: string | null | undefined, local: boolean) => fmt(iso, { weekday: 'short' }, local)
/** "Wed, Dec 9" */
export const fmtWeekdayDate = (iso: string | null | undefined, local: boolean) =>
  fmt(iso, { weekday: 'short', month: 'short', day: 'numeric' }, local)
/** "Wednesday, Dec 9" */
export const fmtLongWeekdayDate = (iso: string | null | undefined, local: boolean) =>
  fmt(iso, { weekday: 'long', month: 'short', day: 'numeric' }, local)
/** "Wed 3:05 PM" */
export const fmtWeekdayTime = (iso: string | null | undefined, local: boolean) =>
  fmt(iso, { weekday: 'short', hour: 'numeric', minute: '2-digit' }, local)

/** "YYYY-MM-DD" day key → "Dec 9" / "Wed, Dec 9" (no timezone involved). */
export function labelForDay(key: string, long: boolean): string {
  const [y, m, d] = key.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.toLocaleDateString(
    'en-US',
    long ? { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' },
  )
}

/** "jane.doe@x.com" → "jane.doe"; names pass through. */
export function shortUser(u: string | null | undefined): string {
  return (u || '').split('@')[0]
}

export function relDay(n: number): string {
  return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n < 0 ? `${Math.abs(n)}d late` : `in ${n}d`
}

export const badgeTone = {
  critical: 'bg-red-100 text-red-800',
  warning: 'bg-amber-100 text-amber-800',
  info: 'bg-blue-100 text-blue-800',
  good: 'bg-green-100 text-green-800',
  neutral: 'bg-gray-100 text-gray-700',
} as const
