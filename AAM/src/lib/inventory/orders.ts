/**
 * Server-side helpers for inventory orders (port of the helpers in
 * routes/orders.js). Use from server components and route handlers only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvOrder, InvOrderItem } from '@/types/inventory'

/** Fetch every row of a query, paging past Supabase's 1000-row default limit. */
export async function fetchAllRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  pageSize = 1000,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    out.push(...rows)
    if (rows.length < pageSize) break
  }
  return out
}

/** ORD-YYYYMMDD- prefix for today (server time, UTC — as the old app on its UTC host). */
function orderNumberPrefix(now = new Date()): string {
  const date =
    now.getUTCFullYear().toString() +
    String(now.getUTCMonth() + 1).padStart(2, '0') +
    String(now.getUTCDate()).padStart(2, '0')
  return `ORD-${date}-`
}

/** Next order number: ORD-YYYYMMDD-XXXX (sequence restarts each day). */
export async function generateOrderNumber(supabase: SupabaseClient): Promise<string> {
  const prefix = orderNumberPrefix()
  const { data } = await supabase
    .from('inv_orders')
    .select('order_number')
    .like('order_number', `${prefix}%`)
    .order('order_number', { ascending: false })
    .limit(1)
  let seq = 1
  const last = data?.[0]?.order_number as string | undefined
  if (last) {
    const lastSeq = parseInt(last.split('-').pop() || '', 10)
    if (!Number.isNaN(lastSeq)) seq = lastSeq + 1
  }
  return prefix + String(seq).padStart(4, '0')
}

/**
 * Parse a YYYY-MM-DD string into a timestamp at midday UTC, so it shows as the
 * same calendar day in any US time zone. Returns null when missing/invalid.
 */
export function parseDeliveryDate(value: unknown): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? '').trim())
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12))
  if (Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3])) return null
  return d.toISOString()
}

export type NewOrderItem = Pick<
  InvOrderItem,
  'item_id' | 'item_name' | 'brand' | 'vendor' | 'catalog' | 'variant_label' | 'variant_is_primary' | 'quantity_ordered' | 'cost'
>

/**
 * Insert an order and its items with a fresh order number. Retries the number
 * if another order grabbed it at the same moment. Returns the order with items.
 */
export async function insertOrder(
  supabase: SupabaseClient,
  order: { created_by: string; notes: string; expected_delivery_date?: string | null },
  items: NewOrderItem[],
): Promise<InvOrder> {
  let created: InvOrder | null = null
  for (let attempt = 0; attempt < 5 && !created; attempt++) {
    const orderNumber = await generateOrderNumber(supabase)
    const { data, error } = await supabase
      .from('inv_orders')
      .insert({
        order_number: orderNumber,
        status: 'open',
        created_by: order.created_by,
        notes: (order.notes || '').trim(),
        expected_delivery_date: order.expected_delivery_date ?? null,
      })
      .select('*')
      .single()
    if (error) {
      if (error.code === '23505') continue // duplicate order number — try the next one
      throw new Error(error.message)
    }
    created = data as InvOrder
  }
  if (!created) throw new Error('Could not allocate an order number.')

  const rows = items.map((it, i) => ({ ...it, order_id: created!.id, quantity_received: 0, sort_order: i }))
  const { data: inserted, error: itemsError } = await supabase.from('inv_order_items').insert(rows).select('*')
  if (itemsError) {
    await supabase.from('inv_orders').delete().eq('id', created.id)
    throw new Error(itemsError.message)
  }
  return { ...created, inv_order_items: (inserted ?? []) as InvOrderItem[] }
}

/** Order items sorted in the order they were added. */
export function sortOrderItems<T extends Pick<InvOrderItem, 'sort_order'>>(items: T[] | undefined): T[] {
  return [...(items ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
}

/** Open + partially received orders with their items, newest first. */
export async function loadOpenOrders(supabase: SupabaseClient): Promise<InvOrder[]> {
  const orders = await fetchAllRows<InvOrder>((from, to) =>
    supabase
      .from('inv_orders')
      .select('*, inv_order_items(*)')
      .in('status', ['open', 'partial'])
      .order('created_at', { ascending: false })
      .range(from, to),
  )
  return orders.map((o) => ({ ...o, inv_order_items: sortOrderItems(o.inv_order_items) }))
}

/** Single order with items, or null. */
export async function loadOrder(supabase: SupabaseClient, id: string): Promise<InvOrder | null> {
  const { data, error } = await supabase.from('inv_orders').select('*, inv_order_items(*)').eq('id', id).maybeSingle()
  if (error || !data) return null
  const order = data as InvOrder
  return { ...order, inv_order_items: sortOrderItems(order.inv_order_items) }
}

/** Sorted list of names from Settings → People. */
export function peopleNames(people: { name: string }[] | null | undefined): string[] {
  return (people || [])
    .map((p) => p.name)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

/** True for strings shaped like a uuid (avoids Postgres cast errors on bad ids). */
export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
}
