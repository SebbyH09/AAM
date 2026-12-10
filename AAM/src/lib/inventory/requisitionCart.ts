'use client'

/**
 * Pulling requisition lines that matched an inventory item into the Order
 * Cart (which lives in localStorage), then marking them 'in_cart' on the
 * server so they aren't offered again.
 */

import type { InvItem, InvRequisitionLine } from '@/types/inventory'
import { addToOrderCart, getOrderCart, updateOrderCartItem, type CartVariant } from './cart'
import { primaryVariant } from './ordersShared'

export const REQUISITIONS_EVENT = 'inv-requisitions-change'

export type PendingRequisitionLine = InvRequisitionLine & {
  inv_requisitions: { requisition_number: string; submitted_by: string | null; submitted_date: string | null } | null
  inv_items: Pick<
    InvItem,
    'id' | 'item' | 'brand' | 'vendor' | 'catalog' | 'cost' | 'current_quantity' | 'minimum_quantity' | 'maximum_quantity' | 'alternate_items'
  >
}

export async function fetchPendingRequisitionLines(): Promise<PendingRequisitionLine[]> {
  const res = await fetch('/api/inventory/requisitions/lines?status=pending', { cache: 'no-store' })
  if (!res.ok) throw new Error('Failed to load requisition items')
  const data = await res.json()
  return (data.lines ?? []) as PendingRequisitionLine[]
}

function variantFor(line: PendingRequisitionLine): CartVariant {
  const item = line.inv_items
  const m = (line.matched_variant || '').match(/^Alternate (\d+)$/)
  const alt = m ? (item.alternate_items || [])[parseInt(m[1], 10) - 1] : undefined
  if (alt) {
    return { label: line.matched_variant!, brand: alt.brand || '', vendor: alt.vendor || '', catalog: alt.catalog_number || '', isPrimary: false }
  }
  return primaryVariant({ brand: item.brand || '', vendor: item.vendor || '', catalog: item.catalog || '' })
}

/** Add the lines to the local Order Cart (adding to the quantity of items already in it). */
function addLinesToLocalCart(lines: PendingRequisitionLine[]) {
  for (const line of lines) {
    const item = line.inv_items
    const qty = Math.max(1, Math.round(Number(line.quantity) || 1))
    const existing = getOrderCart()[item.id]
    if (existing) {
      updateOrderCartItem(item.id, { quantity: (existing.quantity || 0) + qty })
      continue
    }
    addToOrderCart({
      itemId: item.id,
      name: item.item,
      brand: item.brand || '',
      vendor: item.vendor || '',
      catalog: item.catalog || '',
      quantity: qty,
      // What the requisition is paying (a confirmed one-time increase, a
      // cheaper alternative…), else the item's price
      cost: Number(line.unit_price) || Number(item.cost) || 0,
      currentQty: Number(item.current_quantity) || 0,
      minQty: Number(item.minimum_quantity) || 0,
      maxQty: Number(item.maximum_quantity) || 0,
      alternates: (item.alternate_items || []).map((a) => ({
        brand: a.brand || '',
        vendor: a.vendor || '',
        catalog_number: a.catalog_number || '',
      })),
      selectedVariant: variantFor(line),
    })
  }
}

/** Returns the ids that were changed. */
export async function setRequisitionLineStatus(
  ids: string[],
  status: 'in_cart' | 'dismissed' | 'pending',
): Promise<string[]> {
  const res = await fetch('/api/inventory/requisitions/lines', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids, status }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.message || 'Failed to update requisition items')
  window.dispatchEvent(new Event(REQUISITIONS_EVENT))
  return (data.ids ?? []) as string[]
}

/**
 * Claim the lines on the server first, then add only the ones this browser
 * claimed, so two people can't both add the same line. Returns how many were
 * added.
 */
export async function pullRequisitionLinesIntoCart(lines: PendingRequisitionLine[]): Promise<number> {
  if (lines.length === 0) return 0
  const claimed = new Set(
    await setRequisitionLineStatus(
      lines.map((l) => l.id),
      'in_cart',
    ),
  )
  const toAdd = lines.filter((l) => claimed.has(l.id))
  addLinesToLocalCart(toAdd)
  return toAdd.length
}
