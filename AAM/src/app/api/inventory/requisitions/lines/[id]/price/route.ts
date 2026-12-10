import { NextResponse } from 'next/server'
import { handleItemRoute, inventoryContext } from '@/lib/inventory/items'
import { resolveLinePrice } from '@/lib/inventory/requisitions/actions'

export const dynamic = 'force-dynamic'

interface Params {
  params: Promise<{ id: string }>
}

/**
 * POST /api/inventory/requisitions/lines/:id/price — resolve a price difference.
 *   { action: 'one_time' }    confirm an increase as a one-off (item price unchanged)
 *   { action: 'new_primary' } make the requisitioned product / price the item's primary
 *   { action: 'ignored' }     not a real price change; don't count it
 *   { action: 'reset' }       back to saving / waiting for confirmation
 */
export async function POST(request: Request, { params }: Params) {
  return handleItemRoute('Could not update the price', async () => {
    const { id } = await params
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const body = ((await request.json().catch(() => null)) ?? {}) as { action?: unknown }
    return NextResponse.json(await resolveLinePrice(ctx, id, body.action))
  })
}
