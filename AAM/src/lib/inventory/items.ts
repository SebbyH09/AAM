/**
 * Server-side inventory item operations (port of routes/entry.js, routes/update.js
 * and the item parts of routes/upload.js). Every write records who did it in
 * inv_history the same way the old app did.
 */
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvItem, InvSettings } from '@/types/inventory'
import { createClient } from '@/lib/supabase/server'
import { getActor, getInventorySettings, logHistory, type HistoryEntry } from './server'
import { round2, unitCost } from './shared'
import { computeRecommendation, RECOMMENDATION_TYPES, type Recommendation } from './itemsDetails'
import {
  cleanAlternates,
  cleanLocations,
  DETAIL_FIELDS,
  UUID_RE,
  type ItemChanges,
  type NewItemInput,
} from './itemsShared'

// ── Route plumbing ──

export interface InventoryContext {
  supabase: SupabaseClient
  settings: InvSettings
  actor: string
}

/** Signed-in request context for inventory API routes, or a 401 response. */
export async function inventoryContext(): Promise<InventoryContext | NextResponse> {
  const supabase = await createClient()
  const settings = await getInventorySettings(supabase)
  const who = await getActor(supabase, settings)
  if (!who.email) return NextResponse.json({ message: 'Not signed in' }, { status: 401 })
  return { supabase, settings, actor: who.actor }
}

export function jsonError(message: string, status: number) {
  return NextResponse.json({ message }, { status })
}

export class ItemError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

/** Run a handler, turning ItemError / unexpected errors into JSON responses. */
export async function handleItemRoute(fallback: string, fn: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof ItemError) return jsonError(err.message, err.status)
    console.error(`[inventory/items] ${fallback}:`, err)
    return jsonError(fallback, 500)
  }
}

/** Validate an item id from the URL. */
export function checkItemId(id: string | undefined): string {
  if (!id || id === 'undefined' || !UUID_RE.test(id)) throw new ItemError('Invalid item ID', 400)
  return id
}

/** Fetch every row of a query in pages (PostgREST caps a response at 1000 rows). */
export async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  max = Infinity,
  pageSize = 1000,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; from < max; from += pageSize) {
    const to = Math.min(from + pageSize, max) - 1
    const { data, error } = await build(from, to)
    if (error) throw new Error(error.message)
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < to - from + 1) break
  }
  return out
}

export async function getItem(supabase: SupabaseClient, id: string): Promise<InvItem | null> {
  const { data, error } = await supabase.from('inv_items').select('*').eq('id', id).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as InvItem) ?? null
}

// ── Validation ──

function toNumber(v: unknown, field: string, { int = false, min = 0 } = {}): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) throw new ItemError(`${field} must be a number`)
  const value = int ? Math.trunc(n) : n
  if (value < min) throw new ItemError(`${field} cannot be ${min === 0 ? 'negative' : `less than ${min}`}`)
  return value
}

const TEXT_FIELDS = ['item', 'brand', 'vendor', 'catalog', 'type', 'location'] as const
const NUMBER_FIELDS: Record<string, { label: string; int: boolean; min: number }> = {
  current_quantity: { label: 'Current quantity', int: false, min: 0 },
  minimum_quantity: { label: 'Minimum quantity', int: false, min: 0 },
  maximum_quantity: { label: 'Maximum quantity', int: false, min: 0 },
  cost: { label: 'Cost', int: false, min: 0 },
  cycle_count_interval: { label: 'Cycle count interval', int: true, min: 1 },
  order_frequency_period: { label: 'Order frequency period', int: true, min: 1 },
}

/** Keep only known, valid item fields from a client-supplied change set. */
export function sanitizeChanges(raw: unknown): ItemChanges {
  if (!raw || typeof raw !== 'object') throw new ItemError('No changes provided')
  const input = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const f of TEXT_FIELDS) {
    if (f in input) out[f] = input[f] == null ? '' : String(input[f]).trim()
  }
  if ('item' in out && !out.item) throw new ItemError('Item name is required')
  for (const [f, spec] of Object.entries(NUMBER_FIELDS)) {
    if (f in input) out[f] = toNumber(input[f], spec.label, spec)
  }
  if ('stored_locations' in input) out.stored_locations = cleanLocations(input.stored_locations)
  if ('stocked_in_locations' in input) out.stocked_in_locations = cleanLocations(input.stocked_in_locations)
  if ('alternate_items' in input) out.alternate_items = cleanAlternates(input.alternate_items)
  if ('use_cycle_count' in input) out.use_cycle_count = input.use_cycle_count !== false
  if ('is_active' in input) out.is_active = input.is_active !== false
  if ('last_used_date' in input) {
    const d = input.last_used_date ? new Date(String(input.last_used_date)) : null
    out.last_used_date = d && !Number.isNaN(d.getTime()) ? d.toISOString() : null
  }
  return out as ItemChanges
}

/** parseInt-or-default, like the old app's `parseInt(x) || default`. */
function intOr(v: unknown, fallback: number): number {
  const n = parseInt(String(v ?? ''), 10)
  return Number.isFinite(n) && n !== 0 ? n : fallback
}
function floatOr(v: unknown, fallback: number): number {
  const n = parseFloat(String(v ?? ''))
  return Number.isFinite(n) && n !== 0 ? n : fallback
}

/** Row for a new item from the Add Item modal, with defaults like the old POST /entry. */
export function newItemRow(raw: unknown, settings: InvSettings): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') throw new ItemError('Invalid item')
  const r = raw as Record<string, unknown>
  const name = String(r.item ?? '').trim()
  if (!name) throw new ItemError('Please enter an item name')
  const row = {
    item: name,
    brand: String(r.brand ?? '').trim(),
    vendor: String(r.vendor ?? '').trim(),
    catalog: String(r.catalog ?? '').trim(),
    current_quantity: Math.max(0, intOr(r.current_quantity, 0)),
    minimum_quantity: Math.max(0, intOr(r.minimum_quantity, 0)),
    maximum_quantity: Math.max(0, intOr(r.maximum_quantity, 0)),
    stored_locations: cleanLocations(r.stored_locations),
    stocked_in_locations: cleanLocations(r.stocked_in_locations),
    type: String(r.type ?? '').trim(),
    cost: Math.max(0, floatOr(r.cost, 0)),
    cycle_count_interval: Math.max(1, intOr(r.cycle_count_interval, 90)),
    order_frequency_period: Math.max(1, intOr(r.order_frequency_period, settings.default_order_frequency_period || 30)),
    use_cycle_count: r.use_cycle_count !== undefined ? r.use_cycle_count !== false : true,
    is_active: r.is_active !== undefined ? r.is_active !== false : true,
    alternate_items: cleanAlternates(r.alternate_items),
    last_reviewed_date: new Date().toISOString(),
  }
  return row
}

// ── Writes ──

/** Insert new items and log `item_created` for each. */
export async function createItems(ctx: InventoryContext, inputs: NewItemInput[] | unknown[]): Promise<InvItem[]> {
  if (inputs.length === 0) return []
  const rows = inputs.map((r) => newItemRow(r, ctx.settings))
  const { data, error } = await ctx.supabase.from('inv_items').insert(rows).select('*')
  if (error) throw new Error(error.message)
  const saved = (data ?? []) as InvItem[]
  await logHistory(
    ctx.supabase,
    saved.map((item) => ({
      item_id: item.id,
      item_name: item.item,
      change_type: 'item_created' as const,
      new_quantity: Number(item.current_quantity) || 0,
      quantity_change: Number(item.current_quantity) || 0,
      notes: 'Item created',
      user_id: ctx.actor,
    })),
  )
  return saved
}

/**
 * Apply edits to one item. Touching a detail field marks the item reviewed;
 * changing the quantity sets last used and logs a `quantity_change`.
 * Returns null when the item doesn't exist.
 */
export async function updateItem(ctx: InventoryContext, id: string, rawChanges: unknown): Promise<InvItem | null> {
  const changes = sanitizeChanges(rawChanges) as Record<string, unknown>
  const old = await getItem(ctx.supabase, id)
  if (!old) return null
  if (Object.keys(changes).length === 0) return old

  const now = new Date().toISOString()
  if (DETAIL_FIELDS.some((f) => f in changes)) changes.last_reviewed_date = now
  const qtyChanged =
    changes.current_quantity !== undefined && Number(changes.current_quantity) !== Number(old.current_quantity)
  if (qtyChanged && !('last_used_date' in changes)) changes.last_used_date = now

  const { data, error } = await ctx.supabase.from('inv_items').update(changes).eq('id', id).select('*').maybeSingle()
  if (error) throw new Error(error.message)
  const updated = data as InvItem | null
  if (!updated) return null

  if (qtyChanged) {
    const previous = Number(old.current_quantity) || 0
    const next = Number(changes.current_quantity)
    const qtyChange = next - previous
    const costPerUnit = unitCost(updated) || unitCost(old)
    await logHistory(ctx.supabase, {
      item_id: updated.id,
      item_name: updated.item,
      change_type: 'quantity_change',
      previous_quantity: previous,
      new_quantity: next,
      quantity_change: qtyChange,
      cost_per_unit: costPerUnit,
      total_cost: round2(Math.abs(qtyChange) * costPerUnit),
      notes: 'Quantity updated via edit',
      user_id: ctx.actor,
    })
  }
  return updated
}

/** POST /api/inventory/items body: add new items and/or update existing ones. */
export async function saveItems(
  ctx: InventoryContext,
  body: { newItems?: unknown; updatedItems?: unknown },
): Promise<{ message: string; results: { newCount: number; updatedCount: number; savedItems: InvItem[]; updatedItemsDetails: InvItem[] } }> {
  const newItems = Array.isArray(body.newItems) ? body.newItems : []
  const updatedItems = Array.isArray(body.updatedItems) ? body.updatedItems : []

  // Validate everything before writing anything
  newItems.forEach((r) => newItemRow(r, ctx.settings))
  for (const u of updatedItems as { id?: string; changes?: unknown }[]) {
    checkItemId(u?.id)
    sanitizeChanges(u?.changes)
  }

  const savedItems = await createItems(ctx, newItems)
  const updatedItemsDetails: InvItem[] = []
  for (const u of updatedItems as { id: string; changes: unknown }[]) {
    const updated = await updateItem(ctx, u.id, u.changes)
    if (updated) updatedItemsDetails.push(updated)
  }
  return {
    message: `Success! Added ${savedItems.length} new item(s), updated ${updatedItemsDetails.length} item(s)`,
    results: { newCount: savedItems.length, updatedCount: updatedItemsDetails.length, savedItems, updatedItemsDetails },
  }
}

/** Flip an item between active and inactive. */
export async function toggleItemActive(ctx: InventoryContext, id: string): Promise<{ message: string; isActive: boolean }> {
  const item = await getItem(ctx.supabase, id)
  if (!item) throw new ItemError('Item not found', 404)
  const isActive = !(item.is_active !== false)
  const { error } = await ctx.supabase.from('inv_items').update({ is_active: isActive }).eq('id', id)
  if (error) throw new Error(error.message)
  const message = isActive ? 'Item reactivated' : 'Item marked inactive'
  await logHistory(ctx.supabase, {
    item_id: item.id,
    item_name: item.item,
    change_type: 'item_updated',
    notes: message,
    user_id: ctx.actor,
  })
  return { message, isActive }
}

/**
 * Delete an item. History keeps its rows (item_id is set null by the FK), and
 * the `item_deleted` record is written with the name and last quantity.
 */
export async function deleteItem(ctx: InventoryContext, id: string): Promise<InvItem> {
  const { data, error } = await ctx.supabase.from('inv_items').delete().eq('id', id).select('*').maybeSingle()
  if (error) throw new Error(error.message)
  const deleted = data as InvItem | null
  if (!deleted) throw new ItemError('Item not found', 404)
  const entry: HistoryEntry = {
    // The item row is gone, so the FK can't point at it any more.
    item_id: null,
    item_name: deleted.item,
    change_type: 'item_deleted',
    previous_quantity: Number(deleted.current_quantity) || 0,
    notes: 'Item deleted',
    user_id: ctx.actor,
  }
  await logHistory(ctx.supabase, entry)
  return deleted
}

/** Min/max recommendation for an item from its recent consumption. */
export async function getRecommendation(ctx: InventoryContext, id: string): Promise<Recommendation> {
  const item = await getItem(ctx.supabase, id)
  if (!item) throw new ItemError('Item not found', 404)
  const lookbackDays = ctx.settings.recommendation_lookback_days || 90
  const since = new Date(Date.now() - lookbackDays * 86_400_000).toISOString()
  const history = await fetchAllRows<{ quantity_change: number | null }>((from, to) =>
    ctx.supabase
      .from('inv_history')
      .select('quantity_change')
      .eq('item_id', id)
      .in('change_type', [...RECOMMENDATION_TYPES])
      .gte('change_date', since)
      .order('change_date', { ascending: false })
      .range(from, to),
  )
  return computeRecommendation(item, history, ctx.settings)
}

/** Set an item's min/max to the recommended values. */
export async function adoptRecommendation(ctx: InventoryContext, id: string, body: unknown): Promise<InvItem> {
  const b = (body ?? {}) as Record<string, unknown>
  const min = toNumber(b.minimum_quantity ?? b.minimumquantity, 'Minimum quantity')
  const max = toNumber(b.maximum_quantity ?? b.maximumquantity, 'Maximum quantity')
  const item = await getItem(ctx.supabase, id)
  if (!item) throw new ItemError('Item not found', 404)
  const { data, error } = await ctx.supabase
    .from('inv_items')
    .update({ minimum_quantity: min, maximum_quantity: max })
    .eq('id', id)
    .select('*')
    .single()
  if (error) throw new Error(error.message)
  await logHistory(ctx.supabase, {
    item_id: item.id,
    item_name: item.item,
    change_type: 'item_updated',
    notes: `Adopted recommendations: Min ${item.minimum_quantity} → ${min}, Max ${item.maximum_quantity} → ${max}`,
    user_id: ctx.actor,
  })
  return data as InvItem
}

/** Update page "OK": mark the item's details reviewed without changes. */
export async function acknowledgeItem(ctx: InventoryContext, id: string): Promise<string> {
  const item = await getItem(ctx.supabase, id)
  if (!item) throw new ItemError('Item not found', 404)
  const lastReviewedDate = new Date().toISOString()
  const { error } = await ctx.supabase.from('inv_items').update({ last_reviewed_date: lastReviewedDate }).eq('id', id)
  if (error) throw new Error(error.message)
  await logHistory(ctx.supabase, {
    item_id: item.id,
    item_name: item.item,
    change_type: 'item_updated',
    notes: 'Reviewed via Update page — no changes needed',
    user_id: ctx.actor,
  })
  return lastReviewedDate
}

// ── Page data ──

/** All inventory items, newest first. */
export async function loadAllItems(supabase: SupabaseClient, activeOnly = false): Promise<InvItem[]> {
  return fetchAllRows<InvItem>((from, to) => {
    let q = supabase.from('inv_items').select('*')
    if (activeOnly) q = q.eq('is_active', true)
    return q.order('created_at', { ascending: false }).order('id').range(from, to)
  })
}

/** itemId → units still to arrive on open / partial orders. */
export async function loadOpenOrderCounts(supabase: SupabaseClient): Promise<Record<string, number>> {
  const orders = await fetchAllRows<{
    id: string
    inv_order_items: { item_id: string | null; quantity_ordered: number; quantity_received: number }[]
  }>((from, to) =>
    supabase
      .from('inv_orders')
      .select('id, inv_order_items(item_id, quantity_ordered, quantity_received)')
      .in('status', ['open', 'partial'])
      .order('created_at', { ascending: false })
      .range(from, to),
  )
  const counts: Record<string, number> = {}
  for (const order of orders) {
    for (const oi of order.inv_order_items || []) {
      if (!oi.item_id) continue
      const remaining = (Number(oi.quantity_ordered) || 0) - (Number(oi.quantity_received) || 0)
      counts[oi.item_id] = (counts[oi.item_id] || 0) + (remaining > 0 ? remaining : 0)
    }
  }
  return counts
}

/** Defined location names (for the Stored / Stocked In pickers) and the count of unlinked location entries. */
export async function loadLocationInfo(
  supabase: SupabaseClient,
): Promise<{ locationNames: string[]; unlinkedLocationCount: number }> {
  const [{ data: locations }, { count }] = await Promise.all([
    supabase.from('inv_locations').select('name').order('name'),
    supabase.from('inv_location_items').select('id', { count: 'exact', head: true }).is('inventory_item_id', null),
  ])
  return {
    locationNames: (locations ?? []).map((l: { name: string }) => l.name),
    unlinkedLocationCount: count ?? 0,
  }
}
