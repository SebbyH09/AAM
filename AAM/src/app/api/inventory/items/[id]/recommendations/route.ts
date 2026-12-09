import { NextResponse } from 'next/server'
import { checkItemId, getRecommendation, handleItemRoute, inventoryContext } from '@/lib/inventory/items'

export const dynamic = 'force-dynamic'

/** Recommended min / max for an item from its recent consumption. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleItemRoute('Error calculating recommendations', async () => {
    const id = checkItemId((await params).id)
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    return NextResponse.json(await getRecommendation(ctx, id))
  })
}
