import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { InvSettings } from '@/types/inventory'
import { getInventorySettings, jsonError, requireUser, saveSettings } from '../helpers'

export const dynamic = 'force-dynamic'

/** Numeric settings: [label, minimum, whole numbers only]. */
const NUMERIC_FIELDS = {
  default_cycle_count_interval: ['Default cycle count interval', 1, true],
  default_order_frequency_period: ['Default order frequency period', 1, true],
  recommendation_lookback_days: ['Recommendation lookback', 7, true],
  lead_time_days: ['Lead time', 1, true],
  quote_expiry_alert_days: ['Quote expiry alert', 0, true],
  default_min_quantity: ['Default min quantity', 0, false],
  default_max_quantity: ['Default max quantity', 0, false],
} as const satisfies Record<string, readonly [string, number, boolean]>

type NumericField = keyof typeof NUMERIC_FIELDS

/**
 * PATCH /api/inventory/settings/timeframes — update any of the numeric settings
 * and low_stock_alert_enabled (old PATCH /settings/timeframes).
 */
export async function PATCH(request: Request) {
  const supabase = await createClient()
  if (!(await requireUser(supabase))) return jsonError('Not signed in', 401)
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return jsonError('Invalid request')

  const patch: Partial<InvSettings> = {}
  for (const field of Object.keys(NUMERIC_FIELDS) as NumericField[]) {
    if (body[field] === undefined) continue
    const [label, min, integer] = NUMERIC_FIELDS[field]
    const n = Number(body[field])
    if (body[field] === '' || body[field] === null || !Number.isFinite(n)) return jsonError(`${label} must be a number`)
    if (integer && !Number.isInteger(n)) return jsonError(`${label} must be a whole number`)
    if (n < min) return jsonError(`${label} must be at least ${min}`)
    patch[field] = n
  }
  if (body.low_stock_alert_enabled !== undefined) {
    patch.low_stock_alert_enabled = Boolean(body.low_stock_alert_enabled)
  }
  const nextMin = patch.default_min_quantity
  const nextMax = patch.default_max_quantity
  if (nextMin != null && nextMax != null && nextMax > 0 && nextMax < nextMin) {
    return jsonError('Default max quantity must be 0 (no maximum) or at least the default min quantity')
  }
  if (Object.keys(patch).length === 0) return jsonError('Nothing to update')

  const settings = await getInventorySettings(supabase)
  const result = await saveSettings(supabase, settings, patch)
  if ('error' in result) return jsonError(`Error updating settings: ${result.error}`, 500)
  return NextResponse.json({ message: 'Settings updated', settings: result.settings })
}
