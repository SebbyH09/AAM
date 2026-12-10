import { NextResponse } from 'next/server'
import { handleItemRoute, inventoryContext } from '@/lib/inventory/items'
import { addLineToInventory, type AddToInventoryBody } from '@/lib/inventory/requisitions/actions'

export const dynamic = 'force-dynamic'

interface Params {
  params: Promise<{ id: string }>
}

/**
 * POST /api/inventory/requisitions/lines/:id/inventory — add an unmatched
 * requisition line to inventory.
 *   { mode: 'new', item: { item, brand, vendor, catalog, type, cost, … }, addToCart }
 *   { mode: 'alternate', itemId, alternate: { brand, vendor, catalog_number }, addToCart }
 */
export async function POST(request: Request, { params }: Params) {
  return handleItemRoute('Could not add the requisition item to inventory', async () => {
    const { id } = await params
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const body = ((await request.json().catch(() => null)) ?? {}) as AddToInventoryBody
    return NextResponse.json(await addLineToInventory(ctx, id, body))
  })
}
