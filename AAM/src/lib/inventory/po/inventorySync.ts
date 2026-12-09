/**
 * Applies a parsed Prendio PO directly to inventory (port of
 * services/inventorySync.js). POs are confirmations of orders already placed,
 * so line quantities are added to stock; unmatched lines create new items.
 *
 * Note: as in the old app, nothing calls this automatically — POs are queued
 * as pending_review and turned into orders on the Incoming Orders page. It is
 * kept for an "auto-sync" workflow. Server-only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvItem, InvPOLineItem, InvPurchaseOrder } from '@/types/inventory'
import { adjustQuantity, logHistory } from '@/lib/inventory/server'

type LineResult =
  | { action: 'updated'; itemId: string; itemName: string; quantityAdded: number; newTotal: number }
  | { action: 'created'; itemId: string; itemName: string; quantity: number }
  | { action: 'skipped'; reason: string; lineItem: InvPOLineItem }

export interface SyncResults {
  updated: LineResult[]
  created: LineResult[]
  skipped: LineResult[]
  errors: { description: string; error: string }[]
}

export async function syncPOToInventory(supabase: SupabaseClient, poId: string, syncedBy: string): Promise<SyncResults> {
  const { data } = await supabase.from('inv_purchase_orders').select('*').eq('id', poId).maybeSingle()
  const po = data as InvPurchaseOrder | null
  if (!po) throw new Error(`PurchaseOrder ${poId} not found.`)
  if (po.status === 'processed') throw new Error(`PO ${poId} already synced.`)

  const parsed = po.parsed_data || { line_items: [], warnings: [] }
  console.log(`[inventorySync] Syncing PO ${parsed.po_number || poId} (${syncedBy})`)

  const results: SyncResults = { updated: [], created: [], skipped: [], errors: [] }
  for (const lineItem of parsed.line_items || []) {
    try {
      const r = await processLineItem(supabase, lineItem, parsed.vendor ?? null, parsed.po_number ?? null, syncedBy)
      results[r.action].push(r)
    } catch (err) {
      console.error(`[inventorySync] Error on "${lineItem.description}":`, (err as Error).message)
      results.errors.push({ description: lineItem.description, error: (err as Error).message })
    }
  }

  const { error } = await supabase
    .from('inv_purchase_orders')
    .update({ status: 'processed', synced_at: new Date().toISOString(), synced_by: syncedBy, sync_results: results })
    .eq('id', poId)
  if (error) throw new Error(error.message)

  console.log(
    `[inventorySync] Done. Updated: ${results.updated.length}, Created: ${results.created.length}, Skipped: ${results.skipped.length}, Errors: ${results.errors.length}`,
  )
  return results
}

function escapeLike(s: string) {
  return s.replace(/[\\%_]/g, (c) => '\\' + c)
}

async function findItem(supabase: SupabaseClient, lineItem: InvPOLineItem): Promise<InvItem | null> {
  // Match by catalog number first (most reliable identifier)
  if (lineItem.catalog_number) {
    const { data: byCatalog } = await supabase.from('inv_items').select('*').eq('catalog', lineItem.catalog_number).limit(1)
    if (byCatalog?.[0]) return byCatalog[0] as InvItem

    // Also check alternate items' catalog numbers
    const { data: byAlt } = await supabase
      .from('inv_items')
      .select('*')
      .contains('alternate_items', [{ catalog_number: lineItem.catalog_number }])
      .limit(1)
    if (byAlt?.[0]) return byAlt[0] as InvItem
  }

  // Fallback: exact item name match (case-insensitive)
  if (lineItem.description) {
    const { data: byName } = await supabase
      .from('inv_items')
      .select('*')
      .ilike('item', escapeLike(lineItem.description))
      .limit(1)
    if (byName?.[0]) return byName[0] as InvItem
  }
  return null
}

async function processLineItem(
  supabase: SupabaseClient,
  lineItem: InvPOLineItem,
  vendor: string | null,
  poNumber: string | null,
  syncedBy: string,
): Promise<LineResult> {
  const qty = Number(lineItem.quantity) || 0
  if (qty <= 0) return { action: 'skipped', reason: 'No valid quantity', lineItem }

  const unitPrice = Number(lineItem.unit_price) || 0
  const existing = await findItem(supabase, lineItem)

  if (existing) {
    const { previous_quantity, new_quantity } = await adjustQuantity(supabase, existing.id, qty)
    const changes: Partial<InvItem> = { order_history: [...(existing.order_history || []), new Date().toISOString()] }
    if (unitPrice) changes.cost = unitPrice
    const { error } = await supabase.from('inv_items').update(changes).eq('id', existing.id)
    if (error) throw new Error(error.message)

    const costPerUnit = unitPrice || Number(existing.cost) || 0
    await logHistory(supabase, {
      item_id: existing.id,
      item_name: existing.item,
      change_type: 'quantity_change',
      previous_quantity,
      new_quantity,
      quantity_change: qty,
      cost_per_unit: costPerUnit,
      total_cost: costPerUnit * qty,
      notes: `PO ${poNumber} — auto-synced from Prendio`,
      user_id: syncedBy,
    })
    console.log(`[inventorySync] Updated "${existing.item}": ${previous_quantity} → ${new_quantity}`)
    return { action: 'updated', itemId: existing.id, itemName: existing.item, quantityAdded: qty, newTotal: new_quantity }
  }

  // Not found — create a new inventory item
  const { data: created, error } = await supabase
    .from('inv_items')
    .insert({
      item: lineItem.description,
      catalog: lineItem.catalog_number || '',
      current_quantity: qty,
      vendor: vendor || '',
      cost: unitPrice,
      order_history: [new Date().toISOString()],
    })
    .select('id, item')
    .single()
  if (error) throw new Error(error.message)

  await logHistory(supabase, {
    item_id: created.id,
    item_name: created.item,
    change_type: 'item_created',
    previous_quantity: 0,
    new_quantity: qty,
    quantity_change: qty,
    cost_per_unit: unitPrice,
    total_cost: unitPrice * qty,
    notes: `PO ${poNumber} — new item created from Prendio PO`,
    user_id: syncedBy,
  })
  console.log(`[inventorySync] Created "${created.item}" (${created.id})`)
  return { action: 'created', itemId: created.id, itemName: created.item, quantity: qty }
}
