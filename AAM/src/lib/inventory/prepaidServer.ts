// Server-only helpers for prepaid monthly deliveries (port of readPrepaidForm /
// attachPrepaidToItem / detachPrepaidFromItem in the old routes/quotes.js).
import type { SupabaseClient } from '@supabase/supabase-js'
import type { InvActivePrepaid, InvPrepaidDelivery } from '@/types/inventory'
import { logHistory } from './server'
import { prepaidUnitPrice } from './shared'
import { isUuid } from './quotes'

export type PrepaidFormData = Pick<
  InvPrepaidDelivery,
  | 'vendor'
  | 'item'
  | 'catalog_number'
  | 'reference_number'
  | 'inventory_item_id'
  | 'inventory_item_name'
  | 'quantity_per_month'
  | 'unit'
  | 'unit_price'
  | 'amount_paid'
  | 'start_date'
  | 'end_date'
  | 'delivery_day'
  | 'notes'
>

/** Validate + normalise the prepaid delivery form. Returns { data } or { error }. */
export async function readPrepaidForm(
  supabase: SupabaseClient,
  body: Record<string, unknown>,
): Promise<{ data: PrepaidFormData; error?: undefined } | { error: string; data?: undefined }> {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)
  const num = (v: unknown) => {
    if (v === undefined || v === null || String(v).trim() === '') return null
    const n = Number(v)
    return Number.isFinite(n) ? n : NaN
  }
  const date = (v: unknown) => {
    const s = str(v)
    if (!s) return null
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(s + 'T00:00:00Z').getTime())) return 'invalid'
    return s
  }

  const quantity = num(body.quantity_per_month)
  const unitPrice = num(body.unit_price)
  const amountPaid = num(body.amount_paid)
  const deliveryDay = num(body.delivery_day)
  const start = date(body.start_date)
  const end = date(body.end_date)

  const vendor = str(body.vendor)
  let item = str(body.item)
  const invId = str(body.inventory_item_id)

  if (!vendor) return { error: 'Vendor is required.' }
  if (!item && !invId) return { error: 'Item is required.' }
  if (quantity === null || Number.isNaN(quantity) || quantity < 0) {
    return { error: 'Quantity per month must be a number of 0 or more.' }
  }
  for (const v of [unitPrice, amountPaid]) {
    if (Number.isNaN(v) || (v !== null && v < 0)) return { error: 'Prices must be positive numbers.' }
  }
  if (
    deliveryDay !== null &&
    (Number.isNaN(deliveryDay) || !Number.isInteger(deliveryDay) || deliveryDay < 1 || deliveryDay > 31)
  ) {
    return { error: 'Delivery day must be a whole number from 1 to 31.' }
  }
  if (!start || start === 'invalid' || !end || end === 'invalid') {
    return { error: 'Start and end dates are required.' }
  }
  if (end < start) return { error: 'End date must be on or after the start date.' }

  let inventoryItemId: string | null = null
  let inventoryItemName: string | null = null
  if (invId) {
    const { data: inv } = isUuid(invId)
      ? await supabase.from('inv_items').select('id, item').eq('id', invId).maybeSingle()
      : { data: null }
    if (!inv) return { error: 'Linked inventory item not found.' }
    inventoryItemId = inv.id
    inventoryItemName = inv.item
    if (!item) item = inv.item
  }

  return {
    data: {
      vendor,
      item: item as string,
      catalog_number: str(body.catalog_number),
      reference_number: str(body.reference_number),
      inventory_item_id: inventoryItemId,
      inventory_item_name: inventoryItemName,
      quantity_per_month: quantity,
      unit: str(body.unit),
      unit_price: unitPrice,
      amount_paid: amountPaid,
      start_date: start,
      end_date: end,
      delivery_day: deliveryDay,
      notes: str(body.notes),
    },
  }
}

/**
 * Stamp the linked inventory item with this prepaid delivery's price, the way
 * approving a quote stamps active_quote. While the term runs, usage of the
 * item is priced at this unit price for spend (see unitCost in shared.ts).
 */
export async function attachPrepaidToItem(
  supabase: SupabaseClient,
  prepaid: Pick<
    InvPrepaidDelivery,
    'id' | 'inventory_item_id' | 'vendor' | 'reference_number' | 'start_date' | 'end_date' | 'amount_paid' | 'unit_price' | 'quantity_per_month'
  >,
  userId: string,
): Promise<void> {
  if (!prepaid.inventory_item_id) return
  const { data: item } = await supabase
    .from('inv_items')
    .select('id, item, active_prepaid')
    .eq('id', prepaid.inventory_item_id)
    .maybeSingle()
  if (!item) return
  const price = prepaidUnitPrice(prepaid)
  const current = item.active_prepaid as InvActivePrepaid | null
  const wasAttached = !!current && String(current.prepaid_id) === String(prepaid.id)
  const oldPrice = wasAttached ? (current!.unit_price == null ? null : Number(current!.unit_price)) : undefined

  const activePrepaid: InvActivePrepaid = {
    prepaid_id: prepaid.id,
    vendor: prepaid.vendor,
    reference_number: prepaid.reference_number,
    unit_price: price,
    start_date: prepaid.start_date,
    end_date: prepaid.end_date,
  }
  const { error } = await supabase.from('inv_items').update({ active_prepaid: activePrepaid }).eq('id', item.id)
  if (error) throw new Error(error.message)

  if (!wasAttached || oldPrice !== price) {
    await logHistory(supabase, {
      item_id: item.id,
      item_name: item.item,
      change_type: 'item_updated',
      notes:
        `Tied to prepaid delivery from ${prepaid.vendor}` +
        (prepaid.reference_number ? ` (ref ${prepaid.reference_number})` : '') +
        (price != null ? ` — $${price.toFixed(2)} per unit` : ''),
      user_id: userId || 'unknown',
    })
  }
}

/** Clear an item's active_prepaid if it still points at this prepaid delivery. */
export async function detachPrepaidFromItem(supabase: SupabaseClient, prepaidId: string, itemId: string): Promise<void> {
  const { data: item } = await supabase.from('inv_items').select('id, active_prepaid').eq('id', itemId).maybeSingle()
  const current = (item?.active_prepaid ?? null) as InvActivePrepaid | null
  if (item && current && String(current.prepaid_id) === String(prepaidId)) {
    const { error } = await supabase.from('inv_items').update({ active_prepaid: null }).eq('id', item.id)
    if (error) throw new Error(error.message)
  }
}
