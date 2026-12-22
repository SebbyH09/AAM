/**
 * Correcting prices on an open order after it was placed (server-only), e.g.
 * when an updated quote arrives for something ordered through a requisition.
 */

import { getItem, ItemError, updateItem, type InventoryContext } from '@/lib/inventory/items'
import { isUuid, loadOrder } from '@/lib/inventory/orders'
import { logHistory } from '@/lib/inventory/server'
import type { InvOrder } from '@/types/inventory'

export interface OrderPriceChange {
  orderItemId?: unknown
  cost?: unknown
}

export interface UpdateOrderPricesBody {
  prices?: unknown
  /** Also make the new price the inventory item's price (primary variants only). */
  updateInventoryPrice?: unknown
  /** Optional note, e.g. "Updated quote Q-1234". */
  note?: unknown
}

const money = (n: number) => `$${n.toFixed(2)}`
const round4 = (n: number) => Math.round(n * 10_000) / 10_000

/** Postgres / PostgREST "column does not exist": the migration has not been run yet. */
function isMissingColumn(error: { code?: string; message?: string }): boolean {
  return error.code === '42703' || error.code === 'PGRST204' || /cost_updated_at|original_cost|cost_updated_by/.test(error.message ?? '')
}

export async function updateOrderPrices(
  ctx: InventoryContext,
  orderId: string,
  body: UpdateOrderPricesBody,
): Promise<{ message: string; order: InvOrder | null; migrationNeeded: boolean }> {
  const order = isUuid(orderId) ? await loadOrder(ctx.supabase, orderId) : null
  if (!order) throw new ItemError('Order not found', 404)
  if (order.status === 'received') throw new ItemError('Prices on a fully received order cannot be changed')

  const raw = Array.isArray(body.prices) ? (body.prices as OrderPriceChange[]) : []
  const lines = new Map((order.inv_order_items ?? []).map((i) => [i.id, i]))
  const note = typeof body.note === 'string' ? body.note.trim() : ''

  const changes: { id: string; oldCost: number; newCost: number }[] = []
  for (const p of raw) {
    const id = String(p.orderItemId ?? '')
    const line = lines.get(id)
    if (!line) throw new ItemError('One of the lines is not on this order')
    const newCost = Number(p.cost)
    if (p.cost === '' || p.cost == null || !Number.isFinite(newCost) || newCost < 0) {
      throw new ItemError(`Enter a valid price for ${line.item_name}`)
    }
    const oldCost = Number(line.cost) || 0
    if (Math.abs(round4(newCost) - oldCost) >= 0.00005) changes.push({ id, oldCost, newCost: round4(newCost) })
  }
  if (changes.length === 0) return { message: 'No prices changed', order, migrationNeeded: false }

  const now = new Date().toISOString()
  let migrationNeeded = false
  for (const c of changes) {
    const line = lines.get(c.id)!
    const full = {
      cost: c.newCost,
      // Keep the price the order was first placed at
      original_cost: line.original_cost ?? c.oldCost,
      cost_updated_at: now,
      cost_updated_by: ctx.actor,
    }
    let { error } = await ctx.supabase.from('inv_order_items').update(full).eq('id', c.id)
    if (error && isMissingColumn(error)) {
      migrationNeeded = true
      ;({ error } = await ctx.supabase.from('inv_order_items').update({ cost: c.newCost }).eq('id', c.id))
    }
    if (error) throw new Error(error.message)
  }

  await logHistory(
    ctx.supabase,
    changes.map((c) => {
      const line = lines.get(c.id)!
      return {
        item_id: line.item_id,
        item_name: line.item_name,
        change_type: 'item_updated' as const,
        cost_per_unit: c.newCost,
        notes: `Order ${order.order_number}: price changed ${money(c.oldCost)} → ${money(c.newCost)}${note ? ` – ${note}` : ''}`,
        user_id: ctx.actor,
      }
    }),
  )

  // Optionally carry the new price over to the inventory item. Alternates have
  // no price of their own, so only lines ordered as the primary variant count.
  const itemUpdates: string[] = []
  let skippedAlternates = 0
  if (body.updateInventoryPrice === true) {
    const byItem = new Map<string, number>()
    for (const c of changes) {
      const line = lines.get(c.id)!
      if (!line.item_id) continue
      if (line.variant_is_primary === false) { skippedAlternates++; continue }
      byItem.set(line.item_id, c.newCost)
    }
    for (const [itemId, newCost] of byItem) {
      const current = await getItem(ctx.supabase, itemId)
      if (!current) continue
      const oldCost = Number(current.cost) || 0
      if (Math.abs(oldCost - newCost) < 0.00005) continue
      const updated = await updateItem(ctx, itemId, { cost: newCost })
      if (!updated) continue
      await logHistory(ctx.supabase, {
        item_id: itemId,
        item_name: current.item,
        change_type: 'item_updated',
        cost_per_unit: newCost,
        notes: `Price updated from order ${order.order_number}: ${money(oldCost)} → ${money(newCost)}${note ? ` – ${note}` : ''}`,
        user_id: ctx.actor,
      })
      itemUpdates.push(current.item)
    }
  }

  let message = `Updated ${changes.length} price${changes.length !== 1 ? 's' : ''} on ${order.order_number}`
  if (itemUpdates.length) message += `; inventory price updated for ${itemUpdates.join(', ')}`
  if (skippedAlternates) {
    message += `; ${skippedAlternates} alternate product line${skippedAlternates !== 1 ? 's' : ''} left the inventory price unchanged`
  }
  return { message, order: await loadOrder(ctx.supabase, order.id), migrationNeeded }
}
