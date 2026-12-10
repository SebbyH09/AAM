/**
 * Actions on single requisition lines (server-only):
 *  - add an unmatched line to inventory, as a new item or as an alternative
 *    of an existing item;
 *  - resolve a price difference: a one-time increase, make the requisitioned
 *    product / price the item's new primary, ignore it, or reopen it.
 */

import type { InvAlternateItem, InvItem, InvRequisitionLine } from '@/types/inventory'
import { createItems, getItem, ItemError, updateItem, type InventoryContext } from '@/lib/inventory/items'
import { logHistory } from '@/lib/inventory/server'
import { unitCost } from '@/lib/inventory/shared'
import { ALTERNATE_ITEMS_MAX, cleanAlternates, UUID_RE } from '@/lib/inventory/itemsShared'
import { normalizePartNumber } from './parser'
import { comparePrice, type PriceAction } from './shared'

type LineWithReq = InvRequisitionLine & { inv_requisitions: { requisition_number: string } | null }

async function getLine(ctx: InventoryContext, id: string): Promise<LineWithReq> {
  if (!UUID_RE.test(id)) throw new ItemError('Invalid requisition line ID')
  const { data, error } = await ctx.supabase
    .from('inv_requisition_lines')
    .select('*, inv_requisitions(requisition_number)')
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new ItemError('Requisition line not found', 404)
  return data as LineWithReq
}

function reqLabel(line: LineWithReq): string {
  const n = line.inv_requisitions?.requisition_number
  return n ? `requisition ${n}` : 'a requisition'
}

const money = (n: number) => `$${n.toFixed(2)}`

// ─────────────────────────────────────────────
// Add to inventory
// ─────────────────────────────────────────────

export interface AddToInventoryBody {
  mode?: 'new' | 'alternate'
  /** mode 'new': the new item's fields (name required). */
  item?: Record<string, unknown>
  /** mode 'alternate': the item to add the alternative to, and its details. */
  itemId?: string
  alternate?: { brand?: string; vendor?: string; catalog_number?: string }
  /** Queue the line for the Order Cart (default true). */
  addToCart?: boolean
}

export interface AddToInventoryResult {
  line: InvRequisitionLine
  item: InvItem
  variant: string
  message: string
}

export async function addLineToInventory(
  ctx: InventoryContext,
  lineId: string,
  body: AddToInventoryBody,
): Promise<AddToInventoryResult> {
  const line = await getLine(ctx, lineId)
  if (line.matched_item_id) throw new ItemError('This line is already linked to an inventory item', 409)

  let item: InvItem
  let variant: string
  let message: string

  if (body.mode === 'new') {
    const input = { ...(body.item ?? {}) }
    if (!String(input.catalog ?? '').trim() && line.part_number) input.catalog = line.part_number
    if (input.cost === undefined && line.unit_price != null) input.cost = line.unit_price
    const [created] = await createItems(ctx, [input])
    if (!created) throw new Error('Item was not created')
    await logHistory(ctx.supabase, {
      item_id: created.id,
      item_name: created.item,
      change_type: 'item_updated',
      notes: `Added to inventory from ${reqLabel(line)}`,
      user_id: ctx.actor,
    })
    item = created
    variant = 'Primary'
    message = `Created inventory item "${created.item}"`
  } else if (body.mode === 'alternate') {
    const itemId = String(body.itemId ?? '')
    if (!UUID_RE.test(itemId)) throw new ItemError('Choose the inventory item to add this alternative to')
    const existing = await getItem(ctx.supabase, itemId)
    if (!existing) throw new ItemError('Inventory item not found', 404)
    const [alt] = cleanAlternates([
      {
        brand: body.alternate?.brand ?? '',
        vendor: body.alternate?.vendor ?? line.vendor ?? '',
        catalog_number: body.alternate?.catalog_number || line.part_number || '',
      },
    ])
    if (!alt || !alt.catalog_number) throw new ItemError('The alternative needs a catalog / part #')

    const key = normalizePartNumber(alt.catalog_number)
    const alternates = [...(existing.alternate_items || [])]
    const sameIdx = alternates.findIndex((a) => normalizePartNumber(a.catalog_number) === key)
    if (normalizePartNumber(existing.catalog) === key) {
      // Already the item's primary catalog #: just link it
      item = existing
      variant = 'Primary'
      message = `Linked to "${existing.item}" (part # is its primary catalog #)`
    } else if (sameIdx >= 0) {
      item = existing
      variant = `Alternate ${sameIdx + 1}`
      message = `Linked to "${existing.item}" (already listed as ${variant})`
    } else {
      if (alternates.length >= ALTERNATE_ITEMS_MAX) {
        throw new ItemError(`"${existing.item}" already has ${ALTERNATE_ITEMS_MAX} alternatives — remove one first`)
      }
      alternates.push(alt)
      const updated = await updateItem(ctx, existing.id, { alternate_items: alternates })
      if (!updated) throw new ItemError('Inventory item not found', 404)
      await logHistory(ctx.supabase, {
        item_id: updated.id,
        item_name: updated.item,
        change_type: 'item_updated',
        notes: `Added alternative ${[alt.brand, alt.vendor, alt.catalog_number].filter(Boolean).join(' / ')} from ${reqLabel(line)}`,
        user_id: ctx.actor,
      })
      item = updated
      variant = `Alternate ${alternates.length}`
      message = `Added as ${variant} of "${updated.item}"`
    }
  } else {
    throw new ItemError("mode must be 'new' or 'alternate'")
  }

  const price = comparePrice(line.unit_price, unitCost(item), line.quantity)
  const now = new Date().toISOString()
  const { data, error } = await ctx.supabase
    .from('inv_requisition_lines')
    .update({
      matched_item_id: item.id,
      matched_variant: variant,
      cart_status: body.addToCart === false ? 'dismissed' : 'pending',
      cart_updated_at: now,
      cart_updated_by: ctx.actor,
      ...price,
      price_reviewed_by: null,
      price_reviewed_at: null,
    })
    .eq('id', line.id)
    .is('matched_item_id', null)
    .select('*')
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new ItemError('Someone else linked this line in the meantime', 409)

  if (price.price_status === 'pending') {
    message += ` — the requisition price is ${money(price.price_difference ?? 0)} per unit more than the inventory price; confirm it on the Requisitions page`
  } else if (price.price_status === 'saving') {
    message += ` — saving of ${money(-(price.price_impact ?? 0))} recorded`
  }
  return { line: data as InvRequisitionLine, item, variant, message }
}

// ─────────────────────────────────────────────
// Price differences
// ─────────────────────────────────────────────

const ACTIONS: (PriceAction | 'reset')[] = ['one_time', 'new_primary', 'ignored', 'saving', 'reset']

/** Swap the item's primary product with alternate `altIndex` (0-based). */
function swapPrimary(item: InvItem, altIndex: number): { brand: string; vendor: string; catalog: string; alternate_items: InvAlternateItem[] } {
  const alternates = [...(item.alternate_items || [])]
  const alt = alternates[altIndex]
  alternates[altIndex] = { brand: item.brand || '', vendor: item.vendor || '', catalog_number: item.catalog || '' }
  return { brand: alt.brand || '', vendor: alt.vendor || '', catalog: alt.catalog_number || '', alternate_items: alternates }
}

/** After a swap, lines that said 'Primary' now point at the alternate slot and vice versa. */
async function relabelSwappedLines(ctx: InventoryContext, itemId: string, altLabel: string) {
  const TMP = '__swapping__'
  const step = async (from: string, to: string) => {
    const { error } = await ctx.supabase
      .from('inv_requisition_lines')
      .update({ matched_variant: to })
      .eq('matched_item_id', itemId)
      .eq('matched_variant', from)
    if (error) throw new Error(error.message)
  }
  await step('Primary', TMP)
  await step(altLabel, 'Primary')
  await step(TMP, altLabel)
}

export interface ResolvePriceResult {
  line: InvRequisitionLine
  item: InvItem | null
  message: string
}

export async function resolveLinePrice(
  ctx: InventoryContext,
  lineId: string,
  rawAction: unknown,
): Promise<ResolvePriceResult> {
  const action = rawAction as PriceAction | 'reset'
  if (!ACTIONS.includes(action)) throw new ItemError('Unknown price action')
  const line = await getLine(ctx, lineId)
  if (!line.matched_item_id) throw new ItemError('Only lines linked to an inventory item have an inventory price to compare with')
  const diff = Number(line.price_difference) || 0
  if (!diff) throw new ItemError('This line has no price difference to review')
  if (line.price_status === 'new_primary' && action !== 'new_primary') {
    throw new ItemError("This price was already applied to the item. Edit the item to change its price back.", 409)
  }

  let status = line.price_status
  let item: InvItem | null = null
  let message = ''

  switch (action) {
    case 'one_time':
      if (diff < 0) throw new ItemError('Only a price increase can be confirmed as one-time')
      status = 'one_time'
      message = `Confirmed as a one-time price increase of ${money(Number(line.price_impact) || 0)}; the item's price is unchanged`
      break
    case 'ignored':
      status = 'ignored'
      message = 'Price difference ignored — it will not count as a saving or increase'
      break
    case 'saving':
    case 'reset':
      status = diff < 0 ? 'saving' : 'pending'
      message = status === 'saving' ? 'Counted as a saving again' : 'Price increase reopened for confirmation'
      break
    case 'new_primary': {
      if (line.price_status === 'new_primary') throw new ItemError('This price was already applied to the item', 409)
      const current = await getItem(ctx.supabase, line.matched_item_id)
      if (!current) throw new ItemError('Inventory item not found', 404)
      const newPrice = Number(line.unit_price)
      if (!Number.isFinite(newPrice) || newPrice < 0) throw new ItemError('The requisition line has no unit price')
      const m = (line.matched_variant || '').match(/^Alternate (\d+)$/)
      const altIndex = m ? parseInt(m[1], 10) - 1 : -1
      const alt = altIndex >= 0 ? (current.alternate_items || [])[altIndex] : undefined
      // The alternate's catalog # must still be the requisitioned part
      const altStillMatches = alt && normalizePartNumber(alt.catalog_number) === normalizePartNumber(line.part_number)
      const oldPrice = unitCost(current)

      if (alt && altStillMatches) {
        const swap = swapPrimary(current, altIndex)
        item = await updateItem(ctx, current.id, { ...swap, cost: newPrice })
        await relabelSwappedLines(ctx, current.id, line.matched_variant!)
        message =
          `"${current.item}" now uses ${[swap.brand, swap.vendor, swap.catalog].filter(Boolean).join(' / ')} as its primary choice at ${money(newPrice)}` +
          ` (was ${money(oldPrice)}); the previous primary is now ${line.matched_variant}`
      } else {
        item = await updateItem(ctx, current.id, { cost: newPrice })
        message = `"${current.item}" price updated from ${money(oldPrice)} to ${money(newPrice)}`
      }
      if (!item) throw new ItemError('Inventory item not found', 404)
      if (unitCost(item) !== newPrice) {
        message += '. Note: an active quote or prepaid price still applies to this item until it ends'
      }
      await logHistory(ctx.supabase, {
        item_id: item.id,
        item_name: item.item,
        change_type: 'item_updated',
        cost_per_unit: newPrice,
        notes: `${diff > 0 ? 'Price increase' : 'Lower price'} from ${reqLabel(line)} made the new primary: ${money(oldPrice)} → ${money(newPrice)}`,
        user_id: ctx.actor,
      })
      status = 'new_primary'
      break
    }
  }

  const { data, error } = await ctx.supabase
    .from('inv_requisition_lines')
    .update({
      price_status: status,
      price_reviewed_by: action === 'reset' ? null : ctx.actor,
      price_reviewed_at: action === 'reset' ? null : new Date().toISOString(),
    })
    .eq('id', line.id)
    .select('*')
    .single()
  if (error) throw new Error(error.message)
  return { line: data as InvRequisitionLine, item, message }
}
