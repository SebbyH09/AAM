import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvChangeType, InvSettings } from '@/types/inventory'
import { DEFAULT_INV_SETTINGS } from './shared'

/**
 * Server-side helpers shared by every Inventory Manager page and API route.
 * Pass the request-scoped client from `@/lib/supabase/server` createClient().
 */

/** The singleton settings row, created on first use. */
export async function getInventorySettings(supabase: SupabaseClient): Promise<InvSettings> {
  const { data } = await supabase.from('inv_settings').select('*').eq('key', 'global').maybeSingle()
  if (data) return data as InvSettings
  const { data: created } = await supabase
    .from('inv_settings')
    .upsert({ key: 'global' }, { onConflict: 'key' })
    .select('*')
    .single()
  return (created as InvSettings) ?? ({ id: '', created_at: '', updated_at: '', ...DEFAULT_INV_SETTINGS } as InvSettings)
}

export interface Actor {
  /** Signed-in user's email, or null if not signed in. */
  email: string | null
  /** Name from Settings → People linked to this email, or null. */
  linkedName: string | null
  /** Who to record on history/orders: linked name, else email, else 'unknown'. */
  actor: string
}

/** Who is making the request (replaces the old app's attachActor middleware). */
export async function getActor(supabase: SupabaseClient, settings?: InvSettings): Promise<Actor> {
  const { data: { user } } = await supabase.auth.getUser()
  const email = user?.email ?? null
  const s = settings ?? (await getInventorySettings(supabase))
  const match = email
    ? (s.people || []).find((p) => p.email && p.email.toLowerCase() === email.toLowerCase())
    : undefined
  const linkedName = match?.name ?? null
  return { email, linkedName, actor: linkedName || email || 'unknown' }
}

/**
 * Who to record for a Consume / order submit, from the submitted personName.
 * A user with a linked name is always recorded under that name. If names are
 * configured, the picked name must be one of them.
 */
export async function resolvePerson(
  supabase: SupabaseClient,
  personName: unknown,
): Promise<{ name: string } | { error: string }> {
  const settings = await getInventorySettings(supabase)
  const who = await getActor(supabase, settings)
  if (who.linkedName) return { name: who.linkedName }
  const names = (settings.people || []).map((p) => p.name).filter(Boolean)
  const picked = typeof personName === 'string' ? personName.trim() : ''
  if (names.length === 0) return { name: picked || who.actor }
  if (!picked) return { error: 'Please choose your name.' }
  const match = names.find((n) => n.toLowerCase() === picked.toLowerCase())
  if (!match) return { error: `"${picked}" isn't in the names list. Add it in Settings first.` }
  return { name: match }
}

export interface HistoryEntry {
  item_id: string | null
  item_name: string
  change_type: InvChangeType
  previous_quantity?: number | null
  new_quantity?: number | null
  quantity_change?: number | null
  cost_per_unit?: number | null
  total_cost?: number | null
  change_date?: string
  notes?: string | null
  user_id?: string | null
}

/** Insert one or more inv_history rows. Returns inserted ids (in order). */
export async function logHistory(
  supabase: SupabaseClient,
  entries: HistoryEntry | HistoryEntry[],
): Promise<string[]> {
  const rows = Array.isArray(entries) ? entries : [entries]
  if (rows.length === 0) return []
  const { data, error } = await supabase.from('inv_history').insert(rows).select('id')
  if (error) throw new Error(`Could not write inventory history: ${error.message}`)
  return (data ?? []).map((r: { id: string }) => r.id)
}

/**
 * Atomically add `delta` (may be negative) to an item's current_quantity via
 * the inv_adjust_quantity SQL function. Quantity is clamped at 0.
 */
export async function adjustQuantity(
  supabase: SupabaseClient,
  itemId: string,
  delta: number,
): Promise<{ previous_quantity: number; new_quantity: number }> {
  const { data, error } = await supabase.rpc('inv_adjust_quantity', { p_item_id: itemId, p_delta: delta })
  if (error) throw new Error(error.message)
  const row = Array.isArray(data) ? data[0] : data
  return { previous_quantity: Number(row.previous_quantity), new_quantity: Number(row.new_quantity) }
}
