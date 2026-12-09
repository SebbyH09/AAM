import { NextResponse } from 'next/server'
import { acknowledgeItem, checkItemId, handleItemRoute, inventoryContext } from '@/lib/inventory/items'

export const dynamic = 'force-dynamic'

/** Update page "OK": the item's details were reviewed and need no changes. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handleItemRoute('Error updating item', async () => {
    const id = checkItemId((await params).id)
    const ctx = await inventoryContext()
    if (ctx instanceof NextResponse) return ctx
    const lastReviewedDate = await acknowledgeItem(ctx, id)
    return NextResponse.json({ message: 'Item marked as reviewed', lastReviewedDate })
  })
}
