// Locations helpers (port of the "linked items" logic in the old routes/locations.js).
import type { InvItem } from '@/types/inventory'

export interface LocationLinkedItem {
  id: string
  item: string
  current_quantity: number
  /** Assigned as a "Stored" location (or the legacy single location field). */
  stored: boolean
  /** Assigned as a "Stocked In" location. */
  stocked: boolean
}

const norm = (s: unknown) => (s ?? '').toString().trim().toLowerCase()

/**
 * Inventory items tied to a location. An item is "tied" to a location when the
 * location's name appears in the item's stored or stocked-in location fields
 * (or its legacy `location`), matched case-insensitively.
 */
export function linkedItemsFor(
  locationName: string,
  items: Pick<InvItem, 'id' | 'item' | 'location' | 'stored_locations' | 'stocked_in_locations' | 'current_quantity'>[],
): LocationLinkedItem[] {
  const target = norm(locationName)
  return items
    .filter((inv) => {
      const stored = (inv.stored_locations || []).map(norm)
      const stocked = (inv.stocked_in_locations || []).map(norm)
      return stored.includes(target) || stocked.includes(target) || norm(inv.location) === target
    })
    .map((inv) => ({
      id: inv.id,
      item: inv.item,
      current_quantity: inv.current_quantity,
      stored: (inv.stored_locations || []).some((l) => norm(l) === target) || norm(inv.location) === target,
      stocked: (inv.stocked_in_locations || []).some((l) => norm(l) === target),
    }))
}

/** Postgres unique-violation code (duplicate location name). */
export const UNIQUE_VIOLATION = '23505'
